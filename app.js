const app = document.getElementById("app");
const modalRoot = document.getElementById("modal-root");
const boundClickElements = new WeakSet();
const workflowStore = window.SAMCOSWorkflowStore;
let currentPortalRole = "";
let currentPortalSection = "overview";

function refreshCurrentPortal() {
  if (currentPortalRole === "member") memberPage(currentPortalSection);
  if (currentPortalRole === "admin") adminPage(currentPortalSection);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatNaira(value) {
  return `₦${Number(value || 0).toLocaleString("en-NG")}`;
}

function statusClass(status) {
  if (["Verified", "Approved", "Active", "Active repayment", "Delivered", "Installed", "Completed"].includes(status)) return "success";
  if (["Rejected", "Clarify"].includes(status)) return "danger";
  return "";
}

const logo = (light = false) => `
  <a class="brand" href="#" data-view="public" aria-label="SAMCOS home">
    <span class="brand-mark"></span>
    <span class="brand-name">
      <strong>SAMCOS</strong>
      <span>SOLAR ACCESS MULTIPURPOSE CO-OPERATIVE</span>
    </span>
  </a>`;

function publicHeader() {
  return `
    <div class="topbar">
      <div class="container">
        <span>Member support: Mon-Fri, 8:00am-5:00pm</span>
        <div class="topbar-links"><a href="#contact">Support</a><a href="#announcements">Announcements</a></div>
      </div>
    </div>
    <header class="header">
      <div class="container">
        ${logo()}
        <nav class="nav" id="primary-navigation" aria-label="Primary navigation">
          <a href="#">Home</a><a href="#about">About</a><a href="#membership">Membership</a><a href="#services">Services</a><a href="#contact">Contact</a>
          <button class="nav-login" data-view="login">Member Login</button>
        </nav>
        <div class="header-actions">
          <button class="btn btn-primary" data-action="join">Join SAMCOS</button>
          <button class="menu-button" aria-label="Open menu" aria-controls="primary-navigation" aria-expanded="false">☰</button>
        </div>
      </div>
    </header>`;
}

function publicPage() {
  currentPortalRole="";
  currentPortalSection="overview";
  app.innerHTML = `
    ${publicHeader()}
    ${window.SAMCOS_PREVIEW_MODE ? `<div class="preview-banner form-note" role="status">Public preview only. Member and admin dashboards are demo previews using synthetic data. No live accounts, member records, or financial systems are connected.</div>` : ""}
    <main>
      <section class="hero">
        <div class="container hero-grid">
          <div class="hero-copy">
            <div class="eyebrow">Solar access starts with cooperation</div>
            <h1>Building financial strength through <em>cooperation</em> and sustainable energy.</h1>
            <p>SAMCOS brings people together to build financial security, access affordable solar energy and create shared economic opportunities.</p>
            <div class="hero-actions">
              <button class="btn btn-gold" data-action="join">Become a member <span>→</span></button>
              <a class="btn btn-outline" href="#services">Explore our services</a>
            </div>
          </div>
          <div class="hero-art" aria-hidden="true">
            <div class="solar-visual"><div class="sun"></div><div class="solar-roof"></div></div>
          </div>
        </div>
      </section>

      <div class="trust-strip">
        <div class="container trust-grid">
          <div class="trust-item"><span class="trust-icon">1</span><div><strong>Cooperative ownership</strong><span>One member, one vote</span></div></div>
          <div class="trust-item"><span class="trust-icon">₦</span><div><strong>Transparent savings</strong><span>Clear member accounts</span></div></div>
          <div class="trust-item"><span class="trust-icon">☀</span><div><strong>Solar opportunities</strong><span>Affordable equipment plans</span></div></div>
          <div class="trust-item"><span class="trust-icon">✓</span><div><strong>Secure payments</strong><span>Verified bank transfers</span></div></div>
        </div>
      </div>

      <section id="about">
        <div class="container intro-grid">
          <div class="intro-card"><div class="intro-art"><div class="person one"></div><div class="person two"></div><div class="person three"></div></div></div>
          <div class="intro-copy">
            <div class="section-kicker">About SAMCOS</div>
            <h3>Cooperation that creates lasting value.</h3>
            <p>SAMCOS is a multipurpose cooperative created to support financial security, sustainable energy access and community prosperity through responsible membership.</p>
            <ul class="check-list">
              <li>Member-owned and democratically governed</li>
              <li>Transparent share and savings management</li>
              <li>Practical access to solar solutions</li>
              <li>Responsible cooperative financing</li>
            </ul>
            <a class="text-link" href="#membership">Discover membership →</a>
          </div>
        </div>
      </section>

      <section class="services" id="services">
        <div class="container">
          <div class="section-heading center">
            <div class="section-kicker">Our cooperative services</div>
            <h2>One cooperative. Many ways to grow.</h2>
            <p>Build assets, plan for the future and improve energy access with services designed around your needs.</p>
          </div>
          <div class="service-grid">
            <article class="service-card" id="membership"><div class="service-icon">S</div><h3>Shares & ownership</h3><p>Purchase shares, grow share capital and view your ownership history.</p><a class="text-link" href="#membership">Learn more →</a></article>
            <article class="service-card"><div class="service-icon">₦</div><h3>Savings accounts</h3><p>Build regular or voluntary savings and keep every contribution traceable.</p><a class="text-link" href="#membership">Start saving →</a></article>
            <article class="service-card" id="solar"><div class="service-icon">☀</div><h3>Solar solutions</h3><p>Contribute towards approved panels, batteries and complete solar packages.</p><a class="text-link" href="#solar">View programmes →</a></article>
            <article class="service-card" id="loans"><div class="service-icon">%</div><h3>Cooperative loans</h3><p>Apply for financing with clear eligibility, terms and repayment schedules.</p><a class="text-link" href="#loans">Explore financing →</a></article>
          </div>
        </div>
      </section>

      <section class="solar-section">
        <div class="container solar-grid">
          <div>
            <div class="section-kicker">Solar ownership programme</div>
            <h2>Save gradually. Own confidently.</h2>
            <p>Select an approved solar package, contribute from ₦5,000 and follow your progress from first payment to installation.</p>
            <button class="btn btn-gold" data-action="join">Start a solar plan</button>
          </div>
          <div class="progress-card">
            <div class="progress-head"><div><h3>Solar Plan Progress</h3><span>Example member account</span></div><div class="progress-badge">68% funded</div></div>
            <div class="progress-track"><div></div></div>
            <div class="progress-meta"><span>₦510,000 contributed</span><strong>₦750,000 package</strong></div>
            <div class="package-row"><div class="package-thumb">☀</div><div><h4>3.5kVA Hybrid Solar Package</h4><p>Panels • Lithium battery • Inverter</p></div></div>
          </div>
        </div>
      </section>

      <section id="announcements">
        <div class="container">
          <div class="section-heading">
            <div class="section-kicker">Latest notices</div>
            <h2>Stay informed.</h2>
          </div>
          <div class="service-grid">
            <article class="service-card"><div class="status success">Notice</div><h3>2026 Annual General Meeting</h3><p>Member notices, attendance details and resolutions will be published through the member portal.</p></article>
            <article class="service-card"><div class="status">Savings</div><h3>Monthly savings reminder</h3><p>Your minimum monthly savings contribution is ₦5,000, subject to approved cooperative policy.</p></article>
            <article class="service-card"><div class="status">Solar</div><h3>Solar package applications</h3><p>Approved members can submit equipment requests after reaching the required contribution level.</p></article>
          </div>
        </div>
      </section>

      <div class="join-strip" id="membership-join">
        <div class="container"><div><h2>Ready to build your future with us?</h2><p>Apply online and begin your cooperative membership journey.</p></div><button class="btn btn-primary" data-action="join">Apply for membership</button></div>
      </div>
    </main>
    <footer class="footer" id="contact">
      <div class="container">
        <div class="footer-grid">
          <div class="footer-brand">${logo(true)}<p>Together for Sustainable Energy and Shared Prosperity.</p></div>
          <div><h4>Cooperative</h4><a href="#about">About us</a><a href="#membership">Membership</a><a href="#services">Our services</a></div>
          <div><h4>Member services</h4><a href="#" data-view="login">Member login</a><a href="#solar">Solar programme</a><a href="#loans">Loans</a></div>
          <div><h4>SLPP Solar Energy Ltd.</h4><address>SF 2&amp;3, Gilgal Mall,<br>Kurudu, Nyanya Karshi-Expressway,<br>Abuja FCT<br>Visitors are welcome any day.</address><a href="https://www.slppsolarenergyltd.com" target="_blank" rel="noopener noreferrer">Official website</a><a href="mailto:info@slppsolarenergyltd.com">info@slppsolarenergyltd.com</a><a href="mailto:slppsolar@gmail.com">slppsolar@gmail.com</a><a href="tel:+2347061957953">0706 195 7953</a></div>
        </div>
        <div class="footer-bottom"><span>© 2026 SAMCOS. All rights reserved.</span><span>Privacy • Terms • Governance</span></div>
      </div>
    </footer>`;
  bindInteractions();
}

function loginPage() {
  currentPortalRole="";
  if (window.SAMCOS_PREVIEW_MODE) {
    modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal" aria-labelledby="preview-login-heading"><div class="modal-header"><h3 id="preview-login-heading">Preview the dashboards</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><p>Choose a demo dashboard to explore. These previews use synthetic sample data only; no sign-in is required and no real accounts or financial records are connected.</p><button class="btn btn-primary btn-wide" data-view="member">Preview member dashboard</button><button class="btn btn-outline btn-wide" data-view="admin" style="margin-top:12px">Preview admin dashboard</button><button class="text-button" data-action="close">Return to website</button></div></section></div>`;
    bindInteractions();
    return;
  }
  window.SAMCOSAuth.showLogin();
}

function sidebar(member = true, selected = "overview") {
  const links = member
    ? [["⌂","Overview","overview"],["◎","My Membership","membership"],["◇","Shares","shares"],["₦","Savings","savings"],["☀","Solar Plans","solar"],["%","Loans","loans"],["⇄","Transactions","transactions"]]
    : [["⌂","Overview","overview"],["◎","Members","members"],["₦","Payments","payments"],["▤","Savings","savings"],["◇","Shares","shares"],["%","Loans","loans"],["☀","Solar","solar"],["▦","Reports","reports"],["≡","Audit log","audit"]];
  return `
    <aside class="sidebar">
      ${logo()}
      <nav class="sidebar-nav">${links.map((l)=>`<button class="side-link ${selected===l[2]?'active':''}" data-section="${l[2]}"><span class="side-icon">${l[0]}</span><span>${l[1]}</span></button>`).join("")}</nav>
      <div class="sidebar-bottom"><button class="side-link" data-view="public"><span class="side-icon">←</span><span>Return to website</span></button></div>
    </aside>`;
}

function paymentRows(items, canReview=true) {
  if (!items.length) return `<p class="empty-state">No payment confirmations to show.</p>`;
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Member</th><th>Purpose</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>${items.map((item)=>`<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.memberName)}</td><td>${escapeHtml(item.category)}</td><td>${formatNaira(item.amount)}</td><td><span class="status ${statusClass(item.status)}">${escapeHtml(item.status)}</span></td><td>${canReview?`<button class="btn btn-outline btn-small" data-action="review-payment" data-id="${escapeHtml(item.id)}">Review</button>`:"—"}</td></tr>`).join("")}</tbody></table></div>`;
}

function memberPortalContent(section, state, member) {
  const memberPayments=state.paymentNotifications.filter((item)=>item.memberId===member.id);
  const transactions=state.transactions.filter((item)=>item.memberId===member.id);
  const loans=state.loans.filter((item)=>item.memberId===member.id);
  const goals=state.solarGoals.filter((item)=>item.memberId===member.id);
  const withdrawals=state.withdrawalRequests.filter((item)=>item.memberId===member.id);
  const titles={overview:"Member overview",membership:"My membership",shares:"My shares",savings:"My savings",solar:"Solar contributions",loans:"Loans and repayments",transactions:"My transactions"};
  let content="";
  if(section==="overview") content=`
    <div class="stats-grid">
      <div class="stat-card"><span>Shares owned</span><strong>${member.shares}</strong><small>${formatNaira(member.shareCapital)} paid-up capital</small></div>
      <div class="stat-card"><span>Total savings</span><strong>${formatNaira(member.savings)}</strong><small>Verified balance</small></div>
      <div class="stat-card"><span>Solar contribution</span><strong>${formatNaira(member.solarContributions)}</strong><small>Verified contributions only</small></div>
      <div class="stat-card"><span>Outstanding loan balance</span><strong>${formatNaira(member.loanBalance)}</strong><small>Active loans only</small></div>
    </div>
    <div class="portal-grid"><div class="panel"><div class="panel-header"><h3>Recent transactions</h3><button class="btn btn-ghost" data-section="transactions">View statement</button></div>${memberTransactionTable(transactions.slice(0,6))}</div>
    <div class="panel"><div class="panel-header"><h3>Quick actions</h3></div><div class="quick-actions">
      <button class="quick-action" data-action="payment"><span>₦</span>Notify a payment</button><button class="quick-action" data-section="shares"><span>S</span>View shares</button>
      <button class="quick-action" data-section="solar"><span>☀</span>Solar plan</button><button class="quick-action" data-action="loan"><span>%</span>Apply for loan</button>
    </div></div></div>
    <div class="panel section-panel"><div class="panel-header"><h3>Payment notifications</h3></div>${memberPaymentRows(memberPayments)}</div>`;
  else if(section==="membership") content=`<div class="portal-grid"><div class="panel"><div class="panel-header"><h3>Member profile</h3><span class="status success">${escapeHtml(member.status)}</span></div><dl class="detail-list"><div><dt>Full name</dt><dd>${escapeHtml(member.fullName)}</dd></div><div><dt>Membership number</dt><dd>${escapeHtml(member.memberNumber)}</dd></div><div><dt>Phone</dt><dd>${escapeHtml(member.phone)}</dd></div><div><dt>Email</dt><dd>${escapeHtml(member.email)}</dd></div></dl><p class="form-note">Prototype only: member identity and portal access are sample data. Production must authenticate the member and restrict profile access server-side.</p></div><div class="panel"><div class="panel-header"><h3>Membership applications</h3></div>${memberApplications(state.membershipApplications.filter((item)=>item.memberId===member.id))}</div></div>`;
  else if(section==="shares") content=`<div class="stats-grid"><div class="stat-card"><span>Total shares</span><strong>${member.shares}</strong><small>Example value ₦1,000 per share</small></div><div class="stat-card"><span>Share capital paid</span><strong>${formatNaira(member.shareCapital)}</strong><small>Verified only</small></div><div class="stat-card"><span>Pending share notices</span><strong>${memberPayments.filter((item)=>item.category==="Shares"&&item.status!=="Verified").length}</strong><small>Not yet credited</small></div><div class="stat-card"><span>Declared dividends</span><strong>—</strong><small>No declaration recorded</small></div></div><div class="panel"><div class="panel-header"><h3>Share account activity</h3><button class="btn btn-primary" data-action="payment" data-category="Shares">Notify share payment</button></div>${memberTransactionTable(transactions.filter((item)=>item.category==="Shares"))}${memberPaymentRows(memberPayments.filter((item)=>item.category==="Shares"))}<p class="form-note">Shares and share capital change only after a finance officer verifies and posts cleared funds. Dividends require formal declaration.</p></div>`;
  else if(section==="savings") content=`<div class="stats-grid"><div class="stat-card"><span>Verified savings balance</span><strong>${formatNaira(member.savings)}</strong><small>Deposits less approved withdrawals</small></div><div class="stat-card"><span>Monthly minimum</span><strong>₦5,000</strong><small>Proposed configuration</small></div><div class="stat-card"><span>Pending deposit notices</span><strong>${memberPayments.filter((item)=>item.category.includes("savings")&&item.status!=="Verified").length}</strong><small>Awaiting finance review</small></div><div class="stat-card"><span>Pending withdrawals</span><strong>${withdrawals.filter((item)=>item.status==="Pending").length}</strong><small>Awaiting authorised review</small></div></div><div class="panel"><div class="panel-header"><h3>Savings account</h3><div><button class="btn btn-outline" data-action="withdrawal">Request withdrawal</button> <button class="btn btn-primary" data-action="payment" data-category="Monthly savings">Notify deposit</button></div></div>${memberTransactionTable(transactions.filter((item)=>item.category.includes("savings")||item.category==="Savings withdrawal"))}<p class="form-note">Deposits post only after bank reconciliation. Withdrawals do not reduce the balance until approved.</p></div><div class="panel section-panel"><div class="panel-header"><h3>Withdrawal request status</h3></div>${withdrawalRows(withdrawals)}</div>`;
  else if(section==="solar") content=`<div class="panel"><div class="panel-header"><h3>Solar savings goals</h3><button class="btn btn-primary" data-action="solar">Start a solar plan</button></div>${goals.length?goals.map((goal)=>{const progress=Math.min(100,Math.floor(goal.verifiedContributions/goal.packagePrice*100));return `<div class="solar-plan-record"><div class="panel-header"><div><h3>${escapeHtml(goal.packageName)}</h3><small>${formatNaira(goal.packagePrice)} · ${escapeHtml(goal.status)}</small></div><span class="status ${statusClass(goal.allocationStatus)}">${escapeHtml(goal.allocationStatus)}</span></div><div class="progress-track"><div style="width:${progress}%"></div></div><div class="progress-meta"><span>${formatNaira(goal.verifiedContributions)} verified</span><strong>${progress}% funded · ${formatNaira(goal.packagePrice-goal.verifiedContributions)} remaining</strong></div><div class="solar-plan-actions"><button class="btn btn-outline" data-action="payment" data-category="Solar contribution">Notify contribution</button>${goal.verifiedContributions>=goal.packagePrice&&goal.allocationStatus==="Not requested"?`<button class="btn btn-primary" data-action="request-solar" data-id="${escapeHtml(goal.id)}">Request equipment allocation</button>`:""}</div><p class="solar-plan-footnote">Allocation: ${escapeHtml(goal.allocationStatus)} · Delivery: ${escapeHtml(goal.deliveryStatus)} · Installation: ${escapeHtml(goal.installationStatus)}</p></div>`}).join(""):`<p class="empty-state">No solar savings goal. Start a plan to choose an approved package.</p>`}<p class="form-note">Only finance-verified contributions count. Equipment requests require full funding and management approval before delivery/installation tracking.</p></div>`;
  else if(section==="loans") content=`<div class="panel"><div class="panel-header"><h3>Loan applications and repayments</h3><button class="btn btn-primary" data-action="loan">New application</button></div>${loans.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Type</th><th>Requested</th><th>Balance</th><th>Status</th></tr></thead><tbody>${loans.map((loan)=>`<tr><td>${escapeHtml(loan.reference)}</td><td>${escapeHtml(loan.type)}</td><td>${formatNaira(loan.amount)}</td><td>${formatNaira(loan.balance)}</td><td><span class="status ${statusClass(loan.status)}">${escapeHtml(loan.status)}</span>${loan.reviewNote?`<br><small>${escapeHtml(loan.reviewNote)}</small>`:""}${loan.schedule.length?`<br><button class="text-button" data-action="loan-schedule" data-id="${escapeHtml(loan.id)}">Repayment schedule</button>`:""}</td></tr>`).join("")}</tbody></table></div>`:`<p class="empty-state">No loan applications.</p>`}<p class="form-note">Applications require eligibility and credit review. Approval and disbursement are separate controls; product charges and repayment terms must be approved by SAMCOS.</p></div>`;
  else content=`<div class="panel"><div class="panel-header"><h3>Account statement</h3><button class="btn btn-outline" data-action="print-statement">Print / save statement</button></div>${memberTransactionTable([...transactions,...memberPayments.filter((item)=>item.status!=="Verified").map((item)=>({...item,date:item.transferDate}))])}<p class="form-note">This session-only demo is not an official account statement.</p></div>`;
  return `<div class="portal-content"><div class="portal-section-title"><div><span class="section-kicker">Member portal · demo</span><h2>${titles[section]||titles.overview}</h2></div><span class="status">Sample data · not persisted</span></div>${content}</div>`;
}

function memberTransactionTable(items) {
  if(!items.length) return `<p class="empty-state">No transactions recorded in this demo session.</p>`;
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Date</th><th>Category</th><th>Amount</th><th>Status / receipt</th></tr></thead><tbody>${items.map((item)=>`<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.date||item.transferDate||"—")}</td><td>${escapeHtml(item.category)}</td><td>${formatNaira(item.amount)}</td><td><span class="status ${statusClass(item.status)}">${escapeHtml(item.status)}</span>${item.receipt?`<br><small>${escapeHtml(item.receipt)}</small>`:""}</td></tr>`).join("")}</tbody></table></div>`;
}

function memberPaymentRows(items) {
  if(!items.length) return `<p class="empty-state">No payment notifications.</p>`;
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Category</th><th>Amount</th><th>Bank reference</th><th>Status</th></tr></thead><tbody>${items.map((item)=>`<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.category)}</td><td>${formatNaira(item.amount)}</td><td>${escapeHtml(item.bankReference)}</td><td><span class="status ${statusClass(item.status)}">${escapeHtml(item.status)}</span>${item.verificationNote?`<br><small>${escapeHtml(item.verificationNote)}</small>`:""}${item.receipt?`<br><small>${escapeHtml(item.receipt)}</small>`:""}</td></tr>`).join("")}</tbody></table></div>`;
}

function memberApplications(items) {
  if(!items.length) return `<p class="empty-state">No pending applications.</p>`;
  return items.map((item)=>`<div class="record-row"><strong>${escapeHtml(item.reference)} · ${escapeHtml(item.status)}</strong><small>${escapeHtml(item.decisionNote||"Awaiting membership officer review")}</small></div>`).join("");
}

function withdrawalRows(items) {
  if(!items.length) return `<p class="empty-state">No withdrawal requests.</p>`;
  return items.map((item)=>`<div class="record-row"><strong>${escapeHtml(item.reference)} · ${formatNaira(item.amount)} · ${escapeHtml(item.status)}</strong><small>${escapeHtml(item.reason)} ${escapeHtml(item.reviewNote||"")}</small></div>`).join("");
}

function renderAdminOverview(state) {
  const pending=state.paymentNotifications.filter((item)=>["Pending","Awaiting clarification"].includes(item.status));
  const active=state.members.filter((item)=>item.status==="Active");
  return `<div class="stats-grid">
    <div class="stat-card"><span>Active members</span><strong>${active.length}</strong><small>${state.membershipApplications.filter((item)=>!["Approved","Rejected"].includes(item.status)).length} applications in review</small></div>
    <div class="stat-card"><span>Share capital</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.shareCapital,0))}</strong><small>Separate share ledger</small></div>
    <div class="stat-card"><span>Member savings</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.savings,0))}</strong><small>Liability, not income</small></div>
    <div class="stat-card"><span>Payments pending</span><strong>${pending.length}</strong><small>Not posted to ledgers</small></div>
    <div class="stat-card"><span>Solar contributions</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.solarContributions,0))}</strong><small>Verified amounts</small></div>
    <div class="stat-card"><span>Outstanding loans</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.loanBalance,0))}</strong><small>Loans receivable</small></div>
  </div><div class="portal-grid"><div class="panel"><div class="panel-header"><h3>Payment verification queue</h3><button class="btn btn-ghost" data-section="payments">Open queue</button></div>${paymentRows(pending)}</div><div class="panel"><div class="panel-header"><h3>Work queues</h3></div><div class="work-queue">${[["Membership applications","members",state.membershipApplications.filter((item)=>!["Approved","Rejected"].includes(item.status)).length],["Loan reviews","loans",state.loans.filter((item)=>["Submitted","Under review","Awaiting additional information"].includes(item.status)).length],["Solar requests","solar",state.solarGoals.filter((item)=>item.allocationStatus==="Pending management review").length],["Withdrawal requests","savings",state.withdrawalRequests.filter((item)=>item.status==="Pending").length]].map(([label,section,count])=>`<button data-section="${section}"><span>${label}</span><strong>${count}</strong></button>`).join("")}</div></div></div><p class="form-note section-panel">Demo figures only, calculated in memory. They are not official cooperative balances or financial reports.</p>`;
}

function renderAdminContent(section,state) {
  if(section==="overview") return renderAdminOverview(state);
  if(section==="members") return `<div class="panel"><div class="panel-header"><h3>Membership applications</h3><button class="btn btn-primary" data-action="join">Register applicant</button></div><p class="form-note">Every new member record remains pending until phone verification and authorised approval. Registration does not automatically activate membership.</p>${state.membershipApplications.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Applicant</th><th>Phone</th><th>Status</th><th></th></tr></thead><tbody>${state.membershipApplications.map((item)=>`<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.fullName)}</td><td>${escapeHtml(item.phone)}</td><td>${escapeHtml(item.status)}</td><td>${["Approved","Rejected"].includes(item.status)?"—":`<button class="btn btn-outline btn-small" data-action="review-membership" data-id="${escapeHtml(item.id)}">Review</button>`}</td></tr>`).join("")}</tbody></table></div>`:`<p class="empty-state">No applications in this demo session.</p>`}</div><div class="panel section-panel"><div class="panel-header"><h3>Member register</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Number</th><th>Name</th><th>Status</th><th>Shares</th><th>Savings</th></tr></thead><tbody>${state.members.map((item)=>`<tr><td>${escapeHtml(item.memberNumber)}</td><td>${escapeHtml(item.fullName)}</td><td>${escapeHtml(item.status)}</td><td>${item.shares}</td><td>${formatNaira(item.savings)}</td></tr>`).join("")}</tbody></table></div></div>`;
  if(section==="payments") return `<div class="panel"><div class="panel-header"><h3>Pending payment verification</h3><span class="status">Check cleared funds and duplicate references</span></div>${paymentRows(state.paymentNotifications.filter((item)=>["Pending","Awaiting clarification"].includes(item.status)))}</div><div class="panel section-panel"><div class="panel-header"><h3>Processed payments</h3></div>${paymentRows(state.paymentNotifications.filter((item)=>["Verified","Rejected"].includes(item.status)),false)}</div>`;
  if(section==="savings") return `<div class="panel"><div class="panel-header"><h3>Savings withdrawal approvals</h3></div>${state.withdrawalRequests.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Member</th><th>Amount</th><th>Reason</th><th>Status</th><th></th></tr></thead><tbody>${state.withdrawalRequests.map((item)=>`<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.memberName)}</td><td>${formatNaira(item.amount)}</td><td>${escapeHtml(item.reason)}</td><td>${escapeHtml(item.status)}</td><td>${item.status==="Pending"?`<button class="btn btn-outline btn-small" data-action="review-withdrawal" data-id="${escapeHtml(item.id)}">Review</button>`:"—"}</td></tr>`).join("")}</tbody></table></div>`:`<p class="empty-state">No withdrawal requests.</p>`}<p class="form-note section-panel">Production requires maker-checker approval and auditable ledger entries.</p></div>`;
  if(section==="shares") return `<div class="panel"><div class="panel-header"><h3>Share accounts</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Member</th><th>Member number</th><th>Shares</th><th>Paid-up capital</th></tr></thead><tbody>${state.members.map((item)=>`<tr><td>${escapeHtml(item.fullName)}</td><td>${escapeHtml(item.memberNumber)}</td><td>${item.shares}</td><td>${formatNaira(item.shareCapital)}</td></tr>`).join("")}</tbody></table></div></div>`;
  if(section==="loans") return `<div class="panel"><div class="panel-header"><h3>Loan applications</h3><span class="status">Review, approval and disbursement are separate</span></div>${state.loans.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Member</th><th>Type</th><th>Requested</th><th>Balance</th><th>Status</th><th></th></tr></thead><tbody>${state.loans.map((item)=>`<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.memberName)}</td><td>${escapeHtml(item.type)}</td><td>${formatNaira(item.amount)}</td><td>${formatNaira(item.balance)}</td><td>${escapeHtml(item.status)}</td><td>${["Submitted","Under review","Awaiting additional information","Approved"].includes(item.status)?`<button class="btn btn-outline btn-small" data-action="review-loan" data-id="${escapeHtml(item.id)}">Review</button>`:"—"}</td></tr>`).join("")}</tbody></table></div>`:`<p class="empty-state">No loan applications.</p>`}<p class="form-note section-panel">Schedules use no assumed interest here. Configure approved loan terms before production; disbursement is a separate authorised action.</p></div>`;
  if(section==="solar") return `<div class="panel"><div class="panel-header"><h3>Solar plans and allocation queue</h3></div><div class="table-wrap"><table class="table"><thead><tr><th>Member</th><th>Package</th><th>Verified / price</th><th>Allocation</th><th>Tracking</th><th></th></tr></thead><tbody>${state.solarGoals.map((goal)=>{const member=state.members.find((item)=>item.id===goal.memberId);return `<tr><td>${escapeHtml(member?.fullName||"Unknown")}</td><td>${escapeHtml(goal.packageName)}</td><td>${formatNaira(goal.verifiedContributions)} / ${formatNaira(goal.packagePrice)}</td><td>${escapeHtml(goal.allocationStatus)}</td><td>${escapeHtml(goal.deliveryStatus)} / ${escapeHtml(goal.installationStatus)}</td><td>${goal.allocationStatus==="Pending management review"?`<button class="btn btn-outline btn-small" data-action="review-solar" data-id="${escapeHtml(goal.id)}">Review</button>`:goal.allocationStatus==="Approved"&&goal.status!=="Completed"?`<button class="btn btn-outline btn-small" data-action="track-solar" data-id="${escapeHtml(goal.id)}">Update tracking</button>`:goal.status==="Completed"?"Complete":"—"}</td></tr>`}).join("")}</tbody></table></div><p class="form-note section-panel">Management approval is required after full verified funding. Track delivery and installation only after approval.</p></div>`;
  if(section==="reports") return `<div class="panel"><div class="panel-header"><h3>Separate demo account totals</h3></div><div class="stats-grid"><div class="stat-card"><span>Share capital</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.shareCapital,0))}</strong></div><div class="stat-card"><span>Savings liabilities</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.savings,0))}</strong></div><div class="stat-card"><span>Solar contributions</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.solarContributions,0))}</strong></div><div class="stat-card"><span>Loans receivable</span><strong>${formatNaira(state.members.reduce((n,m)=>n+m.loanBalance,0))}</strong></div></div><p class="form-note">Not accounting statements. Production requires auditable double-entry journals and reconciliations.</p></div>`;
  if(section==="audit") return `<div class="panel"><div class="panel-header"><h3>Session audit trail</h3></div>${state.auditLog.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Time</th><th>Action</th><th>Record</th><th>Details</th></tr></thead><tbody>${state.auditLog.map((item)=>`<tr><td>${new Date(item.at).toLocaleString()}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.recordType)}</td><td>${escapeHtml(item.details)}</td></tr>`).join("")}</tbody></table></div>`:`<p class="empty-state">No actions recorded this session.</p>`}<p class="form-note">Demo events exist only in memory. Production audit events must be server-generated, append-only and access-controlled.</p></div>`;
  return renderAdminOverview(state);
}

function memberPage(section="overview") {
  currentPortalRole="member";
  currentPortalSection=section;
  modalRoot.innerHTML="";
  const state=workflowStore.snapshot();
  const member=state.members.find((item)=>item.id===workflowStore.DEMO_MEMBER_ID);
  app.innerHTML=`<div class="app-shell" data-portal="member">${sidebar(true,section)}<main class="portal-main"><div class="preview-banner form-note" role="status"><strong>Demo member dashboard.</strong> Sample data and actions exist only in this browser session; nothing here accesses or changes real member records.</div><header class="portal-header"><h2>Good morning, ${escapeHtml(member.fullName.split(" ")[0])}</h2><div class="portal-header-actions"><span class="portal-member-number">${escapeHtml(member.memberNumber)}</span><div class="avatar">AO</div></div></header>${memberPortalContent(section,state,member)}</main></div>`;
  bindInteractions();
}

function adminPage(section="overview") {
  currentPortalRole="admin";
  currentPortalSection=section;
  modalRoot.innerHTML="";
  const state=workflowStore.snapshot();
  const title={overview:"Administration overview",members:"Member management",payments:"Payment verification",savings:"Savings management",shares:"Share management",loans:"Loan management",solar:"Solar management",reports:"Financial reports",audit:"Audit log"}[section]||"Administration overview";
  app.innerHTML=`<div class="app-shell" data-portal="admin">${sidebar(false,section)}<main class="portal-main"><div class="preview-banner form-note" role="status"><strong>Demo admin dashboard.</strong> Sample data and actions exist only in this browser session; this is not authenticated and cannot affect real records.</div><header class="portal-header"><h2>${title}</h2><div class="portal-header-actions"><span class="portal-member-number">Demo staff · not authenticated</span><div class="avatar">SA</div></div></header><div class="portal-section-title"><div><span class="section-kicker">Administration · demo</span><h2>${title}</h2></div><span class="status">In-memory workflow only</span></div><div class="portal-content">${renderAdminContent(section,state)}</div></main></div>`;
  bindInteractions();
}

function membershipModal() {
  if (window.SAMCOS_PREVIEW_MODE) {
    modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal" aria-labelledby="preview-membership-heading"><div class="modal-header"><h3 id="preview-membership-heading">Membership applications in development</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><p>Online applications are not active on this public website preview. Please check back when SAMCOS announces the official launch.</p><button class="btn btn-primary btn-wide" data-action="close">Return to website</button></div></section></div>`;
    bindInteractions();
    return;
  }
  modalRoot.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal">
        <div class="modal-header"><h3>Apply for SAMCOS membership</h3><button class="modal-close" data-action="close">×</button></div>
        <div class="modal-body">
          <form id="membership-form">
            <div class="form-grid">
              <div class="field full"><label>Full name</label><input name="fullName" placeholder="Enter your full name" required></div>
              <div class="field"><label>Phone number</label><input name="phone" type="tel" placeholder="+234" required></div>
              <div class="field"><label>Email address</label><input name="email" type="email" placeholder="you@example.com" required></div>
              <div class="field"><label>Create password (12+ characters)</label><input name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></div>
              <div class="field"><label>Date of birth</label><input name="dateOfBirth" type="date" required></div>
              <div class="field"><label>Gender</label><select name="gender" required><option value="">Select</option><option>Female</option><option>Male</option><option>Prefer not to say</option></select></div>
              <div class="field"><label>Occupation</label><input name="occupation" required></div>
              <div class="field"><label>Next of kin</label><input name="nextOfKin" required></div>
              <div class="field"><label>Identification type</label><select name="identificationType" required><option value="">Select</option><option>NIN</option><option>Driver's licence</option><option>Voter's card</option><option>Passport</option><option>Other approved ID</option></select></div>
              <div class="field"><label>Identification number</label><input name="identificationNumber" required></div>
              <div class="field full"><label>Residential address</label><textarea name="address" rows="2" placeholder="Enter your full address" required></textarea></div>
              <div class="field full"><div class="form-note">Identity documents are not collected here because private storage and malware scanning are not configured. SAMCOS will request documents through an approved secure channel. An officer must verify the phone before approval.</div></div>
              <div class="field full"><label class="check-list"><span><input type="checkbox" name="declarationAccepted" required> I agree to the SAMCOS membership declaration.</span></label></div>
              <div class="field full"><div class="form-note">Submission starts an application review. Membership is only activated after approval and issue of a membership number.</div></div>
              <div class="field full"><button class="btn btn-primary btn-wide" type="submit">Submit application</button></div>
            </div>
          </form>
        </div>
      </div>
    </div>`;
  bindInteractions();
  document.getElementById("membership-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form=event.currentTarget;
    const values=Object.fromEntries(new FormData(form).entries());
    delete values[""];
    try {
      const {application,emailConfirmationRequired}=await window.SAMCOSAuth.submitMembership(values);
      modalRoot.innerHTML = `<div class="modal-backdrop"><div class="modal" style="width:min(460px,100%)"><div class="modal-header"><h3>Application submitted</h3><button class="modal-close" data-action="close">×</button></div><div class="modal-body loan-confirmation"><div class="confirmation-icon">✓</div><h3>Your application reference</h3><p><strong>${escapeHtml(application.application_reference)}</strong></p><span class="status">Submitted · awaiting review</span><p class="form-note">${emailConfirmationRequired ? "Check your email for the Supabase account confirmation link. " : ""}Membership is not active until an authorised officer completes the required verification and approves the application. Do not send funds or identity documents until SAMCOS provides verified instructions.</p><button class="btn btn-primary btn-wide" data-action="close">Done</button></div></div></div>`;
    } catch (error) {
      showActionError(error.message);
      return;
    }
    bindInteractions();
  });
}

function solarPlanModal() {
  const state=workflowStore.snapshot();
  const goal=state.solarGoals.find((item)=>item.memberId===workflowStore.DEMO_MEMBER_ID&&item.status==="Active");
  const progress=goal?Math.min(100,Math.floor(goal.verifiedContributions/goal.packagePrice*100)):0;
  modalRoot.innerHTML = `
    <div class="modal-backdrop"><div class="modal">
      <div class="modal-header"><h3>Solar savings plan</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div>
      <div class="modal-body">
        ${goal ? `
          <div class="solar-plan-summary">
            <div class="solar-plan-art">☀</div>
            <div>
              <span class="section-kicker">Approved package · example price</span>
              <h3>${escapeHtml(goal.packageName)}</h3>
              <p>Panels, lithium battery and inverter</p>
              <strong class="solar-plan-price">${formatNaira(goal.packagePrice)}</strong>
            </div>
          </div>
          <div class="solar-plan-progress">
            <div class="panel-header"><h3>Your goal progress</h3><span class="status success">${escapeHtml(goal.status)}</span></div>
            <div class="progress-track"><div style="width:${progress}%"></div></div>
            <div class="progress-meta"><span>${formatNaira(goal.verifiedContributions)} verified</span><strong>${formatNaira(goal.packagePrice-goal.verifiedContributions)} remaining</strong></div>
          </div>
          <div class="solar-plan-actions">
            <button class="btn btn-primary" data-action="payment" data-category="Solar contribution">Notify a contribution</button>
            ${goal.verifiedContributions>=goal.packagePrice&&goal.allocationStatus==="Not requested"?`<button class="btn btn-outline" data-action="request-solar" data-id="${escapeHtml(goal.id)}">Request equipment allocation</button>`:""}
          </div>
          <p class="solar-plan-footnote">Allocation: ${escapeHtml(goal.allocationStatus)} · Delivery: ${escapeHtml(goal.deliveryStatus)} · Installation: ${escapeHtml(goal.installationStatus)}. Management approval is required after full verified funding.</p>
        ` : `
          <div class="solar-plan-summary">
            <div class="solar-plan-art">☀</div>
            <div>
              <span class="section-kicker">Approved package · example price</span>
              <p>Choose an approved package to start your individual savings goal.</p>
              <div class="field">
                <label for="solar-package">Solar system package</label>
                <select id="solar-package">
                  <option value="hybrid-35" data-price="750000">3.5kVA Hybrid Solar Package · ₦750,000 (example)</option>
                </select>
              </div>
            </div>
          </div>
          <div class="form-note">Start an individual savings goal for this approved package. The package price shown is sample data for this prototype and must be confirmed by SAMCOS.</div>
          <div class="solar-plan-actions">
            <button class="btn btn-primary" data-action="solar-start">Start savings goal</button>
          </div>
        `}
        <div class="form-note">Prototype only: package, price and balances are sample data. Contribution notifications are held in memory only; do not make real transfers through this demo. A finance officer must verify a payment before it updates the sample ledger.</div>
      </div>
    </div></div>`;
  bindInteractions();
}

function loanApplicationModal() {
  modalRoot.innerHTML = `
    <div class="modal-backdrop"><div class="modal">
      <div class="modal-header"><h3>Cooperative loan application</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div>
      <div class="modal-body">
        <form id="loan-application-form">
          <div class="form-grid">
            <div class="field"><label for="loan-type">Loan type</label><select id="loan-type" name="loanType" required><option value="">Select a loan type</option><option>General cooperative loan</option><option>Solar equipment financing</option><option>Other approved purpose</option></select></div>
            <div class="field"><label for="loan-amount">Requested amount (₦)</label><input id="loan-amount" name="amount" type="number" min="1" step="1" placeholder="e.g. 250000" required></div>
            <div class="field"><label for="loan-term">Repayment period (months)</label><input id="loan-term" name="term" type="number" min="1" max="120" placeholder="Enter requested period" required></div>
            <div class="field"><label for="loan-guarantor">Guarantor name and phone</label><input id="loan-guarantor" name="guarantor" placeholder="Name and contact number" required></div>
            <div class="field full"><label for="loan-purpose">Loan purpose</label><textarea id="loan-purpose" name="purpose" rows="3" placeholder="Describe how you intend to use the loan" required></textarea></div>
            <div class="field full"><label for="loan-documents">Supporting documents (optional)</label><input id="loan-documents" name="documents" type="file" multiple></div>
            <div class="field full"><div class="form-note">Submitting does not mean approval or disbursement. A loan officer will review eligibility, savings and loan history, supporting documents and credit assessment. Final approval follows the cooperative's authorised process.</div></div>
            <div class="field full"><button class="btn btn-primary btn-wide" type="submit">Submit loan application</button></div>
          </div>
        </form>
      </div>
    </div></div>`;
  bindInteractions();
  document.getElementById("loan-application-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form=event.currentTarget;
    try {
      const application=workflowStore.submitLoan({
        memberId:workflowStore.DEMO_MEMBER_ID,
        type:form.elements.loanType.value,
        amount:form.elements.amount.value,
        termMonths:form.elements.term.value,
        guarantor:form.elements.guarantor.value,
        purpose:form.elements.purpose.value,
        supportingDocumentNames:Array.from(form.elements.documents.files).map((file)=>file.name)
      });
      modalRoot.innerHTML = `
      <div class="modal-backdrop"><div class="modal" style="width:min(480px,100%)">
        <div class="modal-header"><h3>Application submitted</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div>
        <div class="modal-body loan-confirmation">
          <div class="confirmation-icon">✓</div>
          <h3>Loan application received</h3>
          <p>Reference: <strong>${escapeHtml(application.reference)}</strong></p>
          <span class="status">Submitted · awaiting review</span>
          <p class="form-note">Your application is not approved or disbursed. A loan officer must assess eligibility and credit; an authorised decision-maker must approve it.</p>
          <button class="btn btn-primary btn-wide" data-action="close">Done</button>
        </div>
      </div></div>`;
    } catch(error) {
      showActionError(error.message);
      return;
    }
    bindInteractions();
  });
}

function paymentModal(category = "Monthly savings") {
  modalRoot.innerHTML = `
    <div class="modal-backdrop"><div class="modal" style="width:min(620px,100%)">
      <div class="modal-header"><h3>Submit a bank transfer notification</h3><button class="modal-close" data-action="close">×</button></div>
      <div class="modal-body"><form id="payment-notification-form"><div class="form-grid">
        <div class="field full form-note"><strong>Prototype only:</strong> any bank details shown elsewhere are examples, not valid payment instructions. Do not transfer funds based on this demo.</div>
        <div class="field"><label for="payment-category">Payment category</label><select id="payment-category" name="category"><option${category === "Monthly savings" ? " selected" : ""}>Monthly savings</option><option${category === "Voluntary savings" ? " selected" : ""}>Voluntary savings</option><option${category === "Shares" ? " selected" : ""}>Shares</option><option${category === "Solar contribution" ? " selected" : ""}>Solar contribution</option><option${category === "Loan repayment" ? " selected" : ""}>Loan repayment</option></select></div>
        <div class="field"><label for="payment-amount">Amount transferred (₦)</label><input id="payment-amount" name="amount" type="number" min="1" step="1" required></div>
        <div class="field"><label for="payment-date">Transfer date</label><input id="payment-date" name="date" type="date" required></div>
        <div class="field"><label for="payment-bank">Bank used</label><input id="payment-bank" name="bank" required></div>
        <div class="field full"><label for="payment-reference">Bank reference / narration</label><input id="payment-reference" name="reference" required></div>
        <div class="field full"><label for="payment-receipt">Payment receipt (optional)</label><input id="payment-receipt" name="receipt" type="file"></div>
        <div class="field full"><button class="btn btn-primary btn-wide" type="submit">Submit for verification</button></div>
      </div></form></div>
    </div></div>`;
  bindInteractions();
  document.getElementById("payment-notification-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form=event.currentTarget;
    try {
      const notification=workflowStore.submitPayment({
        memberId:workflowStore.DEMO_MEMBER_ID,
        category:form.elements.category.value,
        amount:form.elements.amount.value,
        transferDate:form.elements.date.value,
        bank:form.elements.bank.value,
        bankReference:form.elements.reference.value,
        evidenceName:form.elements.receipt.files[0]?.name||""
      });
      modalRoot.innerHTML = `
      <div class="modal-backdrop"><div class="modal" style="width:min(480px,100%)">
        <div class="modal-header"><h3>Notification received</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div>
        <div class="modal-body loan-confirmation">
          <div class="confirmation-icon">✓</div>
          <h3>Awaiting finance verification</h3>
          <p>Reference: <strong>${escapeHtml(notification.reference)}</strong></p>
          <span class="status">Pending verification</span>
          <p class="form-note">This notification exists in memory for this demo session only. It has not been transmitted. In production, a finance officer must reconcile cleared funds before crediting an account.</p>
          <button class="btn btn-primary btn-wide" data-action="close">Done</button>
        </div>
      </div></div>`;
    } catch(error) {
      showActionError(error.message);
      return;
    }
    bindInteractions();
  });
}

function showActionError(message) {
  const body=modalRoot.querySelector(".modal-body");
  if (!body) return;
  const alert=document.createElement("p");
  alert.className="action-error";
  alert.setAttribute("role","alert");
  alert.textContent=message;
  body.prepend(alert);
}

function reviewMembershipModal(applicationId) {
  const application=workflowStore.snapshot().membershipApplications.find((item)=>item.id===applicationId);
  if(!application) return showActionError("Membership application was not found.");
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Review membership application</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body">
    <dl class="detail-list"><div><dt>Reference</dt><dd>${escapeHtml(application.reference)}</dd></div><div><dt>Applicant</dt><dd>${escapeHtml(application.fullName)}</dd></div><div><dt>Phone / email</dt><dd>${escapeHtml(application.phone)} · ${escapeHtml(application.email)}</dd></div><div><dt>Date of birth / gender</dt><dd>${escapeHtml(application.dateOfBirth)} · ${escapeHtml(application.gender)}</dd></div><div><dt>Occupation / next of kin</dt><dd>${escapeHtml(application.occupation)} · ${escapeHtml(application.nextOfKin)}</dd></div><div><dt>Identification</dt><dd>${escapeHtml(application.identificationType)} · ${escapeHtml(application.identificationNumber)}</dd></div><div><dt>Documents received (demo filenames)</dt><dd>${escapeHtml(application.passportPhoto)} · ${escapeHtml(application.identificationDocument)}</dd></div></dl>
    <form id="membership-review-form"><div class="form-grid"><div class="field"><label for="membership-decision">Decision</label><select id="membership-decision" name="decision"><option>Under review</option><option>Awaiting additional information</option><option>Rejected</option><option>Approved</option></select></div><div class="field full"><label for="membership-note">Decision note / required clarification</label><textarea id="membership-note" name="note" rows="2"></textarea></div><div class="field full"><label><input type="checkbox" name="phoneVerified"> Phone number verified by an authorised officer</label></div><div class="field full"><p class="form-note">Approval assigns a membership number and activates the record. This demo does not enforce staff roles or dual approval.</p><button class="btn btn-primary btn-wide" type="submit">Save review decision</button></div></div></form>
  </div></div></div>`;
  bindInteractions();
  document.getElementById("membership-review-form").addEventListener("submit",(event)=>{
    event.preventDefault();
    const form=event.currentTarget;
    const decision=form.elements.decision.value;
    const note=form.elements.note.value.trim();
    const verified=form.elements.phoneVerified.checked;
    if((decision==="Rejected"||decision==="Awaiting additional information")&&!note) return showActionError("Enter the rejection reason or information requested.");
    try { workflowStore.reviewMembership(applicationId,decision,note,verified); adminPage("members"); }
    catch(error) { showActionError(error.message); }
  });
}

function reviewPaymentModal(paymentId) {
  const payment=workflowStore.snapshot().paymentNotifications.find((item)=>item.id===paymentId);
  if(!payment) return showActionError("Payment notification was not found.");
  if(!["Pending","Awaiting clarification"].includes(payment.status)) {
    modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal" style="width:min(500px,100%)"><div class="modal-header"><h3>Payment already processed</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><p>${escapeHtml(payment.reference)} is ${escapeHtml(payment.status)}.</p><p class="form-note">${escapeHtml(payment.verificationNote||"")} ${payment.receipt?`Receipt: ${escapeHtml(payment.receipt)}`:""}</p><button class="btn btn-primary btn-wide" data-action="close">Close</button></div></div></div>`;
    bindInteractions();
    return;
  }
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Reconcile payment notification</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body">
    <dl class="detail-list"><div><dt>System reference</dt><dd>${escapeHtml(payment.reference)}</dd></div><div><dt>Member / category</dt><dd>${escapeHtml(payment.memberName)} · ${escapeHtml(payment.category)}</dd></div><div><dt>Declared amount / transfer date</dt><dd>${formatNaira(payment.amount)} · ${escapeHtml(payment.transferDate)}</dd></div><div><dt>Sending bank / bank reference</dt><dd>${escapeHtml(payment.bank)} · ${escapeHtml(payment.bankReference)}</dd></div><div><dt>Evidence filename</dt><dd>${escapeHtml(payment.evidenceName||"Not supplied")}</dd></div></dl>
    <form id="payment-review-form"><div class="form-grid"><div class="field"><label for="payment-decision">Decision</label><select id="payment-decision" name="decision"><option>Verified</option><option>Awaiting clarification</option><option>Rejected</option></select></div><div class="field"><label for="cleared-date">Actual funds-cleared date</label><input id="cleared-date" name="clearedDate" type="date"></div><div class="field full"><label for="payment-review-note">Review note / reason</label><textarea id="payment-review-note" name="note" rows="2" placeholder="Required for rejection or clarification"></textarea></div><div class="field full"><p class="form-note">Verify only after matching the actual bank statement. Verification posts to the selected ledger and creates a receipt. Duplicate bank references are blocked.</p><button class="btn btn-primary btn-wide" type="submit">Save verification decision</button></div></div></form>
  </div></div></div>`;
  bindInteractions();
  document.getElementById("payment-review-form").addEventListener("submit",(event)=>{
    event.preventDefault();
    const form=event.currentTarget;
    try {
      workflowStore.reviewPayment(paymentId,form.elements.decision.value,{clearedDate:form.elements.clearedDate.value,note:form.elements.note.value});
      adminPage("payments");
    } catch(error) { showActionError(error.message); }
  });
}

function reviewLoanModal(loanId) {
  const loan=workflowStore.snapshot().loans.find((item)=>item.id===loanId);
  if(!loan) return showActionError("Loan application was not found.");
  if(loan.status==="Approved") {
    modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Authorised loan disbursement</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><p>${escapeHtml(loan.reference)} · ${escapeHtml(loan.memberName)} · ${formatNaira(loan.amount)}</p><p class="form-note">This is a separate step after approval. In production, a different authorised user must confirm the disbursement. The demo schedule is principal-only and does not apply interest.</p><form id="loan-disbursement-form"><div class="field"><label for="disbursement-date">Disbursement date</label><input id="disbursement-date" name="date" type="date" required></div><button class="btn btn-primary btn-wide" type="submit" style="margin-top:16px">Record demo disbursement</button></form></div></div></div>`;
    bindInteractions();
    document.getElementById("loan-disbursement-form").addEventListener("submit",(event)=>{event.preventDefault();try{workflowStore.disburseLoan(loanId,event.currentTarget.elements.date.value);adminPage("loans");}catch(error){showActionError(error.message);}});
    return;
  }
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Loan application review</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body">
    <dl class="detail-list"><div><dt>Reference / member</dt><dd>${escapeHtml(loan.reference)} · ${escapeHtml(loan.memberName)}</dd></div><div><dt>Loan type / amount</dt><dd>${escapeHtml(loan.type)} · ${formatNaira(loan.amount)}</dd></div><div><dt>Purpose / requested period</dt><dd>${escapeHtml(loan.purpose)} · ${loan.termMonths} months</dd></div><div><dt>Guarantor / documents</dt><dd>${escapeHtml(loan.guarantor)} · ${escapeHtml((loan.supportingDocumentNames||[]).join(", ")||"None supplied")}</dd></div><div><dt>Member savings / existing balance</dt><dd>${formatNaira(workflowStore.snapshot().members.find((item)=>item.id===loan.memberId)?.savings)} / ${formatNaira(workflowStore.snapshot().members.find((item)=>item.id===loan.memberId)?.loanBalance)}</dd></div></dl>
    <form id="loan-review-form"><div class="form-grid"><div class="field"><label for="loan-review-decision">Review status</label><select id="loan-review-decision" name="decision"><option>Under review</option><option>Awaiting additional information</option><option>Rejected</option><option>Approved</option></select></div><div class="field full"><label for="loan-review-note">Credit assessment / decision note</label><textarea id="loan-review-note" name="note" rows="2"></textarea></div><div class="field full"><p class="form-note">This demo does not enforce eligibility policies, role-based access or maker-checker separation. Approval is not disbursement.</p><button class="btn btn-primary btn-wide" type="submit">Save review</button></div></div></form>
  </div></div></div>`;
  bindInteractions();
  document.getElementById("loan-review-form").addEventListener("submit",(event)=>{event.preventDefault();const form=event.currentTarget;const decision=form.elements.decision.value;const note=form.elements.note.value.trim();if((decision==="Rejected"||decision==="Awaiting additional information")&&!note)return showActionError("Enter a rejection reason or the additional information required.");try{workflowStore.reviewLoan(loanId,decision,note);adminPage("loans");}catch(error){showActionError(error.message);}});
}

function reviewWithdrawalModal(requestId) {
  const item=workflowStore.snapshot().withdrawalRequests.find((request)=>request.id===requestId);
  if(!item) return showActionError("Withdrawal request was not found.");
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Review savings withdrawal</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><p>${escapeHtml(item.memberName)} requested ${formatNaira(item.amount)}.</p><form id="withdrawal-review-form"><div class="field"><label for="withdrawal-decision">Decision</label><select id="withdrawal-decision" name="decision"><option>Approved</option><option>Rejected</option></select></div><div class="field"><label for="withdrawal-note">Decision reason</label><textarea id="withdrawal-note" name="note" rows="2" required></textarea></div><button class="btn btn-primary btn-wide" type="submit" style="margin-top:16px">Save decision</button></form><p class="form-note">Approval changes the member savings balance in this demo. Production requires authorised maker-checker controls.</p></div></div></div>`;
  bindInteractions();
  document.getElementById("withdrawal-review-form").addEventListener("submit",(event)=>{event.preventDefault();const form=event.currentTarget;try{workflowStore.reviewWithdrawal(requestId,form.elements.decision.value,form.elements.note.value);adminPage("savings");}catch(error){showActionError(error.message);}});
}

function requestWithdrawalModal() {
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Request a savings withdrawal</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><form id="withdrawal-form"><div class="field"><label for="withdrawal-amount">Amount (₦)</label><input id="withdrawal-amount" name="amount" type="number" min="1" step="1" required></div><div class="field"><label for="withdrawal-reason">Reason</label><textarea id="withdrawal-reason" name="reason" rows="3" required></textarea></div><p class="form-note">This request does not change your savings balance until an authorised officer reviews it.</p><button class="btn btn-primary btn-wide" type="submit">Submit withdrawal request</button></form></div></div></div>`;
  bindInteractions();
  document.getElementById("withdrawal-form").addEventListener("submit",(event)=>{event.preventDefault();const form=event.currentTarget;try{const request=workflowStore.submitWithdrawal({memberId:workflowStore.DEMO_MEMBER_ID,amount:form.elements.amount.value,reason:form.elements.reason.value});modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Withdrawal request submitted</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body loan-confirmation"><div class="confirmation-icon">✓</div><p>${escapeHtml(request.reference)} · ${formatNaira(request.amount)}</p><span class="status">Pending approval</span><button class="btn btn-primary btn-wide" data-action="close">Done</button></div></div></div>`;bindInteractions();}catch(error){showActionError(error.message);}});
}

function reviewSolarModal(goalId) {
  const goal=workflowStore.snapshot().solarGoals.find((item)=>item.id===goalId);
  if(!goal) return showActionError("Solar goal was not found.");
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Solar allocation review</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><p>${escapeHtml(goal.packageName)} · ${formatNaira(goal.verifiedContributions)} / ${formatNaira(goal.packagePrice)} verified</p><form id="solar-review-form"><div class="field"><label for="solar-decision">Decision</label><select id="solar-decision" name="decision"><option>Approved</option><option>Awaiting clarification</option><option>Rejected</option></select></div><div class="field"><label for="solar-note">Decision note</label><textarea id="solar-note" name="note" rows="2"></textarea></div><button class="btn btn-primary btn-wide" type="submit" style="margin-top:16px">Save management decision</button></form></div></div></div>`;
  bindInteractions();
  document.getElementById("solar-review-form").addEventListener("submit",(event)=>{event.preventDefault();const form=event.currentTarget;const decision=form.elements.decision.value;const note=form.elements.note.value.trim();if(decision!=="Approved"&&!note)return showActionError("Enter a reason or clarification request.");try{workflowStore.reviewSolarAllocation(goalId,decision,note);adminPage("solar");}catch(error){showActionError(error.message);}});
}

function trackSolarModal(goalId) {
  const goal=workflowStore.snapshot().solarGoals.find((item)=>item.id===goalId);
  if(!goal) return showActionError("Solar goal was not found.");
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Update delivery and installation</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><form id="solar-tracking-form"><div class="field"><label for="delivery-status">Delivery status</label><select id="delivery-status" name="delivery"><option>Not scheduled</option><option>Scheduled</option><option>Delivered</option></select></div><div class="field"><label for="installation-status">Installation status</label><select id="installation-status" name="installation"><option>Not scheduled</option><option>Scheduled</option><option>Installed</option></select></div><button class="btn btn-primary btn-wide" type="submit" style="margin-top:16px">Save tracking update</button></form></div></div></div>`;
  const form=document.getElementById("solar-tracking-form");
  form.elements.delivery.value=goal.deliveryStatus;
  form.elements.installation.value=goal.installationStatus;
  bindInteractions();
  form.addEventListener("submit",(event)=>{event.preventDefault();const delivery=form.elements.delivery.value;const installation=form.elements.installation.value;if(installation==="Installed"&&delivery!=="Delivered")return showActionError("Record delivery as Delivered before marking installation as installed.");try{workflowStore.updateSolarTracking(goalId,"deliveryStatus",delivery);workflowStore.updateSolarTracking(goalId,"installationStatus",installation);adminPage("solar");}catch(error){showActionError(error.message);}});
}

function showLoanSchedule(loanId) {
  const loan=workflowStore.snapshot().loans.find((item)=>item.id===loanId);
  if(!loan) return showActionError("Loan record was not found.");
  modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-header"><h3>Repayment schedule · ${escapeHtml(loan.reference)}</h3><button class="modal-close" data-action="close" aria-label="Close">×</button></div><div class="modal-body"><p class="form-note">Principal-only demo schedule; it is not a repayment agreement. Actual service charges and terms require approved policy.</p><div class="table-wrap"><table class="table"><thead><tr><th>Installment</th><th>Due date</th><th>Principal amount</th><th>Status</th></tr></thead><tbody>${loan.schedule.map((item)=>`<tr><td>${item.installment}</td><td>${escapeHtml(item.dueDate)}</td><td>${formatNaira(item.amount)}</td><td>${escapeHtml(item.status)}</td></tr>`).join("")}</tbody></table></div></div></div></div>`;
  bindInteractions();
}

function bindInteractions() {
  const addClickHandler = (element, handler) => {
    if (boundClickElements.has(element)) return;
    boundClickElements.add(element);
    element.addEventListener("click", handler);
  };

  const menuButton = document.querySelector(".menu-button");
  const primaryNavigation = document.getElementById("primary-navigation");
  if (menuButton && primaryNavigation) {
    const closeMenu = () => {
      primaryNavigation.classList.remove("is-open");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.setAttribute("aria-label", "Open menu");
    };

    addClickHandler(menuButton, () => {
      const isOpen = primaryNavigation.classList.toggle("is-open");
      menuButton.setAttribute("aria-expanded", String(isOpen));
      menuButton.setAttribute("aria-label", isOpen ? "Close menu" : "Open menu");
    });

    primaryNavigation.querySelectorAll("a").forEach((link) => {
      addClickHandler(link, closeMenu);
    });
  }

  document.querySelectorAll("[data-view]").forEach((el) => addClickHandler(el, (event) => {
    event.preventDefault();
    const view = el.dataset.view;
    if (view === "public") publicPage();
    if (view === "login") loginPage();
    if (view === "member") memberPage();
    if (view === "admin") adminPage();
  }));
  document.querySelectorAll("[data-section]").forEach((el) => addClickHandler(el, () => {
    const section=el.dataset.section;
    if(currentPortalRole==="member") memberPage(section);
    if(currentPortalRole==="admin") adminPage(section);
  }));
  document.querySelectorAll("[data-action]").forEach((el) => addClickHandler(el, () => {
    const action = el.dataset.action;
    if (action === "join") membershipModal();
    if (action === "close") {
      modalRoot.innerHTML = "";
      refreshCurrentPortal();
    }
    if (action === "payment") paymentModal(el.dataset.category || "Monthly savings");
    if (action === "solar") solarPlanModal();
    if (action === "solar-start") {
      const option=document.getElementById("solar-package")?.selectedOptions[0];
      try {
        workflowStore.startSolarGoal(workflowStore.DEMO_MEMBER_ID,option?.value,option?.textContent.split(" · ")[0],Number(option?.dataset.price));
        solarPlanModal();
      } catch(error) { showActionError(error.message); }
    }
    if (action === "loan") loanApplicationModal();
    if (action === "withdrawal") requestWithdrawalModal();
    if (action === "review-payment") reviewPaymentModal(el.dataset.id);
    if (action === "review-membership") reviewMembershipModal(el.dataset.id);
    if (action === "review-loan") reviewLoanModal(el.dataset.id);
    if (action === "review-withdrawal") reviewWithdrawalModal(el.dataset.id);
    if (action === "review-solar") reviewSolarModal(el.dataset.id);
    if (action === "track-solar") trackSolarModal(el.dataset.id);
    if (action === "request-solar") {
      try { workflowStore.requestSolarAllocation(el.dataset.id); memberPage("solar"); }
      catch(error) { showActionError(error.message); }
    }
    if (action === "loan-schedule") showLoanSchedule(el.dataset.id);
    if (action === "print-statement") window.print();
  }));
}

window.SAMCOSPublicPage = publicPage;
window.SAMCOSPublicPage();
window.SAMCOSAuth.bootstrap();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
