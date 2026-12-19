(function () {
  "use strict";

  const app = document.getElementById("app");
  let portal = null;
  let section = "overview";
  let selectedExperience = "technical";
  let membershipApplications = [];
  let membershipLoading = false;
  let membershipError = "";
  let busy = false;

  const escapeHtml = value => window.SAMCOSAuth.escapeHtml(value);
  const memberAccess = () => Boolean(portal?.access?.member && portal?.member);
  const staffAccess = () => Boolean(portal?.access?.staff);
  const dualAccess = () => memberAccess() && staffAccess();
  const memberView = () => memberAccess() && (!staffAccess() || selectedExperience === "member");
  const permissions = () => portal?.staff?.permissions || [];
  const canReviewMembers = () => permissions().includes("members.review");
  const canDeleteMembers = () => permissions().includes("members.manage");
  // The directory endpoint requires staff.manage; catalogue-only permissions do not grant it.
  const canManageStaff = () => permissions().includes("staff.manage");

  function money(value, currency = "NGN") {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "Not available";
    try {
      return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: currency || "NGN",
        maximumFractionDigits: 2
      }).format(amount);
    } catch {
      return `${currency || "NGN"} ${amount.toLocaleString("en-NG")}`;
    }
  }

  function date(value) {
    if (!value) return "—";
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleDateString("en-NG");
  }

  function table(headers, rows, empty) {
    if (!rows.length) return `<p class="empty-state">${escapeHtml(empty)}</p>`;
    return `<div class="table-wrap"><table class="table">
      <thead><tr>${headers.map(item => `<th>${escapeHtml(item)}</th>`).join("")}</tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table></div>`;
  }

  function navItems() {
    if (memberView()) {
      return [
        ["overview", "Overview"],
        ["membership", "My membership"],
        ["accounts", "Accounts"],
        ["transactions", "Transactions"]
      ];
    }

    const items = [["overview", "Overview"]];
    if (canReviewMembers()) items.push(["members", "Membership applications"]);
    if (canManageStaff()) items.push(["staff", "Staff administration"]);
    items.push(["technical", "Technical access"]);
    return items;
  }

  function navigation() {
    const items = navItems();
    return `
      <nav class="sidebar-nav" aria-label="Portal sections">
        ${items.map(([key, label]) => `
          <button class="side-link ${section === key ? "active" : ""}"
            data-server-section="${key}" type="button">
            <span class="side-icon" aria-hidden="true">${key === "overview" ? "⌂" : "•"}</span>
            <span>${label}</span>
          </button>`).join("")}
      </nav>
      <nav class="portal-mobile-nav" aria-label="Portal sections">
        ${items.map(([key, label]) => `
          <button class="portal-mobile-link ${section === key ? "active" : ""}"
            data-server-section="${key}" type="button">${label}</button>`).join("")}
      </nav>`;
  }

  function experienceNavigation() {
    if (!dualAccess()) return "";
    return `<div class="portal-experience-nav" aria-label="Portal experience">
      <button class="portal-experience-link ${selectedExperience === "technical" ? "active" : ""}"
        data-server-experience="technical" type="button">Staff access</button>
      <button class="portal-experience-link ${selectedExperience === "member" ? "active" : ""}"
        data-server-experience="member" type="button">Member access</button>
    </div>`;
  }

  function memberProfile() {
    const member = portal.member;
    const profile = portal.profile || {};
    return `<div class="panel">
      <h3>Membership profile</h3>
      <dl class="detail-list">
        <div><dt>Full name</dt><dd>${escapeHtml(member.fullName || profile.full_name || "—")}</dd></div>
        <div><dt>Membership number</dt><dd>${escapeHtml(member.membershipNumber || "—")}</dd></div>
        <div><dt>Membership type</dt><dd>${escapeHtml(member.membershipType || "—")}</dd></div>
        <div><dt>Status</dt><dd>${escapeHtml(member.status || "—")}</dd></div>
        <div><dt>Admission date</dt><dd>${escapeHtml(date(member.admissionDate))}</dd></div>
        <div><dt>Email</dt><dd>${escapeHtml(portal.user?.email || "—")}</dd></div>
        <div><dt>Phone</dt><dd>${escapeHtml(member.phone || profile.phone || "—")}</dd></div>
      </dl>
    </div>`;
  }

  function accountRows() {
    return (portal.member.accounts || []).map(account => `
      <tr>
        <td>${escapeHtml(account.reference || "—")}</td>
        <td>${escapeHtml(account.type || "—")}</td>
        <td>${escapeHtml(account.status || "—")}</td>
        <td>${money(account.balance, account.currency)}</td>
      </tr>`);
  }

  function transactionRows() {
    return (portal.member.transactions || []).map(item => {
      const credit = String(item.type || "").toLowerCase() === "credit";
      return `<tr>
        <td>${escapeHtml(date(item.postedAt))}</td>
        <td>${escapeHtml(item.description || "—")}<br><small>${escapeHtml(item.externalReference || item.reference || "—")}</small></td>
        <td>${escapeHtml(item.type || "—")}</td>
        <td><span class="status ${credit ? "success" : "danger"}">${credit ? "Credit" : "Debit"}</span></td>
        <td>${money(item.amount, item.currency)}</td>
        <td>${escapeHtml(item.status || "—")}</td>
      </tr>`;
    });
  }

  function memberContent() {
    const member = portal.member;
    const accounts = member.accounts || [];
    const transactions = member.transactions || [];

    if (section === "overview") {
      return `<div class="stats-grid">
        <div class="stat-card"><span>Membership number</span><strong>${escapeHtml(member.membershipNumber || "—")}</strong><small>Registered member</small></div>
        <div class="stat-card"><span>Membership status</span><strong>${escapeHtml(member.status || "—")}</strong><small>Current record</small></div>
        <div class="stat-card"><span>Accounts</span><strong>${accounts.length}</strong><small>Linked accounts</small></div>
        <div class="stat-card"><span>Posted transactions</span><strong>${transactions.length}</strong><small>Account activity</small></div>
      </div>
      <div class="portal-grid">
        <div class="panel">
          <div class="panel-header"><h3>Account balances</h3></div>
          ${table(["Account reference", "Account type", "Status", "Current balance"], accountRows(), "No linked accounts are available.")}
        </div>
        <div class="panel">
          <div class="panel-header"><h3>Membership summary</h3></div>
          <p><strong>${escapeHtml(member.membershipType || "Member")}</strong></p>
          <p class="form-note">Your account information is loaded from your authenticated SAMCOS membership.</p>
        </div>
      </div>
      <div class="panel section-panel">
        <div class="panel-header"><h3>Recent posted transactions</h3></div>
        ${table(["Date", "Description / reference", "Type", "Direction", "Amount", "Status"], transactionRows().slice(0, 5), "No posted transactions are available.")}
      </div>`;
    }

    if (section === "membership") return memberProfile();

    if (section === "accounts") {
      return `<div class="panel"><h3>My accounts</h3>
        ${table(["Account reference", "Account type", "Status", "Current balance"], accountRows(), "No linked accounts are available.")}
      </div>`;
    }

    if (section === "transactions") {
      return `<div class="panel"><h3>Account activity</h3>
        <p class="form-note">This list contains posted transactions returned for your linked accounts.</p>
        ${table(["Date", "Description / reference", "Type", "Direction", "Amount", "Status"], transactionRows(), "No posted transactions are available.")}
      </div>`;
    }

    return `<div class="panel"><h3>Section unavailable</h3></div>`;
  }

  function staffOverview() {
    const items = [];
    if (canReviewMembers()) {
      items.push(`<button type="button" data-server-section="members">
        <span>Membership applications awaiting review</span>
        <strong>${membershipApplications.filter(item =>
          !["approved", "rejected"].includes(String(item.status).toLowerCase())
        ).length}</strong>
      </button>`);
    }

    return `<div class="stats-grid">
      <div class="stat-card"><span>Staff access</span><strong>Verified</strong><small>Authenticated staff session</small></div>
      <div class="stat-card"><span>Permissions</span><strong>${permissions().length}</strong><small>Verified permissions</small></div>
      ${canReviewMembers() ? `<div class="stat-card"><span>Applications loaded</span><strong>${membershipApplications.length}</strong><small>Live membership queue</small></div>` : ""}
    </div>
    <div class="portal-grid">
      <div class="panel">
        <h3>Administration workspace</h3>
        <p>Your available sections are determined by your verified SAMCOS permissions.</p>
        ${items.length ? `<div class="work-queue">${items.join("")}</div>` : `<p class="empty-state">No additional business workspace is assigned to this account.</p>`}
      </div>
      <div class="panel">
        <h3>Security</h3>
        <p>Staff access requires a valid authenticated session and the permissions assigned to your SAMCOS account. Multi-factor authentication is optional.</p>
        <p class="form-note">Business actions are only shown when a corresponding protected backend service is available.</p>
      </div>
    </div>`;
  }

  function membershipQueue() {
    if (membershipLoading) return `<div class="panel"><p>Loading membership applications…</p></div>`;
    if (membershipError) return `<div class="panel"><p class="action-error">${escapeHtml(membershipError)}</p><button class="btn btn-outline" data-server-action="refresh-members">Try again</button></div>`;

    if (!membershipApplications.length) {
      return `<div class="panel"><h3>Membership applications</h3><p class="empty-state">There are no applications in the review queue.</p><button class="btn btn-outline" data-server-action="refresh-members">Refresh queue</button></div>`;
    }

    return `<div class="panel">
      <div class="panel-header">
        <h3>Membership applications</h3>
        <button class="btn btn-outline btn-small" data-server-action="refresh-members">Refresh</button>
      </div>
      <p class="form-note">Application decisions are recorded by the protected SAMCOS membership service. Approval requires verified phone contact and the required authorisation.</p>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Reference / date</th><th>Applicant</th><th>Contact</th><th>Verification</th><th>Status</th><th>Review / account</th></tr></thead>
          <tbody>${membershipApplications.map(item => {
            const status = String(item.status || "pending");
            const final = ["approved", "rejected"].includes(status.toLowerCase());
            const verified = Boolean(item.phone_verified_at);
            return `<tr>
              <td><strong>${escapeHtml(item.application_reference || "—")}</strong><br><small>${escapeHtml(date(item.created_at))}</small></td>
              <td>${escapeHtml(item.full_name || "—")}<br><small>${escapeHtml(item.occupation || "—")}</small></td>
              <td>${escapeHtml(item.email || "—")}<br><small>${escapeHtml(item.phone || "—")}</small></td>
              <td><span class="status ${verified ? "success" : "danger"}">${verified ? "Phone verified" : "Not verified"}</span>${verified && item.phone_verified_at ? `<br><small>Verified ${escapeHtml(date(item.phone_verified_at))}</small>` : ""}${verified && item.phone_verified_by ? `<br><small>Verifier ID: ${escapeHtml(item.phone_verified_by)}</small>` : ""}</td>
              <td><span class="status">${escapeHtml(status.replace(/_/g, " "))}</span></td>
              <td>
                ${final ? `<strong>${escapeHtml(status)}</strong>` : `
                  <details>
                    <summary class="text-button">Review application</summary>
                    <div class="membership-review-details">
                      <p><strong>Address:</strong> ${escapeHtml(item.residential_address || "—")}</p>
                      <p><strong>Date of birth:</strong> ${escapeHtml(date(item.date_of_birth))}</p>
                      <p><strong>Gender:</strong> ${escapeHtml(item.gender || "—")}</p>
                      <p><strong>Next of kin:</strong> ${escapeHtml(item.next_of_kin || "—")}</p>
                      <p><strong>ID type:</strong> ${escapeHtml(item.identification_type || "—")}</p>
                      <p><strong>Declaration:</strong> ${escapeHtml(date(item.membership_declaration_accepted_at))}</p>
                      <p><strong>Previous review note:</strong> ${escapeHtml(item.review_notes || "None")}</p>
                      <label for="membership-note-${escapeHtml(item.id)}">Review note</label>
                      <textarea id="membership-note-${escapeHtml(item.id)}" rows="2" maxlength="1000" placeholder="Required for information request or rejection"></textarea>
                      <div class="membership-review-actions">
                        ${!verified ? `<button class="btn btn-outline btn-small" data-membership-decision="phone_verified" data-id="${escapeHtml(item.id)}">Mark phone verified</button>` : ""}
                        <button class="btn btn-outline btn-small" data-membership-decision="under_review" data-id="${escapeHtml(item.id)}">Mark under review</button>
                        <button class="btn btn-outline btn-small" data-membership-decision="information_requested" data-id="${escapeHtml(item.id)}">Request information</button>
                        <button class="btn btn-outline btn-small" data-membership-decision="rejected" data-id="${escapeHtml(item.id)}">Reject</button>
                        <button class="btn btn-primary btn-small" data-membership-decision="approved" data-id="${escapeHtml(item.id)}" ${verified ? "" : "disabled"} title="${verified ? "Approve application" : "Phone verification is required before approval"}">Approve</button>
                      </div>
                    </div>
                  </details>`}
                ${canDeleteMembers() && item.user_id ? `<div class="membership-review-actions"><button class="btn btn-danger btn-small" data-delete-account="${escapeHtml(item.user_id)}" data-account-kind="membership">Permanently delete account</button></div>` : ""}
              </td>
            </tr>`;
          }).join("")}</tbody>
        </table>
      </div>
    </div>`;
  }

  function technicalContent() {
    return `<div class="panel">
      <h3>Verified staff permissions</h3>
      <p>These permissions were returned by the authenticated SAMCOS portal service.</p>
      ${permissions().length
        ? `<ul>${permissions().map(permission => `<li>${escapeHtml(permission)}</li>`).join("")}</ul>`
        : `<p class="empty-state">No staff permissions were returned.</p>`}
    </div>`;
  }

  function staffContent() {
    return `<div class="panel">
      <h3>Staff administration</h3>
      <p>The staff directory and invitation workspace is available below.</p>
      <p class="form-note">Inviting a staff member creates an authentication account only. It does not assign a role or grant permissions.</p>
      <div id="samcos-staff-admin-host"></div>
    </div>`;
  }

  function render() {
    if (!portal) return;

    const isMember = memberView();
    const name = portal.profile?.full_name || portal.member?.fullName || portal.user?.email || "SAMCOS user";
    const title = isMember ? "Member dashboard" : "Staff portal";
    const currentSection = navItems().find(([key]) => key === section)?.[1] || "Overview";

    let content;
    if (isMember) content = memberContent();
    else if (section === "overview") content = staffOverview();
    else if (section === "members" && canReviewMembers()) content = membershipQueue();
    else if (section === "staff" && canManageStaff()) content = staffContent();
    else if (section === "technical") content = technicalContent();
    else content = `<div class="panel"><h3>Access unavailable</h3><p>Your account does not have permission to view this section.</p></div>`;

    if (app.dataset) app.dataset.serverSectionView = section;
    app.innerHTML = `
      <div class="app-shell">
        <aside class="sidebar">
          <div class="brand-name"><strong>SAMCOS</strong><span>Member and staff portal</span></div>
          ${experienceNavigation()}
          ${navigation()}
          <div class="sidebar-bottom">
            <button class="side-link" data-server-action="logout" type="button">
              <span class="side-icon" aria-hidden="true">↪</span><span>Sign out</span>
            </button>
          </div>
        </aside>
        <main class="portal-main">
          <header class="portal-header">
            <h2>${title}</h2>
            <div class="portal-header-actions">
              <span class="portal-member-number">${escapeHtml(name)}</span>
              <button class="btn btn-outline btn-small" data-server-action="logout" type="button">Sign out</button>
            </div>
          </header>
          ${experienceNavigation()}
          ${navigation()}
          <div class="portal-section-title"><div><h2>${escapeHtml(currentSection)}</h2></div></div>
          <div class="portal-content">${content}</div>
        </main>
      </div>`;

    if (typeof document.dispatchEvent === "function" && typeof Event === "function") {
      document.dispatchEvent(new Event("samcos:portal-rendered"));
    }
  }

  async function loadMembershipQueue() {
    if (!canReviewMembers()) return;
    membershipLoading = true;
    membershipError = "";
    render();

    try {
      const result = await window.SAMCOSAuth.request("GET", "/api/admin/membership-applications");
      membershipApplications = Array.isArray(result?.applications) ? result.applications : [];
    } catch (error) {
      membershipError = error.message || "Could not load membership applications.";
    } finally {
      membershipLoading = false;
      if (section === "members" && !memberView()) render();
    }
  }

  async function submitMembershipDecision(button) {
    if (busy) return;

    const id = button.dataset.id;
    const decision = button.dataset.membershipDecision;
    const noteInput = document.getElementById(`membership-note-${id}`);
    const note = noteInput?.value?.trim() || "";

    if (["information_requested", "rejected"].includes(decision) && !note) {
      window.alert("Enter a review note before requesting information or rejecting this application.");
      return;
    }

    if (decision === "phone_verified" &&
        !window.confirm("Confirm that you have independently checked this applicant's phone number and want to mark it as verified? This is a manual administrative verification; no OTP will be sent.")) return;
    if (decision === "approved" && !window.confirm("Confirm approval? This will create the member record.")) return;
    if (decision === "rejected" && !window.confirm("Confirm rejection of this membership application?")) return;

    busy = true;
    button.disabled = true;

    try {
      const result = await window.SAMCOSAuth.request(
        "POST",
        `/api/admin/membership-applications/${encodeURIComponent(id)}/decision`,
        { decision, note }
      );

      window.alert(result.message || "Membership decision saved.");
      await loadMembershipQueue();
    } catch (error) {
      window.alert(error.message);
      button.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function permanentlyDeleteAccount(button) {
    if (busy) return;
    const userId = button.dataset.deleteAccount;
    const reason = window.prompt("Reason for permanent deletion (5–500 characters):");
    if (reason === null) return;
    if (reason.trim().length < 5 || reason.trim().length > 500) {
      window.alert("Enter a reason between 5 and 500 characters.");
      return;
    }
    if (window.prompt("Type DELETE to permanently remove this account and its linked personal data:") !== "DELETE") {
      window.alert("Deletion cancelled. The confirmation did not match.");
      return;
    }
    busy = true;
    button.disabled = true;
    try {
      const csrfResponse = await fetch("/api/auth/csrf", { credentials: "same-origin" });
      const csrfData = await csrfResponse.json().catch(() => ({}));
      if (!csrfResponse.ok) throw new Error(csrfData.error || "Could not obtain a security token.");
      const token = csrfData.token || csrfData.csrfToken;
      if (!token) throw new Error("Security token unavailable. Please sign in again.");
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(userId)}/permanent-deletion`, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify({ reason: reason.trim(), confirmation: "DELETE" })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Permanent account deletion failed.");
      window.alert(result.message || "Account deletion completed.");
      await loadMembershipQueue();
    } catch (error) {
      window.alert(error.message);
      button.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function refresh() {
    const result = await window.SAMCOSAuth.request("GET", "/api/me/portal");
    if (!result || !result.access || (!result.access.member && !result.access.staff)) {
      throw new Error("Your account does not have active SAMCOS portal access.");
    }

    portal = result;
    if (!memberAccess() && selectedExperience === "member") selectedExperience = "technical";
    if (!memberView() && !staffAccess()) throw new Error("Portal access could not be verified.");

    if (section === "members" && !memberView()) {
      if (!canReviewMembers()) section = "overview";
      else {
        membershipLoading = false;
        membershipError = "";
        await loadMembershipQueue();
        return;
      }
    }

    if (section === "staff" && !canManageStaff()) section = "overview";
    render();
  }

  app.addEventListener("click", async event => {
    const deletionButton = event.target.closest("[data-delete-account]");
    if (deletionButton) {
      await permanentlyDeleteAccount(deletionButton);
      return;
    }
    const decisionButton = event.target.closest("[data-membership-decision]");
    if (decisionButton) {
      await submitMembershipDecision(decisionButton);
      return;
    }

    const experienceButton = event.target.closest("[data-server-experience]");
    if (experienceButton) {
      if (!dualAccess()) return;
      selectedExperience = experienceButton.dataset.serverExperience === "member" ? "member" : "technical";
      section = "overview";
      render();
      return;
    }

    const sectionButton = event.target.closest("[data-server-section]");
    if (sectionButton) {
      const requested = sectionButton.dataset.serverSection;
      if (navItems().some(([key]) => key === requested)) {
        section = requested;
        render();
        if (section === "members" && !memberView()) await loadMembershipQueue();
      }
      return;
    }

    const actionButton = event.target.closest("[data-server-action]");
    if (!actionButton) return;

    if (actionButton.dataset.serverAction === "refresh-members") {
      await loadMembershipQueue();
      return;
    }

    if (actionButton.dataset.serverAction !== "logout" || busy) return;

    busy = true;
    actionButton.disabled = true;
    try {
      await window.SAMCOSAuth.request("POST", "/api/auth/logout", {});
      window.SAMCOSAuth.resetCsrfToken();
      window.SAMCOSAuth.recoveryReady = false;
      document.getElementById("modal-root").innerHTML = "";
      window.SAMCOSPublicPage();
    } catch (error) {
      window.alert(error.message);
      busy = false;
      actionButton.disabled = false;
    }
  });

  async function load() {
    try {
      await refresh();
      document.getElementById("modal-root").innerHTML = "";
    } catch (error) {
      window.SAMCOSAuth.showLogin();
      window.SAMCOSAuth.showError(error.message);
    }
  }

  window.SAMCOSServerPortal = { load };
})();
