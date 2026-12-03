const assert = require("node:assert/strict");
const workflows = require("./workflow-store.js");

function expectError(run, message) {
  assert.throws(run, new RegExp(message));
}

workflows.reset();
const memberId = workflows.DEMO_MEMBER_ID;

const paymentBeforeDate = workflows.submitPayment({
  memberId,
  category: "Monthly savings",
  amount: 5000,
  transferDate: "2026-12-01",
  bank: "Demo Bank",
  bankReference: "SAVE-REF-01"
});
assert.equal(workflows.snapshot().members[0].savings, 185500);
expectError(
  () => workflows.reviewPayment(paymentBeforeDate.id, "Verified", {}),
  "date funds cleared"
);
workflows.reviewPayment(paymentBeforeDate.id, "Verified", { clearedDate: "2026-12-02" });
assert.equal(workflows.snapshot().members[0].savings, 190500);
assert.ok(workflows.snapshot().transactions.some((item) => item.receipt));

const duplicateOne = workflows.submitPayment({
  memberId, category: "Shares", amount: 1000, transferDate: "2026-12-01", bank: "Demo Bank", bankReference: "DUP-REF"
});
const duplicateTwo = workflows.submitPayment({
  memberId, category: "Shares", amount: 1000, transferDate: "2026-12-01", bank: "Demo Bank", bankReference: " dup-ref "
});
workflows.reviewPayment(duplicateOne.id, "Verified", { clearedDate: "2026-12-02" });
expectError(
  () => workflows.reviewPayment(duplicateTwo.id, "Verified", { clearedDate: "2026-12-02" }),
  "already been credited"
);

const application = workflows.submitMembership({
  fullName: "Test Applicant",
  phone: "08000000000",
  email: "applicant@example.test",
  dateOfBirth: "1990-01-01",
  gender: "Prefer not to say",
  occupation: "Test",
  nextOfKin: "Test Contact",
  identificationType: "NIN",
  identificationNumber: "TEST-ID",
  address: "Demo address"
});
expectError(
  () => workflows.reviewMembership(application.id, "Approved"),
  "Verify the applicant"
);
workflows.reviewMembership(application.id, "Approved", "Contact verified", true);
assert.equal(workflows.snapshot().membershipApplications[0].status, "Approved");
assert.equal(workflows.snapshot().members.length, 2);
expectError(
  () => workflows.reviewMembership(application.id, "Approved", "Second approval", true),
  "final decision"
);

const loan = workflows.submitLoan({
  memberId, type: "General cooperative loan", amount: 120000, termMonths: 12,
  purpose: "Demo purpose", guarantor: "Demo guarantor"
});
expectError(
  () => workflows.reviewLoan(loan.id, "Approved", "Skip review"),
  "under review"
);
expectError(
  () => workflows.disburseLoan(loan.id, "2026-12-02"),
  "Only an approved loan"
);
workflows.reviewLoan(loan.id, "Under review", "Eligibility check");
workflows.reviewLoan(loan.id, "Approved", "Approved for demo");
assert.equal(workflows.snapshot().members[0].loanBalance, 320000);
workflows.disburseLoan(loan.id, "2026-12-02");
const disbursed = workflows.snapshot().loans.find((item) => item.id === loan.id);
assert.equal(disbursed.status, "Active repayment");
assert.equal(disbursed.balance, 120000);
assert.equal(disbursed.schedule.length, 12);
assert.equal(disbursed.schedule.reduce((sum, item) => sum + item.amount, 0), 120000);

const solar = workflows.snapshot().solarGoals[0];
expectError(
  () => workflows.requestSolarAllocation(solar.id),
  "fully funded"
);
const solarPayment = workflows.submitPayment({
  memberId, category: "Solar contribution", amount: 240000,
  transferDate: "2026-12-02", bank: "Demo Bank", bankReference: "SOLAR-FULL-01"
});
workflows.reviewPayment(solarPayment.id, "Verified", { clearedDate: "2026-12-02" });
assert.equal(workflows.snapshot().solarGoals[0].verifiedContributions, solar.packagePrice);
workflows.requestSolarAllocation(solar.id);
workflows.reviewSolarAllocation(solar.id, "Approved", "Management approval recorded");
expectError(
  () => workflows.updateSolarTracking(solar.id, "installationStatus", "Installed"),
  "Record delivery"
);
workflows.updateSolarTracking(solar.id, "deliveryStatus", "Delivered");
workflows.updateSolarTracking(solar.id, "installationStatus", "Installed");
assert.equal(workflows.snapshot().solarGoals[0].installationStatus, "Installed");
assert.equal(workflows.snapshot().solarGoals[0].status, "Completed");
expectError(
  () => workflows.updateSolarTracking(solar.id, "deliveryStatus", "Scheduled"),
  "Completed solar installation"
);

const withdrawal = workflows.submitWithdrawal({ memberId, amount: 10000, reason: "Demo request" });
workflows.reviewWithdrawal(withdrawal.id, "Approved", "Approved in demo");
assert.equal(workflows.snapshot().members[0].savings, 180500);

assert.ok(workflows.snapshot().auditLog.length >= 10);
console.log("Workflow transition checks passed");
