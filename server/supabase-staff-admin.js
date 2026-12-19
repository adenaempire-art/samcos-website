"use strict";

function fail(status, code, message) {
  const error = new Error(message); error.status = status; error.code = code; return error;
}
function normalizeInvitationEmail(value) {
  if (typeof value !== "string") throw fail(400, "INVALID_EMAIL", "Enter a valid email address.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw fail(400, "INVALID_EMAIL", "Enter a valid email address.");
  }
  return email;
}
function validUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
async function hasPermission(client, permission) {
  const { data, error } = await client.rpc("has_samcos_permission", { requested_permission: permission });
  if (error) throw fail(503, "PERMISSION_CHECK_UNAVAILABLE", "Permission verification is temporarily unavailable.");
  return data === true;
}
function requireClient(req) {
  const client = req.supabaseUser;
  if (!req.user?.id || !client || typeof client.from !== "function" || typeof client.rpc !== "function") {
    throw fail(401, "AUTHENTICATION_REQUIRED", "Authentication required.");
  }
  return client;
}
async function queryRows(query, code, message) {
  const { data, error } = await query;
  if (error) throw fail(503, code, message);
  return Array.isArray(data) ? data : [];
}
async function requireStaffManager(client) {
  if (!(await hasPermission(client, "staff.manage"))) {
    throw fail(403, "STAFF_ACCESS_DENIED", "You are not authorized to administer staff.");
  }
}
async function requireRoleManager(client) {
  await requireStaffManager(client);
  if (!(await hasPermission(client, "roles.manage"))) {
    throw fail(403, "ROLE_MANAGEMENT_DENIED", "You are not authorized to change staff roles.");
  }
}
async function listAllAuthUsers(runtime) {
  if (typeof runtime?.listAuthUsers !== "function") throw fail(503, "AUTH_DIRECTORY_UNAVAILABLE", "The authentication directory is unavailable.");
  const users = [];
  for (let page = 1; page <= 100; page += 1) {
    const result = await runtime.listAuthUsers(page, 100);
    users.push(...(result.users || []));
    if ((result.users || []).length < 100) return users;
  }
  throw fail(503, "AUTH_DIRECTORY_LIMIT", "The authentication directory exceeds the supported listing limit.");
}
function auditInsert(client, { actorId, action, entityType, entityId, oldValues, newValues, ipAddress }) {
  return client.query(
    `INSERT INTO public.audit_logs
      (actor_user_id, action, entity_type, entity_id, old_values, new_values, ip_address)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
    [actorId, action, entityType, entityId, JSON.stringify(oldValues ?? null),
      JSON.stringify(newValues ?? null), ipAddress || null]
  );
}
function createStaffDirectoryHandler({ supabaseRuntime }) {
  return async function staffDirectory(req, res, next) {
    try {
      const client = requireClient(req);
      await requireStaffManager(client);
      const canViewRoles = await hasPermission(client, "roles.view");
      const canViewPermissions = await hasPermission(client, "permissions.view");
      const [authUsers, assignments] = await Promise.all([
        listAllAuthUsers(supabaseRuntime),
        queryRows(client.from("user_roles").select("user_id,role_id,assigned_at,assigned_by"),
          "STAFF_DIRECTORY_UNAVAILABLE", "Staff role assignments are temporarily unavailable.")
      ]);
      const userIds = [...new Set(authUsers.map(user => user.id).filter(Boolean))];
      // Keep PostgREST URL sizes bounded for larger Auth directories.
      const profiles = [];
      for (let offset = 0; offset < userIds.length; offset += 100) {
        const batch = userIds.slice(offset, offset + 100);
        profiles.push(...await queryRows(
          client.from("profiles").select("id,full_name,phone").in("id", batch),
          "STAFF_PROFILES_UNAVAILABLE", "Staff profiles are temporarily unavailable."
        ));
      }
      const [roles, permissions, rolePermissions] = await Promise.all([
        canViewRoles ? queryRows(client.from("roles").select("id,name,description").order("name"),
          "STAFF_ROLES_UNAVAILABLE", "The role catalogue is temporarily unavailable.") : [],
        canViewPermissions ? queryRows(client.from("permissions").select("id,permission_key,description").order("permission_key"),
          "PERMISSIONS_UNAVAILABLE", "The permission catalogue is temporarily unavailable.") : [],
        (canViewRoles || canViewPermissions) ? queryRows(
          client.from("role_permissions").select("role_id,permission_id"),
          "ROLE_PERMISSIONS_UNAVAILABLE", "Role permission mappings are temporarily unavailable."
        ) : []
      ]);
      const profileById = new Map(profiles.map(row => [row.id, row]));
      const roleById = new Map(roles.map(row => [row.id, row]));
      const permissionById = new Map(permissions.map(row => [row.id, row]));
      const permissionMap = new Map();
      for (const rp of rolePermissions) {
        const p = permissionById.get(rp.permission_id);
        if (p) {
          if (!permissionMap.has(rp.role_id)) permissionMap.set(rp.role_id, []);
          permissionMap.get(rp.role_id).push({ key: p.permission_key, description: p.description || "" });
        }
      }
      const assignmentsByUser = new Map();
      for (const row of assignments) {
        if (!assignmentsByUser.has(row.user_id)) assignmentsByUser.set(row.user_id, []);
        const role = roleById.get(row.role_id);
        assignmentsByUser.get(row.user_id).push({
          roleId: row.role_id, roleName: canViewRoles ? (role?.name || "Role unavailable") : null,
          assignedAt: row.assigned_at || null, assignedBy: row.assigned_by || null,
          permissions: canViewPermissions ? (permissionMap.get(row.role_id) || []) : []
        });
      }
      const staff = authUsers.map(user => {
        const profile = profileById.get(user.id) || null;
        const userRoles = assignmentsByUser.get(user.id) || [];
        const roleNames = userRoles.map(item => String(item.roleName || "").trim().toLowerCase()).filter(Boolean);
        const hasStaffRole = roleNames.some(name => name !== "member");
        const hasMemberRole = roleNames.includes("member");
        let accountType = "Role details restricted";
        if (canViewRoles) {
          if (hasStaffRole && hasMemberRole) accountType = "Staff and member";
          else if (hasStaffRole) accountType = "Staff";
          else if (hasMemberRole) accountType = "Member";
          else if (!user.emailConfirmed) accountType = "Invited / unconfirmed";
          else accountType = "Unassigned account";
        } else if (!userRoles.length && !user.emailConfirmed) {
          accountType = "Invited / unconfirmed";
        }
        return {
          userId: user.id, email: user.email, fullName: profile?.full_name || user.email || "Profile not found",
          phone: profile?.phone || null, profileAvailable: Boolean(profile),
          createdAt: user.createdAt, lastSignInAt: user.lastSignInAt,
          emailConfirmed: user.emailConfirmed, active: !user.bannedUntil || new Date(user.bannedUntil) <= new Date(),
          bannedUntil: user.bannedUntil, roles: userRoles, accountType,
          isStaffAccount: canViewRoles ? hasStaffRole : null
        };
      });
      res.set("Cache-Control", "no-store").json({
        staff, roles: canViewRoles ? roles : [], permissions: canViewPermissions ? permissions : [],
        access: {
          staffManage: true, rolesView: canViewRoles, permissionsView: canViewPermissions,
          rolesManage: await hasPermission(client, "roles.manage"),
          auditView: await hasPermission(client, "audit.view")
        }
      });
    } catch (error) { next(error); }
  };
}
function createStaffInvitationHandler({ supabaseRuntime, appOrigin, pool }) {
  if (!supabaseRuntime || typeof supabaseRuntime.inviteUserByEmail !== "function") throw new Error("Supabase invitation service is unavailable.");
  if (typeof appOrigin !== "string" || !/^https?:\/\//.test(appOrigin)) throw new Error("A valid application origin is required.");
  return async function inviteStaff(req, res, next) {
    try {
      const client = requireClient(req); await requireStaffManager(client);
      const email = normalizeInvitationEmail(req.body?.email);
      const result = await supabaseRuntime.inviteUserByEmail(email, `${appOrigin.replace(/\/$/, "")}/`);
      let auditRecorded = false;
      let auditWarning = null;
      if (pool) {
        try {
          await pool.query(
            `INSERT INTO public.audit_logs
              (actor_user_id, action, entity_type, entity_id, old_values, new_values, ip_address)
             VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
            [req.user.id, "staff.invited", "auth_user", result.id, null,
              JSON.stringify({ email: result.email, roleAssigned: false }), req.ip || null]
          );
          auditRecorded = true;
        } catch {
          // Auth invitation is already sent; never report it as if it failed.
          auditWarning = "The invitation was sent, but its audit record could not be saved. Notify an administrator and review the audit log.";
        }
      }
      res.status(201).set("Cache-Control", "no-store").json({
        invited: true, user: result, roleAssigned: false, auditRecorded, auditWarning,
        message: auditWarning || "Invitation sent. A role has not been assigned."
      });
    } catch (error) { next(error); }
  };
}
function createStaffRoleAssignmentHandler({ pool, supabaseRuntime }) {
  if (!pool?.connect) throw new Error("Database pool is required for staff role changes.");
  return async function assignStaffRole(req, res, next) {
    try {
      const client = requireClient(req); await requireRoleManager(client);
      const userId = req.params.userId; const roleId = req.body?.roleId;
      if (!validUuid(userId) || !validUuid(roleId)) throw fail(400, "INVALID_STAFF_ROLE", "A valid staff account and role are required.");
      if (typeof supabaseRuntime?.getAuthUserById !== "function") throw fail(503, "AUTH_USER_LOOKUP_UNAVAILABLE", "Staff account verification is unavailable.");
      const target = await supabaseRuntime.getAuthUserById(userId);
      if (!target?.id || target.id !== userId) {
        throw fail(404, "STAFF_ACCOUNT_NOT_FOUND", "The selected authentication account was not found.");
      }
      const roleResult = await pool.query("SELECT id,name FROM public.roles WHERE id=$1", [roleId]);
      if (!roleResult.rows[0]) throw fail(404, "ROLE_NOT_FOUND", "The selected role does not exist.");
      const role = roleResult.rows[0];
      if (String(role.name || "").trim().toLowerCase() === "member") {
        throw fail(400, "MEMBER_ROLE_NOT_STAFF_ROLE", "The member role cannot be assigned through staff administration.");
      }
      const result = await pool.connect();
      let inserted = null;
      try {
        await result.query("BEGIN");
        const write = await result.query(
          `INSERT INTO public.user_roles (user_id,role_id,assigned_by)
           VALUES ($1,$2,$3) ON CONFLICT (user_id,role_id) DO NOTHING
           RETURNING user_id,role_id,assigned_at,assigned_by`,
          [userId, roleId, req.user.id]
        );
        inserted = write.rows[0] || null;
        if (inserted) await auditInsert(result, {
          actorId: req.user.id, action: "staff.role.assigned", entityType: "user_role",
          entityId: userId, oldValues: null,
          newValues: { userId, roleId, roleName: role.name, email: target.email }, ipAddress: req.ip
        });
        await result.query("COMMIT");
      } catch (error) {
        await result.query("ROLLBACK"); throw error;
      } finally { result.release(); }
      res.set("Cache-Control", "no-store").json({ assigned: Boolean(inserted), message: inserted ? "Role assigned." : "This account already has that role." });
    } catch (error) { next(error); }
  };
}
function createStaffRoleRevocationHandler({ pool, supabaseRuntime }) {
  if (!pool?.connect) throw new Error("Database pool is required for staff role changes.");
  return async function revokeStaffRole(req, res, next) {
    try {
      const client = requireClient(req); await requireRoleManager(client);
      const userId = req.params.userId; const roleId = req.params.roleId;
      if (!validUuid(userId) || !validUuid(roleId)) throw fail(400, "INVALID_STAFF_ROLE", "A valid staff account and role are required.");
      const roleResult = await pool.query("SELECT id,name FROM public.roles WHERE id=$1", [roleId]);
      const role = roleResult.rows[0];
      if (!role) throw fail(404, "ROLE_NOT_FOUND", "The selected role does not exist.");
      if (String(role.name || "").trim().toLowerCase() === "member") {
        throw fail(400, "MEMBER_ROLE_NOT_STAFF_ROLE", "The member role cannot be changed through staff administration.");
      }
      if (role.name === "Super Administrator") throw fail(403, "SUPER_ADMIN_PROTECTED", "The Super Administrator role cannot be revoked through ordinary staff administration.");
      const result = await pool.connect();
      let removed = null;
      try {
        await result.query("BEGIN");
        const deletion = await result.query(
          "DELETE FROM public.user_roles WHERE user_id=$1 AND role_id=$2 RETURNING user_id,role_id,assigned_by,assigned_at",
          [userId, roleId]
        );
        removed = deletion.rows[0] || null;
        if (removed) await auditInsert(result, {
          actorId: req.user.id, action: "staff.role.revoked", entityType: "user_role",
          entityId: userId, oldValues: { userId, roleId, roleName: role.name },
          newValues: null, ipAddress: req.ip
        });
        await result.query("COMMIT");
      } catch (error) {
        await result.query("ROLLBACK"); throw error;
      } finally { result.release(); }
      res.set("Cache-Control", "no-store").json({ revoked: Boolean(removed), message: removed ? "Role revoked." : "No matching role assignment existed." });
    } catch (error) { next(error); }
  };
}
function createStaffAccountStatusHandler({ pool, supabaseRuntime }) {
  if (!pool?.connect) throw new Error("Database pool is required for staff account controls.");
  return async function setStaffAccountStatus(req, res, next) {
    let previousActive = null; let targetId = null;
    try {
      const client = requireClient(req); await requireStaffManager(client);
      targetId = req.params.userId;
      const active = req.body?.active;
      if (!validUuid(targetId) || typeof active !== "boolean") throw fail(400, "INVALID_ACCOUNT_STATUS", "A valid account and active status are required.");
      if (targetId === req.user.id) throw fail(403, "SELF_SUSPENSION_BLOCKED", "You cannot suspend or reactivate your own account here.");
      if (typeof supabaseRuntime?.getAuthUserById !== "function" ||
          typeof supabaseRuntime?.updateAuthUserStatus !== "function") {
        throw fail(503, "AUTH_STATUS_UNAVAILABLE", "Staff account status controls are unavailable.");
      }
      const target = await supabaseRuntime.getAuthUserById(targetId);
      previousActive = !target.bannedUntil || new Date(target.bannedUntil) <= new Date();
      const roleCheck = await pool.query(
        `SELECT r.name FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=$1`,
        [targetId]
      );
      const targetRoles = roleCheck.rows || [];
      const staffRoles = targetRoles.filter(row => String(row.name || "").trim().toLowerCase() !== "member");
      if (!staffRoles.length) {
        throw fail(403, "STAFF_ACCOUNT_REQUIRED", "Only accounts with an assigned staff role can be suspended or reactivated here.");
      }
      if (!active && staffRoles.some(row => row.name === "Super Administrator")) {
        throw fail(403, "SUPER_ADMIN_PROTECTED", "A Super Administrator account cannot be suspended through ordinary staff administration.");
      }
      if (previousActive === active) {
        res.set("Cache-Control", "no-store").json({ changed: false, active, message: "The account already has that status." });
        return;
      }
      await supabaseRuntime.updateAuthUserStatus(targetId, active);
      try {
        await pool.query(
          `INSERT INTO public.audit_logs
            (actor_user_id, action, entity_type, entity_id, old_values, new_values, ip_address)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
          [req.user.id, active ? "staff.account.reactivated" : "staff.account.suspended",
            "auth_user", targetId, JSON.stringify({ active: previousActive }),
            JSON.stringify({ active }), req.ip || null]
        );
      } catch (auditError) {
        let restored = false;
        try {
          await supabaseRuntime.updateAuthUserStatus(targetId, previousActive);
          restored = true;
        } catch {
          // Report uncertainty explicitly; do not claim that rollback succeeded.
        }
        if (restored) {
          throw fail(503, "STAFF_AUDIT_FAILED_RESTORED", "The audit record failed. The previous account status was restored.");
        }
        throw fail(503, "STAFF_AUDIT_FAILED_STATUS_UNCERTAIN", "The audit record failed and the previous account status could not be confirmed. Check this account's status immediately.");
      }
      res.set("Cache-Control", "no-store").json({ changed: true, active, message: active ? "Account reactivated." : "Account suspended." });
    } catch (error) { next(error); }
  };
}
function createStaffAuditHandler() {
  return async function staffAudit(req, res, next) {
    try {
      const client = requireClient(req);
      if (!(await hasPermission(client, "audit.view"))) throw fail(403, "AUDIT_ACCESS_DENIED", "You are not authorized to view audit history.");
      const rows = await queryRows(
        client.from("audit_logs")
          .select("actor_user_id,action,entity_type,entity_id,old_values,new_values,ip_address,created_at")
          .order("created_at", { ascending: false }).limit(100),
        "AUDIT_HISTORY_UNAVAILABLE", "Audit history is temporarily unavailable."
      );
      res.set("Cache-Control", "no-store").json({ entries: rows });
    } catch (error) { next(error); }
  };
}

module.exports = {
  createStaffDirectoryHandler,
  createStaffInvitationHandler,
  createStaffRoleAssignmentHandler,
  createStaffRoleRevocationHandler,
  createStaffAccountStatusHandler,
  createStaffAuditHandler,
  normalizeInvitationEmail,
  hasPermission,
  validUuid
};
