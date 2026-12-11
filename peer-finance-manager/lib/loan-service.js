const { getDb } = require("../db/database");
const {
  DEFAULT_LOAN_ANNUAL_RATE,
  DEFAULT_LOAN_TERM_MONTHS,
  MIN_MEMBERSHIP_MONTHS_FOR_LOAN,
  REQUIRED_GUARANTORS,
  LATE_FEE_AMOUNT,
  TRANSACTION_TYPES,
} = require("./constants");
const { getMemberBalance, getMemberDepositAccountBalance, addTransaction } = require("./balance-service");
const { addMonths, addDays, monthsBetween } = require("./dates");

const FIRST_REPAYMENT_DAYS = 30;
const {
  snapshotCurrentPolicy,
  getPolicyForLoanRow,
  assessLateFeeOnce,
} = require("./loan-policy-service");

function getMemberDepositTotal(memberId) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM transactions
       WHERE member_id = ? AND type IN ('deposit', 'distribution')`
    )
    .get(memberId);
  return row.total;
}

function isEligibleForLoan(memberId, asOfDate) {
  const db = getDb();
  const member = db.prepare(`SELECT * FROM members WHERE id = ?`).get(memberId);
  if (!member) return { eligible: false, reason: "Member not found" };
  if (!member.joined_at) {
    return { eligible: false, reason: "Member join date unknown" };
  }
  const months = monthsBetween(member.joined_at, asOfDate);
  if (months < MIN_MEMBERSHIP_MONTHS_FOR_LOAN) {
    return {
      eligible: false,
      reason: `Member must be active for at least ${MIN_MEMBERSHIP_MONTHS_FOR_LOAN} months`,
    };
  }
  return { eligible: true };
}

function maxLoanAmount(borrowerId, guarantor1Id, guarantor2Id) {
  const borrowerDeposits = getMemberDepositAccountBalance(borrowerId);
  const g1 = getMemberDepositAccountBalance(guarantor1Id);
  const g2 = getMemberDepositAccountBalance(guarantor2Id);
  return borrowerDeposits + g1 + g2;
}

function depositCoverageBreakdown(borrowerId, guarantor1Id, guarantor2Id) {
  return {
    borrowerDeposits: roundMoney(getMemberDepositAccountBalance(borrowerId)),
    guarantor1Deposits: guarantor1Id ? roundMoney(getMemberDepositAccountBalance(guarantor1Id)) : null,
    guarantor2Deposits: guarantor2Id ? roundMoney(getMemberDepositAccountBalance(guarantor2Id)) : null,
  };
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function loanCoveredByDeposits(borrowerId, principal) {
  const deposits = getMemberDepositAccountBalance(borrowerId);
  const { getMemberAvailableDepositBalance } = require("./loan-collateral-service");
  const available = getMemberAvailableDepositBalance(borrowerId);
  return {
    covered: Number(principal) <= Number(available) + 0.005,
    depositBalance: roundMoney(deposits),
    availableBalance: roundMoney(available),
  };
}

function validateLoanApplication({
  borrowerId,
  principal,
  guarantor1Id,
  guarantor2Id,
  startDate,
}) {
  const errors = [];
  if (!borrowerId) errors.push("Borrower required");

  const coverage = borrowerId
    ? loanCoveredByDeposits(borrowerId, principal)
    : { covered: false, depositBalance: 0 };
  const hasBothGuarantors = Boolean(guarantor1Id) && Boolean(guarantor2Id);

  if (!coverage.covered && !hasBothGuarantors) {
    errors.push(
      "This amount is more than the member's contributions account. Two guarantors are required. Guarantor signing is not in this simple workflow yet."
    );
  }
  if (hasBothGuarantors) {
    if (guarantor1Id === borrowerId || guarantor2Id === borrowerId) {
      errors.push("Borrower cannot be their own guarantor");
    }
    if (guarantor1Id === guarantor2Id) {
      errors.push("Guarantors must be different members");
    }
  }

  const { assertActiveDirectoryMember } = require("./membership-status-service");
  try {
    if (borrowerId) {
      assertActiveDirectoryMember(borrowerId, { action: "New loans" });
    }
    if (guarantor1Id) {
      assertActiveDirectoryMember(guarantor1Id, { action: "Serving as guarantor" });
    }
    if (guarantor2Id) {
      assertActiveDirectoryMember(guarantor2Id, { action: "Serving as guarantor" });
    }
  } catch (err) {
    errors.push(err.message);
  }

  const eligibility = isEligibleForLoan(borrowerId, startDate);
  if (!eligibility.eligible) errors.push(eligibility.reason);

  let maxAmount = coverage.depositBalance;
  if (hasBothGuarantors) {
    maxAmount = maxLoanAmount(borrowerId, guarantor1Id, guarantor2Id);
    if (principal > maxAmount) {
      errors.push(
        `Loan amount exceeds maximum allowed (${maxAmount.toFixed(2)}). ` +
          `Cannot exceed the combined contributions of borrower and guarantors.`
      );
    }
  } else if (!coverage.covered) {
    maxAmount = coverage.depositBalance;
  }

  return {
    valid: errors.length === 0,
    errors,
    maxAmount,
    coveredByDeposits: coverage.covered,
    depositBalance: coverage.depositBalance,
  };
}

function firstRepaymentDueDate(startDate) {
  return addDays(startDate, FIRST_REPAYMENT_DAYS);
}

function generateAmortizationSchedule(principal, annualRate, termMonths, startDate) {
  const p = roundMoney(principal);
  const n = Math.max(1, Math.round(Number(termMonths) || DEFAULT_LOAN_TERM_MONTHS));
  const rate = Number(annualRate) || 0;
  const monthlyRate = rate / 12;
  const rawPayment =
    monthlyRate === 0
      ? p / n
      : (p * monthlyRate * Math.pow(1 + monthlyRate, n)) /
        (Math.pow(1 + monthlyRate, n) - 1);
  const payment = roundMoney(rawPayment);
  const firstDue = firstRepaymentDueDate(startDate);

  let balance = p;
  const installments = [];

  for (let i = 1; i <= n; i++) {
    const interest = roundMoney(balance * monthlyRate);
    let principalPart = i === n ? balance : roundMoney(payment - interest);
    if (principalPart > balance) principalPart = balance;
    const totalDue = i === n ? roundMoney(principalPart + interest) : payment;
    balance = roundMoney(Math.max(0, balance - principalPart));
    installments.push({
      installmentNumber: i,
      dueDate: addMonths(firstDue, i - 1),
      principalDue: principalPart,
      interestDue: interest,
      totalDue,
    });
  }

  return installments;
}

function summarizeSchedule(installments = []) {
  const monthlyPayment = installments[0] ? roundMoney(installments[0].totalDue) : 0;
  const totalPayable = roundMoney(installments.reduce((sum, row) => sum + Number(row.totalDue || 0), 0));
  const totalInterest = roundMoney(installments.reduce((sum, row) => sum + Number(row.interestDue || 0), 0));
  return { monthlyPayment, totalPayable, totalInterest, installmentCount: installments.length };
}

function createLoan({
  borrowerId,
  principal,
  annualRate = DEFAULT_LOAN_ANNUAL_RATE,
  termMonths = DEFAULT_LOAN_TERM_MONTHS,
  startDate,
  guarantor1Id,
  guarantor2Id,
  notes,
}) {
  const validation = validateLoanApplication({
    borrowerId,
    principal,
    guarantor1Id,
    guarantor2Id,
    startDate,
  });
  if (!validation.valid) {
    throw new Error(validation.errors.join("; "));
  }

  const db = getDb();
  const schedule = generateAmortizationSchedule(
    principal,
    annualRate,
    termMonths,
    startDate
  );
  const policySnap = snapshotCurrentPolicy();

  const create = db.transaction(() => {
    const loanResult = db
      .prepare(
        `INSERT INTO loans
          (borrower_id, principal, annual_rate, term_months, start_date,
           guarantor1_id, guarantor2_id, schedule_imported, notes,
           repayment_policy, late_fee_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .run(
        borrowerId,
        principal,
        annualRate,
        termMonths,
        startDate,
        guarantor1Id,
        guarantor2Id,
        notes ?? null,
        policySnap.repaymentPolicy,
        policySnap.lateFeeAmount
      );
    const loanId = loanResult.lastInsertRowid;

    const insertInst = db.prepare(
      `INSERT INTO loan_installments
        (loan_id, installment_number, due_date, principal_due, interest_due, total_due)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const inst of schedule) {
      insertInst.run(
        loanId,
        inst.installmentNumber,
        inst.dueDate,
        inst.principalDue,
        inst.interestDue,
        inst.totalDue
      );
    }

    return loanId;
  });

  return create();
}

function importLoanSchedule(loanId, rows) {
  const db = getDb();
  const loan = db.prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId);
  if (!loan) throw new Error("Loan not found");

  const importTx = db.transaction(() => {
    db.prepare(`DELETE FROM loan_installments WHERE loan_id = ?`).run(loanId);
    const insert = db.prepare(
      `INSERT INTO loan_installments
        (loan_id, installment_number, due_date, principal_due, interest_due, total_due, paid_amount, paid_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    rows.forEach((row, idx) => {
      insert.run(
        loanId,
        row.installmentNumber ?? idx + 1,
        row.dueDate,
        row.principalDue ?? 0,
        row.interestDue ?? 0,
        row.totalDue,
        row.paidAmount ?? 0,
        row.paidDate ?? null
      );
    });
    db.prepare(`UPDATE loans SET schedule_imported = 1 WHERE id = ?`).run(loanId);
  });
  importTx();
}

function applyLoanRepayment({
  loanId,
  amount,
  paymentDate,
  bankImportId,
  source = "manual",
  description,
}) {
  const db = getDb();
  const loan = db.prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId);
  if (!loan) throw new Error("Loan not found");
  const policy = getPolicyForLoanRow(loan);

  const pending = db
    .prepare(
      `SELECT * FROM loan_installments
       WHERE loan_id = ? AND paid_amount < total_due
       ORDER BY installment_number`
    )
    .all(loanId);

  let remaining = amount;
  const allocations = [];
  const lateFees = [];

  for (const inst of pending) {
    if (remaining <= 0) break;
    const owed = inst.total_due - inst.paid_amount;
    const applied = Math.min(remaining, owed);
    const newPaid = inst.paid_amount + applied;
    db.prepare(
      `UPDATE loan_installments SET paid_amount = ?, paid_date = ? WHERE id = ?`
    ).run(newPaid, paymentDate, inst.id);
    remaining -= applied;
    allocations.push({ installmentId: inst.id, applied });

    if (policy.isStrict && applied > 0.005) {
      const assessed = assessLateFeeOnce({
        loanId,
        installmentId: inst.id,
        periodDueDate: inst.due_date,
        amount: policy.lateFeeAmount,
        paymentDate,
        memberId: loan.borrower_id,
        description: `Late fee: Loan #${loanId} installment due ${String(inst.due_date).slice(0, 10)}`,
      });
      if (assessed) lateFees.push(assessed);
    }
  }

  const repaymentAmount = amount - remaining;
  if (repaymentAmount > 0) {
    addTransaction({
      memberId: null,
      type: TRANSACTION_TYPES.LOAN_REPAYMENT,
      amount: repaymentAmount,
      transactionDate: paymentDate,
      description: description || `Loan #${loanId} repayment`,
      loanId,
      bankImportId,
      source: bankImportId ? "bank_import" : source,
    });
  }

  if (remaining > 0) {
    addTransaction({
      memberId: loan.borrower_id,
      type: TRANSACTION_TYPES.LOAN_OVERPAYMENT,
      amount: remaining,
      transactionDate: paymentDate,
      description: `Loan #${loanId} overpayment credited to member`,
      loanId,
      bankImportId,
      source: bankImportId ? "bank_import" : source,
    });
  }

  const unpaid = db
    .prepare(
      `SELECT COUNT(*) AS c FROM loan_installments
       WHERE loan_id = ? AND paid_amount < total_due`
    )
    .get(loanId);
  if (unpaid.c === 0) {
    db.prepare(`UPDATE loans SET status = 'paid_off' WHERE id = ?`).run(loanId);
  }

  return { allocations, overpayment: remaining, lateFees };
}

function calculateLateFee(dueDate, asOfDate, feeAmount = LATE_FEE_AMOUNT) {
  if (!dueDate || !asOfDate) return 0;
  const due = String(dueDate).slice(0, 10);
  const asOf = String(asOfDate).slice(0, 10);
  if (!due || !asOf || asOf <= due) return 0;
  return Number(feeAmount) || LATE_FEE_AMOUNT;
}

function listLoans(status) {
  const db = getDb();
  const sql = status
    ? `SELECT l.*, m.name AS borrower_name FROM loans l
       JOIN members m ON m.id = l.borrower_id WHERE l.status = ? ORDER BY l.id DESC`
    : `SELECT l.*, m.name AS borrower_name FROM loans l
       JOIN members m ON m.id = l.borrower_id ORDER BY l.id DESC`;
  return status ? db.prepare(sql).all(status) : db.prepare(sql).all();
}

module.exports = {
  isEligibleForLoan,
  maxLoanAmount,
  depositCoverageBreakdown,
  loanCoveredByDeposits,
  validateLoanApplication,
  FIRST_REPAYMENT_DAYS,
  firstRepaymentDueDate,
  generateAmortizationSchedule,
  summarizeSchedule,
  roundMoney,
  createLoan,
  importLoanSchedule,
  applyLoanRepayment,
  calculateLateFee,
  listLoans,
  getMemberDepositTotal,
};
