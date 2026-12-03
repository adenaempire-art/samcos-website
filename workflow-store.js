(function (root, factory) {
  const store = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = store;
  root.SAMCOSWorkflowStore = store;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DEMO_MEMBER_ID = "member-amina";
  let state;

  function makeInitialState() {
    return {
      demoOnly: true,
      members: [{
        id: DEMO_MEMBER_ID,
        fullName: "Amina Okafor",
        memberNumber: "SAMCOS/00124",
        status: "Active",
        phone: "0800 000 0124",
        email: "amina@example.test",
        shares: 240,
        shareCapital: 240000,
        savings: 185500,
        solarContributions: 510000,
        loanBalance: 320000
      }],
      membershipApplications: [],
      withdrawalRequests: [],
      paymentNotifications: [{
        id: "payment-seed-1",
        reference: "SMC-260477",
        memberId: DEMO_MEMBER_ID,
        memberName: "Amina Okafor",
        category: "Shares",
        amount: 10000,
        transferDate: "2026-12-01",
        bank: "Example Bank",
        bankReference: "DEMO-SHARE-REF-01",
        evidenceName: "demo-receipt.png",
        status: "Pending",
        createdAt: "2026-12-01T10:00:00.000Z",
        demoSeed: true
      }],
      loans: [{
        id: "loan-seed-1",
        reference: "SAM-LOAN-DEMO1",
        memberId: DEMO_MEMBER_ID,
        memberName: "Amina Okafor",
        type: "General cooperative loan",
        amount: 400000,
        purpose: "Existing demo loan",
        termMonths: 24,
        guarantor: "Demo guarantor",
        status: "Active repayment",
        balance: 320000,
        repayments: []
      }],
      solarGoals: [{
        id: "solar-seed-1",
        memberId: DEMO_MEMBER_ID,
        packageId: "hybrid-35",
        packageName: "3.5kVA Hybrid Solar Package",
        packagePrice: 750000,
        verifiedContributions: 510000,
        status: "Active",
        allocationStatus: "Not requested",
        deliveryStatus: "Not scheduled",
        installationStatus: "Not scheduled",
        demoSeed: true
      }],
      transactions: [
        { reference: "SMC-260512", memberId: DEMO_MEMBER_ID, category: "Monthly savings", amount: 5000, status: "Verified", date: "2026-11-28", receipt: "RCPT-DEMO-0512" },
        { reference: "SMC-260498", memberId: DEMO_MEMBER_ID, category: "Solar contribution", amount: 25000, status: "Verified", date: "2026-11-24", receipt: "RCPT-DEMO-0498" },
        { reference: "SMC-260461", memberId: DEMO_MEMBER_ID, category: "Loan repayment", amount: 18500, status: "Verified", date: "2026-11-18", receipt: "RCPT-DEMO-0461" }
      ],
      auditLog: []
    };
  }

  function getState() {
    if (!state) state = makeInitialState();
    return state;
  }

  function snapshot() {
    return JSON.parse(JSON.stringify(getState()));
  }

  function findMember(memberId) {
    const member = getState().members.find((item) => item.id === memberId);
    if (!member) throw new Error("Member record was not found.");
    return member;
  }

  function recordAudit(action, recordType, recordId, details) {
    getState().auditLog.unshift({
      id: `audit-${Date.now()}-${getState().auditLog.length}`,
      action,
      recordType,
      recordId,
      details,
      at: new Date().toISOString()
    });
  }

  function makeReference(prefix, collection) {
    const next = collection.length + 1;
    return `${prefix}-${new Date().getFullYear()}-${String(next).padStart(5, "0")}`;
  }

  function submitMembership(data) {
    const application = {
      ...data,
      id: `membership-${Date.now()}-${getState().membershipApplications.length}`,
      reference: makeReference("SAM", getState().membershipApplications),
      status: "Submitted",
      phoneVerified: false,
      submittedAt: new Date().toISOString(),
      decisionNote: ""
    };
    getState().membershipApplications.unshift(application);
    recordAudit("Application submitted", "membership application", application.id, application.reference);
    return application;
  }

  function reviewMembership(applicationId, decision, note = "", phoneVerified = false) {
    const application = getState().membershipApplications.find((item) => item.id === applicationId);
    if (!application) throw new Error("Membership application was not found.");
    if (!["Under review", "Approved", "Rejected", "Awaiting additional information"].includes(decision)) {
      throw new Error("Choose a valid membership decision.");
    }
    if (application.status === "Approved" || application.status === "Rejected") {
      throw new Error("This membership application already has a final decision.");
    }
    if (decision === "Approved" && !phoneVerified) {
      throw new Error("Verify the applicant's phone number before approving membership.");
    }
    if (phoneVerified) application.phoneVerified = true;
    application.status = decision;
    application.decisionNote = note;
    if (decision === "Approved") {
      const memberNumber = `SAMCOS/${String(getState().members.length + 1).padStart(5, "0")}`;
      const member = {
        id: `member-${Date.now()}`,
        fullName: application.fullName,
        memberNumber,
        status: "Active",
        phone: application.phone,
        email: application.email,
        shares: 0,
        shareCapital: 0,
        savings: 0,
        solarContributions: 0,
        loanBalance: 0
      };
      application.memberId = member.id;
      application.memberNumber = memberNumber;
      getState().members.push(member);
    }
    recordAudit(`Membership ${decision.toLowerCase()}`, "membership application", application.id, note);
    return application;
  }

  function submitPayment(data) {
    const member = findMember(data.memberId || DEMO_MEMBER_ID);
    const amount = Number(data.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Enter a valid payment amount.");
    const bankReference = String(data.bankReference || "").trim();
    if (!bankReference) throw new Error("A bank reference is required.");
    if (!data.transferDate || !String(data.bank || "").trim()) throw new Error("Transfer date and sending bank are required.");
    if (!["Shares","Monthly savings","Voluntary savings","Solar contribution","Loan repayment"].includes(data.category)) {
      throw new Error("Choose a valid payment category.");
    }
    const payment = {
      ...data,
      id: `payment-${Date.now()}-${getState().paymentNotifications.length}`,
      reference: makeReference("SAM-PAY", getState().paymentNotifications),
      memberId: member.id,
      memberName: member.fullName,
      amount,
      bankReference,
      status: "Pending",
      createdAt: new Date().toISOString(),
      verificationNote: "",
      receipt: ""
    };
    getState().paymentNotifications.unshift(payment);
    recordAudit("Payment notification submitted", "payment notification", payment.id, payment.reference);
    return payment;
  }

  function reviewPayment(paymentId, decision, details = {}) {
    const payment = getState().paymentNotifications.find((item) => item.id === paymentId);
    if (!payment) throw new Error("Payment notification was not found.");
    if (payment.status !== "Pending" && payment.status !== "Awaiting clarification") {
      throw new Error("This payment notification has already been processed.");
    }
    if (!["Verified", "Rejected", "Awaiting clarification"].includes(decision)) {
      throw new Error("Choose a valid payment verification decision.");
    }
    const note = String(details.note || "").trim();
    if (decision !== "Verified" && !note) throw new Error("Enter a reason or clarification request.");
    if (decision === "Verified") {
      const clearedDate = String(details.clearedDate || "").trim();
      if (!clearedDate) throw new Error("Record the date funds cleared before verification.");
      const normalizedReference = payment.bankReference.toLowerCase();
      const duplicate = getState().paymentNotifications.some((other) =>
        other.id !== payment.id &&
        other.status === "Verified" &&
        other.bankReference.toLowerCase() === normalizedReference
      );
      if (duplicate) throw new Error("This bank reference has already been credited.");
      const member = findMember(payment.memberId);
      if (payment.category === "Loan repayment" && payment.amount > member.loanBalance) {
        throw new Error("Repayment amount exceeds the member's outstanding loan balance.");
      }
      payment.status = "Verified";
      payment.clearedDate = clearedDate;
      payment.verifiedAt = new Date().toISOString();
      payment.verificationNote = note;
      payment.receipt = makeReference("RCPT", getState().transactions);
      if (payment.category === "Shares") {
        member.shareCapital += payment.amount;
        member.shares += Math.floor(payment.amount / 1000);
      } else if (payment.category === "Monthly savings" || payment.category === "Voluntary savings") {
        member.savings += payment.amount;
      } else if (payment.category === "Solar contribution") {
        member.solarContributions += payment.amount;
        const goal = getState().solarGoals.find((item) => item.memberId === member.id && item.status === "Active");
        if (goal) goal.verifiedContributions += payment.amount;
      } else if (payment.category === "Loan repayment") {
        member.loanBalance -= payment.amount;
        const loan = getState().loans.find((item) => item.memberId === member.id && item.balance > 0);
        if (loan) {
          loan.balance = Math.max(0, loan.balance - payment.amount);
          loan.status = loan.balance === 0 ? "Completed" : "Active repayment";
          loan.repayments.push({ amount: payment.amount, date: clearedDate, reference: payment.reference });
        }
      }
      getState().transactions.unshift({
        reference: payment.reference,
        memberId: member.id,
        category: payment.category,
        amount: payment.amount,
        status: "Verified",
        date: clearedDate,
        receipt: payment.receipt
      });
    } else {
      payment.status = decision;
      payment.verificationNote = note;
      payment.reviewedAt = new Date().toISOString();
    }
    recordAudit(`Payment ${decision.toLowerCase()}`, "payment notification", payment.id, note || payment.clearedDate);
    return payment;
  }

  function submitLoan(data) {
    const member = findMember(data.memberId || DEMO_MEMBER_ID);
    const amount = Number(data.amount);
    const termMonths = Number(data.termMonths);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Enter a valid requested amount.");
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 120) throw new Error("Enter a repayment period from 1 to 120 months.");
    const loan = {
      ...data,
      id: `loan-${Date.now()}-${getState().loans.length}`,
      reference: makeReference("SAM-LOAN", getState().loans),
      memberId: member.id,
      memberName: member.fullName,
      amount,
      termMonths,
      status: "Submitted",
      balance: 0,
      repayments: [],
      submittedAt: new Date().toISOString(),
      reviewNote: "",
      schedule: []
    };
    getState().loans.unshift(loan);
    recordAudit("Loan application submitted", "loan application", loan.id, loan.reference);
    return loan;
  }

  function submitWithdrawal(data) {
    const member = findMember(data.memberId || DEMO_MEMBER_ID);
    const amount = Number(data.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Enter a valid withdrawal amount.");
    const alreadyRequested = getState().withdrawalRequests
      .filter((item) => item.memberId === member.id && item.status === "Pending")
      .reduce((total, item) => total + item.amount, 0);
    if (amount + alreadyRequested > member.savings) throw new Error("Requested amount exceeds available savings after pending withdrawal requests.");
    const request = {
      id: `withdrawal-${Date.now()}-${getState().withdrawalRequests.length}`,
      reference: makeReference("SAM-WD", getState().withdrawalRequests),
      memberId: member.id,
      memberName: member.fullName,
      amount,
      reason: String(data.reason || "").trim(),
      status: "Pending",
      requestedAt: new Date().toISOString(),
      reviewNote: ""
    };
    getState().withdrawalRequests.unshift(request);
    recordAudit("Savings withdrawal requested", "withdrawal request", request.id, request.reference);
    return request;
  }

  function reviewWithdrawal(requestId, decision, note = "") {
    const request = getState().withdrawalRequests.find((item) => item.id === requestId);
    if (!request) throw new Error("Withdrawal request was not found.");
    if (request.status !== "Pending") throw new Error("This withdrawal request has already been processed.");
    if (!["Approved", "Rejected"].includes(decision)) throw new Error("Choose approve or reject.");
    if (!String(note).trim()) throw new Error("Enter the decision reason.");
    if (decision === "Approved") {
      const member = findMember(request.memberId);
      if (request.amount > member.savings) throw new Error("Available savings have changed; the request cannot be approved.");
      member.savings -= request.amount;
      getState().transactions.unshift({
        reference: request.reference,
        memberId: member.id,
        category: "Savings withdrawal",
        amount: request.amount,
        status: "Approved",
        date: new Date().toISOString().slice(0, 10),
        receipt: ""
      });
    }
    request.status = decision;
    request.reviewNote = String(note).trim();
    request.reviewedAt = new Date().toISOString();
    recordAudit(`Savings withdrawal ${decision.toLowerCase()}`, "withdrawal request", request.id, request.reviewNote);
    return request;
  }

  function reviewLoan(loanId, decision, note = "") {
    const loan = getState().loans.find((item) => item.id === loanId);
    if (!loan) throw new Error("Loan application was not found.");
    if (!["Under review", "Awaiting additional information", "Approved", "Rejected"].includes(decision)) {
      throw new Error("Choose a valid loan review status.");
    }
    if (["Approved", "Disbursed", "Active repayment", "Completed", "Rejected"].includes(loan.status)) {
      throw new Error("This loan application can no longer be reviewed.");
    }
    if (decision === "Approved" && loan.status !== "Under review") {
      throw new Error("Move the application to under review and complete the credit assessment before approval.");
    }
    if (decision === "Rejected" && !String(note).trim()) throw new Error("Enter a reason for rejection.");
    loan.status = decision;
    loan.reviewNote = String(note).trim();
    loan.reviewedAt = new Date().toISOString();
    recordAudit(`Loan ${decision.toLowerCase()}`, "loan application", loan.id, loan.reviewNote);
    return loan;
  }

  function disburseLoan(loanId, disbursementDate) {
    const loan = getState().loans.find((item) => item.id === loanId);
    if (!loan) throw new Error("Loan application was not found.");
    if (loan.status !== "Approved") throw new Error("Only an approved loan may be disbursed.");
    if (!disbursementDate) throw new Error("Record the disbursement date.");
    loan.status = "Active repayment";
    loan.disbursedAt = disbursementDate;
    loan.balance = loan.amount;
    findMember(loan.memberId).loanBalance += loan.amount;
    const monthlyAmount = Math.ceil(loan.amount / loan.termMonths);
    const start = new Date(`${disbursementDate}T12:00:00`);
    loan.schedule = Array.from({ length: loan.termMonths }, (_, index) => {
      const due = new Date(start);
      due.setMonth(due.getMonth() + index + 1);
      return {
        installment: index + 1,
        dueDate: due.toISOString().slice(0, 10),
        amount: index === loan.termMonths - 1
          ? loan.amount - monthlyAmount * (loan.termMonths - 1)
          : monthlyAmount,
        status: "Due"
      };
    });
    recordAudit("Loan disbursed", "loan", loan.id, disbursementDate);
    return loan;
  }

  function startSolarGoal(memberId, packageId, packageName, packagePrice) {
    const member = findMember(memberId || DEMO_MEMBER_ID);
    const amount = Number(packagePrice);
    if (!packageId || !packageName || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error("Choose a valid approved solar package.");
    }
    const existing = getState().solarGoals.find((item) => item.memberId === member.id && item.status === "Active");
    if (existing) throw new Error("You already have an active solar savings goal.");
    const goal = {
      id: `solar-${Date.now()}-${getState().solarGoals.length}`,
      memberId: member.id,
      packageId,
      packageName,
      packagePrice: amount,
      verifiedContributions: 0,
      status: "Active",
      allocationStatus: "Not requested",
      deliveryStatus: "Not scheduled",
      installationStatus: "Not scheduled"
    };
    getState().solarGoals.unshift(goal);
    recordAudit("Solar savings goal started", "solar goal", goal.id, packageId);
    return goal;
  }

  function requestSolarAllocation(goalId) {
    const goal = getState().solarGoals.find((item) => item.id === goalId);
    if (!goal) throw new Error("Solar savings goal was not found.");
    if (goal.status !== "Active") throw new Error("Only an active solar savings goal can request equipment allocation.");
    if (goal.verifiedContributions < goal.packagePrice) throw new Error("The package must be fully funded by verified contributions before requesting allocation.");
    if (goal.allocationStatus !== "Not requested") throw new Error("An equipment allocation request already exists.");
    goal.allocationStatus = "Pending management review";
    goal.allocationRequestedAt = new Date().toISOString();
    recordAudit("Solar allocation requested", "solar goal", goal.id, goal.packageName);
    return goal;
  }

  function reviewSolarAllocation(goalId, decision, note = "") {
    const goal = getState().solarGoals.find((item) => item.id === goalId);
    if (!goal) throw new Error("Solar savings goal was not found.");
    if (goal.allocationStatus !== "Pending management review") throw new Error("This solar request is not awaiting management review.");
    if (!["Approved", "Rejected", "Awaiting clarification"].includes(decision)) throw new Error("Choose a valid solar request decision.");
    if (decision === "Approved" && goal.verifiedContributions < goal.packagePrice) {
      throw new Error("The package must remain fully funded before management can approve allocation.");
    }
    if (decision !== "Approved" && !String(note).trim()) throw new Error("Enter a reason or clarification request.");
    goal.allocationStatus = decision;
    goal.allocationNote = String(note).trim();
    recordAudit(`Solar allocation ${decision.toLowerCase()}`, "solar goal", goal.id, goal.allocationNote);
    return goal;
  }

  function updateSolarTracking(goalId, field, value) {
    const goal = getState().solarGoals.find((item) => item.id === goalId);
    if (!goal) throw new Error("Solar savings goal was not found.");
    const allowed = {
      deliveryStatus: ["Not scheduled", "Scheduled", "Delivered"],
      installationStatus: ["Not scheduled", "Scheduled", "Installed"]
    };
    if (!allowed[field] || !allowed[field].includes(value)) throw new Error("Invalid solar delivery or installation status.");
    if (goal.allocationStatus !== "Approved") throw new Error("Management must approve equipment allocation before tracking delivery or installation.");
    if (goal.status === "Completed" && goal[field] !== value) throw new Error("Completed solar installation records cannot be changed.");
    const progress = { "Not scheduled": 0, Scheduled: 1, Delivered: 2, Installed: 2 };
    if (progress[value] < progress[goal[field]]) throw new Error("Solar delivery and installation statuses cannot move backwards.");
    if (field === "installationStatus" && value === "Installed" && goal.deliveryStatus !== "Delivered") {
      throw new Error("Record delivery as complete before marking installation as installed.");
    }
    if (field === "deliveryStatus" && value !== "Delivered" && goal.installationStatus === "Installed") {
      throw new Error("Delivery cannot be moved backwards after installation is complete.");
    }
    goal[field] = value;
    if (field === "installationStatus" && value === "Installed" && goal.deliveryStatus === "Delivered") {
      goal.status = "Completed";
    }
    recordAudit(`Solar ${field} updated`, "solar goal", goal.id, value);
    return goal;
  }

  function reset() {
    state = makeInitialState();
  }

  return {
    DEMO_MEMBER_ID,
    snapshot,
    submitMembership,
    reviewMembership,
    submitPayment,
    reviewPayment,
    submitLoan,
    submitWithdrawal,
    reviewWithdrawal,
    reviewLoan,
    disburseLoan,
    startSolarGoal,
    requestSolarAllocation,
    reviewSolarAllocation,
    updateSolarTracking,
    reset
  };
});
