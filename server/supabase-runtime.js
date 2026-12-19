const { createSupabaseClients } = require("./supabase-auth");
const {
  createSupabaseAuthMiddleware,
  requireSupabasePermission,
  requireSupabaseMfa
} = require("./supabase-middleware");

function createSupabaseRuntime(config, dependencies = {}) {
  const required = [config?.supabaseUrl, config?.supabasePublishableKey, config?.supabaseSecretKey];
  if (required.some(value => typeof value !== "string" || !value.trim())) {
    const unavailable = (req, res) => res.status(503).json({
      code: "SUPABASE_AUTH_NOT_CONFIGURED",
      error: "Authentication services are not configured."
    });
    const unavailableMethod = async () => { throw new Error("Supabase is not configured."); };
    return {
      configured: false, authenticate: unavailable, requirePermission: () => unavailable,
      requireMfa: unavailable,
      signUp: async () => ({ data: null, error: new Error("Supabase is not configured.") }),
      signIn: async () => ({ data: null, error: new Error("Supabase is not configured.") }),
      refreshSession: async () => ({ data: { session: null, user: null }, error: new Error("Supabase is not configured.") }),
      verifyAccessToken: unavailableMethod,
      updatePassword: async () => { throw new Error("Authentication services are not configured."); },
      deleteAuthUser: unavailableMethod, removeStorageObjects: unavailableMethod, listAuthUsers: unavailableMethod,
      getAuthUserById: unavailableMethod, updateAuthUserStatus: unavailableMethod,
      inviteUserByEmail: unavailableMethod
    };
  }

  const clients = (dependencies.createSupabaseClients || createSupabaseClients)({
    url: config.supabaseUrl, publishableKey: config.supabasePublishableKey,
    secretKey: config.supabaseSecretKey,
    ...(dependencies.createClientImpl ? { createClientImpl: dependencies.createClientImpl } : {})
  });
  return {
    configured: true,
    authenticate: createSupabaseAuthMiddleware(clients, {
      cookieSecure: config.sessionCookieSecure,
      cookieMaxAge: config.sessionTtlHours * 60 * 60 * 1000
    }),
    requirePermission: requireSupabasePermission, requireMfa: requireSupabaseMfa,
    signUp: clients.signUp, signIn: clients.signIn, refreshSession: clients.refreshSession,
    verifyAccessToken: clients.verifyAccessToken, updatePassword: clients.updatePassword,
    deleteAuthUser: clients.deleteAuthUser, removeStorageObjects: clients.removeStorageObjects,
    listAuthUsers: clients.listAuthUsers,
    getAuthUserById: clients.getAuthUserById,
    updateAuthUserStatus: clients.updateAuthUserStatus,
    inviteUserByEmail: clients.inviteUserByEmail, createUserClient: clients.createUserClient
  };
}
module.exports = { createSupabaseRuntime };
