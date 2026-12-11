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
  // Pledges key on either loans.id (app-approved loans) or the bank
  // disbursement transaction id (bank-ledger loans with no loans row).
  const cols = db.prepare(`PRAGMA table_info(loan_collateral_pledges)`).all();
  const loanIdCol = cols.find((c) => c.name === "loan_id");
  const needsRebuild =
    cols.length > 0 &&
    (loanIdCol?.notnull === 1 || !cols.some((c) => c.name === "disbursement_tx_id"));
  if (needsRebuild) {
    db.exec(`
      ALTER TABLE loan_collateral_pledges RENAME TO loan_collateral_pledges_old;
      CREATE TABLE loan_collateral_pledges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        loan_id INTEGER,
        disbursement_tx_id INTEGER,
        application_id INTEGER,
        member_id INTEGER NOT NULL,
        role TEXT NOT NULL,
        pledged_amount REAL NOT NULL,
        balance_at_pledge REAL NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO loan_collateral_pledges
        (id, loan_id, disbursement_tx_id, application_id, member_id, role,
         pledged_amount, balance_at_pledge, created_at)
      SELECT id, loan_id, NULL, application_id, member_id, role,
             pledged_amount, balance_at_pledge, created_at
      FROM loan_collateral_pledges_old;
      DROP TABLE loan_collateral_pledges_old;
    `);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS loan_collateral_pledges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER,
      disbursement_tx_id INTEGER,
      application_id INTEGER,
      member_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      pledged_amount REAL NOT NULL,
      balance_at_pledge REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_pledges_member ON loan_collateral_pledges(member_id);
    CREATE INDEX IF NOT EXISTS idx_pledges_loan ON loan_collateral_pledges(loan_id);
    CREATE INDEX IF NOT EXISTS idx_pledges_tx ON loan_collateral_pledges(disbursement_tx_id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_pledges_loan
      ON loan_collateral_pledges(loan_id, member_id, role) WHERE loan_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_pledges_tx
      ON loan_collateral_pledges(disbursement_tx_id, member_id, role)
      WHERE disbursement_tx_id IS NOT NULL;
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
      (loan_id, disbursement_tx_id, application_id, member_id, role, pledged_amount, balance_at_pledge)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  let recorded = 0;
  for (const p of pledges) {
    if (!(p.pledged > 0.005)) continue;
    recorded += insert.run(
      id,
      terms?.disbursementTxId || null,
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
 * Record or replace a single pledge entered manually by the administrator
 * (e.g. pledges agreed on loans that predate this feature). The pledge keys
 * on either a loans row or the bank disbursement transaction for legacy
 * bank-ledger loans.
 */
function recordManualCollateralPledge({
  loanId = null,
  disbursementTxId = null,
  memberId,
  role,
  pledgedAmount,
}) {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  let lid = Number(loanId) || null;
  let txId = Number(disbursementTxId) || null;
  if (!lid && !txId) throw new Error("Select the loan this pledge backs.");
  // Bank lots that also have a loans-table row keep both keys in sync so a
  // manual entry upserts the same pledge the app recorded at disbursement.
  if (!lid && txId) {
    lid =
      db
        .prepare(
          `SELECT loan_id FROM flexxforms_applications
           WHERE disbursement_tx_id = ? AND loan_id IS NOT NULL LIMIT 1`
        )
        .get(txId)?.loan_id || null;
  }
  const mid = Number(memberId);
  const member = db.prepare(`SELECT id FROM members WHERE id = ?`).get(mid);
  if (!member) throw new Error("Member not found.");
  const pledgeRole = role === "borrower" ? "borrower" : "guarantor";
  const amount = round2(Number(pledgedAmount));
  if (!(amount > 0.005)) throw new Error("Pledged amount must be greater than zero.");
  const balance = getMemberDepositAccountBalance(mid);
  // Pledges recorded before tx keys existed carry only loan_id: backfill the
  // tx key so the keyed upsert below updates that row instead of inserting a
  // duplicate (which the partial unique index on loan_id would reject anyway).
  if (lid && txId) {
    db.prepare(
      `UPDATE loan_collateral_pledges SET disbursement_tx_id = ?
       WHERE member_id = ? AND role = ? AND loan_id = ?
         AND disbursement_tx_id IS NULL`
    ).run(txId, mid, pledgeRole, lid);
  }
  // Upsert via the partial unique keys: try update first, then insert.
  const updated = db
    .prepare(
      `UPDATE loan_collateral_pledges SET pledged_amount = ?
       WHERE member_id = ? AND role = ?
         AND COALESCE(loan_id, -1) = COALESCE(?, -1)
         AND COALESCE(disbursement_tx_id, -1) = COALESCE(?, -1)`
    )
    .run(amount, mid, pledgeRole, lid, txId).changes;
  if (!updated) {
    db.prepare(
      `INSERT INTO loan_collateral_pledges
        (loan_id, disbursement_tx_id, member_id, role, pledged_amount, balance_at_pledge)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(lid, txId, mid, pledgeRole, amount, round2(balance));
  }
  return { ok: true };
}

function deleteCollateralPledge(pledgeId) {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  return {
    deleted: db
      .prepare(`DELETE FROM loan_collateral_pledges WHERE id = ?`)
      .run(Number(pledgeId)).changes,
  };
}

/** Loans that can carry pledges: every bank-ledger lot plus disbursed or
 * pending loans rows (approved application loans). */
function listPledgeableLoans() {
  const db = getDb();
  const loanRows = db
    .prepare(
      `SELECT l.id, l.borrower_id AS borrowerId, l.principal, l.start_date AS startDate,
              l.status, l.guarantor1_id AS guarantor1Id, l.guarantor2_id AS guarantor2Id,
              COALESCE(NULLIF(TRIM(mp.display_name), ''), m.name) AS borrower,
              COALESCE(NULLIF(TRIM(mp1.display_name), ''), m1.name) AS guarantor1Name,
              COALESCE(NULLIF(TRIM(mp2.display_name), ''), m2.name) AS guarantor2Name
       FROM loans l
       JOIN members m ON m.id = l.borrower_id
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       LEFT JOIN members m1 ON m1.id = l.guarantor1_id
       LEFT JOIN member_profiles mp1 ON mp1.member_id = m1.id
       LEFT JOIN members m2 ON m2.id = l.guarantor2_id
       LEFT JOIN member_profiles mp2 ON mp2.member_id = m2.id
       ORDER BY l.id`
    )
    .all();
  const loanById = new Map(loanRows.map((l) => [Number(l.id), l]));
  const guarantorsOf = (loan) =>
    [
      { id: loan.guarantor1Id, name: loan.guarantor1Name },
      { id: loan.guarantor2Id, name: loan.guarantor2Name },
    ]
      .filter((g) => g.id)
      .map((g) => ({ id: Number(g.id), name: g.name }));
  const linkedLoanForTx = (txId) =>
    txId
      ? db
          .prepare(
            `SELECT loan_id AS loanId FROM flexxforms_applications
             WHERE disbursement_tx_id = ? AND loan_id IS NOT NULL LIMIT 1`
          )
          .get(Number(txId))?.loanId
      : null;

  const options = [];
  try {
    const { getAllBankLoanLots } = require("./loan-ledger-service");
    for (const lot of getAllBankLoanLots() || []) {
      // A bank lot that also has a loans-table row knows its guarantors;
      // legacy-only lots keep unknown guarantor slots for manual entry.
      const linkedLoanId = linkedLoanForTx(lot.disbursementId);
      const linkedLoan = linkedLoanId ? loanById.get(Number(linkedLoanId)) : null;
      options.push({
        loanId: null,
        linkedLoanId: linkedLoan ? Number(linkedLoan.id) : null,
        disbursementTxId: lot.disbursementId || null,
        borrowerId: lot.memberId,
        borrower: lot.borrower,
        label: `${lot.borrower} - Loan ${lot.loanNumber}`,
        ledgerKey: lot.ledgerKey || null,
        principal: lot.principal,
        outstanding: lot.outstanding,
        disbursementDate: lot.disbursementDate,
        status: lot.status,
        source: "bank_ledger",
        guarantors: linkedLoan ? guarantorsOf(linkedLoan) : [],
        guarantorSlotsKnown: Boolean(linkedLoan),
      });
    }
  } catch (_) {}
  try {
    for (const loan of loanRows) {
      // Skip loans rows already represented by a bank lot option.
      const appTx = db
        .prepare(
          `SELECT disbursement_tx_id AS txId FROM flexxforms_applications
           WHERE loan_id = ? AND disbursement_tx_id IS NOT NULL AND disbursement_tx_id != 0
           LIMIT 1`
        )
        .get(loan.id)?.txId;
      if (appTx && options.some((o) => Number(o.disbursementTxId) === Number(appTx))) {
        continue;
      }
      options.push({
        loanId: loan.id,
        disbursementTxId: appTx || null,
        borrowerId: loan.borrowerId,
        borrower: loan.borrower,
        label: `${loan.borrower} - Loan #${loan.id}`,
        ledgerKey: null,
        principal: loan.principal,
        outstanding: getLoanOutstandingPrincipal(loan.id),
        disbursementDate: loan.startDate,
        status: loan.status,
        source: "loans_table",
        guarantors: guarantorsOf(loan),
        guarantorSlotsKnown: true,
      });
    }
  } catch (_) {}
  return options;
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
        `SELECT id, loan_id AS loanId, member_id AS memberId, terms_json AS termsJson,
                disbursement_tx_id AS disbursementTxId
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
      terms: {
        ...terms,
        borrowerId: app.memberId,
        disbursementTxId: app.disbursementTxId,
      },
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

/** Live outstanding for a bank-ledger lot keyed by its disbursement
 * transaction id - used for legacy loans that have no loans row. */
function getBankLotOutstandingByTxId(txId) {
  const db = getDb();
  const tx = db
    .prepare(`SELECT member_id AS memberId FROM transactions WHERE id = ?`)
    .get(Number(txId));
  if (!tx) return 0;
  try {
    const { getMemberLoanLots } = require("./loan-ledger-service");
    const lot = (getMemberLoanLots(tx.memberId) || []).find(
      (l) => Number(l.disbursementId) === Number(txId)
    );
    return lot ? Math.max(0, Number(lot.outstanding) || 0) : 0;
  } catch (_) {
    return 0;
  }
}

function memberDisplayName(memberId) {
  const db = getDb();
  return (
    db
      .prepare(
        `SELECT COALESCE(NULLIF(TRIM(mp.display_name), ''), m.name) AS name
         FROM members m LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE m.id = ?`
      )
      .get(Number(memberId))?.name || null
  );
}

function memberLoanBorrowerName(loanId) {
  const db = getDb();
  const row = db
    .prepare(`SELECT borrower_id AS borrowerId FROM loans WHERE id = ?`)
    .get(Number(loanId));
  return row ? memberDisplayName(row.borrowerId) : null;
}

/** Shared encumbrance derivation for a set of pledges backing one loan.
 * Guarantor exposure = outstanding minus the borrower's pledge; guarantor
 * pledges release first, the borrower's pledge releases last. */
function pledgeStatesFor(pledges, { outstanding, borrowerName, loanLabel }) {
  if (!pledges.length) return [];
  const borrowerPledged =
    pledges.find((p) => p.role === "borrower")?.pledgedAmount || 0;
  const guarantorExposure = Math.max(0, outstanding - borrowerPledged);
  return pledges.map((p) => {
    const encumbered =
      p.role === "guarantor"
        ? Math.min(p.pledgedAmount, guarantorExposure)
        : Math.min(p.pledgedAmount, outstanding);
    return {
      ...p,
      borrowerName,
      loanLabel: loanLabel || null,
      outstanding: round2(outstanding),
      encumbered: round2(encumbered),
      released: round2(Math.max(0, p.pledgedAmount - encumbered)),
    };
  });
}

const PLEDGE_COLS = `id, loan_id AS loanId, disbursement_tx_id AS disbursementTxId,
  application_id AS applicationId, member_id AS memberId, role,
  pledged_amount AS pledgedAmount, balance_at_pledge AS balanceAtPledge,
  created_at AS createdAt`;

/**
 * Pledge rows for a loans-table loan with live encumbrance derived from
 * outstanding.
 */
function listLoanPledgeStates(loanId) {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  const pledges = db
    .prepare(
      `SELECT ${PLEDGE_COLS} FROM loan_collateral_pledges
       WHERE loan_id = ?
          OR disbursement_tx_id IN (
            SELECT disbursement_tx_id FROM flexxforms_applications
            WHERE loan_id = ? AND disbursement_tx_id IS NOT NULL AND disbursement_tx_id != 0)
       ORDER BY role DESC, id ASC`
    )
    .all(Number(loanId), Number(loanId));
  return pledgeStatesFor(pledges, {
    outstanding: getLoanOutstandingPrincipal(loanId),
    borrowerName: memberLoanBorrowerName(loanId),
    loanLabel: `Loan #${loanId}`,
  });
}

/** Pledge rows backing a bank-ledger loan keyed by disbursement tx. */
function listTxPledgeStates(txId) {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  const pledges = db
    .prepare(
      `SELECT ${PLEDGE_COLS} FROM loan_collateral_pledges
       WHERE disbursement_tx_id = ?
          OR loan_id IN (
            SELECT loan_id FROM flexxforms_applications
            WHERE disbursement_tx_id = ? AND loan_id IS NOT NULL)
       ORDER BY role DESC, id ASC`
    )
    .all(Number(txId), Number(txId));
  const tx = db
    .prepare(`SELECT member_id AS memberId FROM transactions WHERE id = ?`)
    .get(Number(txId));
  let loanLabel = null;
  if (tx) {
    try {
      const { getMemberLoanLots } = require("./loan-ledger-service");
      const lot = (getMemberLoanLots(tx.memberId) || []).find(
        (l) => Number(l.disbursementId) === Number(txId)
      );
      if (lot) loanLabel = `${lot.borrower} - Loan ${lot.loanNumber}`;
    } catch (_) {}
  }
  return pledgeStatesFor(pledges, {
    outstanding: getBankLotOutstandingByTxId(txId),
    borrowerName: tx ? memberDisplayName(tx.memberId) : null,
    loanLabel,
  });
}

function listPledgeStatesForKey({ loanId, disbursementTxId }) {
  if (loanId) return listLoanPledgeStates(loanId);
  if (disbursementTxId) return listTxPledgeStates(disbursementTxId);
  return [];
}

function getMemberPledges(memberId) {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  const rows = db
    .prepare(
      `SELECT DISTINCT loan_id AS loanId, disbursement_tx_id AS disbursementTxId
       FROM loan_collateral_pledges WHERE member_id = ?`
    )
    .all(Number(memberId));
  const states = [];
  const seen = new Set();
  for (const row of rows) {
    for (const state of listPledgeStatesForKey(row)) {
      if (Number(state.memberId) !== Number(memberId) || seen.has(state.id)) {
        continue;
      }
      seen.add(state.id);
      states.push(state);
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
  const keys = db
    .prepare(
      `SELECT DISTINCT loan_id AS loanId, disbursement_tx_id AS disbursementTxId
       FROM loan_collateral_pledges`
    )
    .all();
  const rows = [];
  const seen = new Set();
  const encumberedByMember = new Map();
  for (const key of keys) {
    for (const state of listPledgeStatesForKey(key)) {
      if (seen.has(state.id)) continue;
      seen.add(state.id);
      rows.push(state);
      encumberedByMember.set(
        Number(state.memberId),
        round2((encumberedByMember.get(Number(state.memberId)) || 0) + state.encumbered)
      );
    }
  }
  return rows.map((row) => ({
    ...row,
    memberName: memberDisplayName(row.memberId) || `Member #${row.memberId}`,
    memberDepositBalance: getMemberDepositAccountBalance(row.memberId),
    memberAvailableBalance: getMemberAvailableDepositBalance(row.memberId),
  }));
}

/** Report grouped by loan: every pledgeable loan with a row per expected
 * party (borrower + guarantor slots), pledge state filled in where
 * recorded and placeholders where it still needs manual entry. Net
 * available is unclamped so over-encumbered members show a negative. */
function listEncumbranceReport() {
  const db = getDb();
  ensureLoanCollateralSchema(db);
  const partyRow = ({ role, memberId = null, memberName = null, pledge = null }) => {
    const balance = memberId != null ? getMemberDepositAccountBalance(memberId) : null;
    const encumberedTotal =
      memberId != null ? getMemberEncumberedTotal(memberId) : null;
    return {
      role,
      memberId,
      memberName:
        memberName || (memberId != null ? memberDisplayName(memberId) : null),
      pledgeId: pledge?.id ?? null,
      pledgedAmount: pledge?.pledgedAmount ?? null,
      encumbered: pledge?.encumbered ?? null,
      released: pledge?.released ?? null,
      recorded: Boolean(pledge),
      memberDepositBalance: balance,
      memberNetAvailable:
        balance != null && encumberedTotal != null
          ? round2(balance - encumberedTotal)
          : null,
    };
  };
  const loans = listPledgeableLoans().map((opt) => {
    const states = listPledgeStatesForKey({
      loanId: opt.loanId,
      disbursementTxId: opt.disbursementTxId,
    });
    const borrowerPledge = states.find((s) => s.role === "borrower") || null;
    const guarantorPledges = states.filter((s) => s.role === "guarantor");
    const parties = [
      partyRow({
        role: "borrower",
        memberId: opt.borrowerId,
        memberName: opt.borrower,
        pledge: borrowerPledge,
      }),
    ];
    for (const g of opt.guarantors || []) {
      parties.push(
        partyRow({
          role: "guarantor",
          memberId: g.id,
          memberName: g.name,
          pledge:
            guarantorPledges.find(
              (p) => Number(p.memberId) === Number(g.id)
            ) || null,
        })
      );
    }
    for (const p of guarantorPledges) {
      if (!parties.some((x) => Number(x.memberId) === Number(p.memberId))) {
        parties.push(partyRow({ role: "guarantor", memberId: p.memberId, pledge: p }));
      }
    }
    // Assurance loans carry two guarantors. Pad slots only when the loan's
    // guarantors are unknown (legacy bank-ledger lots); application-managed
    // loans already record their guarantor roster - including none.
    if (!opt.guarantorSlotsKnown) {
      while (parties.filter((x) => x.role === "guarantor").length < 2) {
        parties.push(partyRow({ role: "guarantor" }));
      }
    }
    return {
      loanKey: opt.loanId ? `loan:${opt.loanId}` : `tx:${opt.disbursementTxId}`,
      loanId: opt.loanId,
      disbursementTxId: opt.disbursementTxId,
      label: opt.label,
      borrower: opt.borrower,
      principal: opt.principal,
      outstanding: opt.outstanding,
      disbursementDate: opt.disbursementDate,
      status: opt.status,
      source: opt.source,
      parties,
    };
  });
  const totalEncumbered = round2(
    loans
      .flatMap((l) => l.parties)
      .reduce((sum, p) => sum + (p.encumbered || 0), 0)
  );
  return { loans, totalEncumbered };
}

module.exports = {
  ensureLoanCollateralSchema,
  recordLoanCollateralPledges,
  ensureLoanCollateralPledges,
  recordManualCollateralPledge,
  deleteCollateralPledge,
  listPledgeableLoans,
  getLoanOutstandingPrincipal,
  getBankLotOutstandingByTxId,
  listLoanPledgeStates,
  listTxPledgeStates,
  getMemberPledges,
  getMemberEncumberedTotal,
  getMemberAvailableDepositBalance,
  listAllEncumbranceRows,
  listEncumbranceReport,
};
