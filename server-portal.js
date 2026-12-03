(function () {
  const app = document.getElementById("app");
  let portal;
  let section = "overview";
  let busy = false;
  const escapeHtml = (value) => window.SAMCOSAuth.escapeHtml(value);
  const money = (value) => `₦${Number(value || 0).toLocaleString("en-NG")}`;

  function isStaff() {
    return portal.user.roles.some((role) => ["admin", "finance", "loans", "management"].includes(role));
  }

  function navItems() {
    if (!isStaff()) return [
      ["overview", "Overview"], ["membership", "My membership"], ["shares", "Shares"], ["savings", "Savings"],
      ["solar", "Solar plans"], ["loans", "Loans"], ["transactions", "Transactions"]
    ];
    const roles = portal.user.roles;
    const items = [["overview", "Overview"]];
    if (roles.includes("admin") || roles.includes("management")) items.push(["members", "Members"]);
    if (roles.includes("admin") || roles.includes("finance")) items.push(["payments", "Payments"], ["savings", "Savings"], ["shares", "Shares"]);
    if (roles.includes("admin") || roles.includes("loans")) items.push(["loans", "Loans"]);
    if (roles.includes("admin") || roles.includes("management")) items.push(["solar", "Solar"], ["products", "Configure products"]);
    if (roles.includes("admin")) items.push(["audit", "Audit log"]);
    return items;
  }

  function table(headers, rows, empty) {
    if (!rows.length) return `<p class="empty-state">${escapeHtml(empty)}</p>`;
    return `<div class="table-wrap"><table class="table"><thead><tr>${headers.map((value) => `<th>${escapeHtml(value)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  }

  function stats(items) {
    return `<div class="stats-grid">${items.map(([label, amount, hint]) => `<div class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(amount))}</strong><small>${escapeHtml(hint)}</small></div>`).join("")}</div>`;
  }

  function actionButton(action, id, label) {
    return `<button class="btn btn-outline btn-small" data-server-action="${action}" data-id="${escapeHtml(id)}">${escapeHtml(label)}</button>`;
  }

  function memberContent() {
    const { state, member } = portal;
    const payments = state.paymentNotifications || [];
    const loans = state.loans || [];
    const goals = state.solarGoals || [];
    const withdrawals = state.withdrawalRequests || [];
    if (!member) return `<div class="panel"><h3>Membership is not active</h3><p>Your member portal access is pending membership approval.</p></div>`;
    if (section === "overview") return `${stats([
      ["Shares owned", member.shares ?? "—", `${money(member.shareCapital)} paid-up capital`],
      ["Savings", money(member.savings), "Posted verified balance"],
      ["Solar contributions", money(member.solarContributions), "Verified ledger balance"],
      ["Loan balance", money(member.loanBalance), "Outstanding principal"]
    ])}<div class="panel"><div class="panel-header"><h3>Quick actions</h3></div><div class="quick-actions">
      <button class="quick-action" data-server-action="payment"><span>₦</span>Notify a payment</button>
      <button class="quick-action" data-server-action="solar-start"><span>☀</span>Start solar plan</button>
      <button class="quick-action" data-server-action="loan"><span>%</span>Apply for loan</button>
      <button class="quick-action" data-server-action="withdrawal"><span>⇄</span>Request withdrawal</button>
    </div></div>${paymentTable(payments)}`;
    if (section === "membership") return `<div class="panel"><h3>Member profile</h3><dl class="detail-list">
      <div><dt>Full name</dt><dd>${escapeHtml(member.full_name)}</dd></div><div><dt>Member number</dt><dd>${escapeHtml(member.member_number)}</dd></div>
      <div><dt>Email</dt><dd>${escapeHtml(member.email)}</dd></div><div><dt>Phone</dt><dd>${escapeHtml(member.phone)}</dd></div>
      <div><dt>Status</dt><dd>${escapeHtml(member.status)}</dd></div></dl></div>`;
    if (section === "shares") return `<div class="panel"><div class="panel-header"><h3>Share account</h3><button class="btn btn-primary" data-server-action="payment" data-category="Shares">Notify share payment</button></div>${stats([["Paid-up share capital", money(member.shareCapital), "Verified postings only"]])}</div>`;
    if (section === "savings") return `<div class="panel"><div class="panel-header"><h3>Savings account</h3><div><button class="btn btn-outline" data-server-action="withdrawal">Request withdrawal</button> <button class="btn btn-primary" data-server-action="payment" data-category="Monthly savings">Notify deposit</button></div></div>${stats([["Available savings", money(member.savings), "Pending requests are not deducted"]])}${table(["Reference", "Amount", "Reason", "Status"], withdrawals.map((item) => `<tr><td>${escapeHtml(item.reference)}</td><td>${money(item.amount)}</td><td>${escapeHtml(item.reason)}</td><td>${escapeHtml(item.status)}</td></tr>`), "No withdrawal requests.")}</div>`;
    if (section === "solar") return `<div class="panel"><div class="panel-header"><h3>Solar savings goals</h3><button class="btn btn-primary" data-server-action="solar-start">Start a solar plan</button></div>${goals.length ? goals.map((goal) => {
      const progress = Math.min(100, Math.floor(Number(goal.verifiedContributions || 0) / Number(goal.packagePrice || 1) * 100));
      return `<article class="solar-plan-record"><h3>${escapeHtml(goal.packageName)}</h3><p>${money(goal.packagePrice)} · ${escapeHtml(goal.status)}</p><div class="progress-track"><div style="width:${progress}%"></div></div><p>${money(goal.verifiedContributions)} verified · ${progress}% funded</p><p>Allocation ${escapeHtml(goal.allocationStatus)} · Delivery ${escapeHtml(goal.deliveryStatus)} · Installation ${escapeHtml(goal.installationStatus)}</p><button class="btn btn-outline" data-server-action="payment" data-category="Solar contribution">Notify solar contribution</button>${goal.allocationStatus === "Not requested" && progress >= 100 ? actionButton("allocation", goal.id, "Request equipment") : ""}</article>`;
    }).join("") : `<p class="empty-state">No solar products or goals are configured yet.</p>`}</div>`;
    if (section === "loans") return `<div class="panel"><div class="panel-header"><h3>Loan applications and repayments</h3><button class="btn btn-primary" data-server-action="loan">New application</button></div>${table(["Reference", "Type", "Requested", "Outstanding", "Status"], loans.map((item) => `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.type)}</td><td>${money(item.amount)}</td><td>${money(item.balance)}</td><td>${escapeHtml(item.status)}</td></tr>`), "No loan applications.")}</div>`;
    if (section === "transactions") return `<div class="panel"><h3>Account activity</h3><p class="form-note">Transactions are available from the audited ledger; statement export will be enabled after account reporting rules are configured.</p>${paymentTable(payments)}</div>`;
    return `<div class="panel"><h3>Not available</h3></div>`;
  }

  function paymentTable(rows) {
    return table(["Reference", "Category", "Amount", "Bank reference", "Status"], rows.map((item) => `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.category)}</td><td>${money(item.amount)}</td><td>${escapeHtml(item.bankReference)}</td><td>${escapeHtml(item.status)}${item.receipt ? ` · ${escapeHtml(item.receipt)}` : ""}</td></tr>`), "No payment notifications.");
  }

  function adminContent() {
    const { state } = portal;
    const role = portal.user.roles;
    if (section === "overview") {
      const pendingPayments = state.paymentNotifications.filter((item) => ["Pending", "Awaiting clarification"].includes(item.status));
      const pendingMembership = state.membershipApplications.filter((item) => !["Approved", "Rejected"].includes(item.status));
      const pendingLoans = state.loans.filter((item) => ["Submitted", "Under review", "Awaiting additional information", "Approved"].includes(item.status));
      return `${stats([
        ["Members", state.members.length, "Approved member records"],
        ["Pending payments", pendingPayments.length, "Awaiting finance review"],
        ["Membership applications", pendingMembership.length, "Awaiting decision"],
        ["Loan actions", pendingLoans.length, "Assessment or disbursement"]
      ])}<div class="panel"><div class="panel-header"><h3>Payment verification queue</h3></div>${table(["Reference", "Member", "Purpose", "Amount", "Status", ""], pendingPayments.map((item) => `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.memberName)}</td><td>${escapeHtml(item.category)}</td><td>${money(item.amount)}</td><td>${escapeHtml(item.status)}</td><td>${role.includes("admin") || role.includes("finance") ? actionButton("payment-review", item.id, "Review") : ""}</td></tr>`), "No pending payment notifications.")}</div>`;
    }
    if (section === "members") return `<div class="panel"><div class="panel-header"><h3>Membership applications</h3>${role.includes("admin") ? `<button class="btn btn-primary" data-server-action="invite">Invite staff or member</button>` : ""}</div>${table(["Reference", "Applicant", "Phone", "Email", "Status", ""], state.membershipApplications.map((item) => `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.fullName)}</td><td>${escapeHtml(item.phone)}</td><td>${escapeHtml(item.email)}</td><td>${escapeHtml(item.status)}</td><td>${["Approved", "Rejected"].includes(item.status) ? "—" : actionButton("membership-review", item.id, "Review")}</td></tr>`), "No membership applications.")}<h3>Member register</h3>${table(["Number", "Member", "Status", "Share capital", "Savings"], state.members.map((item) => `<tr><td>${escapeHtml(item.memberNumber)}</td><td>${escapeHtml(item.fullName)}</td><td>${escapeHtml(item.status)}</td><td>${money(item.shareCapital)}</td><td>${money(item.savings)}</td></tr>`), "No approved members.")}</div>`;
    if (section === "payments") return `<div class="panel"><h3>Pending payment verification</h3>${table(["Reference", "Member", "Category", "Amount", "Bank reference", "Status", ""], state.paymentNotifications.filter((item) => ["Pending", "Awaiting clarification"].includes(item.status)).map((item) => `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.memberName)}</td><td>${escapeHtml(item.category)}</td><td>${money(item.amount)}</td><td>${escapeHtml(item.bankReference)}</td><td>${escapeHtml(item.status)}</td><td>${actionButton("payment-review", item.id, "Review")}</td></tr>`), "No pending payment notifications.")}<h3>Processed payments</h3>${paymentTable(state.paymentNotifications.filter((item) => !["Pending", "Awaiting clarification"].includes(item.status)))}</div>`;
    if (section === "loans") return `<div class="panel"><h3>Loan applications</h3>${table(["Reference", "Member", "Type", "Requested", "Outstanding", "Status", ""], state.loans.map((item) => {
      const action = ["Submitted", "Under review", "Awaiting additional information"].includes(item.status) ? actionButton("loan-review", item.id, "Assess") :
        item.status === "Approved" ? actionButton("loan-disburse", item.id, "Record disbursement") : "—";
      return `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.memberName)}</td><td>${escapeHtml(item.type)}</td><td>${money(item.amount)}</td><td>${money(item.balance)}</td><td>${escapeHtml(item.status)}</td><td>${role.includes("admin") || role.includes("loans") ? action : ""}</td></tr>`;
    }), "No loan applications.")}</div>`;
    if (section === "savings") return `<div class="panel"><h3>Withdrawal requests</h3>${table(["Reference", "Member", "Amount", "Reason", "Status", ""], state.withdrawalRequests.map((item) => `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.memberName)}</td><td>${money(item.amount)}</td><td>${escapeHtml(item.reason)}</td><td>${escapeHtml(item.status)}</td><td>${item.status === "Pending" ? actionButton("withdrawal-review", item.id, "Review") : "—"}</td></tr>`), "No withdrawal requests.")}</div>`;
    if (section === "solar") return `<div class="panel"><h3>Solar allocation requests</h3>${table(["Member", "Package", "Funded / price", "Allocation", "Delivery / installation", ""], state.solarGoals.map((item) => `<tr><td>${escapeHtml(item.memberName)}</td><td>${escapeHtml(item.packageName)}</td><td>${money(item.verifiedContributions)} / ${money(item.packagePrice)}</td><td>${escapeHtml(item.allocationStatus)}</td><td>${escapeHtml(item.deliveryStatus)} / ${escapeHtml(item.installationStatus)}</td><td>${item.allocationStatus === "Pending management review" ? actionButton("solar-review", item.id, "Review") : item.allocationStatus === "Approved" && item.status !== "Completed" ? actionButton("solar-track", item.id, "Update tracking") : ""}</td></tr>`), "No solar goals.")}</div>`;
    if (section === "shares") return `<div class="panel"><h3>Share accounts</h3>${table(["Member", "Number", "Paid-up capital"], state.members.map((item) => `<tr><td>${escapeHtml(item.fullName)}</td><td>${escapeHtml(item.memberNumber)}</td><td>${money(item.shareCapital)}</td></tr>`), "No members.")}</div>`;
    if (section === "audit") return `<div class="panel"><h3>Immutable audit log</h3>${table(["Time", "Action", "Record", "ID"], state.auditLog.map((item) => `<tr><td>${escapeHtml(new Date(item.at).toLocaleString())}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.recordType)}</td><td>${escapeHtml(item.recordId)}</td></tr>`), "No audit events.")}</div>`;
    if (section === "products") return `<div class="panel"><div class="panel-header"><h3>Approved solar packages</h3><button class="btn btn-primary" data-server-action="product-create">Add package</button></div><p class="form-note">No package or price is preconfigured. Enter only a formally approved product and price.</p></div>`;
    if (section === "reports") return `<div class="panel"><h3>Financial reporting</h3><p class="form-note">Reports remain disabled until SAMCOS approves chart-of-accounts mappings, accounting periods and reconciliations.</p></div>`;
    return `<div class="panel"><h3>Not available</h3></div>`;
  }

  function render() {
    const staff = isStaff();
    const title = navItems().find(([key]) => key === section)?.[1] || "Overview";
    app.innerHTML = `<div class="app-shell" data-portal="${staff ? "admin" : "member"}">
      <aside class="sidebar"><a class="brand" href="#" data-server-action="home"><span class="brand-mark"></span><span class="brand-name"><strong>SAMCOS</strong><span>SOLAR ACCESS MULTIPURPOSE CO-OPERATIVE</span></span></a>
        <nav class="sidebar-nav">${navItems().map(([key, label]) => `<button class="side-link ${section === key ? "active" : ""}" data-server-section="${key}">${escapeHtml(label)}</button>`).join("")}</nav>
        <div class="sidebar-bottom"><button class="side-link" data-server-action="logout">Sign out</button></div>
      </aside><main class="portal-main"><header class="portal-header"><h2>${escapeHtml(title)}</h2><span>${escapeHtml(portal.user.email)} · ${staff ? "staff" : "member"}</span></header>
        <div class="portal-section-title"><div><span class="section-kicker">${staff ? "SAMCOS staff portal" : "SAMCOS member portal"}</span><h2>${escapeHtml(title)}</h2></div><span class="status success">Authenticated</span></div>
        <div class="portal-content">${staff ? adminContent() : memberContent()}</div>
        <p class="form-note">Balances shown are from the live database ledger. Correctness depends on configured products and reconciled opening entries.</p>
      </main></div>`;
  }

  function modal(title, content) {
    document.getElementById("modal-root").innerHTML = `<div class="modal-backdrop"><section class="modal"><div class="modal-header"><h3>${escapeHtml(title)}</h3><button class="modal-close" data-server-action="close" aria-label="Close">×</button></div><div class="modal-body">${content}</div></section></div>`;
  }

  function formError(form, error) {
    let node = form.querySelector('[role="alert"]');
    if (!node) {
      node = document.createElement("p");
      node.className = "action-error";
      node.setAttribute("role", "alert");
      form.prepend(node);
    }
    node.textContent = error.message;
  }

  async function refresh(nextSection = section) {
    const result = await window.SAMCOSAuth.request("GET", "/api/me/portal");
    portal = result;
    section = nextSection;
    render();
  }

  function openForm(action, category) {
    if (action === "payment") modal("Submit payment notification", `<form data-server-form="payment">
      <div class="field"><label>Category</label><select name="category" required>${["Monthly savings", "Voluntary savings", "Shares", "Solar contribution"].map((item) => `<option ${category === item ? "selected" : ""}>${item}</option>`).join("")}</select></div>
      <div class="field"><label>Amount (₦)</label><input name="amount" type="number" min="1" step="1" required></div><div class="field"><label>Transfer date</label><input name="transferDate" type="date" required></div>
      <div class="field"><label>Sending bank</label><input name="bank" maxlength="120" required></div><div class="field"><label>Bank reference / narration</label><input name="bankReference" maxlength="160" required></div>
      <p class="form-note">A notification is not a payment or ledger credit. Finance staff must reconcile cleared funds. Do not send sensitive documents until approved private storage is configured.</p>
      <button class="btn btn-primary btn-wide" type="submit">Submit for verification</button></form>`);
    if (action === "withdrawal") modal("Request savings withdrawal", `<form data-server-form="withdrawal"><div class="field"><label>Amount (₦)</label><input name="amount" type="number" min="1" step="1" required></div><div class="field"><label>Reason</label><textarea name="reason" maxlength="1000" required></textarea></div><button class="btn btn-primary btn-wide" type="submit">Submit request</button></form>`);
    if (action === "loan") modal("Apply for a loan", `<form data-server-form="loan"><div class="field"><label>Loan type</label><input name="type" maxlength="120" required></div><div class="field"><label>Requested amount (₦)</label><input name="amount" type="number" min="1" step="1" required></div><div class="field"><label>Repayment period (months)</label><input name="termMonths" type="number" min="1" max="120" required></div><div class="field"><label>Purpose</label><textarea name="purpose" maxlength="2000" required></textarea></div><div class="field"><label>Guarantor name and contact</label><input name="guarantor" maxlength="250" required></div><p class="form-note">Submission does not mean approval. Loan terms are not configured until SAMCOS adopts a formal product policy.</p><button class="btn btn-primary btn-wide" type="submit">Submit application</button></form>`);
    if (action === "solar-start") loadProducts();
  }

  async function loadProducts() {
    try {
      const result = await window.SAMCOSAuth.request("GET", "/api/solar-products");
      if (!result.products.length) return modal("Solar plan unavailable", `<p>No approved solar package is configured yet. Contact SAMCOS; no sample prices are used in the live portal.</p>`);
      modal("Start a solar savings goal", `<form data-server-form="solar-start"><div class="field"><label>Approved package</label><select name="productId" required>${result.products.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} · ${money(item.price)}</option>`).join("")}</select></div><button class="btn btn-primary btn-wide" type="submit">Start goal</button></form>`);
    } catch (error) {
      modal("Solar plans unavailable", `<p role="alert">${escapeHtml(error.message)}</p>`);
    }
  }

  async function openReview(action, id) {
    const formFields = {
      "membership-review": `<select name="decision"><option>Under review</option><option>Awaiting additional information</option><option>Rejected</option><option>Approved</option></select><label><input type="checkbox" name="phoneVerified"> Phone verified by officer</label><textarea name="note" placeholder="Decision note"></textarea>`,
      "payment-review": `<select name="decision"><option>Verified</option><option>Awaiting clarification</option><option>Rejected</option></select><label>Actual funds-cleared date<input name="clearedDate" type="date"></label><textarea name="note" placeholder="Required for rejection or clarification"></textarea>`,
      "loan-review": `<select name="decision"><option>Under review</option><option>Awaiting additional information</option><option>Rejected</option><option>Approved</option></select><textarea name="note" placeholder="Credit assessment / decision note"></textarea>`,
      "withdrawal-review": `<select name="decision"><option>Approved</option><option>Rejected</option></select><textarea name="note" placeholder="Decision reason" required></textarea>`,
      "solar-review": `<select name="decision"><option>Approved</option><option>Awaiting clarification</option><option>Rejected</option></select><textarea name="note" placeholder="Reason if not approved"></textarea>`
    };
    const titles = { "membership-review": "Review membership", "payment-review": "Reconcile payment", "loan-review": "Assess loan application", "withdrawal-review": "Review withdrawal", "solar-review": "Review solar allocation" };
    const application = action === "membership-review" ? portal.state.membershipApplications.find((item) => item.id === id) : null;
    const detail = application ? `<dl class="detail-list">
      ${[["Reference", application.reference], ["Applicant", application.fullName], ["Phone / email", `${application.phone} · ${application.email}`],
        ["Date of birth / gender", `${application.dateOfBirth || "Not supplied"} · ${application.gender || "Not supplied"}`],
        ["Occupation / next of kin", `${application.occupation || "Not supplied"} · ${application.nextOfKin || "Not supplied"}`],
        ["Identification", `${application.identificationType || "Not supplied"} · ${application.identificationNumber || "Not supplied"}`],
        ["Address", application.address || "Not supplied"]].map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}
      </dl>` : "";
    modal(titles[action], `${detail}<form data-server-form="${action}" data-id="${escapeHtml(id)}">${formFields[action]}<button class="btn btn-primary btn-wide" type="submit">Save decision</button></form>`);
  }

  async function handleForm(form) {
    const data = Object.fromEntries(new FormData(form).entries());
    const action = form.dataset.serverForm;
    const id = form.dataset.id;
    try {
      if (action === "payment") await window.SAMCOSAuth.request("POST", "/api/member/payment-notifications", data, { "Idempotency-Key": crypto.randomUUID() });
      if (action === "withdrawal") await window.SAMCOSAuth.request("POST", "/api/member/withdrawal-requests", data);
      if (action === "loan") await window.SAMCOSAuth.request("POST", "/api/member/loan-applications", data);
      if (action === "solar-start") await window.SAMCOSAuth.request("POST", "/api/member/solar-goals", data);
      if (action === "invite") {
        const result = await window.SAMCOSAuth.request("POST", "/api/admin/invites", data);
        document.getElementById("modal-root").innerHTML = `<div class="modal-backdrop"><section class="modal"><div class="modal-header"><h3>Invitation created</h3></div><div class="modal-body"><p>Copy this token now and deliver it using an approved secure channel. It will not be shown again.</p><textarea readonly>${escapeHtml(result.invitationToken)}</textarea><p>Expires: ${escapeHtml(result.expiresAt)}</p><button class="btn btn-primary btn-wide" data-server-action="close">Done</button></div></section></div>`;
        return;
      }
      if (action === "product-create") {
        await window.SAMCOSAuth.request("POST", "/api/admin/solar-products", { ...data, active: form.elements.active.checked });
      }
      if (action === "membership-review") {
        const result = await window.SAMCOSAuth.request("POST", `/api/admin/membership-applications/${encodeURIComponent(id)}/decision`, { ...data, phoneVerified: form.elements.phoneVerified.checked });
        if (result.inviteToken) {
          document.getElementById("modal-root").innerHTML = `<div class="modal-backdrop"><section class="modal"><div class="modal-header"><h3>Membership approved · account invite</h3></div><div class="modal-body"><p>Copy and deliver this one-time token securely.</p><textarea readonly>${escapeHtml(result.inviteToken)}</textarea><button class="btn btn-primary btn-wide" data-server-action="close">Done</button></div></section></div>`;
          await refresh(section);
          return;
        }
      }
      if (action === "payment-review") await window.SAMCOSAuth.request("POST", `/api/admin/payment-notifications/${encodeURIComponent(id)}/verification`, data);
      if (action === "loan-review") await window.SAMCOSAuth.request("POST", `/api/admin/loan-applications/${encodeURIComponent(id)}/assessment`, data);
      if (action === "withdrawal-review") await window.SAMCOSAuth.request("POST", `/api/admin/withdrawal-requests/${encodeURIComponent(id)}/decision`, data);
      if (action === "solar-review") await window.SAMCOSAuth.request("POST", `/api/admin/solar-goals/${encodeURIComponent(id)}/decision`, data);
      if (action === "solar-tracking") await window.SAMCOSAuth.request("POST", `/api/admin/solar-goals/${encodeURIComponent(id)}/tracking`, data);
      if (action === "loan-disburse") await window.SAMCOSAuth.request("POST", `/api/admin/loan-applications/${encodeURIComponent(id)}/disbursement`, data);
      document.getElementById("modal-root").innerHTML = "";
      await refresh(section);
    } catch (error) {
      formError(form, error);
    }
  }

  app.addEventListener("click", async (event) => {
    const sectionButton = event.target.closest("[data-server-section]");
    if (sectionButton) {
      section = sectionButton.dataset.serverSection;
      render();
      return;
    }
    const button = event.target.closest("[data-server-action]");
    if (!button || busy) return;
    const action = button.dataset.serverAction;
    if (action === "close") {
      document.getElementById("modal-root").innerHTML = "";
      return;
    }
    if (action === "home") {
      event.preventDefault();
      window.SAMCOSPublicPage();
      return;
    }
    if (action === "logout") {
      busy = true;
      try {
        await window.SAMCOSAuth.request("POST", "/api/auth/logout", {});
        document.getElementById("modal-root").innerHTML = "";
        window.SAMCOSPublicPage();
      } catch (error) {
        window.alert(error.message);
      } finally {
        busy = false;
      }
      return;
    }
    if (action === "membership-review" || action === "payment-review" || action === "loan-review" || action === "withdrawal-review" || action === "solar-review") {
      return openReview(action, button.dataset.id);
    }
    if (action === "allocation") {
      try {
        await window.SAMCOSAuth.request("POST", `/api/member/solar-goals/${encodeURIComponent(button.dataset.id)}/allocation-requests`, {});
        await refresh(section);
      } catch (error) {
        window.alert(error.message);
      }
      return;
    }
    if (action === "solar-track") {
      const goal = portal.state.solarGoals.find((item) => item.id === button.dataset.id);
      return modal("Update solar delivery", `<form data-server-form="solar-tracking" data-id="${escapeHtml(button.dataset.id)}"><label>Delivery<select name="deliveryStatus">${["Not scheduled", "Scheduled", "Delivered"].map((item) => `<option ${goal.deliveryStatus === item ? "selected" : ""}>${item}</option>`).join("")}</select></label><label>Installation<select name="installationStatus">${["Not scheduled", "Scheduled", "Installed"].map((item) => `<option ${goal.installationStatus === item ? "selected" : ""}>${item}</option>`).join("")}</select></label><p>Statuses cannot move backwards. Delivery must be complete before installation.</p><button class="btn btn-primary btn-wide">Save tracking</button></form>`);
    }
    if (action === "loan-disburse") return modal("Record loan disbursement", `<form data-server-form="loan-disburse" data-id="${escapeHtml(button.dataset.id)}"><label>Disbursement date<input type="date" name="disbursedAt" required></label><button class="btn btn-primary btn-wide">Record disbursement</button></form>`);
    if (action === "invite") return modal("Invite account", `<form data-server-form="invite"><div class="field"><label>Email</label><input name="email" type="email" required></div><div class="field"><label>Role</label><select name="role"><option value="finance">Finance</option><option value="loans">Loans</option><option value="management">Management</option><option value="member">Member</option></select></div><button class="btn btn-primary btn-wide">Create invitation</button></form>`);
    if (action === "product-create") return modal("Configure approved solar package", `<form data-server-form="product-create"><label>Product code<input name="code" maxlength="40" required></label><label>Product name<input name="name" maxlength="160" required></label><label>Approved price (₦)<input name="price" type="number" min="1" step="1" required></label><label><input type="checkbox" name="active"> Make available for member goals</label><button class="btn btn-primary btn-wide">Save package</button></form>`);
    if (["payment", "withdrawal", "loan", "solar-start"].includes(action)) return openForm(action, button.dataset.category);
  });

  app.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-server-form]");
    if (!form) return;
    event.preventDefault();
    handleForm(form);
  });
  document.getElementById("modal-root").addEventListener("click", (event) => {
    const button = event.target.closest('[data-server-action="close"]');
    if (button) document.getElementById("modal-root").innerHTML = "";
  });
  document.getElementById("modal-root").addEventListener("submit", (event) => {
    const form = event.target.closest("[data-server-form]");
    if (!form) return;
    event.preventDefault();
    handleForm(form);
  });

  async function load() {
    try {
      await refresh("overview");
      document.getElementById("modal-root").innerHTML = "";
    } catch (error) {
      window.SAMCOSAuth.showLogin();
      window.SAMCOSAuth.showError(error.message);
    }
  }

  window.SAMCOSServerPortal = { load };
})();
