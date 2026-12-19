(function () {
  "use strict";
  let mounted = false;
  let portalData = null;
  let directoryData = null;
  const byId = id => document.getElementById(id);
  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
      "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
    })[c]);
  }
  async function requestJson(url, options = {}) {
    const response = await fetch(url, {
      credentials: "same-origin", ...options,
      headers: { "Content-Type":"application/json", ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "The request could not be completed.");
    return data;
  }
  async function csrfToken() {
    const data = await requestJson("/api/auth/csrf");
    const token = data.token || data.csrfToken;
    if (!token) throw new Error("Could not obtain a security token. Sign in again.");
    return token;
  }
  async function mutate(url, body, method = "POST") {
    return requestJson(url, {
      method, headers: { "X-CSRF-Token": await csrfToken() }, body: JSON.stringify(body)
    });
  }
  function status(message, error = false) {
    const node = byId("samcos-staff-status");
    if (node) { node.textContent = message; node.className = error ? "samcos-staff-status error" : "samcos-staff-status"; }
  }
  function staffTable(data) {
    const rows = (data.staff || []).map(person => {
      const roleNames = (person.roles || []).map(role => esc(role.roleName || "Role restricted")).join(", ") || "No role assigned";
      const options = (data.roles || []).filter(role => String(role.name || "").toLowerCase() !== "member")
        .map(role => `<option value="${esc(role.id)}">${esc(role.name)}</option>`).join("");
      const roleControls = data.access.rolesManage ? `
        <div class="samcos-staff-actions">
          <select aria-label="Role for ${esc(person.email)}" data-role-select="${esc(person.userId)}"><option value="">Select role</option>${options}</select>
          <button type="button" data-assign="${esc(person.userId)}">Assign</button>
          ${(person.roles || []).filter(r => !["Super Administrator", "Member"].includes(r.roleName)).map(r =>
            `<button type="button" data-revoke-user="${esc(person.userId)}" data-revoke-role="${esc(r.roleId)}">Revoke ${esc(r.roleName || "role")}</button>`
          ).join("")}
        </div>` : "";
      const isSuperAdmin = person.roles?.some(r => r.roleName === "Super Administrator");
      const isStaff = person.isStaffAccount === true;
      const statusControl = isSuperAdmin ? "Protected Super Administrator" : !isStaff ? "Assign a staff role before account controls" :
        `<button type="button" data-status-user="${esc(person.userId)}" data-active="${person.active ? "false" : "true"}">${person.active ? "Suspend" : "Reactivate"}</button>`;
      const deletionControl = data.access.staffManage && !isSuperAdmin
        ? `<button type="button" data-permanent-delete="${esc(person.userId)}">Permanently delete</button>` : "";
      return `<tr>
        <td>${esc(person.fullName)}<br><small>${esc(person.email || "No email")}</small></td>
        <td>${esc(person.phone || "—")}</td><td>${esc(person.accountType || "Account")}<br><small>${roleNames}</small></td>
        <td>${person.active ? "Active" : "Suspended"}${person.emailConfirmed ? "" : " · Email unconfirmed"}</td>
        <td>${roleControls}${data.access.staffManage ? statusControl : ""}${deletionControl}</td>
      </tr>`;
    }).join("");
    return `<div class="samcos-staff-table-wrap"><table>
      <thead><tr><th>Account</th><th>Phone</th><th>Account classification / roles</th><th>Auth status</th><th>Controls</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5">No Auth users were returned.</td></tr>'}</tbody>
    </table></div>`;
  }
  function render(data) {
    directoryData = data;
    const roleRows = (data.roles || []).map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.description || "—")}</td></tr>`).join("");
    const permissionRows = (data.permissions || []).map(p => `<tr><td>${esc(p.permission_key)}</td><td>${esc(p.description || "—")}</td></tr>`).join("");
    const target = byId("samcos-staff-directory");
    if (!target) return;
    target.innerHTML = `
      <section class="samcos-staff-card"><h3>Staff and Auth account directory</h3>
        <p>Separates staff, members, dual-access accounts, invited or unassigned accounts when role visibility is permitted. Invitation alone never grants access.</p>${staffTable(data)}</section>
      ${data.access.rolesView ? `<section class="samcos-staff-card"><h3>Complete role catalogue</h3><div class="samcos-staff-table-wrap"><table><thead><tr><th>Role</th><th>Description</th></tr></thead><tbody>${roleRows || '<tr><td colspan="2">No roles.</td></tr>'}</tbody></table></div></section>` : ""}
      ${data.access.permissionsView ? `<section class="samcos-staff-card"><h3>Complete permission catalogue</h3><p>Catalogue visibility does not grant permissions.</p><div class="samcos-staff-table-wrap"><table><thead><tr><th>Permission</th><th>Description</th></tr></thead><tbody>${permissionRows || '<tr><td colspan="2">No permissions.</td></tr>'}</tbody></table></div></section>` : ""}
      ${data.access.auditView ? `<section class="samcos-staff-card"><h3>Audit history</h3><button type="button" id="samcos-staff-audit-refresh">Load latest 100 entries</button><div id="samcos-staff-audit"></div></section>` : ""}
    `;
    bindControls();
  }
  async function loadDirectory() {
    const data = await requestJson("/api/admin/staff");
    render(data);
  }
  async function loadAudit() {
    const result = await requestJson("/api/admin/staff/audit");
    const host = byId("samcos-staff-audit");
    if (!host) return;
    const rows = (result.entries || []).map(row => `<tr>
      <td>${esc(row.created_at || "")}</td><td>${esc(row.actor_user_id || "")}</td>
      <td>${esc(row.action || "")}</td><td>${esc(row.entity_type || "")}</td>
      <td>${esc(row.entity_id || "")}</td><td><pre>${esc(JSON.stringify({old:row.old_values,new:row.new_values}, null, 2))}</pre></td>
    </tr>`).join("");
    host.innerHTML = `<div class="samcos-staff-table-wrap"><table><thead><tr><th>Date</th><th>Actor</th><th>Action</th><th>Entity</th><th>ID</th><th>Change</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No audit entries.</td></tr>'}</tbody></table></div>`;
  }
  function bindControls() {
    byId("samcos-staff-audit-refresh")?.addEventListener("click", async () => {
      try { await loadAudit(); status("Audit history loaded."); } catch (e) { status(e.message, true); }
    });
    document.querySelectorAll("[data-assign]").forEach(button => button.addEventListener("click", async () => {
      const userId = button.dataset.assign;
      const roleId = document.querySelector(`[data-role-select="${CSS.escape(userId)}"]`)?.value;
      if (!roleId) return status("Select a role first.", true);
      button.disabled = true;
      try { const r = await mutate(`/api/admin/staff/${encodeURIComponent(userId)}/roles`, {roleId}); status(r.message); await loadDirectory(); }
      catch (e) { status(e.message, true); } finally { button.disabled = false; }
    }));
    document.querySelectorAll("[data-revoke-user]").forEach(button => button.addEventListener("click", async () => {
      if (!window.confirm("Revoke this role from the account?")) return;
      button.disabled = true;
      try {
        const r = await mutate(`/api/admin/staff/${encodeURIComponent(button.dataset.revokeUser)}/roles/${encodeURIComponent(button.dataset.revokeRole)}`, {}, "DELETE");
        status(r.message); await loadDirectory();
      } catch (e) { status(e.message, true); } finally { button.disabled = false; }
    }));
    document.querySelectorAll("[data-permanent-delete]").forEach(button => button.addEventListener("click", async () => {
      const reason = window.prompt("Reason for permanent account deletion (5–500 characters):");
      if (reason === null) return;
      if (reason.trim().length < 5 || reason.trim().length > 500) return status("Enter a reason between 5 and 500 characters.", true);
      if (window.prompt("Type DELETE to permanently remove this account:") !== "DELETE") return status("Deletion cancelled.");
      button.disabled = true;
      try {
        const result = await mutate(`/api/admin/accounts/${encodeURIComponent(button.dataset.permanentDelete)}/permanent-deletion`,
          { reason: reason.trim(), confirmation: "DELETE" });
        status(result.message || "Account deletion completed.");
        await loadDirectory();
      } catch (error) { status(error.message, true); }
      finally { button.disabled = false; }
    }));
    document.querySelectorAll("[data-status-user]").forEach(button => button.addEventListener("click", async () => {
      const active = button.dataset.active === "true";
      const verb = active ? "reactivate" : "suspend";
      if (!window.confirm(`Are you sure you want to ${verb} this Auth account?`)) return;
      button.disabled = true;
      try {
        const r = await mutate(`/api/admin/staff/${encodeURIComponent(button.dataset.statusUser)}/status`, {active});
        status(r.message); await loadDirectory();
      } catch (e) { status(e.message, true); } finally { button.disabled = false; }
    }));
  }
  async function sendInvitation(event) {
    event.preventDefault();
    const email = byId("samcos-staff-email")?.value?.trim();
    if (!email) return status("Enter an email address.", true);
    const button = byId("samcos-staff-invite-button"); if (button) button.disabled = true;
    try {
      const result = await mutate("/api/admin/staff/invitations", {email});
      status(result.message || "Invitation sent; no role was assigned.", Boolean(result.auditWarning));
      byId("samcos-staff-email").value = "";
      await loadDirectory();
    } catch (e) { status(e.message, true); } finally { if (button) button.disabled = false; }
  }
  function findHost() { return document.querySelector(".portal-content") || document.querySelector(".portal-main") || document.querySelector("main"); }
  async function mount() {
    const host = findHost();
    if (!host || !portalData?.access?.staff || mounted || byId("app")?.dataset.serverSectionView !== "staff") return;
    mounted = true;
    const panel = document.createElement("section");
    panel.id = "samcos-staff-admin-panel";
    panel.innerHTML = `
      <div class="samcos-staff-admin-heading"><div><h2>Staff and system administration</h2>
      <p>Manage staff identities, role assignments, account status and audit history. Super Administrator retains technical and cooperative business access.</p></div>
      <button type="button" id="samcos-staff-refresh">Refresh</button></div>
      <section class="samcos-staff-card"><h3>Invite a staff member</h3>
      <p>Invitation creates an Auth account only. Assign a SAMCOS role separately after the account appears in the directory.</p>
      <form id="samcos-staff-invite-form"><label for="samcos-staff-email">Email address</label>
      <div class="samcos-staff-invite-row"><input id="samcos-staff-email" type="email" required maxlength="254" autocomplete="email">
      <button id="samcos-staff-invite-button" type="submit">Send invitation</button></div></form>
      <p id="samcos-staff-status" class="samcos-staff-status" role="status" aria-live="polite"></p></section>
      <div id="samcos-staff-directory"><p>Loading staff directory…</p></div>`;
    host.appendChild(panel);
    byId("samcos-staff-invite-form").addEventListener("submit", sendInvitation);
    byId("samcos-staff-refresh").addEventListener("click", async () => {
      try { await loadDirectory(); status("Staff information refreshed."); } catch (e) { status(e.message, true); }
    });
    try { await loadDirectory(); } catch (e) { status(e.message, true); }
  }
  async function refreshPortalData() {
    try { portalData = await requestJson("/api/me/portal"); if (portalData?.access?.staff) await mount(); }
    catch { /* The portal handles session errors. */ }
  }
  function install() {
    if (!window.SAMCOSServerPortal || typeof window.SAMCOSServerPortal.load !== "function" || window.SAMCOSServerPortal.__staffAdminWrapped) return false;
    const originalLoad = window.SAMCOSServerPortal.load;
    window.SAMCOSServerPortal.load = async function () {
      mounted = false; byId("samcos-staff-admin-panel")?.remove();
      const result = await originalLoad.apply(this, arguments); await refreshPortalData(); return result;
    };
    window.SAMCOSServerPortal.__staffAdminWrapped = true; return true;
  }
  document.addEventListener("samcos:portal-rendered", () => {
    mounted = false; byId("samcos-staff-admin-panel")?.remove();
    if (byId("app")?.dataset.serverSectionView === "staff") refreshPortalData();
  });
  if (!install()) {
    document.addEventListener("DOMContentLoaded", install);
    let attempts = 0;
    const retry = window.setInterval(() => { attempts += 1; if (install() || attempts >= 30) window.clearInterval(retry); }, 100);
  }
})();
