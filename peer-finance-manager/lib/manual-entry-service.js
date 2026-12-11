const { getDb } = require("../db/database");
const { addTransaction } = require("./balance-service");
const { TRANSACTION_TYPES, EXPENSE_CATEGORIES } = require("./constants");
const { createLoan, applyLoanRepayment } = require("./loan-service");
const { queueCooperativeBankLedgerCsvSync } = require("./cooperative-bank-ledger-csv");

const DEPOSIT_ENTRY_TYPES = [
  TRANSACTION_TYPES.DEPOSIT,
  TRANSACTION_TYPES.WITHDRAWAL,
  TRANSACTION_TYPES.DISTRIBUTION,
];

function parsePeriodFromDate(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return { periodYear: null, periodMonth: null };
  return { periodYear: d.getFullYear(), periodMonth: d.getMonth() + 1 };
}

function recordMemberDepositEntry({
  memberId,
  type,
  amount,
  transactionDate,
  description,
  reference,
}) {
  if (!memberId) throw new Error("Member is required");
  if (!DEPOSIT_ENTRY_TYPES.includes(type)) {
    throw new Error("Type must be deposit, withdrawal, or distribution");
  }
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount === 0) {
    throw new Error("Amount must be a non-zero number");
  }
  if (!transactionDate) throw new Error("Date is required");

  // Withdrawals may settle a former member account; contributions/distributions are active-only benefits.
  if (type !== TRANSACTION_TYPES.WITHDRAWAL) {
    const { assertActiveDirectoryMember } = require("./membership-status-service");
    assertActiveDirectoryMember(memberId, {
      action: type === TRANSACTION_TYPES.DISTRIBUTION ? "Distributions" : "Contributions",
    });
  }

  let signedAmount = numericAmount;
  if (type === TRANSACTION_TYPES.WITHDRAWAL && signedAmount > 0) {
    signedAmount = -signedAmount;
  }
  if (type === TRANSACTION_TYPES.WITHDRAWAL) {
    const {
      getMemberEncumberedTotal,
      getMemberAvailableDepositBalance,
    } = require("./loan-collateral-service");
    const encumbered = getMemberEncumberedTotal(memberId);
    const available = getMemberAvailableDepositBalance(memberId);
    if (encumbered > 0.005 && Math.abs(signedAmount) > available + 0.005) {
      throw new Error(
        `Withdrawal exceeds the member's available contributions balance of ${available.toFixed(
          2
        )}: ${encumbered.toFixed(2)} is pledged to active loans.`
      );
    }
  }
  if (type === TRANSACTION_TYPES.DEPOSIT && signedAmount < 0) {
    signedAmount = Math.abs(signedAmount);
  }
  if (type === TRANSACTION_TYPES.DISTRIBUTION && signedAmount < 0) {
    signedAmount = Math.abs(signedAmount);
  }

  const { periodYear, periodMonth } = parsePeriodFromDate(transactionDate);
  const txId = addTransaction({
    memberId,
    type,
    amount: signedAmount,
    transactionDate,
    periodYear,
    periodMonth,
    description: description || defaultDescription(type, signedAmount),
    reference: reference || null,
    source: "manual",
  });

  queueCooperativeBankLedgerCsvSync("manual_deposit_entry");
  if (type === TRANSACTION_TYPES.DEPOSIT) {
    try {
      require("./flexxforms-membership-service").maybeNotifyDepositsVerified(memberId);
    } catch (_) {
      /* optional follow-up email */
    }
  }
  return { transactionId: txId, amount: signedAmount };
}

function defaultDescription(type, amount) {
  if (type === TRANSACTION_TYPES.DEPOSIT) return "Manual contribution";
  if (type === TRANSACTION_TYPES.WITHDRAWAL) return "Manual withdrawal";
  if (type === TRANSACTION_TYPES.DISTRIBUTION) return "Manual distribution credit";
  return "Manual entry";
}

function recordExpense({ description, amount, expenseDate, category }) {
  const numericAmount = Number(amount);
  if (!description?.trim()) throw new Error("Description is required");
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("Amount must be greater than zero");
  }
  if (!expenseDate) throw new Error("Date is required");

  const cat = (category || "Other").trim();
  const db = getDb();
  const result = db
    .prepare(
      `INSERT INTO expenses (description, amount, expense_date, category)
       VALUES (?, ?, ?, ?)`
    )
    .run(description.trim(), numericAmount, expenseDate, cat);

  addTransaction({
    memberId: null,
    type: TRANSACTION_TYPES.EXPENSE,
    amount: -Math.abs(numericAmount),
    transactionDate: expenseDate,
    description: `${cat}: ${description.trim()}`,
    reference: `expense-${result.lastInsertRowid}`,
    source: "manual",
  });

  queueCooperativeBankLedgerCsvSync("manual_expense");
  return { expenseId: result.lastInsertRowid };
}

function listExpenses(limit = 100) {
  const db = getDb();
  return db
    .prepare(
      `SELECT * FROM expenses ORDER BY expense_date DESC, id DESC LIMIT ?`
    )
    .all(limit);
}

function getExpenseCategories() {
  return [...EXPENSE_CATEGORIES];
}

function createManualLoan(payload) {
  const loanId = createLoan(payload);
  const db = getDb();
  const loan = db.prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId);

  const txId = addTransaction({
    memberId: loan.borrower_id,
    type: TRANSACTION_TYPES.LOAN_DISBURSEMENT,
    amount: -Math.abs(loan.principal),
    transactionDate: loan.start_date,
    description: `Loan #${loanId} disbursement`,
    loanId,
    source: "manual",
  });

  try {
    const { recordDisbursementPolicySnapshot } = require("./loan-policy-service");
    recordDisbursementPolicySnapshot({
      disbursementTxId: txId,
      loanId,
      memberId: loan.borrower_id,
      disbursementDate: loan.start_date,
      principal: loan.principal,
      policyOverride: {
        repaymentPolicy: loan.repayment_policy || "flexible",
        lateFeeAmount: loan.late_fee_amount != null ? loan.late_fee_amount : 25,
      },
    });
  } catch (_) {}

  queueCooperativeBankLedgerCsvSync("manual_loan_disbursement");
  return { loanId };
}

function recordManualLoanRepayment({ loanId, amount, paymentDate, description }) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("Repayment amount must be greater than zero");
  }
  if (!paymentDate) throw new Error("Payment date is required");

  const result = applyLoanRepayment({
    loanId,
    amount: numericAmount,
    paymentDate,
    description,
    source: "manual",
  });

  queueCooperativeBankLedgerCsvSync("manual_loan_repayment");
  return result;
}

module.exports = {
  recordMemberDepositEntry,
  recordExpense,
  listExpenses,
  getExpenseCategories,
  createManualLoan,
  recordManualLoanRepayment,
  DEPOSIT_ENTRY_TYPES,
};
