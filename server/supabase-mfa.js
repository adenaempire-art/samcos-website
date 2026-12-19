function failure(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function getMfa(req) {
  const mfa = req.supabaseUser?.auth?.mfa;
  if (!mfa) throw failure(503, "Staff MFA verification is temporarily unavailable.");
  return mfa;
}

async function listTotpFactors(mfa) {
  const result = await mfa.listFactors();
  if (result?.error || !result?.data) {
    throw failure(503, "Authenticator information is temporarily unavailable.");
  }
  return Array.isArray(result.data.totp) ? result.data.totp : [];
}

function factorIdFrom(req) {
  const value = String(req.body?.factorId || "");
  if (!/^[0-9a-f-]{20,80}$/i.test(value)) {
    throw failure(400, "The authenticator request is invalid.");
  }
  return value;
}

function challengeIdFrom(req) {
  const value = String(req.body?.challengeId || "");
  if (!/^[0-9a-f-]{8,100}$/i.test(value)) {
    throw failure(400, "The authenticator challenge is invalid.");
  }
  return value;
}

function createSupabaseMfaHandlers({ createUserClient, setAuthCookies }) {
  if (typeof createUserClient !== "function" || typeof setAuthCookies !== "function") {
    throw new Error("Supabase MFA dependencies are required.");
  }

  async function status(req, res) {
    const mfa = getMfa(req);
    const [assurance, factors] = await Promise.all([
      mfa.getAuthenticatorAssuranceLevel(req.accessToken),
      listTotpFactors(mfa)
    ]);

    if (assurance?.error || !assurance?.data) {
      throw failure(503, "Staff MFA verification is temporarily unavailable.");
    }

    res.set("Cache-Control", "no-store").json({
      currentLevel: assurance.data.currentLevel || "aal1",
      nextLevel: assurance.data.nextLevel || "aal1",
      factors: factors
        .filter(factor => factor.status === "verified")
        .map(factor => ({
          id: factor.id,
          friendlyName: factor.friendly_name || "Authenticator"
        }))
    });
  }

  async function setup(req, res) {
    const mfa = getMfa(req);
    const factors = await listTotpFactors(mfa);

    if (factors.some(factor => factor.status === "verified")) {
      throw failure(409, "An authenticator is already enrolled. Use the authenticator verification step.");
    }

    // Remove only unfinished TOTP enrollments belonging to this authenticated user.
    for (const factor of factors.filter(item => item.status !== "verified")) {
      if (typeof mfa.unenroll === "function") {
        const removed = await mfa.unenroll({ factorId: factor.id });
        if (removed?.error) {
          throw failure(503, "The unfinished authenticator setup could not be reset. Please try again.");
        }
      } else {
        throw failure(409, "An unfinished authenticator setup exists. Please contact support before trying again.");
      }
    }

    const enrolled = await mfa.enroll({
      factorType: "totp",
      friendlyName: "SAMCOS staff authenticator"
    });

    const factor = enrolled?.data;
    if (enrolled?.error || !factor?.id || !factor?.totp?.secret) {
      throw failure(503, "Authenticator setup could not be started. Please try again.");
    }

    const challenged = await mfa.challenge({ factorId: factor.id });
    const challengeId = challenged?.data?.id;

    if (challenged?.error || !challengeId) {
      throw failure(503, "The authenticator challenge could not be created. Please try again.");
    }

    res.set("Cache-Control", "no-store").json({
      factorId: factor.id,
      challengeId,
      secret: factor.totp.secret,
      uri: factor.totp.uri || null
    });
  }

  async function challenge(req, res) {
    const factorId = factorIdFrom(req);
    const mfa = getMfa(req);
    const factors = await listTotpFactors(mfa);
    const factor = factors.find(item => item.id === factorId && item.status === "verified");

    if (!factor) throw failure(404, "The verified authenticator was not found.");

    const result = await mfa.challenge({ factorId });
    if (result?.error || !result?.data?.id) {
      throw failure(503, "The authenticator challenge could not be created. Please try again.");
    }

    res.set("Cache-Control", "no-store").json({
      factorId,
      challengeId: result.data.id
    });
  }

  async function confirm(req, res) {
    const factorId = factorIdFrom(req);
    const challengeId = challengeIdFrom(req);
    const code = String(req.body?.code || "").trim();

    if (!/^[0-9]{6}$/.test(code)) {
      throw failure(400, "Enter the six-digit authenticator code.");
    }

    const mfa = getMfa(req);
    const factors = await listTotpFactors(mfa);
    const factor = factors.find(item => item.id === factorId);

    if (!factor) throw failure(404, "The authenticator was not found.");

    const verified = await mfa.verify({
      factorId,
      challengeId,
      code
    });

    const session = verified?.data;
    if (
      verified?.error ||
      !session?.access_token ||
      !session?.refresh_token ||
      !session?.user?.id
    ) {
      throw failure(401, "The authenticator code is incorrect or expired. Try the current code.");
    }

    // Verify the newly issued session has actually reached AAL2 before setting cookies.
    const elevatedClient = createUserClient(session.access_token);
    const elevatedMfa = elevatedClient?.auth?.mfa;

    if (!elevatedMfa || typeof elevatedMfa.getAuthenticatorAssuranceLevel !== "function") {
      throw failure(503, "Staff MFA verification is temporarily unavailable.");
    }

    const assurance = await elevatedMfa.getAuthenticatorAssuranceLevel(session.access_token);
    if (
      assurance?.error ||
      assurance?.data?.currentLevel !== "aal2"
    ) {
      throw failure(403, "Authenticator verification did not establish the required staff security level.");
    }

    const accessAge = Number.isFinite(session.expires_in)
      ? Math.max(1000, session.expires_in * 1000)
      : undefined;

    setAuthCookies(res, session.access_token, session.refresh_token, accessAge);

    res.set("Cache-Control", "no-store").json({
      success: true,
      user: {
        id: session.user.id,
        email: session.user.email || null
      },
      currentLevel: "aal2"
    });
  }

  return { status, setup, challenge, confirm };
}

module.exports = { createSupabaseMfaHandlers };
