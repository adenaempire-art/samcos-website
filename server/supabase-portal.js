const STAFF_PERMISSION_KEYS = Object.freeze([
  "audit.view",
  "dashboard.view",
  "documents.verify",
  "documents.view",
  "finance.record",
  "finance.settings.approve",
  "finance.settings.request",
  "finance.verify",
  "finance.view",
  "governance.manage",
  "loans.manage",
  "loans.view",
  "members.manage",
  "members.review",
  "members.view",
  "permissions.view",
  "reports.export",
  "reports.view",
  "roles.manage",
  "roles.view",
  "settings.manage",
  "settings.view",
  "solar.manage",
  "solar.view",
  "staff.manage"
]);

function fail(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

async function readPermission(client, permission) {
  const { data, error } = await client.rpc("has_samcos_permission", {
    requested_permission: permission
  });
  if (error) throw fail(503, "PERMISSION_CHECK_UNAVAILABLE", "Permission verification is temporarily unavailable.");
  return data === true;
}

function createSupabasePortalHandler() {
  return async function supabasePortal(req, res, next) {
    try {
      const userId = req.user?.id;
      const client = req.supabaseUser;
      if (!userId || !client || typeof client.from !== "function" || typeof client.rpc !== "function") {
        throw fail(401, "AUTHENTICATION_REQUIRED", "Authentication required.");
      }

      const permissionPairs = await Promise.all(STAFF_PERMISSION_KEYS.map(async (key) => [key, await readPermission(client, key)]));
      const permissions = Object.fromEntries(permissionPairs);
      const staffAccess = permissions["dashboard.view"] === true;

      const profileResult = await client.from("profiles")
        .select("id,full_name,phone,avatar_path")
        .eq("id", userId)
        .maybeSingle();
      if (profileResult.error) throw fail(503, "PROFILE_UNAVAILABLE", "Your profile is temporarily unavailable.");

      const memberResult = await client.from("members")
        .select("id,user_id,membership_number,membership_type,membership_status,admission_date")
        .eq("user_id", userId)
        .eq("membership_status", "active")
        .maybeSingle();
      if (memberResult.error) throw fail(503, "MEMBERSHIP_UNAVAILABLE", "Membership access could not be verified.");

      const member = memberResult.data || null;
      let accounts = [];
      let transactions = [];
      if (member) {
        const accountResult = await client.from("member_account_balances")
          .select("account_id,account_reference,account_type,currency,account_status,total_credits,total_debits,current_balance")
          .eq("member_id", member.id)
          .order("account_type", { ascending: true });
        if (accountResult.error) throw fail(503, "MEMBER_ACCOUNTS_UNAVAILABLE", "Your account balances are temporarily unavailable.");
        accounts = Array.isArray(accountResult.data) ? accountResult.data : [];

        const accountIds = accounts.map((account) => account.account_id).filter(Boolean);
        if (accountIds.length) {
          const transactionResult = await client.from("financial_transactions")
            .select("id,transaction_reference,account_id,transaction_type,amount,currency,status,description,external_reference,posted_at,created_at")
            .in("account_id", accountIds)
            .not("posted_at", "is", null)
            .order("posted_at", { ascending: false })
            .limit(100);
          if (transactionResult.error) throw fail(503, "MEMBER_TRANSACTIONS_UNAVAILABLE", "Your transaction history is temporarily unavailable.");
          transactions = Array.isArray(transactionResult.data) ? transactionResult.data : [];
        }
      }

      if (!staffAccess && !member) {
        throw fail(403, "PORTAL_ACCESS_DENIED", "Your account does not have an active SAMCOS membership or staff dashboard permission.");
      }

      const staffPermissions = Object.keys(permissions).filter((key) => permissions[key]);
      const memberData = member ? {
        id: member.id,
        userId: member.user_id,
        membershipNumber: member.membership_number,
        membershipType: member.membership_type,
        status: member.membership_status,
        admissionDate: member.admission_date,
        fullName: profileResult.data?.full_name || "",
        phone: profileResult.data?.phone || "",
        accounts: accounts.map((account) => ({
          id: account.account_id,
          reference: account.account_reference,
          type: account.account_type,
          currency: account.currency,
          status: account.account_status,
          totalCredits: account.total_credits,
          totalDebits: account.total_debits,
          balance: account.current_balance
        })),
        transactions: transactions.map((item) => ({
          id: item.id,
          reference: item.transaction_reference,
          accountId: item.account_id,
          type: item.transaction_type,
          amount: item.amount,
          currency: item.currency,
          status: item.status,
          description: item.description,
          externalReference: item.external_reference,
          postedAt: item.posted_at,
          createdAt: item.created_at
        }))
      } : null;

      res.set("Cache-Control", "no-store").json({
        user: { id: userId, email: req.user.email || null },
        profile: profileResult.data || null,
        access: {
          member: Boolean(member),
          staff: staffAccess,
          permissions: staffPermissions
        },
        member: memberData,
        staff: staffAccess ? { permissions: staffPermissions } : null
      });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { STAFF_PERMISSION_KEYS, createSupabasePortalHandler };
