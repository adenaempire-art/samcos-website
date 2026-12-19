const crypto = require("node:crypto");
const argon2 = require("argon2");
const { randomToken, tokenHash, safeEqual } = require("./security");
const { createPhoneCode, normalizePhone, phoneCodeDigest, rateLimit } = require("./recovery-contacts");
const { createResendEmailAdapter } = require("./providers/resend");
const { createTermiiSmsAdapter } = require("./providers/termii");

const GENERIC_REQUEST = "If the account is eligible, recovery instructions will be sent.";
const INVALID_CHALLENGE = "The recovery challenge is invalid or expired.";

function genericResult() {
  return { accepted: true, message: GENERIC_REQUEST };
}

function normalizedContact(channel, value) {
  const contact = String(value || "").trim();
  if (channel === "email" && contact.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
    return contact.toLowerCase();
  }
  if (channel === "phone") {
    try {
      return normalizePhone(contact);
    } catch {
      return null;
    }
  }
  return null;
}

function challengeDigest(channel, id, secret, key) {
  return channel === "email"
    ? tokenHash(secret)
    : phoneCodeDigest(`password-recovery:${id}`, secret, key);
}

async function writeAudit(client, req, userId, action, channel) {
  await client.query(
    `INSERT INTO public.audit_logs(actor_id,action,record_type,record_id,details,ip_address)
     VALUES(NULL,$1,'user',$2,$3,$4)`,
    [action, userId, JSON.stringify({ channel }), req.ip || null]
  );
}

async function requestPasswordRecovery({
  pool,
  transaction,
  config,
  req,
  channel,
  contact,
  sendEmail = createResendEmailAdapter(),
  sendSms = createTermiiSmsAdapter()
}) {
  const settings = config.recoveryContacts;
  const target = normalizedContact(channel, contact);
  if (!settings || !target) return genericResult();

  const challenge = await transaction(async (client) => {
    const withinLimits = await rateLimit(client, config, [
      `password-request-ip:${req.ip || "unknown"}`,
      `password-request-contact:${channel}:${target}`
    ]);
    if (!withinLimits) return null;

    const eligible = channel === "email"
      ? await client.query(
        `SELECT u.id,u.email AS contact_value
         FROM public.users u
         WHERE lower(u.email)=lower($1) AND u.status='active' AND u.password_hash IS NOT NULL
           AND u.email_verified_at IS NOT NULL AND u.email_verified_value=u.email
         FOR UPDATE OF u`,
        [target]
      )
      : await client.query(
        `SELECT u.id,vp.phone_e164 AS contact_value
         FROM public.user_verified_phones vp
         JOIN public.users u ON u.id=vp.user_id
         WHERE vp.phone_e164=$1 AND u.status='active' AND u.password_hash IS NOT NULL
         FOR UPDATE OF u,vp`,
        [target]
      );
    if (!eligible.rowCount) return null;
    const user = eligible.rows[0];
    const recent = await client.query(
      `SELECT count(*)::integer AS count FROM public.password_recovery_challenges
       WHERE user_id=$1 AND channel=$2 AND created_at>now()-($3::text || ' seconds')::interval`,
      [user.id, channel, settings.resendWindowSeconds]
    );
    if (recent.rows[0].count >= settings.resendMaxRequests) return null;

    await client.query(
      `UPDATE public.password_recovery_challenges
       SET state='superseded',superseded_at=now()
       WHERE user_id=$1 AND channel=$2 AND state IN ('dispatching','accepted')`,
      [user.id, channel]
    );
    const id = crypto.randomUUID();
    const secret = channel === "email" ? randomToken() : createPhoneCode(settings.phoneCodeDigits);
    const digest = challengeDigest(channel, id, secret, settings.codeHmacKey);
    await client.query(
      `INSERT INTO public.password_recovery_challenges
         (id,user_id,channel,contact_value_snapshot,secret_digest,state,expires_at)
       VALUES($1,$2,$3,$4,$5,'dispatching',now()+($6::text || ' seconds')::interval)`,
      [
        id,
        user.id,
        channel,
        user.contact_value,
        digest,
        channel === "email" ? settings.emailChallengeTtlSeconds : settings.phoneChallengeTtlSeconds
      ]
    );
    return { id, userId: user.id, contactValue: user.contact_value, secret };
  });

  if (!challenge) return genericResult();

  let delivery;
  try {
    if (channel === "email") {
      const link = new URL("/", config.appOrigin);
      link.hash = `passwordResetToken=${encodeURIComponent(challenge.secret)}`;
      delivery = await sendEmail({
        to: challenge.contactValue,
        subject: "Reset your SAMCOS password",
        text: `To reset your SAMCOS password, open this link: ${link.toString()}`,
        html: `<p>Use the button below to reset your SAMCOS password.</p><p><a href="${link.toString()}">Reset password</a></p>`
      });
    } else {
      delivery = await sendSms({
        to: challenge.contactValue,
        message: `Your SAMCOS password reset code is ${challenge.secret}.`
      });
    }
  } catch (error) {
    await pool.query(
      `UPDATE public.password_recovery_challenges
       SET state='failed',failed_at=now()
       WHERE id=$1 AND state='dispatching'`,
      [challenge.id]
    );
    return genericResult();
  }
  if (delivery?.accepted !== true || typeof delivery.id !== "string" || !delivery.id.trim()) {
    await pool.query(
      `UPDATE public.password_recovery_challenges
       SET state='failed',failed_at=now()
       WHERE id=$1 AND state='dispatching'`,
      [challenge.id]
    );
    return genericResult();
  }
  await transaction(async (client) => {
    const accepted = await client.query(
      `UPDATE public.password_recovery_challenges
       SET state='accepted',provider_accepted_at=now(),provider_message_id=$2
       WHERE id=$1 AND state='dispatching' AND expires_at>now()`,
      [challenge.id, delivery.id]
    );
    if (accepted.rowCount) {
      await writeAudit(client, req, challenge.userId, "Password recovery challenge delivered", channel);
    }
  });
  return genericResult();
}

function validRecoveryPassword(password) {
  return typeof password === "string" && password.length >= 12 && password.length <= 128;
}

async function locateChallenge(client, { token, channel, contact, code, config, req }) {
  const settings = config.recoveryContacts;
  const emailToken = typeof token === "string" && token.length > 0;
  if (emailToken && (token.length > 256 || !/^[A-Za-z0-9_-]+$/.test(token))) return null;
  const phone = emailToken ? null : normalizedContact(channel, contact);
  if (!emailToken && (channel !== "phone" || !phone ||
      typeof code !== "string" || !new RegExp(`^\\d{${settings.phoneCodeDigits}}$`).test(code))) {
    return null;
  }
  const limiterKeys = [`password-complete-ip:${req.ip || "unknown"}`];
  if (emailToken) limiterKeys.push(`password-complete-token:${tokenHash(token)}`);
  else limiterKeys.push(`password-complete-phone:${phone}`);
  if (!await rateLimit(client, config, limiterKeys)) return { failure: "limited" };

  let user;
  if (emailToken) {
    const found = await client.query(
      `SELECT user_id FROM public.password_recovery_challenges
       WHERE secret_digest=$1 AND channel='email'`,
      [tokenHash(token)]
    );
    if (!found.rowCount) return null;
    const lockedUser = await client.query(
      `SELECT id,email,status,password_hash FROM public.users WHERE id=$1 FOR UPDATE`,
      [found.rows[0].user_id]
    );
    if (!lockedUser.rowCount) return null;
    user = lockedUser.rows[0];
  } else {
    const found = await client.query(
      `SELECT u.id,u.email,u.status,u.password_hash
       FROM public.user_verified_phones vp JOIN public.users u ON u.id=vp.user_id
       WHERE vp.phone_e164=$1 FOR UPDATE OF u,vp`,
      [phone]
    );
    if (!found.rowCount) return null;
    user = found.rows[0];
  }
  if (user.status !== "active" || !user.password_hash) return null;

  const challengeResult = emailToken
    ? await client.query(
      `SELECT *,expires_at>now() AS is_unexpired FROM public.password_recovery_challenges
       WHERE user_id=$1 AND secret_digest=$2 AND channel='email' FOR UPDATE`,
      [user.id, tokenHash(token)]
    )
    : await client.query(
      `SELECT *,expires_at>now() AS is_unexpired FROM public.password_recovery_challenges
       WHERE user_id=$1 AND channel='phone' AND contact_value_snapshot=$2
         AND state IN ('dispatching','accepted') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [user.id, phone]
    );
  if (!challengeResult.rowCount) return null;
  const challenge = challengeResult.rows[0];
  if (challenge.state !== "accepted" || !challenge.is_unexpired) {
    if (challenge.state === "accepted" && !challenge.is_unexpired) {
      await client.query(
        "UPDATE public.password_recovery_challenges SET state='expired' WHERE id=$1 AND state='accepted'",
        [challenge.id]
      );
    }
    return null;
  }
  if (emailToken) {
    const currentEmail = await client.query(
      `SELECT 1 FROM public.users
       WHERE id=$1 AND email=$2 AND email_verified_at IS NOT NULL AND email_verified_value=email`,
      [user.id, challenge.contact_value_snapshot]
    );
    if (!currentEmail.rowCount) return null;
  } else {
    const currentPhone = await client.query(
      `SELECT 1 FROM public.user_verified_phones WHERE user_id=$1 AND phone_e164=$2`,
      [user.id, phone]
    );
    if (!currentPhone.rowCount) return null;
    if (challenge.attempt_count >= settings.maxAttempts) {
      await client.query(
        "UPDATE public.password_recovery_challenges SET state='locked' WHERE id=$1 AND state='accepted'",
        [challenge.id]
      );
      return null;
    }
    const expected = challengeDigest("phone", challenge.id, code, settings.codeHmacKey);
    if (!safeEqual(expected, challenge.secret_digest)) {
      await client.query(
        `UPDATE public.password_recovery_challenges
         SET attempt_count=attempt_count+1,
             state=CASE WHEN attempt_count+1 >= $2 THEN 'locked' ELSE state END
         WHERE id=$1 AND state='accepted'`,
        [challenge.id, settings.maxAttempts]
      );
      return null;
    }
  }
  return { userId: user.id, challengeId: challenge.id, channel: challenge.channel };
}

async function completePasswordRecovery({
  pool,
  transaction,
  config,
  req,
  token,
  channel,
  contact,
  code,
  password
}) {
  const settings = config.recoveryContacts;
  if (!settings || !validRecoveryPassword(password)) return { completed: false, message: INVALID_CHALLENGE };
  const attempt = await transaction((client) =>
    locateChallenge(client, { token, channel, contact, code, config, req })
  );
  if (!attempt || attempt.failure || !attempt.challengeId) {
    return { completed: false, message: INVALID_CHALLENGE };
  }
  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1
  });

  const completed = await transaction(async (client) => {
    const userResult = await client.query(
      "SELECT id,email,status FROM public.users WHERE id=$1 FOR UPDATE",
      [attempt.userId]
    );
    if (!userResult.rowCount || userResult.rows[0].status !== "active") return false;
    const challengeResult = await client.query(
      `SELECT *,expires_at>now() AS is_unexpired FROM public.password_recovery_challenges
       WHERE id=$1 AND user_id=$2 FOR UPDATE`,
      [attempt.challengeId, attempt.userId]
    );
    if (!challengeResult.rowCount) return false;
    const challenge = challengeResult.rows[0];
    if (challenge.state !== "accepted" || !challenge.is_unexpired) return false;
    if (challenge.channel === "email") {
      const currentEmail = await client.query(
        `SELECT 1 FROM public.users
         WHERE id=$1 AND email=$2 AND email_verified_at IS NOT NULL AND email_verified_value=email`,
        [attempt.userId, challenge.contact_value_snapshot]
      );
      if (!currentEmail.rowCount) return false;
    } else {
      const currentPhone = await client.query(
        `SELECT 1 FROM public.user_verified_phones
         WHERE user_id=$1 AND phone_e164=$2`,
        [attempt.userId, challenge.contact_value_snapshot]
      );
      if (!currentPhone.rowCount) return false;
    }
    await client.query(
      `UPDATE public.password_recovery_challenges
       SET state='superseded',superseded_at=now()
       WHERE user_id=$1 AND id<>$2 AND state IN ('dispatching','accepted')`,
      [attempt.userId, attempt.challengeId]
    );
    await client.query(
      "UPDATE public.users SET password_hash=$1,updated_at=now() WHERE id=$2",
      [passwordHash, attempt.userId]
    );
    await client.query(
      `UPDATE public.password_recovery_challenges
       SET state='consumed',consumed_at=now()
       WHERE id=$1 AND state='accepted'`,
      [attempt.challengeId]
    );
    await client.query("DELETE FROM public.sessions WHERE user_id=$1", [attempt.userId]);
    await writeAudit(client, req, attempt.userId, "Password reset completed", challenge.channel);
    return true;
  });
  return completed
    ? { completed: true, message: "Password reset completed. Sign in with your new password." }
    : { completed: false, message: INVALID_CHALLENGE };
}

module.exports = {
  GENERIC_REQUEST,
  INVALID_CHALLENGE,
  completePasswordRecovery,
  requestPasswordRecovery
};
