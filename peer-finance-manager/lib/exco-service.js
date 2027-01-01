// Executive Committee ("Exco") positions: titles, member assignments,
// tenure, and the optional Cooperative Books dashboard grant for the
// assigned member. Org-scoped: rows live in the cooperative's own DB.

const { getDb } = require("../db/database");

const DEFAULT_EXCO_ROLES = [
  "President",
  "Vice President",
  "Secretary",
  "Assistant Secretary",
  "Treasurer",
  "Financial Secretary",
  "Public Relations Officer",
  "Ex-Officio",
  "Trustee",
  "Committee Member",
];

function ensureExcoSchema(db = getDb()) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS exco_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      member_id INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      appointed_on TEXT NOT NULL,
      tenure_years INTEGER,
      ends_on TEXT,
      dashboard_access INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_exco_positions_member ON exco_positions(member_id);
    CREATE TABLE IF NOT EXISTS exco_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL COLLATE NOCASE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_exco_roles_title ON exco_roles(title);
  `);
  const count = db.prepare(`SELECT COUNT(*) AS n FROM exco_roles`).get().n;
  if (count === 0) {
    const insert = db.prepare(`INSERT INTO exco_roles (title, sort_order) VALUES (?, ?)`);
    DEFAULT_EXCO_ROLES.forEach((title, index) => insert.run(title, index + 1));
  }
}

function computeEndsOn(appointedOn, tenureYears) {
  const years = Number(tenureYears);
  if (!Number.isFinite(years) || years <= 0) return null;
  const base = new Date(`${String(appointedOn).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return null;
  base.setUTCFullYear(base.getUTCFullYear() + years);
  return base.toISOString().slice(0, 10);
}

function positionIsActive(row, todayIso) {
  if (!row) return false;
  const today = todayIso || new Date().toISOString().slice(0, 10);
  return !row.ends_on || row.ends_on >= today;
}

function normalizeTenureYears(value) {
  if (value === null || value === undefined || value === "" || value === 0 || value === "0") {
    return null;
  }
  const years = Number(value);
  if (!Number.isFinite(years) || years <= 0) return null;
  return Math.min(Math.round(years), 50);
}

function assertMemberExists(memberId, db = getDb()) {
  const member = db
    .prepare(`SELECT id, name FROM members WHERE id = ?`)
    .get(Number(memberId));
  if (!member) throw new Error("Member not found");
  return member;
}

function rowToPosition(row, todayIso) {
  return {
    id: row.id,
    title: row.title,
    memberId: row.member_id,
    memberName: row.member_name || "",
    memberEmail: row.member_email || "",
    sortOrder: row.sort_order,
    appointedOn: row.appointed_on,
    tenureYears: row.tenure_years ?? null,
    endsOn: row.ends_on || null,
    active: positionIsActive(row, todayIso),
    dashboardAccess: row.dashboard_access ? 1 : 0,
  };
}

function listExcoPositions() {
  const db = getDb();
  ensureExcoSchema(db);
  const todayIso = new Date().toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT p.*, COALESCE(mp.display_name, m.name) AS member_name, mp.email AS member_email
       FROM exco_positions p
       LEFT JOIN members m ON m.id = p.member_id
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       ORDER BY p.sort_order ASC, p.id ASC`
    )
    .all();
  return rows.map((row) => rowToPosition(row, todayIso));
}

function nextSortOrder(db) {
  const row = db.prepare(`SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM exco_positions`).get();
  return row.next;
}

function cleanRoleTitle(title) {
  const clean = String(title || "").trim();
  if (!clean) throw new Error("Role title is required");
  if (clean.length > 80) throw new Error("Role title is too long (80 characters max)");
  return clean;
}

// Persist a title in the managed role catalog so it appears in the Role
// Title suggestions next time. INSERT OR IGNORE dedupes case-insensitively
// (title column is COLLATE NOCASE with a unique index).
function ensureExcoRole(title, db = getDb()) {
  const clean = cleanRoleTitle(title);
  const next = db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM exco_roles`)
    .get().next;
  db.prepare(`INSERT OR IGNORE INTO exco_roles (title, sort_order) VALUES (?, ?)`).run(
    clean,
    next
  );
}

function listExcoRoles(db = getDb()) {
  ensureExcoSchema(db);
  return db
    .prepare(`SELECT id, title FROM exco_roles ORDER BY sort_order ASC, id ASC`)
    .all();
}

function createExcoRole(title) {
  const db = getDb();
  ensureExcoSchema(db);
  ensureExcoRole(title, db);
  return listExcoRoles(db);
}

function deleteExcoRole(id) {
  const db = getDb();
  ensureExcoSchema(db);
  db.prepare(`DELETE FROM exco_roles WHERE id = ?`).run(Number(id));
  return listExcoRoles(db);
}

function createExcoPosition({ title, memberId, tenureYears, appointedOn, dashboardAccess }) {
  const db = getDb();
  ensureExcoSchema(db);
  const cleanTitle = cleanRoleTitle(title);
  const member = assertMemberExists(memberId, db);
  const appointed = String(appointedOn || "").slice(0, 10) || new Date().toISOString().slice(0, 10);
  if (Number.isNaN(new Date(`${appointed}T00:00:00Z`).getTime())) {
    throw new Error("Appointment date is invalid");
  }
  const years = normalizeTenureYears(tenureYears);
  const result = db
    .prepare(
      `INSERT INTO exco_positions (title, member_id, sort_order, appointed_on, tenure_years, ends_on, dashboard_access)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      cleanTitle,
      member.id,
      nextSortOrder(db),
      appointed,
      years,
      computeEndsOn(appointed, years),
      dashboardAccess ? 1 : 0
    );
  ensureExcoRole(cleanTitle, db);
  return getExcoPosition(result.lastInsertRowid);
}

function getExcoPosition(id) {
  const db = getDb();
  ensureExcoSchema(db);
  const todayIso = new Date().toISOString().slice(0, 10);
  const row = db
    .prepare(
      `SELECT p.*, COALESCE(mp.display_name, m.name) AS member_name, mp.email AS member_email
       FROM exco_positions p
       LEFT JOIN members m ON m.id = p.member_id
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       WHERE p.id = ?`
    )
    .get(Number(id));
  return row ? rowToPosition(row, todayIso) : null;
}

function updateExcoPosition(id, patch = {}) {
  const db = getDb();
  ensureExcoSchema(db);
  const existing = db.prepare(`SELECT * FROM exco_positions WHERE id = ?`).get(Number(id));
  if (!existing) throw new Error("Committee position not found");

  const title =
    patch.title !== undefined ? cleanRoleTitle(patch.title) : existing.title;

  const memberId =
    patch.memberId !== undefined ? assertMemberExists(patch.memberId, db).id : existing.member_id;

  const appointed =
    patch.appointedOn !== undefined
      ? String(patch.appointedOn || "").slice(0, 10)
      : existing.appointed_on;
  if (Number.isNaN(new Date(`${appointed}T00:00:00Z`).getTime())) {
    throw new Error("Appointment date is invalid");
  }

  const years =
    patch.tenureYears !== undefined
      ? normalizeTenureYears(patch.tenureYears)
      : existing.tenure_years ?? null;

  const access =
    patch.dashboardAccess !== undefined
      ? patch.dashboardAccess
        ? 1
        : 0
      : existing.dashboard_access;

  db.prepare(
    `UPDATE exco_positions
     SET title = ?, member_id = ?, appointed_on = ?, tenure_years = ?, ends_on = ?, dashboard_access = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    title,
    memberId,
    appointed,
    years,
    computeEndsOn(appointed, years),
    access,
    Number(id)
  );
  ensureExcoRole(title, db);
  return getExcoPosition(id);
}

function deleteExcoPosition(id) {
  const db = getDb();
  ensureExcoSchema(db);
  db.prepare(`DELETE FROM exco_positions WHERE id = ?`).run(Number(id));
}

function reorderExcoPositions(ids = []) {
  const db = getDb();
  ensureExcoSchema(db);
  const stmt = db.prepare(`UPDATE exco_positions SET sort_order = ? WHERE id = ?`);
  const apply = db.transaction((list) => {
    list.forEach((id, index) => stmt.run(index + 1, Number(id)));
  });
  apply(Array.isArray(ids) ? ids : []);
}

/** True when the member holds an active exco position with the dashboard
 * grant. Used by auth to let exco members view /api/books and the /admin
 * dashboard. Call inside runWithOrg (the org DB must be in context). */
function memberHasActiveExcoDashboardAccess(memberId) {
  const id = Number(memberId);
  if (!Number.isFinite(id) || id <= 0) return false;
  try {
    const db = getDb();
    ensureExcoSchema(db);
    const todayIso = new Date().toISOString().slice(0, 10);
    const row = db
      .prepare(
        `SELECT 1 FROM exco_positions
         WHERE member_id = ? AND dashboard_access = 1
           AND (ends_on IS NULL OR ends_on >= ?)
         LIMIT 1`
      )
      .get(id, todayIso);
    return Boolean(row);
  } catch (_) {
    return false;
  }
}

module.exports = {
  ensureExcoSchema,
  computeEndsOn,
  listExcoRoles,
  createExcoRole,
  deleteExcoRole,
  listExcoPositions,
  getExcoPosition,
  createExcoPosition,
  updateExcoPosition,
  deleteExcoPosition,
  reorderExcoPositions,
  memberHasActiveExcoDashboardAccess,
};
