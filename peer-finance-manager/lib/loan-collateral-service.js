/**
 * Loan collateral pledges and guarantor encumbrance.
 *
 * When an approved loan disburses, the contributions balances that back it are
 * recorded as pledges: the borrower's own balance is primary collateral, and
 * each guarantor pledges their balance up to the shortfall (principal minus
 * the borrower's contribution) - joint and several, matching the guaranty
 * documents.
 *
 * Release is derived read-time from the live bank-ledger outstanding balance:
 * the guarantor portion releases first, and the borrower's pledge only frees
 * once the loan has paid down below their pledged amount. A member's
 * unencumbered (available) balance is deposits minus encumbered pledges and
 * drives coverage checks, new guarantees, and withdrawal limits.
 */

const { getDb } = require("../db/database");
const { getMemberDepositAccountBalance } = require("./balance-service");

function ensureLoanCollateralSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS loan_collateral_pledges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL,
      application_id INTEGER,
      member_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      pledged_amount REAL NOT NULL,
      balance_at_pledge REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(loan_id, member_id, role)
    );
    CREATE INDEX IF NOT EXISTS idx_pledges_member ON loan_collateral_pledges(member_id);
    CREATE INDEX IF NOT EXISTS idx_pledges_loan ON loan_collateral_pledges(loan_id);
  `);
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

/**
 * Record pledges for a disbursed approved loan, from the signed coverageCheck
 * (the numbers the parties agreed to) or live balances as a fallback.
 * Idempotent: pledges are keyed UNIQUE(loan_id, member_id, role).
 */
function recordLoanCollateralPledges({ loanId, applicationId, terms }) {
  const id = Number(loanId);
  if (!Number.isInteger(id) || id <= 0) return { recorded: 0 };
  const db = getDb();
  ensureLoanCollateralSchema(db);

  const cc = terms?.coverageCheck || {};
  const principal = Number(terms?.principal) || Number(cc.principal) || 0;
  if (!(principal > 0.005)) return { recorded: 0 };

  const borrowerId = Number(cc.borrowerId || terms?.borrowerId) || null;
  if (!borrowerId) return { recorded: 0 };

  const borrowerDeposits =
    Number(cc.borrowerDeposits) || getMemberDepositAccountBalance(borrowerId);
  const shortfall = Math.max(0, principal - borrowerDeposits);

  const pledges = [
    {
      memberId: borrowerId,
      role: "borrower",
      pledged: Math.min(borrowerDeposits, principal),
      balance: borrowerDeposits,
    },
  ];
  for (const n of [1, 2]) {
    const gid = Number(cc[`guarantor${n}Id`]);
    if (!gid) continue;
    const gDep =
      Number(cc[`guarantor${n}Deposits`]) || getMemberDepositAccountBalance(gid);
    pledges.push({
      memberId: gid,
      role: "guarantor",
      pledged: Math.min(gDep, shortfall),
      balance: gDep,
    });
  }

  const insert = db.prepare(
    `INSERT OR IGNORE INTO loan_collateral_pledges
      (loan_id, application_id, member_id, role, pledged_amount, balance_at_pledge)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  let recorded = 0;
  for (const p of pledges) {
    if (!(p.pledged > 0.005)) continue;
    recorded += insert.run(
      id,
      applicationId || null,
      p.memberId,
      p.role,
      round2(p.pledged),
      round2(p.balance)
    ).changes;
  }
  return { recorded };
}

/**
 * Backfill pledges for every approved loan application that is already
 * disbursed but has no pledge rows (e.g. loans approved before this feature).
 */
function ensureLoanCollateralPledges() {
  const db = getDb();
  try {
    const { ensureMembershipApplicationSchema } = require("./flexxforms-membership-service");
    ensureMembershipApplicationSchema(db);
  } catch (_) {}
  ensureLoanCollateralSchema(db);
  let apps = [];
  try {
    apps = db
      .prepare(
        `SELECT id, loan_id AS loanId, member_id AS memberId, terms_json AS termsJson
         FROM flexxforms_applications
         WHERE kind = 'loan'
           AND status = 'approved'
           AND loan_id IS NOT NULL
           AND disbursement_tx_id IS NOT NULL
           AND disbursement_tx_id != 0`
      )
      .all();
  } catch (_) {
    return { ensured: 0 };
  }
  let ensured = 0;
  for (const app of apps) {
    let terms = null;
    try {
      terms = JSON.parse(app.termsJson || "null");
    } catch (_) {}
    if (!terms) continue;
    ensured += recordLoanCollateralPledges({
      loanId: app.loanId,
      applicationId: app.id,
      terms: { ...terms, borrowerId: app.memberId },
    }).recorded;
  }
  return { ensured };
}

/** Live outstanding principal for a loan: bank-ledger lot when linked, else
 * loans.principal (conservative - stays encumbered until disbursed). */
function getLoanOutstandingPrincipal(loanId) {
  const db = getDb();
  const id = Number(loanId);
  const loan = db
    .prepare(`SELECT id, borrower_id, principal, status FROM loans WHERE id = ?`)
    .get(id);
  if (!loan) return 0;
  if (loan.status === "paid_off") return 0;

  let txId = null;
  try {
    const app = db
      .prepare(
        `SELECT disbursement_tx_id AS txId FROM flexxforms_applications
         WHERE loan_id = ? AND kind = 'loan'
           AND disbursement_tx_id IS NOT NULL AND disbursement_tx_id != 0
         LIMIT 1`
      )
      .get(id);
    txId = app?.txId || null;
  } catch (_) {}
  if (txId) {
    try {
      const { getMemberLoanLots } = require("./loan-ledger-service");
      const lot = (getMemberLoanLots(loan.borrower_id) || []).find(
        (l) => Number(l.disbursementId) === Number(txId)
      );
      if (lot) return Math.max(0, Number(lot.outstanding) || 0);
    } catch (_) {}
  }
  return Math.max(0, Number(loan.principal) || 0);
}

function memberLoanBorrowerName(loanId) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(mp.display_name), ''), m.name) AS name
       FROM loans l
       JOIN members m ON m.id = l.borrower_id
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       WHERE l.id = ?`
    )
    .get(Number(loanId));
  return row?.name || null;
}

/**
 * Pledge rows for a loan with live encumbrance derived from outstanding.
 * Guarantor exposure = outstanding minus the borrower's pledge; guarantor
 * pledges release first, the borrower's pledge releases last.
 */
function listLoanPledgeStates(loanId) {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  const pledges = db
    .prepare(
      `SELECT id, loan_id AS loanId, application_id AS applicationId,
              member_id AS memberId, role, pledged_amount AS pledgedAmount,
              balance_at_pledge AS balanceAtPledge, created_at AS createdAt
       FROM loan_collateral_pledges
       WHERE loan_id = ?
       ORDER BY role DESC, id ASC`
    )
    .all(Number(loanId));
  if (!pledges.length) return [];

  const outstanding = getLoanOutstandingPrincipal(loanId);
  const borrowerPledged =
    pledges.find((p) => p.role === "borrower")?.pledgedAmount || 0;
  const guarantorExposure = Math.max(0, outstanding - borrowerPledged);
  const borrowerName = memberLoanBorrowerName(loanId);

  return pledges.map((p) => {
    const encumbered =
      p.role === "guarantor"
        ? Math.min(p.pledgedAmount, guarantorExposure)
        : Math.min(p.pledgedAmount, outstanding);
    return {
      ...p,
      borrowerName,
      outstanding: round2(outstanding),
      encumbered: round2(encumbered),
      released: round2(Math.max(0, p.pledgedAmount - encumbered)),
    };
  });
}

function getMemberPledges(memberId) {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  const rows = db
    .prepare(
      `SELECT DISTINCT loan_id AS loanId FROM loan_collateral_pledges
       WHERE member_id = ?`
    )
    .all(Number(memberId));
  const states = [];
  for (const row of rows) {
    for (const state of listLoanPledgeStates(row.loanId)) {
      if (Number(state.memberId) === Number(memberId)) states.push(state);
    }
  }
  return states;
}

function getMemberEncumberedTotal(memberId) {
  return round2(
    getMemberPledges(memberId).reduce((sum, p) => sum + p.encumbered, 0)
  );
}

/** Contributions balance available to withdraw or pledge - deposits minus
 * currently encumbered pledges across all loans. */
function getMemberAvailableDepositBalance(memberId) {
  return round2(
    Math.max(
      0,
      getMemberDepositAccountBalance(memberId) - getMemberEncumberedTotal(memberId)
    )
  );
}

/** Admin report: every pledge on the books with live encumbrance state. */
function listAllEncumbranceRows() {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  const loanIds = db
    .prepare(`SELECT DISTINCT loan_id AS loanId FROM loan_collateral_pledges`)
    .all();
  const rows = [];
  const encumberedByMember = new Map();
  for (const { loanId } of loanIds) {
    for (const state of listLoanPledgeStates(loanId)) {
      rows.push(state);
      encumberedByMember.set(
        Number(state.memberId),
        round2((encumberedByMember.get(Number(state.memberId)) || 0) + state.encumbered)
      );
    }
  }
  return rows.map((row) => ({
    ...row,
    memberName:
      db
        .prepare(
          `SELECT COALESCE(NULLIF(TRIM(mp.display_name), ''), m.name) AS name
           FROM members m LEFT JOIN member_profiles mp ON mp.member_id = m.id
           WHERE m.id = ?`
        )
        .get(row.memberId)?.name || `Member #${row.memberId}`,
    memberDepositBalance: getMemberDepositAccountBalance(row.memberId),
    memberAvailableBalance: getMemberAvailableDepositBalance(row.memberId),
  }));
}

module.exports = {
  ensureLoanCollateralSchema,
  recordLoanCollateralPledges,
  ensureLoanCollateralPledges,
  getLoanOutstandingPrincipal,
  listLoanPledgeStates,
  getMemberPledges,
  getMemberEncumberedTotal,
  getMemberAvailableDepositBalance,
  listAllEncumbranceRows,
};
