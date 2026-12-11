const { getDb } = require("../db/database");
const { TRANSACTION_TYPES, DEFAULT_INTEREST_INCOME_KEYWORDS } = require("./constants");
const { getMemberDepositAccountBalance } = require("./balance-service");
const {
  getCdBalanceSnapshot,
  getCdTermMetrics,
} = require("./cd-balance-service");
const { getCheckingBalanceSnapshot } = require("./checking-balance-service");
const { getLedgerEndingBalance } = require("./cooperative-bank-ledger-csv");
const { getBankReconcileStatus, getBankReconcileStatusAll } = require("./bank-reconcile-service");
const { getCooperativeSetting } = require("./cooperative-settings");
const {
  getLoanPortfolioFromBankLedger,
  getMemberLoanLedgerSummary,
  hasBankLoanLedger,
  getTotalLoanInterestIncome,
  getExpectedFutureLoanInterest,
} = require("./loan-ledger-service");
const {
  getDashboardMetrics,
  getDepositsThisMonthDetail,
  getDepositsYtdDetail,
  getLoanRepaymentsDueDetail,
} = require("./dashboard-metrics");

const DEPOSIT_ACCOUNT_TYPES = [
  TRANSACTION_TYPES.DEPOSIT,
  TRANSACTION_TYPES.WITHDRAWAL,
  TRANSACTION_TYPES.DISTRIBUTION,
  TRANSACTION_TYPES.MEMBERSHIP_FEE,
];

const LOAN_ACCOUNT_TYPES = [
  TRANSACTION_TYPES.LOAN_REPAYMENT,
  TRANSACTION_TYPES.LOAN_DISBURSEMENT,
  TRANSACTION_TYPES.LOAN_OVERPAYMENT,
  TRANSACTION_TYPES.LATE_FEE,
];

function sumByTypes(types, memberId = null) {
  const db = getDb();
  const placeholders = types.map(() => "?").join(", ");
  const params = [...types];
  let sql = `SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE type IN (${placeholders})`;
  if (memberId != null) {
    sql += " AND member_id = ?";
    params.push(memberId);
  }
  return db.prepare(sql).get(...params).total;
}

function getMemberAccountSummary(memberId) {
  const db = getDb();
  const depositBalance = getMemberDepositAccountBalance(memberId);
  let guaranteePledges = [];
  let encumberedDepositBalance = 0;
  let availableDepositBalance = depositBalance;
  try {
    const {
      getMemberPledges,
      getMemberAvailableDepositBalance,
    } = require("./loan-collateral-service");
    guaranteePledges = getMemberPledges(memberId);
    encumberedDepositBalance =
      Math.round(
        guaranteePledges.reduce((sum, p) => sum + p.encumbered, 0) * 100
      ) / 100;
    availableDepositBalance = getMemberAvailableDepositBalance(memberId);
  } catch (_) {}
  const { getMemberShareCapitalBalance, isShareCapitalEnabled } = require("./share-capital-service");
  const shareCapitalBalance = isShareCapitalEnabled()
    ? getMemberShareCapitalBalance(memberId)
    : 0;

  const loans = db
    .prepare(
      `SELECT l.id, l.principal, l.status, l.start_date,
              COALESCE(SUM(i.paid_amount), 0) AS paid,
              COALESCE(SUM(i.total_due), 0) AS scheduled
       FROM loans l
       LEFT JOIN loan_installments i ON i.loan_id = l.id
       WHERE l.borrower_id = ?
       GROUP BY l.id`
    )
    .all(memberId);

  const loanTxBalance = sumByTypes(LOAN_ACCOUNT_TYPES, memberId);
  const loanOutstanding = loans.reduce((sum, l) => {
    const remaining = Math.max(0, (l.scheduled || l.principal) - (l.paid || 0));
    return sum + remaining;
  }, 0);

  const pledgeFields = {
    encumberedDepositBalance,
    availableDepositBalance,
    guaranteePledges,
  };

  if (hasBankLoanLedger()) {
    const ledger = getMemberLoanLedgerSummary(memberId);
    return {
      depositAccountBalance: depositBalance,
      shareCapitalBalance,
      loanAccountBalance: ledger.outstanding,
      loanOverpaymentCredit: ledger.overpaymentCredit,
      activeLoans: ledger.activeLoanCount,
      paidLoans: ledger.paidLoanCount,
      loanLots: ledger.lots,
      loans,
      ...pledgeFields,
    };
  }

  return {
    depositAccountBalance: depositBalance,
    shareCapitalBalance,
    loanAccountBalance: loanOutstanding || loanTxBalance,
    loanOverpaymentCredit: 0,
    activeLoans: loans.filter((l) => l.status === "active").length,
    paidLoans: 0,
    loanLots: [],
    loans,
    ...pledgeFields,
  };
}

function getCooperativeAssetTotals() {
  const db = getDb();
  // Investments are a position, not a turnover: placements are negative
  // (recordInvestment and bank outflows), returns positive, so signed-net is
  // what is currently placed. Internal transfers between the Cooperative's own
  // accounts (e.g. operations -> fixed deposit product) cancel out. Legacy
  // position-marker rows (positive, unlinked, not bank-imported) keep their
  // absolute value.
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'cd_purchase' THEN ABS(amount) ELSE 0 END), 0) AS cdPurchased,
         COALESCE(SUM(CASE WHEN type = 'cd_liquidation' THEN amount ELSE 0 END), 0) AS cdLiquidated,
         COALESCE(SUM(CASE WHEN type = 'investment' THEN
           CASE WHEN source = 'bank_import' OR investment_account_id IS NOT NULL
                THEN -amount ELSE ABS(amount) END
         ELSE 0 END), 0) AS investments
       FROM transactions
       WHERE type IN ('cd_purchase', 'cd_liquidation', 'investment')`
    )
    .get();
  let investmentDescriptions;
  try {
    investmentDescriptions = db
      .prepare(
        `SELECT DISTINCT label FROM (
           SELECT COALESCE(NULLIF(TRIM(ia.name), ''), NULLIF(TRIM(t.description), '')) AS label
           FROM transactions t
           LEFT JOIN investment_accounts ia ON ia.id = t.investment_account_id
           WHERE t.type = 'investment'
         )
         WHERE label IS NOT NULL AND label != ''
         ORDER BY label`
      )
      .all()
      .map((r) => r.label);
  } catch (_) {
    investmentDescriptions = db
      .prepare(
        `SELECT DISTINCT TRIM(description) AS label
         FROM transactions
         WHERE type = 'investment' AND TRIM(COALESCE(description, '')) != ''
         ORDER BY label`
      )
      .all()
      .map((r) => r.label);
  }
  return {
    cdPurchased: row.cdPurchased || 0,
    cdLiquidated: row.cdLiquidated || 0,
    investments: Math.max(0, row.investments || 0),
    investmentNote:
      investmentDescriptions.length === 0
        ? null
        : investmentDescriptions.length <= 4
          ? investmentDescriptions.join(" · ")
          : `${investmentDescriptions.length} Investment Entries`,
  };
}

/** Realized + accrued interest on cooperative CDs (liquidations + current balance − purchases). */
function isLoansEnabled() {
  try {
    return require("./loan-feature-service").isLoansEnabled();
  } catch (_) {
    return true;
  }
}

function getInterestIncomeKeywords() {
  const custom = String(getCooperativeSetting("interest_income_keywords") || "")
    .split(/[,;\n]+/)
    .map((term) => term.trim().toUpperCase())
    .filter(Boolean);
  return [...new Set([...DEFAULT_INTEREST_INCOME_KEYWORDS, ...custom])];
}

function depositInstrumentLabel() {
  try {
    const { getCountryProfile } = require("./country-profile");
    return getCountryProfile().code === "NG" ? "Fixed Deposit" : "CD";
  } catch (_) {
    return "CD";
  }
}

function getCdInterestBreakdown() {
  const db = getDb();
  const instrument = depositInstrumentLabel();
  const events = db
    .prepare(
      `SELECT transaction_date, type, amount, description
       FROM transactions
       WHERE type IN ('cd_purchase', 'cd_liquidation')
       ORDER BY transaction_date, id`
    )
    .all();

  const interestRows = db
    .prepare(
      `SELECT transaction_date, amount, description
       FROM transactions
       WHERE type = 'investment' AND amount > 0
       ORDER BY transaction_date, id`
    )
    .all()
    .filter((row) => {
      const narration = String(row.description || "").toUpperCase();
      return getInterestIncomeKeywords().some((keyword) =>
        narration.includes(keyword)
      );
    });

  if (!events.length && !interestRows.length) {
    return { cdInterestIncome: 0, cdInterestRealized: 0, cdInterestAccrued: 0, rows: [] };
  }

  const cdBalanceSetting = getCooperativeSetting("cd_balance");
  const cdBalanceAsOf = getCooperativeSetting("cd_balance_as_of");
  const openLots = [];
  const rows = [];
  let realized = 0;

  for (const ev of events) {
    if (ev.type === "cd_purchase") {
      openLots.push({
        purchaseDate: ev.transaction_date,
        principal: Math.abs(ev.amount),
        description: ev.description || "",
      });
      continue;
    }

    const proceeds = ev.amount;
    const lot = openLots.shift();
    if (!lot) {
      rows.push({
        date: ev.transaction_date,
        status: "Liquidated",
        principal: null,
        balanceOrProceeds: proceeds,
        interest: proceeds,
        description: ev.description || "",
      });
      realized += proceeds;
      continue;
    }

    const interest = proceeds - lot.principal;
    realized += interest;
    rows.push({
      date: ev.transaction_date,
      status: "Liquidated",
      principal: lot.principal,
      balanceOrProceeds: proceeds,
      interest,
      description: ev.description || `${instrument} purchased ${lot.purchaseDate}`,
    });
  }

  for (const row of interestRows) {
    realized += row.amount;
    rows.push({
      date: row.transaction_date,
      status: "Received",
      principal: null,
      balanceOrProceeds: row.amount,
      interest: row.amount,
      description: row.description || `${instrument} interest`,
    });
  }

  let accrued = 0;
  if (openLots.length > 0 && cdBalanceSetting != null) {
    const balance = Number(cdBalanceSetting);
    const termStartRaw = getCooperativeSetting("cd_term_start_balance");
    const termStart = termStartRaw != null ? Number(termStartRaw) : null;
    const openPrincipal = openLots.reduce((sum, lot) => sum + lot.principal, 0);
    accrued =
      termStart != null && Number.isFinite(termStart)
        ? Math.max(0, balance - termStart)
        : balance - openPrincipal;
    for (const lot of openLots) {
      const lotInterest =
        openLots.length === 1 ? accrued : (accrued * lot.principal) / openPrincipal;
      rows.push({
        date: cdBalanceAsOf || ":",
        status: "Active",
        principal: lot.principal,
        balanceOrProceeds: openLots.length === 1 ? balance : lot.principal + lotInterest,
        interest: lotInterest,
        description: `${instrument} purchased ${lot.purchaseDate}`,
      });
    }
  }

  return {
    cdInterestIncome: realized + accrued,
    cdInterestRealized: realized,
    cdInterestAccrued: accrued,
    rows,
  };
}

function getCooperativeBooks() {
  const db = getDb();

  const memberDeposits = sumByTypes([
    TRANSACTION_TYPES.DEPOSIT,
    TRANSACTION_TYPES.WITHDRAWAL,
  ]);
  const distributions = sumByTypes([TRANSACTION_TYPES.DISTRIBUTION]);
  // Membership fees are stored as member-account debits (negative); flip for cooperative income.
  const registrationIncome = -sumByTypes([TRANSACTION_TYPES.MEMBERSHIP_FEE]);
  // Other cooperative income is non-member income (payment surpluses, refunds,
  // misc credits); stored positive like other bank receipts.
  const otherIncome = sumByTypes([TRANSACTION_TYPES.OTHER_INCOME]);

  const loanPortfolio = db
    .prepare(
      `SELECT COALESCE(SUM(l.principal), 0) AS principal,
              COALESCE(SUM(i.paid_amount), 0) AS collected
       FROM loans l
       LEFT JOIN loan_installments i ON i.loan_id = l.id
       WHERE l.status = 'active'`
    )
    .get();

  const bankLoanBorrowers = getLoanPortfolioFromBankLedger();
  const hasBankLoanLedgerData = hasBankLoanLedger();
  const bankLoanPrincipal = bankLoanBorrowers.reduce((s, r) => s + r.disbursed, 0);
  const bankLoanCollected = bankLoanBorrowers.reduce((s, r) => s + r.collected, 0);
  const bankLoanOutstanding = bankLoanBorrowers.reduce((s, r) => s + r.outstanding, 0);

  const expenses = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM expenses`)
    .get();

  const assets = getCooperativeAssetTotals();
  const cdInterest = getCdInterestBreakdown();
  const loanInterestIncome =
    isLoansEnabled() && hasBankLoanLedgerData ? getTotalLoanInterestIncome() : 0;
  const expectedLoanInterest =
    isLoansEnabled() && hasBankLoanLedgerData ? getExpectedFutureLoanInterest() : 0;
  const totalCooperativeIncome =
    registrationIncome + cdInterest.cdInterestIncome + loanInterestIncome + otherIncome;
  const cooperativeNetIncome = totalCooperativeIncome - (expenses.total || 0);
  const cdBalanceSetting = getCooperativeSetting("cd_balance");
  const cdBalanceAsOf = getCooperativeSetting("cd_balance_as_of");
  const cdSnapshot = getCdBalanceSnapshot();
  const cdTermMetrics = cdSnapshot.termMetrics;
  const checkingSnapshot = getCheckingBalanceSnapshot();
  const { listBankAccounts, getPrimaryBankAccount } = require("./bank-account-service");
  const bankAccounts = listBankAccounts();
  const primaryBank = getPrimaryBankAccount();

  const {
    ACTIVE_DIRECTORY_SQL,
    ensureMembershipStatusColumns,
  } = require("./membership-status-service");
  ensureMembershipStatusColumns(db);

  // Dashboard membership counts = active directory only (excludes resigned/deceased/etc.).
  const memberCount = db
    .prepare(
      `SELECT COUNT(*) AS c
       FROM members m
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       WHERE ${ACTIVE_DIRECTORY_SQL}`
    )
    .get().c;
  const profileCount = db
    .prepare(
      `SELECT COUNT(*) AS c
       FROM members m
       INNER JOIN member_profiles mp ON mp.member_id = m.id
       WHERE ${ACTIVE_DIRECTORY_SQL}`
    )
    .get().c;
  const formerMemberCount = db
    .prepare(
      `SELECT COUNT(*) AS c
       FROM members m
       INNER JOIN member_profiles mp ON mp.member_id = m.id
       WHERE mp.cooperative_account_status IN ('resigned','deceased','expelled','suspended')`
    )
    .get().c;

  const memberIds = db.prepare(`SELECT id FROM members`).all();
  const totalMemberBalances = memberIds.reduce(
    (sum, row) => sum + getMemberDepositAccountBalance(row.id),
    0
  );
  const {
    isShareCapitalEnabled,
    getTotalShareCapital,
  } = require("./share-capital-service");
  const shareCapitalEnabled = isShareCapitalEnabled();
  const totalShareCapital = shareCapitalEnabled ? getTotalShareCapital() : 0;
  const loansEnabled = isLoansEnabled();

  return {
    memberCount,
    profileCount,
    formerMemberCount,
    memberDeposits,
    distributions,
    registrationIncome,
    otherIncome,
    totalMemberDepositAccounts: totalMemberBalances,
    shareCapitalEnabled,
    totalMemberShareCapital: totalShareCapital,
    loansEnabled,
    loansOutstanding: hasBankLoanLedgerData
      ? bankLoanOutstanding
      : Math.max(0, (loanPortfolio.principal || 0) - (loanPortfolio.collected || 0)),
    loansPrincipal: hasBankLoanLedgerData ? bankLoanPrincipal : loanPortfolio.principal || 0,
    loansCollected: hasBankLoanLedgerData ? bankLoanCollected : loanPortfolio.collected || 0,
    loanBorrowerCount: new Set(
      bankLoanBorrowers.filter((r) => r.outstanding > 0).map((r) => r.borrowerId)
    ).size,
    loanCount: bankLoanBorrowers.length,
    expenses: expenses.total || 0,
    checkingBalance: checkingSnapshot.balance,
    checkingBalanceAsOf: checkingSnapshot.asOf,
    ledgerCheckingBalance: checkingSnapshot.ledgerBalance,
    ledgerCheckingAsOf: checkingSnapshot.ledgerAsOf,
    bankReconcile: getBankReconcileStatusAll(),
    primaryCheckingCurrency: primaryBank?.currency || "USD",
    bankAccounts: bankAccounts.map((a) => ({
      id: a.id,
      accountLabel: a.accountLabel,
      institutionName: a.institutionName,
      currency: a.currency,
      isPrimary: !!a.isPrimary,
    })),
    cdBalance: cdBalanceSetting != null ? Number(cdBalanceSetting) : null,
    cdBalanceAsOf: cdBalanceAsOf || null,
    cdPurchased: assets.cdPurchased,
    cdLiquidated: assets.cdLiquidated,
    cdInterestIncome: cdInterest.cdInterestIncome,
    cdInterestRealized: cdInterest.cdInterestRealized,
    cdInterestAccrued: cdInterest.cdInterestAccrued,
    cdTermInterestEarned: cdTermMetrics?.termInterestEarned ?? null,
    cdTermStartBalance: cdTermMetrics?.termStartBalance ?? null,
    cdTermDaysRemaining: cdTermMetrics?.daysRemaining ?? null,
    expectedCdInterest: cdTermMetrics?.futureInterest ?? null,
    cdMaturityDate: cdTermMetrics?.maturityDate ?? null,
    cdAnnualRate: cdTermMetrics?.annualRate ?? null,
    cdApy: cdTermMetrics?.apy ?? null,
    loanInterestIncome,
    expectedLoanInterest,
    totalCooperativeIncome,
    cooperativeNetIncome,
    investments: assets.investments,
    investmentNote: assets.investmentNote,
    cooperativeNet:
      memberDeposits +
      registrationIncome +
      otherIncome +
      distributions +
      (hasBankLoanLedgerData ? bankLoanCollected : loanPortfolio.collected || 0) -
      (hasBankLoanLedgerData ? bankLoanPrincipal : loanPortfolio.principal || 0) -
      (expenses.total || 0),
    guarantorEncumbered: (() => {
      try {
        const { listAllEncumbranceRows } = require("./loan-collateral-service");
        return moneySum(listAllEncumbranceRows(), "encumbered");
      } catch (_) {
        return 0;
      }
    })(),
    dashboard: getDashboardMetrics(),
  };
}

const BOOK_DETAIL_SLUGS = {
  "deposits-this-month": "Deposits This Month",
  "deposits-ytd": "Deposits This Year (YTD)",
  "loan-repayments-due": "Loan Repayments Due",
  "deposit-accounts": "Member Contributions Accounts (Total)",
  "deposits-withdrawals": "Member Contributions & Withdrawals",
  "share-capital": "Member Share Capital (Total)",
  "registration-income": "Registration Income",
  "other-income": "Other Cooperative Income",
  distributions: "Distributions Paid",
  loans: "Loans Outstanding",
  expenses: "Cooperative Expenses",
  "cd-balance": "CD Account",
  "checking-balance": "Bank Accounts",
  "bank-reconcile": "Bank Reconcile Status",
  "guarantor-encumbrance": "Guarantor Encumbrance",
  "expected-cd-interest": "Expected CD Interest",
  "cd-interest-income": "CD Interest Income",
  "loan-interest-income": "Loan Interest Income",
  "expected-loan-interest": "Expected Future Loan Interest",
  "total-income": "Total Cooperative Income",
  "net-income": "Cooperative Net Income",
  investments: "Cooperative Investments",
  "bank-ledger": "Bank Ledger",
  "members-profiles": "Active Members/Profiles",
};

// Sum a numeric field across detail rows, rounded to cents. Used for the
// footer ("Total") row every book detail table renders.
function moneySum(rows, key) {
  return (
    Math.round(
      rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0) * 100
    ) / 100
  );
}

function getBookDetail(slug) {
  if (!BOOK_DETAIL_SLUGS[slug]) {
    throw new Error("Unknown book detail");
  }

  const db = getDb();
  const title = String(BOOK_DETAIL_SLUGS[slug]).replaceAll("CD", depositInstrumentLabel());

  if (slug === "deposits-this-month") {
    const detail = getDepositsThisMonthDetail();
    return {
      slug,
      title: detail.title,
      navigateTab: "record",
      summary: detail.summary,
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "member", label: "Member" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: detail.rows,
      footer: { member: "Total", amount: moneySum(detail.rows, "amount") },
    };
  }

  if (slug === "deposits-ytd") {
    const detail = getDepositsYtdDetail();
    const depositColumns = [
      { key: "date", label: "Date", format: "date" },
      { key: "member", label: "Member" },
      { key: "amount", label: "Amount", format: "money" },
      { key: "description", label: "Description" },
    ];
    return {
      slug,
      title: detail.title,
      navigateTab: "record",
      summary: detail.summary,
      views: [
        {
          id: "transactions",
          label: "All Deposits",
          emptyMessage: `No member contributions recorded in ${detail.year} yet.`,
          columns: depositColumns,
          rows: detail.rows,
          footer: { member: "Total", amount: moneySum(detail.rows, "amount") },
        },
        {
          id: "by-member",
          label: "By Member",
          emptyMessage: `No member contributions recorded in ${detail.year} yet.`,
          expandable: true,
          expandKey: "deposits",
          columns: [
            { key: "member", label: "Member" },
            { key: "depositCount", label: "Deposits" },
            { key: "total", label: "YTD Total", format: "money" },
          ],
          childColumns: [
            { key: "date", label: "Date", format: "date" },
            { key: "amount", label: "Amount", format: "money" },
            { key: "description", label: "Description" },
          ],
          rows: detail.memberRows,
          footer: {
            member: "Total",
            depositCount: moneySum(detail.memberRows, "depositCount"),
            total: moneySum(detail.memberRows, "total"),
          },
        },
      ],
    };
  }

  if (slug === "loan-repayments-due") {
    const detail = getLoanRepaymentsDueDetail();
    return {
      slug,
      title: detail.title,
      navigateTab: "loans",
      summary: detail.summary,
      columns: [
        { key: "member", label: "Borrower" },
        { key: "expected", label: "Expected This Month", format: "money" },
        { key: "received", label: "Received This Month", format: "money" },
        { key: "stillDue", label: "Still Due", format: "money" },
      ],
      rows: detail.rows,
      footer: {
        member: "Total",
        expected: moneySum(detail.rows, "expected"),
        received: moneySum(detail.rows, "received"),
        stillDue: moneySum(detail.rows, "stillDue"),
      },
    };
  }

  if (slug === "guarantor-encumbrance") {
    const { listAllEncumbranceRows } = require("./loan-collateral-service");
    const rows = listAllEncumbranceRows();
    return {
      slug,
      title,
      navigateTab: "loans",
      summary: rows.reduce((sum, row) => sum + row.encumbered, 0),
      columns: [
        { key: "memberName", label: "Member" },
        { key: "role", label: "Role" },
        { key: "borrowerName", label: "Backing Loan For" },
        { key: "pledgedAmount", label: "Pledged", format: "money" },
        { key: "encumbered", label: "Still Encumbered", format: "money" },
        { key: "released", label: "Released", format: "money" },
        { key: "memberDepositBalance", label: "Contributions Balance", format: "money" },
        { key: "memberAvailableBalance", label: "Available to Pledge/Withdraw", format: "money" },
      ],
      rows,
      footer: {
        memberName: "Total",
        pledgedAmount: moneySum(rows, "pledgedAmount"),
        encumbered: moneySum(rows, "encumbered"),
        released: moneySum(rows, "released"),
      },
    };
  }

  if (slug === "deposit-accounts") {
    const rows = db
      .prepare(
        `SELECT m.id AS member_id, m.name, mp.display_name
         FROM members m
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         ORDER BY m.name`
      )
      .all();
    const detailRows = rows.map((row) => ({
      member: row.display_name || row.name,
      balance: getMemberDepositAccountBalance(row.member_id),
      memberId: row.member_id,
    }));
    return {
      slug,
      title,
      navigateTab: null,
      summary: detailRows.reduce((sum, row) => sum + row.balance, 0),
      columns: [
        { key: "member", label: "Member" },
        { key: "balance", label: "Contributions Account Balance", format: "money" },
      ],
      rows: detailRows,
      footer: { member: "Total", balance: moneySum(detailRows, "balance") },
    };
  }

  if (slug === "deposits-withdrawals") {
    const rows = db
      .prepare(
        `SELECT t.transaction_date, t.type, t.amount, t.description,
                m.id AS member_id, m.name, mp.display_name
         FROM transactions t
         JOIN members m ON m.id = t.member_id
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE t.type IN ('deposit', 'withdrawal')
         ORDER BY t.transaction_date DESC, t.id DESC`
      )
      .all();
    return {
      slug,
      title,
      navigateTab: null,
      summary: rows.reduce((sum, row) => sum + row.amount, 0),
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "member", label: "Member" },
        { key: "type", label: "Type" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: rows.map((row) => ({
        date: row.transaction_date,
        member: row.display_name || row.name,
        type: row.type,
        amount: row.amount,
        description: row.description || "",
        memberId: row.member_id,
      })),
      footer: { member: "Total", amount: moneySum(rows, "amount") },
    };
  }

  if (slug === "share-capital") {
    const rows = db
      .prepare(
        `SELECT t.transaction_date, t.type, t.amount, t.description,
                m.id AS member_id, m.name, mp.display_name
         FROM transactions t
         JOIN members m ON m.id = t.member_id
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE t.type IN ('share_capital', 'share_capital_redemption')
         ORDER BY t.transaction_date DESC, t.id DESC`
      )
      .all();
    return {
      slug,
      title,
      navigateTab: null,
      summary: rows.reduce((sum, row) => sum + row.amount, 0),
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "member", label: "Member" },
        { key: "type", label: "Type" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: rows.map((row) => ({
        date: row.transaction_date,
        member: row.display_name || row.name,
        type: row.type === "share_capital_redemption" ? "Redemption" : "Purchase",
        amount: row.amount,
        description: row.description || "",
        memberId: row.member_id,
      })),
      footer: { member: "Total", amount: moneySum(rows, "amount") },
    };
  }

  if (slug === "registration-income") {
    const rows = db
      .prepare(
        `SELECT t.transaction_date, t.amount, t.description,
                m.id AS member_id, m.name, mp.display_name
         FROM transactions t
         JOIN members m ON m.id = t.member_id
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE t.type = 'membership_fee'
         ORDER BY t.transaction_date DESC, t.id DESC`
      )
      .all();
    const totalFees = rows.reduce((sum, row) => sum + Math.abs(row.amount), 0);
    return {
      slug,
      title,
      navigateTab: null,
      summary: totalFees,
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "member", label: "Member" },
        { key: "amount", label: "Fee Collected", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: rows.map((row) => ({
        date: row.transaction_date,
        member: row.display_name || row.name,
        amount: Math.abs(row.amount),
        description: row.description || "",
        memberId: row.member_id,
      })),
      footer: { member: "Total", amount: totalFees },
    };
  }

  if (slug === "other-income") {
    const rows = db
      .prepare(
        `SELECT t.transaction_date, t.amount, t.description,
                m.id AS member_id, m.name, mp.display_name
         FROM transactions t
         LEFT JOIN members m ON m.id = t.member_id
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE t.type = 'other_income'
         ORDER BY t.transaction_date DESC, t.id DESC`
      )
      .all();
    return {
      slug,
      title,
      navigateTab: null,
      hasControls: true,
      summary: rows.reduce((sum, row) => sum + row.amount, 0),
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "member", label: "Member" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: rows.map((row) => ({
        date: row.transaction_date,
        member: row.display_name || row.name || "Non-Member",
        amount: row.amount,
        description: row.description || "",
        memberId: row.member_id,
        controlsTx: {
          type: "other_income",
          transaction_date: row.transaction_date,
          amount: row.amount,
          description: row.description || "",
        },
      })),
      footer: { member: "Total", amount: moneySum(rows, "amount") },
    };
  }

  if (slug === "distributions") {
    const rows = db
      .prepare(
        `SELECT t.transaction_date, t.amount, t.description,
                m.id AS member_id, m.name, mp.display_name
         FROM transactions t
         JOIN members m ON m.id = t.member_id
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE t.type = 'distribution'
         ORDER BY t.transaction_date DESC, t.id DESC`
      )
      .all();
    return {
      slug,
      title,
      navigateTab: null,
      summary: rows.reduce((sum, row) => sum + row.amount, 0),
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "member", label: "Member" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: rows.map((row) => ({
        date: row.transaction_date,
        member: row.display_name || row.name,
        amount: row.amount,
        description: row.description || "",
        memberId: row.member_id,
      })),
      footer: { member: "Total", amount: moneySum(rows, "amount") },
    };
  }

  if (slug === "loans") {
    const bankRows = getLoanPortfolioFromBankLedger();
    if (bankRows.length) {
      return {
        slug,
        title,
        navigateTab: "loans",
        summary: bankRows.reduce((sum, row) => sum + row.outstanding, 0),
        columns: [
          { key: "borrower", label: "Borrower" },
          { key: "loanLabel", label: "Loan" },
          { key: "disbursementDate", label: "Disbursed", format: "date" },
          { key: "disbursed", label: "Principal", format: "money" },
          { key: "collected", label: "Repaid", format: "money" },
          { key: "interestIncome", label: "Interest Earned", format: "money" },
          { key: "outstanding", label: "Outstanding", format: "money" },
          { key: "status", label: "Status" },
        ],
        rows: bankRows.map((row) => ({
          borrower: row.borrower,
          loanLabel: `Loan ${row.loanNumber}`,
          disbursementDate: row.disbursementDate,
          disbursed: row.disbursed,
          collected: row.collected,
          interestIncome: row.interestIncome,
          outstanding: row.outstanding,
          status: row.status === "paid" ? "Paid" : "Active",
          memberId: row.borrowerId,
          loanKey: row.loanKey,
        })),
        footer: {
          borrower: "Total",
          disbursed: moneySum(bankRows, "disbursed"),
          collected: moneySum(bankRows, "collected"),
          interestIncome: moneySum(bankRows, "interestIncome"),
          outstanding: moneySum(bankRows, "outstanding"),
        },
      };
    }
    const rows = db
      .prepare(
        `SELECT l.id, l.principal, l.annual_rate, l.status, l.start_date,
                m.name AS borrower_name, mp.display_name AS borrower_display,
                COALESCE(SUM(i.paid_amount), 0) AS collected,
                COALESCE(SUM(i.total_due), 0) AS scheduled
         FROM loans l
         JOIN members m ON m.id = l.borrower_id
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         LEFT JOIN loan_installments i ON i.loan_id = l.id
         GROUP BY l.id
         ORDER BY l.id DESC`
      )
      .all();
    return {
      slug,
      title,
      navigateTab: "loans",
      summary: rows.reduce(
        (sum, row) => sum + Math.max(0, (row.scheduled || row.principal) - (row.collected || 0)),
        0
      ),
      columns: [
        { key: "id", label: "Loan ID" },
        { key: "borrower", label: "Borrower" },
        { key: "principal", label: "Principal", format: "money" },
        { key: "collected", label: "Collected", format: "money" },
        { key: "outstanding", label: "Outstanding", format: "money" },
        { key: "status", label: "Status" },
      ],
      rows: rows.map((row) => ({
        id: row.id,
        borrower: row.borrower_display || row.borrower_name,
        principal: row.principal,
        collected: row.collected || 0,
        outstanding: Math.max(0, (row.scheduled || row.principal) - (row.collected || 0)),
        status: row.status,
      })),
      footer: {
        borrower: "Total",
        principal: moneySum(rows, "principal"),
        collected: moneySum(rows, "collected"),
        outstanding: rows.reduce(
          (sum, row) =>
            sum +
            Math.max(0, (row.scheduled || row.principal) - (row.collected || 0)),
          0
        ),
      },
    };
  }

  if (slug === "bank-reconcile") {
    const reconcile = getBankReconcileStatusAll();
    const rows = [];
    const statusText = (status) =>
      status === "reconciled"
        ? "Reconciled"
        : status === "out_of_sync"
          ? "Out of Sync"
          : "Not Verified";
    const accountLabel = (a) =>
      `${a?.accountLabel || "Bank Account"}${a?.institutionName ? ` (${a.institutionName})` : ""}`;

    let accountTotal = 0;
    for (const result of reconcile.accounts || []) {
      const acctBalance = result.anchor
        ? result.anchor.balance
        : (result.live?.balanceLatest ?? null);
      accountTotal += Number(acctBalance) || 0;
      if (result.anchor) {
        rows.push({
          date: result.anchor.asOf,
          type: accountLabel(result.account),
          amount: result.anchor.balance,
          description: `${statusText(result.status)} · ${result.anchor.bankImportRows} bank import rows · ${result.anchor.source || "import"}`,
        });
      } else {
        rows.push({
          date: result.live?.asOf || null,
          type: accountLabel(result.account),
          amount: result.live?.balanceLatest ?? null,
          description: `Not Verified · ${result.live?.bankImportRows ?? 0} bank import rows · ledger balance to date`,
        });
      }
      for (const divergence of result.divergences || []) {
        rows.push({
          date: result.anchor?.asOf || null,
          type:
            divergence.field === "bankImportRows"
              ? "Row Count Drift"
              : "Balance Drift",
          amount: divergence.live,
          description: `${accountLabel(result.account)} · Anchor ${divergence.anchor} · delta ${divergence.delta}`,
        });
      }
    }

    return {
      slug,
      title,
      navigateTab: "import",
      summary:
        reconcile.status === "reconciled"
          ? "Reconciled"
          : reconcile.status === "out_of_sync"
            ? "Out of Sync"
            : "Not Verified",
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "type", label: "Type" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows,
      footer: {
        type: "Total",
        amount: Math.round(accountTotal * 100) / 100,
        description: "All bank accounts",
      },
    };
  }

  if (slug === "checking-balance") {
    const snapshot = getCheckingBalanceSnapshot();
    // The ledger figure spans every bank account's imported ledger. Break it
    // down per account so the total is self-explanatory.
    const { listBankAccounts } = require("./bank-account-service");
    const accountEnds = (listBankAccounts() || [])
      .map((a) => ({
        label: `${a.accountLabel} · ${a.institutionName}`,
        end: getLedgerEndingBalance(null, a.id),
      }))
      .filter((a) => a.end && a.end.balance != null);
    const accountRows = accountEnds.map((a) => ({
      date: a.end.asOf,
      type: "Ledger Balance",
      amount: a.end.balance,
      description: a.label,
    }));
    const rows = [
      ...accountRows,
      ...snapshot.history.map((row) => ({
        date: row.as_of_date,
        type: "Statement Update",
        amount: row.balance,
        description: row.note || "Bank statement balance",
      })),
    ];
    return {
      slug,
      title,
      navigateTab: "record",
      summary: snapshot.balance != null ? Number(snapshot.balance) : snapshot.ledgerBalance,
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "type", label: "Type" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows,
      footer:
        snapshot.ledgerBalance != null
          ? {
              type: "Total",
              amount: snapshot.ledgerBalance,
              description: "All imported bank ledgers",
            }
          : null,
    };
  }

  if (slug === "cd-balance") {
    const { getCdBalanceSnapshot } = require("./cd-balance-service");
    const ledgerRows = db
      .prepare(
        `SELECT transaction_date, type, amount, description
         FROM transactions
         WHERE type IN ('cd_purchase', 'cd_liquidation')
         ORDER BY transaction_date`
      )
      .all();
    const snapshot = getCdBalanceSnapshot();
    const balance = snapshot.balance;
    return {
      slug,
      title,
      navigateTab: "record",
      navigateSection: "recordSectionCdBalance",
      summary: balance != null ? Number(balance) : null,
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "type", label: "Type" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: [
        ...ledgerRows.map((row) => ({
          date: row.transaction_date,
          type: row.type === "cd_purchase" ? "Purchase" : "Liquidation",
          amount: row.amount,
          description: row.description || "",
        })),
        ...snapshot.history.map((row) => ({
          date: row.as_of_date,
          type: "Balance Update",
          amount: row.balance,
          description: row.note
            ? `Manual update: ${row.note}`
            : "Manual balance update",
        })),
        ...(balance != null && !snapshot.history.length
          ? [
              {
                date: snapshot.asOf || ":",
                type: "Current Balance",
                amount: Number(balance),
                description: "Reported CD account balance",
              },
            ]
          : []),
      ],
      footer:
        balance != null
          ? { type: "Current Balance", amount: Number(balance) }
          : null,
    };
  }

  if (slug === "expected-cd-interest") {
    const snapshot = getCdBalanceSnapshot();
    const metrics = snapshot.termMetrics;
    if (!metrics) {
      return {
        slug,
        title,
        navigateTab: "record",
        navigateSection: "recordSectionCdBalance",
        summary: 0,
        columns: [
          { key: "line", label: "Detail" },
          { key: "value", label: "Value" },
        ],
        rows: [{ line: "CD term details", value: "Not configured" }],
      };
    }
    const rows = [
      {
        line: "Current CD Balance",
        value: snapshot.balance,
        format: "money",
      },
      {
        line: "Beginning Balance (This Term)",
        value: metrics.termStartBalance,
        format: "money",
      },
      {
        line: "Interest Earned This Term",
        value: metrics.termInterestEarned,
        format: "money",
      },
      {
        line: "Projected Interest to Maturity",
        value: metrics.futureInterest,
        format: "money",
      },
      {
        line: "Total Projected Term Interest",
        value: metrics.totalProjectedTermInterest,
        format: "money",
      },
      {
        line: "Annual Rate",
        value: `${(metrics.annualRate * 100).toFixed(2)}%`,
      },
      {
        line: "APY",
        value: `${(metrics.apy * 100).toFixed(2)}%`,
      },
      {
        line: "Renewal Date",
        value: metrics.renewalDate,
        format: "date",
      },
      {
        line: "Maturity Date",
        value: metrics.maturityDate,
        format: "date",
      },
      {
        line: "Days Remaining",
        value: metrics.daysRemaining,
      },
    ];
    return {
      slug,
      title,
      navigateTab: "record",
      navigateSection: "recordSectionCdBalance",
      summary: metrics.futureInterest,
      columns: [
        { key: "line", label: "Detail" },
        { key: "value", label: "Value" },
      ],
      rows,
    };
  }

  if (slug === "cd-interest-income") {
    const breakdown = getCdInterestBreakdown();
    return {
      slug,
      title,
      navigateTab: null,
      summary: breakdown.cdInterestIncome,
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "status", label: "Status" },
        { key: "principal", label: "Principal", format: "money" },
        { key: "balanceOrProceeds", label: "Proceeds/Balance", format: "money" },
        { key: "interest", label: "Interest Earned", format: "money" },
        { key: "description", label: "Description" },
      ],
      rows: breakdown.rows,
      footer: {
        status: "Total",
        principal: moneySum(breakdown.rows, "principal"),
        interest: moneySum(breakdown.rows, "interest"),
      },
    };
  }

  if (slug === "loan-interest-income") {
    const bankRows = getLoanPortfolioFromBankLedger();
    return {
      slug,
      title,
      navigateTab: "loans",
      summary: bankRows.reduce((sum, row) => sum + (row.interestIncome || 0), 0),
      columns: [
        { key: "borrower", label: "Borrower" },
        { key: "loanLabel", label: "Loan" },
        { key: "disbursementDate", label: "Disbursed", format: "date" },
        { key: "disbursed", label: "Principal", format: "money" },
        { key: "collected", label: "Repaid", format: "money" },
        { key: "interestIncome", label: "Interest Earned", format: "money" },
        { key: "status", label: "Status" },
      ],
      rows: bankRows.map((row) => ({
        borrower: row.borrower,
        loanLabel: `Loan ${row.loanNumber}`,
        disbursementDate: row.disbursementDate,
        disbursed: row.disbursed,
        collected: row.collected,
        interestIncome: row.interestIncome,
        status: row.status === "paid" ? "Paid" : "Active",
        memberId: row.borrowerId,
      })),
      footer: {
        borrower: "Total",
        disbursed: moneySum(bankRows, "disbursed"),
        collected: moneySum(bankRows, "collected"),
        interestIncome: moneySum(bankRows, "interestIncome"),
      },
    };
  }

  if (slug === "total-income") {
    const cdInterest = getCdInterestBreakdown();
    const registrationIncome = -sumByTypes([TRANSACTION_TYPES.MEMBERSHIP_FEE]);
    const otherIncome = sumByTypes([TRANSACTION_TYPES.OTHER_INCOME]);
    const loanInterest = getTotalLoanInterestIncome();
    const rows = [
      {
        source: "Registration Income",
        amount: registrationIncome,
        note: "Membership fees collected",
        detailSlug: "registration-income",
      },
      ...(otherIncome !== 0
        ? [
            {
              source: "Other Cooperative Income",
              amount: otherIncome,
              note: "Non-member income and payment surpluses",
              detailSlug: "other-income",
            },
          ]
        : []),
      ...(isLoansEnabled()
        ? [
            {
              source: "Loan Interest Income",
              amount: loanInterest,
              note: "Interest earned on repayments, including active loans",
              detailSlug: "loan-interest-income",
            },
          ]
        : []),
      {
        source: `${depositInstrumentLabel()} Interest Income`,
        amount: cdInterest.cdInterestIncome,
        note: `Realized ${cdInterest.cdInterestRealized.toFixed(2)} · Accrued ${cdInterest.cdInterestAccrued.toFixed(2)}`,
        detailSlug: "cd-interest-income",
      },
    ];
    return {
      slug,
      title,
      navigateTab: null,
      summary: rows.reduce((sum, row) => sum + row.amount, 0),
      columns: [
        { key: "source", label: "Income Source" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "note", label: "Detail" },
      ],
      rows,
      footer: { source: "Total", amount: moneySum(rows, "amount") },
    };
  }

  if (slug === "net-income") {
    const cdInterest = getCdInterestBreakdown();
    const registrationIncome = -sumByTypes([TRANSACTION_TYPES.MEMBERSHIP_FEE]);
    const otherIncome = sumByTypes([TRANSACTION_TYPES.OTHER_INCOME]);
    const loanInterest = getTotalLoanInterestIncome();
    const expenseTotal = db
      .prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM expenses`)
      .get().total;
    const incomeRows = [
      {
        line: "Registration Income",
        amount: registrationIncome,
        note: "Membership fees collected",
        detailSlug: "registration-income",
      },
      ...(otherIncome !== 0
        ? [
            {
              line: "Other Cooperative Income",
              amount: otherIncome,
              note: "Non-member income and payment surpluses",
              detailSlug: "other-income",
            },
          ]
        : []),
      ...(isLoansEnabled()
        ? [
            {
              line: "Loan Interest Income",
              amount: loanInterest,
              note: "Interest earned to date on loan repayments",
              detailSlug: "loan-interest-income",
            },
          ]
        : []),
      {
        line: `${depositInstrumentLabel()} Interest Income`,
        amount: cdInterest.cdInterestIncome,
        note: `Realized ${cdInterest.cdInterestRealized.toFixed(2)} · Accrued ${cdInterest.cdInterestAccrued.toFixed(2)}`,
        detailSlug: "cd-interest-income",
      },
    ];
    const expenseRow = {
      line: "Less: Cooperative Expenses",
      amount: -(expenseTotal || 0),
      note: "Operating expenses recorded",
      detailSlug: "expenses",
    };
    const incomeTotal = registrationIncome + otherIncome + loanInterest + cdInterest.cdInterestIncome;
    return {
      slug,
      title,
      navigateTab: null,
      summary: incomeTotal - (expenseTotal || 0),
      columns: [
        { key: "line", label: "Line Item" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "note", label: "Detail" },
      ],
      rows: [
        ...incomeRows,
        {
          line: "Total Income",
          amount: Math.round(incomeTotal * 100) / 100,
          note: "All income sources",
          emphasize: true,
        },
        expenseRow,
      ],
      footer: {
        line: "Net Income",
        amount: Math.round((incomeTotal - (expenseTotal || 0)) * 100) / 100,
      },
    };
  }

  if (slug === "expected-loan-interest") {
    const bankRows = getLoanPortfolioFromBankLedger().filter((row) => row.status === "active");
    const rows = bankRows
      .map((row) => {
        const scheduled = row.scheduledTotalInterest;
        if (scheduled == null || scheduled <= 0) return null;
        const earned = row.interestIncome || 0;
        const future = Math.max(0, scheduled - earned);
        return {
          borrower: row.borrower,
          loanLabel: `Loan ${row.loanNumber}`,
          disbursementDate: row.disbursementDate,
          scheduledInterest: scheduled,
          interestEarned: earned,
          futureInterest: future,
          outstanding: row.outstanding,
          memberId: row.borrowerId,
        };
      })
      .filter(Boolean);
    return {
      slug,
      title,
      navigateTab: "loans",
      summary: rows.reduce((sum, row) => sum + row.futureInterest, 0),
      columns: [
        { key: "borrower", label: "Borrower" },
        { key: "loanLabel", label: "Loan" },
        { key: "disbursementDate", label: "Disbursed", format: "date" },
        { key: "scheduledInterest", label: "Scheduled Interest", format: "money" },
        { key: "interestEarned", label: "Earned to Date", format: "money" },
        { key: "futureInterest", label: "Expected Future", format: "money" },
        { key: "outstanding", label: "Principal Outstanding", format: "money" },
      ],
      rows,
      footer: {
        borrower: "Total",
        scheduledInterest: moneySum(rows, "scheduledInterest"),
        interestEarned: moneySum(rows, "interestEarned"),
        futureInterest: moneySum(rows, "futureInterest"),
        outstanding: moneySum(rows, "outstanding"),
      },
    };
  }

  if (slug === "investments") {
    let rows;
    try {
      const {
        ensureInvestmentAccountSchema,
        pruneAutoCreatedAccounts,
      } = require("./investment-account-service");
      const { ensureBankAccountSchema } = require("./bank-account-service");
      ensureInvestmentAccountSchema(db);
      ensureBankAccountSchema(db);
      pruneAutoCreatedAccounts(db);
      rows = db
        .prepare(
          `SELECT t.transaction_date, t.amount, t.description, t.member_id,
                  t.source, t.investment_account_id,
                  COALESCE(ia.name, ba.account_label) AS accountName
           FROM transactions t
           LEFT JOIN investment_accounts ia ON ia.id = t.investment_account_id
           LEFT JOIN bank_accounts ba
             ON ba.id = COALESCE(
               t.bank_account_id,
               (SELECT id FROM bank_accounts WHERE is_primary = 1 LIMIT 1)
             )
           WHERE t.type = 'investment'
           ORDER BY t.transaction_date`
        )
        .all();
    } catch (_) {
      rows = db
        .prepare(
          `SELECT transaction_date, amount, description, member_id, NULL AS accountName
           FROM transactions WHERE type = 'investment'
           ORDER BY transaction_date`
        )
        .all();
    }
    // Net position, same math as the Cooperative Investments card: bank-flow
    // rows (bank_import source or a linked investment account) net placements
    // minus returns; legacy unlinked position markers keep absolute value.
    const netPosition = Math.max(
      0,
      rows.reduce(
        (sum, row) =>
          sum +
          (row.source === "bank_import" || row.investment_account_id != null
            ? -row.amount
            : Math.abs(row.amount)),
        0
      )
    );
    return {
      slug,
      title,
      navigateTab: null,
      hasControls: true,
      summary: netPosition,
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "account", label: "Account" },
        { key: "description", label: "Description" },
      ],
      rows: rows.map((row) => {
        // Display "position contribution" so the column foots to Net Position:
        // money placed is positive, money returned renders in parentheses.
        const contribution =
          row.source === "bank_import" || row.investment_account_id != null
            ? -row.amount
            : Math.abs(row.amount);
        return {
          date: row.transaction_date,
          amount: contribution,
          account: row.accountName || "",
          description: row.description || "",
          memberId: row.member_id || null,
          controlsTx: {
            type: "investment",
            transaction_date: row.transaction_date,
            amount: row.amount,
            description: row.description || "",
          },
        };
      }),
      footer: { account: "Net Position", amount: netPosition },
    };
  }

  if (slug === "bank-ledger") {
    const {
      LEDGER_TYPES,
      TYPE_TO_NARRATIVE,
      loadLedgerRowsFromDb,
    } = require("./cooperative-bank-ledger-csv");
    const { ensureBankAccountSchema } = require("./bank-account-service");
    ensureBankAccountSchema(db);
    // Bank-ledger rows only: membership_fee legs are member-account entries
    // (editable on member profiles), not bank cash, so they stay out of the
    // bank ledger view and its Net Total.
    const rows = loadLedgerRowsFromDb(db, LEDGER_TYPES);
    const accountLabel = (id) =>
      id == null
        ? (db.prepare(`SELECT account_label FROM bank_accounts WHERE is_primary = 1`).get()
            ?.account_label || "")
        : (db.prepare(`SELECT account_label FROM bank_accounts WHERE id = ?`).get(id)
            ?.account_label || "");
    return {
      slug,
      title,
      navigateTab: null,
      hasControls: true,
      summary: null,
      summaryText: `${rows.length} bank ledger rows. Admins can reclassify or split any row; the ledger rebuilds after each change.`,
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "type", label: "Type" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "member", label: "Member" },
        { key: "account", label: "Account" },
        { key: "description", label: "Description" },
      ],
      rows: rows.map((row) => ({
        date: row.transaction_date,
        type: TYPE_TO_NARRATIVE[row.type] || row.type,
        amount: row.amount,
        member: row.member_name || "",
        account: accountLabel(row.bank_account_id),
        description: row.description || "",
        memberId: row.member_id || null,
        controlsTx: {
          type: row.type,
          transaction_date: row.transaction_date,
          amount: row.amount,
          description: row.description || "",
        },
      })),
      footer: {
        type: "Net Total",
        amount: moneySum(rows, "amount"),
        description: "Combined bank ledger balance",
      },
    };
  }

  if (slug === "expenses") {
    const rows = db
      .prepare(
        `SELECT e.expense_date, e.category, e.description, e.amount,
                t.transaction_date AS tx_date, t.amount AS tx_amount,
                t.description AS tx_description, t.member_id AS tx_member_id
         FROM expenses e
         LEFT JOIN transactions t
           ON t.type = 'expense'
          AND t.transaction_date = e.expense_date
          AND ABS(t.amount) = e.amount
          AND t.description = e.category || ': ' || e.description
         ORDER BY e.expense_date DESC, e.id DESC`
      )
      .all();
    return {
      slug,
      title,
      navigateTab: "record",
      hasControls: true,
      summary: rows.reduce((sum, row) => sum + row.amount, 0),
      columns: [
        { key: "date", label: "Date", format: "date" },
        { key: "category", label: "Category" },
        { key: "description", label: "Description" },
        { key: "amount", label: "Amount", format: "money" },
      ],
      rows: rows.map((row) => ({
        date: row.expense_date,
        category: row.category,
        description: row.description,
        amount: row.amount,
        memberId: row.tx_member_id || null,
        controlsTx: row.tx_date
          ? {
              type: "expense",
              transaction_date: row.tx_date,
              amount: row.tx_amount,
              description: row.tx_description || "",
            }
          : null,
      })),
      footer: { category: "Total", amount: moneySum(rows, "amount") },
    };
  }

  if (slug === "members-profiles") {
    const {
      ACTIVE_DIRECTORY_SQL,
      ensureMembershipStatusColumns,
      formatAccountStatusLabel,
    } = require("./membership-status-service");
    ensureMembershipStatusColumns(db);
    const rows = db
      .prepare(
        `SELECT m.id AS member_id, m.name, mp.display_name, mp.id AS profile_id,
                mp.email, mp.phone, mp.cooperative_account_status AS account_status
         FROM members m
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE ${ACTIVE_DIRECTORY_SQL}
         ORDER BY m.name`
      )
      .all();
    const withProfile = rows.filter((row) => row.profile_id).length;
    const formerCount = db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM members m
         INNER JOIN member_profiles mp ON mp.member_id = m.id
         WHERE mp.cooperative_account_status IN ('resigned','deceased','expelled','suspended')`
      )
      .get().c;
    return {
      slug,
      title,
      navigateTab: "members",
      summary: `${withProfile}/${rows.length}`,
      note:
        formerCount > 0
          ? `${formerCount} former member${formerCount === 1 ? "" : "s"} not counted (use Members & Accounts: Show Former Members).`
          : null,
      columns: [
        { key: "member", label: "Member" },
        { key: "profile", label: "Profile" },
        { key: "status", label: "Status" },
        { key: "email", label: "Email" },
        { key: "phone", label: "Phone" },
      ],
      rows: rows.map((row) => ({
        member: row.display_name || row.name,
        profile: row.profile_id ? "On File" : "Missing",
        status: formatAccountStatusLabel(row.account_status),
        email: row.email || ":",
        phone: row.phone || ":",
        memberId: row.member_id,
      })),
    };
  }

  throw new Error("Unknown book detail");
}

module.exports = {
  getCooperativeBooks,
  getMemberAccountSummary,
  getBookDetail,
  BOOK_DETAIL_SLUGS,
  DEPOSIT_ACCOUNT_TYPES,
  LOAN_ACCOUNT_TYPES,
};
