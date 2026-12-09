const { getDb } = require("../db/database");
const { TRANSACTION_TYPES } = require("./constants");
const { getAllBankLoanLots, hasBankLoanLedger } = require("./loan-ledger-service");
const { calendarParts, formatMonthYearLabel } = require("./cooperative-time");

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function monthBounds(year, month) {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
  };
}

function ytdBounds(year, month, day) {
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return {
    start: `${year}-01-01`,
    end: `${year}-${mm}-${dd}`,
  };
}

function sumDepositsBetween(startDate, endDate) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(t.amount), 0) AS total
       FROM transactions t
       JOIN members m ON m.id = t.member_id
       WHERE t.type = ?
         AND t.amount > 0
         AND t.transaction_date >= ?
         AND t.transaction_date <= ?`
    )
    .get(TRANSACTION_TYPES.DEPOSIT, startDate, endDate);
  return round2(row.total || 0);
}

function formatPctChange(value) {
  if (value == null) return "new";
  if (value === 0) return "0%";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value}%`;
}

function parseDueMonth(dueDate) {
  if (!dueDate) return null;
  const iso = String(dueDate).slice(0, 10);
  const match = iso.match(/^(\d{4})-(\d{2})/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) };
}

function typicalPeriodPayment(period) {
  const explicit = Number(period.totalDue);
  const parts = round2(Number(period.interest || 0) + Number(period.principal || 0));
  if (explicit > 0.005) return explicit;
  if (parts > 0.005) return parts;
  return 0;
}

function monthlyPaymentFromLot(lot) {
  if (Number(lot.scheduledMonthlyPayment) > 0.005) {
    return round2(lot.scheduledMonthlyPayment);
  }
  for (const period of lot.schedule || []) {
    const payment = typicalPeriodPayment(period);
    if (payment > 0.005) return payment;
  }
  return 0;
}

function isMonthAfterDisbursement(disbursementDate, year, month) {
  const due = parseDueMonth(disbursementDate);
  if (!due) return false;
  if (year > due.year) return true;
  return year === due.year && month > due.month;
}

function expectedRepaymentForLotInMonth(lot, year, month) {
  if (lot.outstanding <= 0.005) return 0;

  const schedule = lot.schedule || [];
  const datedInMonth = schedule.filter((period) => {
    const due = parseDueMonth(period.dueDate);
    return due && due.year === year && due.month === month;
  });
  if (datedInMonth.length) {
    return round2(
      datedInMonth.reduce((sum, period) => sum + typicalPeriodPayment(period), 0)
    );
  }

  if (!isMonthAfterDisbursement(lot.disbursementDate, year, month)) return 0;

  const monthly = monthlyPaymentFromLot(lot);
  if (monthly <= 0) return 0;
  return round2(Math.min(monthly, lot.outstanding));
}

function sumRepaymentsReceivedInMonth(memberId, year, month) {
  const { start, end } = monthBounds(year, month);
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM transactions
       WHERE member_id = ?
         AND type = ?
         AND transaction_date >= ?
         AND transaction_date <= ?`
    )
    .get(memberId, TRANSACTION_TYPES.LOAN_REPAYMENT, start, end);
  return round2(row.total || 0);
}

function getActiveBankLots() {
  if (!hasBankLoanLedger()) return [];
  return getAllBankLoanLots({ status: "active" }).filter(
    (lot) => lot.outstanding > 0.005
  );
}

// An app-approved loan is tracked twice once disbursed: the bank disbursement
// transaction becomes a bank-ledger lot, and the approved schedule is written to
// loan_installments. The bank lot is authoritative (it merges the approved terms
// and observes real repayments), so its loans must be excluded from the
// installment side to avoid double-counting.
function bankTrackedLoanIds(db, lots) {
  const disbursementIds = new Set(
    (lots || [])
      .map((lot) => Number(lot.disbursementId))
      .filter((id) => id > 0)
  );
  if (!disbursementIds.size) return new Set();
  let rows;
  try {
    rows = db
      .prepare(
        `SELECT loan_id AS loanId, disbursement_tx_id AS txId
         FROM flexxforms_applications
         WHERE loan_id IS NOT NULL
           AND disbursement_tx_id IS NOT NULL
           AND disbursement_tx_id != 0`
      )
      .all();
  } catch (_) {
    return new Set();
  }
  return new Set(
    rows
      .filter((row) => disbursementIds.has(Number(row.txId)))
      .map((row) => Number(row.loanId))
  );
}

function sumInstallmentRepaymentsDueInMonth(year, month, excludeLoanIds = new Set()) {
  const { start, end } = monthBounds(year, month);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.loan_id AS loanId,
              l.borrower_id AS memberId,
              SUM(i.total_due - i.paid_amount) AS still_due
       FROM loan_installments i
       JOIN loans l ON l.id = i.loan_id
       WHERE l.status = 'active'
         AND i.paid_amount < i.total_due
         AND i.due_date >= ?
         AND i.due_date <= ?
       GROUP BY i.loan_id`
    )
    .all(start, end);
  let total = 0;
  const borrowerIds = new Set();
  for (const row of rows) {
    if (excludeLoanIds.has(Number(row.loanId))) continue;
    if (row.still_due <= 0.005) continue;
    total += row.still_due;
    borrowerIds.add(Number(row.memberId));
  }
  return { total: round2(total), borrowerIds };
}

function sumBankLedgerRepaymentsDueInMonth(year, month, lots) {
  if (!Array.isArray(lots)) {
    if (!hasBankLoanLedger()) return { total: 0, borrowerIds: new Set() };
    lots = getActiveBankLots();
  }
  const expectedByMember = new Map();

  for (const lot of lots) {
    const expected = expectedRepaymentForLotInMonth(lot, year, month);
    if (expected <= 0) continue;
    expectedByMember.set(
      lot.memberId,
      round2((expectedByMember.get(lot.memberId) || 0) + expected)
    );
  }

  let total = 0;
  const borrowerIds = new Set();
  for (const [memberId, expectedTotal] of expectedByMember) {
    const received = sumRepaymentsReceivedInMonth(memberId, year, month);
    const shortfall = round2(Math.max(0, expectedTotal - received));
    if (shortfall > 0) {
      total += shortfall;
      borrowerIds.add(Number(memberId));
    }
  }

  return { total: round2(total), borrowerIds };
}

function getOutstandingLoanRepaymentsDueInMonth(asOf = new Date()) {
  const { year, month } = calendarParts(asOf);
  const db = getDb();
  const lots = getActiveBankLots();
  const tracked = bankTrackedLoanIds(db, lots);
  const installments = sumInstallmentRepaymentsDueInMonth(year, month, tracked);
  const bank = sumBankLedgerRepaymentsDueInMonth(year, month, lots);
  const borrowersStillDue = new Set([...installments.borrowerIds, ...bank.borrowerIds]);
  return {
    year,
    month,
    monthLabel: formatMonthYearLabel(year, month),
    total: round2(installments.total + bank.total),
    fromInstallments: installments.total,
    fromBankLedger: bank.total,
    borrowersStillDue: borrowersStillDue.size,
  };
}

function memberDisplayName(db, memberId) {
  const row = db
    .prepare(
      `SELECT m.name, mp.display_name
       FROM members m
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       WHERE m.id = ?`
    )
    .get(memberId);
  return row ? row.display_name || row.name : `Member #${memberId}`;
}

function getDepositRowsBetween(startDate, endDate) {
  const db = getDb();
  return db
    .prepare(
      `SELECT t.transaction_date, t.amount, t.description,
              m.id AS member_id, m.name, mp.display_name
       FROM transactions t
       JOIN members m ON m.id = t.member_id
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       WHERE t.type = ?
         AND t.amount > 0
         AND t.transaction_date >= ?
         AND t.transaction_date <= ?
       ORDER BY t.transaction_date DESC, t.id DESC`
    )
    .all(TRANSACTION_TYPES.DEPOSIT, startDate, endDate)
    .map((row) => ({
      date: row.transaction_date,
      member: row.display_name || row.name,
      amount: round2(row.amount),
      description: row.description || "",
      memberId: row.member_id,
    }));
}

function getDepositsThisMonthDetail(asOf = new Date()) {
  const { year, month } = calendarParts(asOf);
  const bounds = monthBounds(year, month);
  const rows = getDepositRowsBetween(bounds.start, bounds.end);
  return {
    title: `Deposits This Month (${formatMonthYearLabel(year, month)})`,
    summary: rows.reduce((sum, row) => sum + row.amount, 0),
    rows,
  };
}

function buildMemberDepositSummaries(rows) {
  const byMember = new Map();
  for (const row of rows) {
    if (!byMember.has(row.memberId)) {
      byMember.set(row.memberId, {
        memberId: row.memberId,
        member: row.member,
        depositCount: 0,
        total: 0,
        deposits: [],
      });
    }
    const entry = byMember.get(row.memberId);
    entry.depositCount += 1;
    entry.total = round2(entry.total + row.amount);
    entry.deposits.push({
      date: row.date,
      amount: row.amount,
      description: row.description,
    });
  }

  return Array.from(byMember.values())
    .map((entry) => ({
      ...entry,
      deposits: entry.deposits.sort((a, b) => String(b.date).localeCompare(String(a.date))),
    }))
    .sort((a, b) => b.total - a.total || a.member.localeCompare(b.member));
}

function getDepositsYtdDetail(asOf = new Date()) {
  const { year, month, day } = calendarParts(asOf);
  const bounds = ytdBounds(year, month, day);
  const rows = getDepositRowsBetween(bounds.start, bounds.end);
  return {
    year,
    title: `Deposits This Year (${year} YTD)`,
    summary: rows.reduce((sum, row) => sum + row.amount, 0),
    rows,
    memberRows: buildMemberDepositSummaries(rows),
  };
}

function getLoanRepaymentsDueDetail(asOf = new Date()) {
  const { year, month } = calendarParts(asOf);
  const { start, end } = monthBounds(year, month);
  const db = getDb();
  const byMember = new Map();

  function addAmounts(memberId, expected, received, stillDue) {
    if (stillDue <= 0.005) return;
    const existing = byMember.get(memberId) || { expected: 0, received: 0, stillDue: 0 };
    byMember.set(memberId, {
      expected: round2(existing.expected + expected),
      received: round2(existing.received + received),
      stillDue: round2(existing.stillDue + stillDue),
    });
  }

  const lots = getActiveBankLots();
  const tracked = bankTrackedLoanIds(db, lots);

  const installmentRows = db
    .prepare(
      `SELECT i.loan_id AS loan_id,
              l.borrower_id AS member_id,
              SUM(i.total_due) AS expected,
              SUM(i.paid_amount) AS received,
              SUM(i.total_due - i.paid_amount) AS still_due
       FROM loan_installments i
       JOIN loans l ON l.id = i.loan_id
       WHERE l.status = 'active'
         AND i.paid_amount < i.total_due
         AND i.due_date >= ?
         AND i.due_date <= ?
       GROUP BY i.loan_id
       HAVING still_due > 0.005`
    )
    .all(start, end);

  for (const row of installmentRows) {
    if (tracked.has(Number(row.loan_id))) continue;
    addAmounts(row.member_id, row.expected, row.received, row.still_due);
  }

  if (lots.length) {
    const expectedByMember = new Map();
    for (const lot of lots) {
      const expected = expectedRepaymentForLotInMonth(lot, year, month);
      if (expected <= 0) continue;
      expectedByMember.set(
        lot.memberId,
        round2((expectedByMember.get(lot.memberId) || 0) + expected)
      );
    }
    for (const [memberId, expectedTotal] of expectedByMember) {
      const received = sumRepaymentsReceivedInMonth(memberId, year, month);
      addAmounts(memberId, expectedTotal, received, Math.max(0, expectedTotal - received));
    }
  }

  const rows = Array.from(byMember.entries())
    .map(([memberId, amounts]) => ({
      memberId,
      member: memberDisplayName(db, memberId),
      expected: amounts.expected,
      received: amounts.received,
      stillDue: amounts.stillDue,
    }))
    .sort((a, b) => a.member.localeCompare(b.member));

  return {
    title: `Loan Repayments Due (${formatMonthYearLabel(year, month)})`,
    summary: rows.reduce((sum, row) => sum + row.stillDue, 0),
    rows,
  };
}

function getDashboardMetrics(asOf = new Date()) {
  const { year, month, day } = calendarParts(asOf);

  const thisMonth = monthBounds(year, month);
  const depositsThisMonth = sumDepositsBetween(thisMonth.start, thisMonth.end);

  const ytd = ytdBounds(year, month, day);
  const depositsYtd = sumDepositsBetween(ytd.start, ytd.end);

  // Compare against full prior-year totals: a same-period YTD cutoff reads
  // "₦0" for a year whose deposits simply started later in the year.
  const depositsYtdLastYear = sumDepositsBetween(
    `${year - 1}-01-01`,
    `${year - 1}-12-31`
  );
  const depositsYtdTwoYearsAgo = sumDepositsBetween(
    `${year - 2}-01-01`,
    `${year - 2}-12-31`
  );

  const loanRepaymentsDue = getOutstandingLoanRepaymentsDueInMonth(asOf);

  return {
    asOf: ytd.end,
    depositsThisMonth: {
      year,
      month,
      monthLabel: formatMonthYearLabel(year, month),
      total: depositsThisMonth,
    },
    depositsYtd: {
      year,
      through: ytd.end,
      total: depositsYtd,
      lastYear: {
        year: year - 1,
        total: depositsYtdLastYear,
        totalIsFullYear: true,
      },
      twoYearsAgo: {
        year: year - 2,
        total: depositsYtdTwoYearsAgo,
        totalIsFullYear: true,
      },
    },
    loanRepaymentsDue,
  };
}

module.exports = {
  getDashboardMetrics,
  sumDepositsBetween,
  getOutstandingLoanRepaymentsDueInMonth,
  getDepositsThisMonthDetail,
  getDepositsYtdDetail,
  getLoanRepaymentsDueDetail,
  formatPctChange,
};
