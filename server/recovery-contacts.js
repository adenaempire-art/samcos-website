const crypto = require("node:crypto");
const { randomToken, tokenHash, safeEqual } = require("./security");
const { createResendEmailAdapter, DeliveryError } = require("./providers/resend");
const { createTermiiSmsAdapter } = require("./providers/termii");

class ContactVerificationUnavailableError extends Error {
  constructor() {
    super("Contact verification is not configured.");
    this.name = "ContactVerificationUnavailableError";
    this.status = 503;
  }
}

class ContactVerificationError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "ContactVerificationError";
    this.status = status;
  }
}

function requireRecoveryConfig(config) {
  if (!config.recoveryContacts) throw new ContactVerificationUnavailableError();
  return config.recoveryContacts;
}

function normalizePhone(value) {
  const phone = String(value || "").trim();
  if (!/^\+?[1-9]\d{7,14}$/.test(phone)) throw new ContactVerificationError(400, "Enter a valid international phone number.");
  return phone.startsWith("+") ? phone : `+${phone}`;
}

function createPhoneCode(digits) {
  const maximum = 10n ** BigInt(digits);
  const bits = maximum.toString(2).length;
  const bytes = Math.ceil(bits / 8);
  const mask = (1n << BigInt(bits)) - 1n;
  let value;
  do {
    value = BigInt(`0x${crypto.randomBytes(bytes).toString("hex")}`) & mask;
  } while (value >= maximum);
  return value.toString().padStart(digits, "0");
}

function phoneCodeDigest(challengeId, code, key) {
  return crypto.createHmac("sha256", key)
    .update(`samcos-contact-phone-v1:${challengeId}:${code}`)
    .digest("hex");
}

function validateEmail(value) {
  const email = String(value || "").trim();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ContactVerificationError(400, "Enter a valid email address.");
  }
  return email;
}

function recoveryReadinessQuery() {
  return `SELECT (
      (u.email_verified_at IS NOT NULL AND u.email_verified_value = u.email) OR
      EXISTS (SELECT 1 FROM public.user_verified_phones vp WHERE vp.user_id = u.id)
    ) AS recovery_ready
    FROM public.users u WHERE u.id = $1`;
}

async function getRecoveryReadiness(pool, userId) {
  const result = await pool.query(recoveryReadinessQuery(), [userId]);
  return Boolean(result.rows[0]?.recovery_ready);
}

async function rateLimit(client, config, keys) {
  const settings = requireRecoveryConfig(config);
  const maxRequests = settings.rateLimitMaxRequests;
  const windowMs = settings.rateLimitWindowSeconds * 1000;
  for (const key of keys) {
    const bucketHash = crypto.createHmac("sha256", settings.codeHmacKey)
      .update(`samcos-contact-rate-v1:${key}`)
      .digest("hex");
    const result = await client.query(
      `INSERT INTO public.contact_verification_rate_limits(bucket_hash,window_started_at,request_count)
       VALUES($1,now(),1)
       ON CONFLICT (bucket_hash) DO UPDATE SET
         request_count = CASE
           WHEN public.contact_verification_rate_limits.window_started_at <= now() - ($2::text || ' milliseconds')::interval THEN 1
           ELSE public.contact_verification_rate_limits.request_count + 1
         END,
         window_started_at = CASE
           WHEN public.contact_verification_rate_limits.window_started_at <= now() - ($2::text || ' milliseconds')::interval THEN now()
           ELSE public.contact_verification_rate_limits.window_started_at
         END,
         updated_at = now()
       RETURNING request_count`,
      [bucketHash, windowMs]
    );
    if (result.rows[0].request_count > maxRequests) return false;
  }
  return true;
}

async function ensureInitialPendingContacts(client, userId) {
  const user = await client.query("SELECT email FROM public.users WHERE id=$1 FOR UPDATE", [userId]);
  if (!user.rowCount) throw new ContactVerificationError(404, "Account not found.");
  const email = validateEmail(user.rows[0].email);
  const emailVerified = await client.query(
    "SELECT 1 FROM public.users WHERE id=$1 AND email_verified_at IS NOT NULL AND email_verified_value=email",
    [userId]
  );
  if (!emailVerified.rowCount) {
    await client.query(
      `INSERT INTO public.pending_recovery_contacts(user_id,channel,intent,contact_value,normalized_value)
       VALUES($1,'email','initial_setup',$2,$2)
       ON CONFLICT (user_id,channel) WHERE state='pending' DO NOTHING`,
      [userId, email]
    );
  }
  const phone = await client.query(
    `SELECT m.phone FROM public.members m
     WHERE m.user_id=$1 AND NOT EXISTS (
       SELECT 1 FROM public.user_verified_phones vp WHERE vp.user_id=m.user_id
     )`,
    [userId]
  );
  if (phone.rowCount) {
    const phoneValue = String(phone.rows[0].phone || "").trim();
    if (/^\+?[1-9]\d{7,14}$/.test(phoneValue)) {
      const normalizedPhone = normalizePhone(phoneValue);
      await client.query(
        `INSERT INTO public.pending_recovery_contacts(user_id,channel,intent,contact_value,normalized_value)
         VALUES($1,'phone','initial_setup',$2,$3)
         ON CONFLICT (user_id,channel) WHERE state='pending' DO NOTHING`,
        [userId, phoneValue, normalizedPhone]
      );
    }
  }
}

async function issueChallenge({
  pool,
  transaction,
  config,
  req,
  userId,
  channel,
  sendEmail = createResendEmailAdapter(),
  sendSms = createTermiiSmsAdapter()
}) {
  const settings = requireRecoveryConfig(config);
  const challenge = await transaction(async (client) => {
    const withinIssueLimit = await rateLimit(client, config, [
      `issue-ip:${req.ip || "unknown"}`,
      `issue-user:${userId}`,
      `issue-channel:${userId}:${channel}`
    ]);
    if (!withinIssueLimit) return { failure: "issue" };
    const result = await client.query(
      `SELECT p.id,p.user_id,p.channel,p.intent,p.contact_value,p.normalized_value,u.email
       FROM public.pending_recovery_contacts p
       JOIN public.users u ON u.id=p.user_id
       WHERE p.user_id=$1 AND p.channel=$2 AND p.state='pending'
       FOR UPDATE OF p,u`,
      [userId, channel]
    );
    if (!result.rowCount) throw new ContactVerificationError(404, "No initial contact verification is pending.");
    const pending = result.rows[0];
    if (channel === "email" && pending.intent === "initial_setup" && pending.contact_value !== pending.email) {
      throw new ContactVerificationError(409, "The login email changed. Request a new verification challenge.");
    }
    const withinResendLimit = await rateLimit(client, config, [
      `resend-ip:${req.ip || "unknown"}:${channel}`,
      `resend-user:${userId}:${channel}`
    ]);
    if (!withinResendLimit) return { failure: "resend" };
    const recent = await client.query(
      `SELECT count(*)::integer AS count FROM public.contact_verification_challenges
       WHERE pending_contact_id=$1 AND created_at > now() - ($2::text || ' seconds')::interval`,
      [pending.id, settings.resendWindowSeconds]
    );
    if (recent.rows[0].count >= settings.resendMaxRequests) {
      return { failure: "resend" };
    }
    const ttlSeconds = channel === "email" ? settings.emailChallengeTtlSeconds : settings.phoneChallengeTtlSeconds;
    const rawSecret = channel === "email" ? randomToken() : createPhoneCode(settings.phoneCodeDigits);
    const challengeId = crypto.randomUUID();
    const digest = channel === "email"
      ? tokenHash(rawSecret)
      : phoneCodeDigest(challengeId, rawSecret, settings.codeHmacKey);
    await client.query(
      `UPDATE public.contact_verification_challenges
       SET state='superseded',superseded_at=now()
       WHERE pending_contact_id=$1 AND state IN ('dispatching','accepted')`,
      [pending.id]
    );
    await client.query(
      `INSERT INTO public.contact_verification_challenges
         (id,pending_contact_id,channel,contact_value_snapshot,secret_digest,state,expires_at)
       VALUES($1,$2,$3,$4,$5,'dispatching',now()+($6::text || ' seconds')::interval)`,
      [challengeId, pending.id, channel, pending.normalized_value, digest, ttlSeconds]
    );
    return {
      id: challengeId,
      pendingId: pending.id,
      channel,
      contactValue: channel === "email" ? pending.contact_value : pending.normalized_value,
      rawSecret
    };
  });
  if (challenge.failure) {
    throw new ContactVerificationError(429, "Too many verification messages requested. Try again later.");
  }

  let delivery;
  try {
    if (channel === "email") {
      const link = new URL("/", config.appOrigin);
      link.hash = `contactToken=${encodeURIComponent(challenge.rawSecret)}`;
      delivery = await sendEmail({
        to: challenge.contactValue,
        subject: "Verify your SAMCOS account contact",
        text: `Complete email verification by opening this link: ${link.toString()}`,
        html: `<p>Complete email verification by using the button below.</p><p><a href="${link.toString()}">Verify email address</a></p>`
      });
    } else {
      delivery = await sendSms({
        to: challenge.contactValue,
        message: `Your SAMCOS verification code is ${challenge.rawSecret}.`
      });
    }
    if (delivery?.accepted !== true || typeof delivery.id !== "string" || !delivery.id.trim()) {
      throw new DeliveryError("Provider did not accept the verification message.");
    }
  } catch (error) {
    await pool.query(
      `UPDATE public.contact_verification_challenges
       SET state='failed',failed_at=now()
       WHERE id=$1 AND state='dispatching'`,
      [challenge.id]
    );
    if (error?.name === "DeliveryError") {
      return { channel, accepted: false, challengeId: null };
    }
    throw error;
  }

  const accepted = await pool.query(
    `UPDATE public.contact_verification_challenges
     SET state='accepted',provider_accepted_at=now(),provider_message_id=$2
     WHERE id=$1 AND state='dispatching' AND expires_at>now()`,
    [challenge.id, delivery.id]
  );
  if (!accepted.rowCount) {
    await pool.query(
      `UPDATE public.contact_verification_challenges
       SET state='expired'
       WHERE id=$1 AND state='dispatching' AND expires_at<=now()`,
      [challenge.id]
    );
    return { channel, accepted: false, challengeId: null };
  }
  return { channel, accepted: true, challengeId: channel === "phone" ? challenge.id : null };
}

async function resendInitialChallenges({
  pool,
  transaction,
  config,
  req,
  userId,
  sendEmail = createResendEmailAdapter(),
  sendSms = createTermiiSmsAdapter()
}) {
  requireRecoveryConfig(config);
  if (await getRecoveryReadiness(pool, userId)) {
    return { recoveryReady: true, challenges: [] };
  }
  await transaction(async (client) => ensureInitialPendingContacts(client, userId));
  const outcomes = [];
  for (const channel of ["email", "phone"]) {
    const exists = await pool.query(
      `SELECT 1 FROM public.pending_recovery_contacts
       WHERE user_id=$1 AND channel=$2 AND intent='initial_setup' AND state='pending'`,
      [userId, channel]
    );
    if (!exists.rowCount) continue;
    outcomes.push(await issueChallenge({ pool, transaction, config, req, userId, channel, sendEmail, sendSms }));
  }
  return { recoveryReady: await getRecoveryReadiness(pool, userId), challenges: outcomes };
}

async function completeChallenge({ pool, transaction, config, req, token, challengeId, code }) {
  const settings = requireRecoveryConfig(config);
  const byEmailToken = typeof token === "string" && token.length > 0;
  if (byEmailToken && (token.length > 256 || !/^[A-Za-z0-9_-]+$/.test(token))) {
    throw new ContactVerificationError(400, "A valid verification challenge is required.");
  }
  if (!byEmailToken && (
    typeof challengeId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[4-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(challengeId) ||
    typeof code !== "string" ||
    !new RegExp(`^\\d{${settings.phoneCodeDigits}}$`).test(code)
  )) {
    throw new ContactVerificationError(400, "A valid verification challenge is required.");
  }

  const outcome = await transaction(async (client) => {
    const limiterKey = byEmailToken ? `verify-ip:${req.ip || "unknown"}` : `verify-phone-ip:${req.ip || "unknown"}`;
    if (!await rateLimit(client, config, [limiterKey])) return { failure: "rate-limit" };
    const lookup = byEmailToken
      ? "c.secret_digest=$1 AND c.channel='email'"
      : "c.id=$1 AND c.channel='phone'";
    const values = byEmailToken ? [tokenHash(token)] : [challengeId];
    const result = await client.query(
      `SELECT c.id,c.channel,c.contact_value_snapshot,c.secret_digest,c.state AS challenge_state,c.expires_at,c.attempt_count,
              p.id AS pending_id,p.user_id,p.contact_value,p.normalized_value,p.state AS pending_state,
              p.intent,p.replaces_value,u.email,u.email_verified_at,vp.phone_e164 AS verified_phone
       FROM public.contact_verification_challenges c
       JOIN public.pending_recovery_contacts p ON p.id=c.pending_contact_id
       JOIN public.users u ON u.id=p.user_id
       LEFT JOIN public.user_verified_phones vp ON vp.user_id=u.id
       WHERE ${lookup}
       FOR UPDATE OF c,p,u`,
      values
    );
    if (!result.rowCount) throw new ContactVerificationError(400, "Verification challenge is invalid or expired.");
    const challenge = result.rows[0];
    if (challenge.challenge_state !== "accepted" || challenge.pending_state !== "pending" ||
        !["initial_setup", "replacement"].includes(challenge.intent) ||
        challenge.contact_value_snapshot !== challenge.normalized_value ||
        new Date(challenge.expires_at) <= new Date()) {
      throw new ContactVerificationError(400, "Verification challenge is invalid or expired.");
    }
    if (challenge.channel === "email" && challenge.intent === "initial_setup" &&
        challenge.contact_value !== challenge.email) {
      throw new ContactVerificationError(400, "Verification challenge is invalid or expired.");
    }
    if (challenge.intent === "replacement" &&
        (challenge.replaces_value ?? null) !==
          (challenge.channel === "email" ? challenge.email : challenge.verified_phone ?? null)) {
      await client.query(
        "UPDATE public.contact_verification_challenges SET state='superseded',superseded_at=now() WHERE id=$1 AND state='accepted'",
        [challenge.id]
      );
      await client.query(
        "UPDATE public.pending_recovery_contacts SET state='superseded',updated_at=now() WHERE id=$1 AND state='pending'",
        [challenge.pending_id]
      );
      return { failure: "stale-contact" };
    }
    if (challenge.channel === "phone") {
      if (!await rateLimit(client, config, [`verify-challenge:${challenge.id}`])) {
        return { failure: "rate-limit" };
      }
      if (challenge.attempt_count >= settings.maxAttempts) {
        await client.query(
          "UPDATE public.contact_verification_challenges SET state='locked' WHERE id=$1 AND state='accepted'",
          [challenge.id]
        );
        return { failure: "locked" };
      }
      const expected = phoneCodeDigest(challenge.id, code, settings.codeHmacKey);
      if (!safeEqual(expected, challenge.secret_digest)) {
        const incremented = await client.query(
          `UPDATE public.contact_verification_challenges
           SET attempt_count=attempt_count+1,
               state=CASE WHEN attempt_count+1 >= $2 THEN 'locked' ELSE state END
           WHERE id=$1 AND state='accepted'
           RETURNING state`,
          [challenge.id, settings.maxAttempts]
        );
        if (incremented.rows[0]?.state === "locked") {
          return { failure: "locked" };
        }
        return { failure: "invalid-code" };
      }
      try {
        const phoneWrite = challenge.intent === "replacement"
          ? `INSERT INTO public.user_verified_phones(user_id,phone_e164,verified_at)
             VALUES($1,$2,now())
             ON CONFLICT (user_id) DO UPDATE SET
               phone_e164=EXCLUDED.phone_e164,verified_at=EXCLUDED.verified_at`
          : `INSERT INTO public.user_verified_phones(user_id,phone_e164,verified_at)
             VALUES($1,$2,now())`;
        await client.query(
          phoneWrite,
          [challenge.user_id, challenge.normalized_value]
        );
      } catch (error) {
        if (error.code === "23505") throw new ContactVerificationError(409, "This phone number cannot be verified for this account.");
        throw error;
      }
    } else if (challenge.intent === "initial_setup") {
      await client.query(
        "UPDATE public.users SET email_verified_at=now(),email_verified_value=email,updated_at=now() WHERE id=$1",
        [challenge.user_id]
      );
    } else if (challenge.channel === "email") {
      try {
        await client.query(
          "UPDATE public.users SET email=$1,updated_at=now() WHERE id=$2",
          [challenge.normalized_value, challenge.user_id]
        );
      } catch (error) {
        if (error.code === "23505") throw new ContactVerificationError(409, "This email address cannot be used for this account.");
        throw error;
      }
      await client.query(
        "UPDATE public.users SET email_verified_at=now(),email_verified_value=email,updated_at=now() WHERE id=$1",
        [challenge.user_id]
      );
    }
    await client.query(
      "UPDATE public.contact_verification_challenges SET state='consumed',consumed_at=now() WHERE id=$1 AND state='accepted'",
      [challenge.id]
    );
    await client.query(
      "UPDATE public.pending_recovery_contacts SET state='verified',updated_at=now(),completed_at=now() WHERE id=$1 AND state='pending'",
      [challenge.pending_id]
    );
    await client.query(
      `INSERT INTO public.audit_logs(actor_id,action,record_type,record_id,details,ip_address)
       VALUES($1,$2,'user',$3,$4,$5)`,
      [
        null,
        challenge.intent === "replacement" ? "Recovery contact replaced" : "Recovery contact verified",
        challenge.user_id,
        JSON.stringify({ channel: challenge.channel }),
        req.ip || null
      ]
    );
    return { recoveryReady: await getRecoveryReadiness(client, challenge.user_id) };
  });
  if (outcome.failure === "rate-limit") throw new ContactVerificationError(429, "Too many verification attempts. Try again later.");
  if (outcome.failure === "locked") throw new ContactVerificationError(429, "Verification challenge has expired. Request another code.");
  if (outcome.failure === "invalid-code") throw new ContactVerificationError(400, "Verification code is invalid.");
  if (outcome.failure === "stale-contact") throw new ContactVerificationError(409, "The contact changed. Request a new verification challenge.");
  return outcome;
}

module.exports = {
  ContactVerificationError,
  ContactVerificationUnavailableError,
  createPhoneCode,
  completeChallenge,
  getRecoveryReadiness,
  issueChallenge,
  normalizePhone,
  phoneCodeDigest,
  rateLimit,
  resendInitialChallenges,
  ensureInitialPendingContacts
};
