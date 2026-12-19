const { createClient } = require("@supabase/supabase-js");

function createSupabaseClients({
  url,
  publishableKey,
  secretKey,
  createClientImpl = createClient
}) {
  if (!url || !publishableKey || !secretKey) {
    throw new Error("SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY are required.");
  }

  let parsedUrl;
  try { parsedUrl = new URL(url); } catch { throw new Error("SUPABASE_URL must be a valid URL."); }
  if (parsedUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(parsedUrl.hostname)) {
    throw new Error("SUPABASE_URL must use HTTPS outside localhost.");
  }

  const authOptions = { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false };
  const admin = createClientImpl(url, secretKey, { auth: authOptions });

  function createUserClient(accessToken) {
    if (typeof accessToken !== "string" || !accessToken.trim()) throw new Error("A valid Supabase access token is required.");
    return createClientImpl(url, publishableKey, {
      auth: authOptions,
      global: { headers: { Authorization: `Bearer ${accessToken}` } }
    });
  }

  async function signUp(email, password, fullName) {
    const client = createClientImpl(url, publishableKey, { auth: authOptions });
    return client.auth.signUp({ email, password, options: { data: { full_name: fullName } } });
  }
  async function signIn(email, password) {
    const client = createClientImpl(url, publishableKey, { auth: authOptions });
    return client.auth.signInWithPassword({ email, password });
  }
  async function refreshSession(refreshToken) {
    if (typeof refreshToken !== "string" || !refreshToken.trim()) throw new Error("A valid Supabase refresh token is required.");
    const client = createClientImpl(url, publishableKey, { auth: authOptions });
    return client.auth.refreshSession({ refresh_token: refreshToken });
  }
  async function verifyAccessToken(accessToken) {
    if (typeof accessToken !== "string" || !accessToken.trim()) throw new Error("A valid Supabase access token is required.");
    const { data, error } = await admin.auth.getUser(accessToken);
    if (error || !data?.user?.id) throw new Error("Supabase access token is invalid or expired.");
    return data.user;
  }
  async function updatePassword(accessToken, password) {
    await verifyAccessToken(accessToken);
    const client = createUserClient(accessToken);
    const { data, error } = await client.auth.updateUser({ password });
    if (error || !data?.user?.id) throw new Error("Password reset link is invalid or expired.");
    return { id: data.user.id, email: data.user.email || null };
  }
  async function deleteAuthUser(userId) {
    if (typeof userId !== "string" || !userId.trim()) throw new Error("A valid Auth user ID is required.");
    const existing = await admin.auth.admin.getUserById(userId);
    if (existing.error) {
      const code = String(existing.error.code || existing.error.status || "");
      if (code === "user_not_found" || code === "404" || /not found/i.test(existing.error.message || "")) {
        return { id: userId, alreadyDeleted: true };
      }
      throw existing.error;
    }
    if (!existing.data?.user?.id) return { id: userId, alreadyDeleted: true };
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) {
      const code = String(error.code || error.status || "");
      if (code === "user_not_found" || code === "404" || /not found/i.test(error.message || "")) {
        return { id: userId, alreadyDeleted: true };
      }
      throw error;
    }
    return { id: userId, alreadyDeleted: false };
  }

  async function removeStorageObjects(bucket, paths) {
    if (!["samcos-membership-documents", "samcos-profile-photos"].includes(bucket)) {
      throw new Error("The requested storage bucket is not approved for account deletion.");
    }
    const safePaths = [...new Set((Array.isArray(paths) ? paths : [])
      .filter(value => typeof value === "string" && value.trim())
      .map(value => value.trim()))];
    if (!safePaths.length) return { removed: [] };
    const { data, error } = await admin.storage.from(bucket).remove(safePaths);
    if (error) throw error;
    return { removed: Array.isArray(data) ? data : [] };
  }
  async function listAuthUsers(page = 1, perPage = 100) {
    const safePage = Math.max(1, Math.min(1000, Number(page) || 1));
    const safePerPage = Math.max(1, Math.min(100, Number(perPage) || 100));
    const { data, error } = await admin.auth.admin.listUsers({ page: safePage, perPage: safePerPage });
    if (error) throw error;
    return {
      users: (data?.users || []).map(user => ({
        id: user.id, email: user.email || null, createdAt: user.created_at || null,
        lastSignInAt: user.last_sign_in_at || null, bannedUntil: user.banned_until || null,
        emailConfirmed: Boolean(user.email_confirmed_at)
      })),
      total: data?.total ?? null
    };
  }
  async function getAuthUserById(userId) {
    if (typeof userId !== "string" || !userId.trim()) throw new Error("A valid Auth user ID is required.");
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error) throw error;
    if (!data?.user?.id) throw new Error("The Auth user was not found.");
    const user = data.user;
    return {
      id: user.id, email: user.email || null, createdAt: user.created_at || null,
      lastSignInAt: user.last_sign_in_at || null, bannedUntil: user.banned_until || null,
      emailConfirmed: Boolean(user.email_confirmed_at)
    };
  }
  async function updateAuthUserStatus(userId, active) {
    if (typeof userId !== "string" || !userId.trim()) throw new Error("A valid Auth user ID is required.");
    if (typeof active !== "boolean") throw new Error("An account status is required.");
    const { data, error } = await admin.auth.admin.updateUserById(userId, {
      // Supabase Auth documents "876000h" as a long-duration ban; "none" removes it.
      ban_duration: active ? "none" : "876000h"
    });
    if (error) throw error;
    if (!data?.user?.id) throw new Error("Supabase did not confirm the account status change.");
    return {
      id: data.user.id, email: data.user.email || null,
      bannedUntil: data.user.banned_until || null
    };
  }
  async function inviteUserByEmail(email, redirectTo) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!normalizedEmail || normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw new Error("A valid email address is required.");
    }
    const options = {};
    if (redirectTo) options.redirectTo = redirectTo;
    const { data, error } = await admin.auth.admin.inviteUserByEmail(normalizedEmail, options);
    if (error) throw error;
    if (!data?.user?.id) throw new Error("Supabase did not return the invited user.");
    return { id: data.user.id, email: data.user.email || normalizedEmail };
  }

  return {
    listAuthUsers, getAuthUserById, updateAuthUserStatus, inviteUserByEmail,
    signUp, signIn, refreshSession, verifyAccessToken, createUserClient,
    updatePassword, deleteAuthUser, removeStorageObjects
  };
}
module.exports = { createSupabaseClients };
