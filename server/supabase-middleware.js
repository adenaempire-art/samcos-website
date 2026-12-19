const ACCESS_COOKIE = "samcos_supabase_access";
const REFRESH_COOKIE = "samcos_supabase_refresh";

function parseCookies(header = "") {
  return Object.fromEntries(
    header.split(";").map((part) => {
      const index = part.indexOf("=");
      if (index < 0) return ["", ""];
      try {
        return [
          part.slice(0, index).trim(),
          decodeURIComponent(part.slice(index + 1).trim())
        ];
      } catch {
        return ["", ""];
      }
    }).filter(([key]) => key)
  );
}

function writeAuthCookie(res, name, value, options = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/api",
    "SameSite=Strict",
    "HttpOnly"
  ];

  if (options.secure) parts.push("Secure");
  if (options.maxAge > 0) {
    parts.push(`Max-Age=${Math.floor(options.maxAge / 1000)}`);
  }

  res.append("Set-Cookie", parts.join("; "));
}

function clearAuthCookies(res, secure) {
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE]) {
    const parts = [
      `${name}=`,
      "Path=/api",
      "SameSite=Strict",
      "HttpOnly",
      "Max-Age=0"
    ];

    if (secure) parts.push("Secure");
    res.append("Set-Cookie", parts.join("; "));
  }
}

function createSupabaseAuthMiddleware(
  { verifyAccessToken, createUserClient, refreshSession },
  options = {}
) {
  if (typeof verifyAccessToken !== "function") {
    throw new Error("verifyAccessToken must be a function.");
  }

  if (typeof createUserClient !== "function") {
    throw new Error("createUserClient must be a function.");
  }

  const secureCookies = options.cookieSecure === true;
  const defaultCookieAge = Number.isFinite(options.cookieMaxAge)
    ? options.cookieMaxAge
    : 8 * 60 * 60 * 1000;

  return async function supabaseAuthMiddleware(req, res, next) {
    const authorization = req.headers?.authorization;
    const cookies = parseCookies(req.headers?.cookie || "");

    let accessToken;
    let cookieAuthentication = false;

    if (typeof authorization === "string") {
      const match = authorization.match(/^Bearer\s+(\S+)$/i);

      if (!match) {
        return res.status(401).json({
          error: "Authentication required."
        });
      }

      accessToken = match[1];
    } else {
      accessToken = cookies[ACCESS_COOKIE];
      cookieAuthentication = true;

      if (!accessToken) {
        return res.status(401).json({
          error: "Authentication required."
        });
      }
    }

    let user;

    try {
      user = await verifyAccessToken(accessToken);
    } catch {
      user = null;
    }

    let refreshedSession = null;

    if (
      !user &&
      cookieAuthentication &&
      cookies[REFRESH_COOKIE] &&
      typeof refreshSession === "function"
    ) {
      try {
        const result = await refreshSession(cookies[REFRESH_COOKIE]);

        if (
          !result?.error &&
          typeof result?.data?.session?.access_token === "string" &&
          typeof result?.data?.session?.refresh_token === "string"
        ) {
          refreshedSession = result.data.session;
          accessToken = refreshedSession.access_token;
          user = await verifyAccessToken(accessToken);
        }
      } catch {
        user = null;
      }
    }

    if (!user || typeof user.id !== "string" || !user.id.trim()) {
      if (cookieAuthentication) {
        clearAuthCookies(res, secureCookies);
      }

      return res.status(401).json({
        error: "Authentication required."
      });
    }

    let supabaseUser;

    try {
      supabaseUser = createUserClient(accessToken);
    } catch (error) {
      return next(error);
    }

    if (!supabaseUser || typeof supabaseUser.rpc !== "function") {
      return next(new Error("Supabase user client is unavailable."));
    }

    if (refreshedSession) {
      const age = Number.isFinite(refreshedSession.expires_in)
        ? Math.min(refreshedSession.expires_in * 1000, defaultCookieAge)
        : defaultCookieAge;

      writeAuthCookie(res, ACCESS_COOKIE, refreshedSession.access_token, {
        secure: secureCookies,
        maxAge: age
      });

      writeAuthCookie(res, REFRESH_COOKIE, refreshedSession.refresh_token, {
        secure: secureCookies,
        maxAge: defaultCookieAge
      });
    }

    req.user = user;
    req.accessToken = accessToken;
    req.supabaseUser = supabaseUser;
    req.auth = {
      user_id: user.id,
      email: user.email || null,
      user
    };

    return next();
  };
}

function requireSupabasePermission(permission) {
  if (typeof permission !== "string" || !permission.trim()) {
    throw new Error("A valid permission key is required.");
  }

  const requestedPermission = permission.trim();

  return async function supabasePermissionMiddleware(req, res, next) {
    if (!req.user?.id || !req.supabaseUser ||
        typeof req.supabaseUser.rpc !== "function") {
      return res.status(401).json({
        error: "Authentication required."
      });
    }

    try {
      const { data, error } = await req.supabaseUser.rpc(
        "has_samcos_permission",
        { requested_permission: requestedPermission }
      );

      if (error) {
        return res.status(503).json({
          error: "Permission verification is temporarily unavailable."
        });
      }

      if (data !== true) {
        return res.status(403).json({
          error: "You are not authorized to perform this operation."
        });
      }

      return next();
    } catch {
      return res.status(503).json({
        error: "Permission verification is temporarily unavailable."
      });
    }
  };
}


async function requireSupabaseMfa(req, res, next) {
  if (
    !req.user?.id ||
    !req.accessToken ||
    !req.supabaseUser
  ) {
    return res.status(401).json({
      error: "Authentication required."
    });
  }

  // MFA is optional. Normal authentication and route permissions
  // remain mandatory; do not require AAL2 for portal access.
  return next();
}
module.exports = {
  createSupabaseAuthMiddleware,
  requireSupabasePermission,
  requireSupabaseMfa
};
