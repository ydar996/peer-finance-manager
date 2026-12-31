const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { getDb } = require("../db/database");
const { runWithOrg, getOrgSlug } = require("./org-context");
const {
  getRegistryDb,
  getOrganization,
  organizationExists,
  registerOrganization,
  updateOrganizationAdminEmail,
  normalizeSlug,
  ASSURANCE_SLUG,
  ASSURANCE_NAME,
} = require("./organization-service");
const { getMemberPortalLoginUrl } = require("./portal-urls");

const ROLES = {
  ADMIN: "admin",
  STAFF: "staff",
  MEMBER: "member",
};

const PORTALS = {
  ADMIN: "admin",
  STAFF: "staff",
  MEMBER: "member",
};

const ASSURANCE_ADMIN_EMAIL = "yinka@eworkchop.com";
const SESSION_DAYS = 7;
// Sliding idle window: a session dies after 24h without activity even if the
// 7-day absolute expiry has not passed. Touch is throttled to one write per
// 5 minutes so it does not add a write to every request.
const SESSION_IDLE_MS = 24 * 60 * 60 * 1000;
const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizeUsername(username) {
  return String(username || "").trim().toLowerCase();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64, SCRYPT_PARAMS);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || "").split(":");
  if (parts[0] !== "scrypt" || parts.length !== 3) return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  const actual = crypto.scryptSync(String(password), salt, 64, SCRYPT_PARAMS);
  return crypto.timingSafeEqual(expected, actual);
}

// Runs a full scrypt against a fixed dummy hash so unknown usernames take the
// same time as real ones (prevents user-enumeration via response timing).
const DUMMY_PASSWORD_HASH = (() => {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync("not-a-real-password", salt, 64, SCRYPT_PARAMS);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
})();

function burnPasswordTime(password) {
  try {
    verifyPassword(password || "x", DUMMY_PASSWORD_HASH);
  } catch (_) {
    /* timing equalization only */
  }
}

function sessionExpiryIso() {
  const d = new Date();
  d.setDate(d.getDate() + SESSION_DAYS);
  return d.toISOString();
}

function createSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}

function mapUser(row, organization) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    username: row.username || null,
    role: row.role,
    memberId: row.member_id,
    displayName: row.display_name || row.member_name || row.username || row.email,
    mustChangePassword: Boolean(row.must_change_password),
    mfaEnabled: Boolean(row.mfa_enabled_at && row.mfa_secret),
    active: Boolean(row.active),
    organizationSlug: organization?.slug || null,
    organizationName: organization?.name || null,
  };
}

function getUserRowByIdentifier(identifier) {
  const db = getDb();
  const normalized = String(identifier || "").trim();
  if (!normalized) return null;
  const email = normalizeEmail(normalized);
  const username = normalizeUsername(normalized);
  return db
    .prepare(
      `SELECT u.*, m.name AS member_name
       FROM users u
       LEFT JOIN members m ON m.id = u.member_id
       WHERE u.active = 1
         AND (lower(u.email) = lower(?) OR lower(u.username) = lower(?))`
    )
    .get(email, username);
}

function getUserByEmail(email) {
  const row = getUserRowByIdentifier(email);
  return mapUser(row);
}

function getUserById(id, organization) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.*, m.name AS member_name
       FROM users u
       LEFT JOIN members m ON m.id = u.member_id
       WHERE u.id = ? AND u.active = 1`
    )
    .get(id);
  return mapUser(row, organization);
}

function getSession(token) {
  if (!token) return null;
  const registry = getRegistryDb();
  const session = registry
    .prepare(`SELECT id, organization_slug, user_id, expires_at, last_seen_at FROM sessions WHERE id = ?`)
    .get(token);
  if (!session) return null;
  const now = Date.now();
  if (new Date(session.expires_at).getTime() < now) {
    registry.prepare(`DELETE FROM sessions WHERE id = ?`).run(token);
    return null;
  }
  const lastSeen = session.last_seen_at ? new Date(session.last_seen_at).getTime() : null;
  if (lastSeen && now - lastSeen > SESSION_IDLE_MS) {
    registry.prepare(`DELETE FROM sessions WHERE id = ?`).run(token);
    return null;
  }
  if (!lastSeen || now - lastSeen > SESSION_TOUCH_INTERVAL_MS) {
    registry
      .prepare(`UPDATE sessions SET last_seen_at = ? WHERE id = ?`)
      .run(new Date(now).toISOString(), token);
  }
  const organization = getOrganization(session.organization_slug);
  if (!organization) return null;

  const user = runWithOrg(session.organization_slug, () =>
    getUserById(session.user_id, organization)
  );
  if (!user) return null;

  return {
    token: session.id,
    organizationSlug: organization.slug,
    organizationName: organization.name,
    user,
  };
}

function portalAllowsUser(portal, user) {
  if (!portal || !user) return false;
  if (user.role === ROLES.ADMIN) return true;
  if (portal === PORTALS.ADMIN) {
    if (user.role === ROLES.ADMIN) return true;
    // A member holding an active exco position with the dashboard grant may
    // sign in on the admin portal for the dashboard-only view.
    if (user.role === ROLES.MEMBER && user.memberId) {
      try {
        const { memberHasActiveExcoDashboardAccess } = require("./exco-service");
        return memberHasActiveExcoDashboardAccess(user.memberId);
      } catch (_) {
        return false;
      }
    }
    return false;
  }
  if (portal === PORTALS.STAFF) return user.role === ROLES.STAFF;
  if (portal === PORTALS.MEMBER) return user.role === ROLES.MEMBER;
  return false;
}

const LOGIN_INVALID_CREDENTIALS = "Invalid username or password";

function login(identifier, password, portal = PORTALS.MEMBER, organizationSlug) {
  const slug = normalizeSlug(organizationSlug);
  if (!slug) throw new Error("Organization code is required");
  if (!organizationExists(slug)) throw new Error(LOGIN_INVALID_CREDENTIALS);

  return runWithOrg(slug, () => {
    const organization = getOrganization(slug);
    const row = getUserRowByIdentifier(identifier);
    if (!row) {
      burnPasswordTime(password);
      throw new Error(LOGIN_INVALID_CREDENTIALS);
    }
    if (!verifyPassword(password, row.password_hash)) {
      throw new Error(LOGIN_INVALID_CREDENTIALS);
    }
    const user = mapUser(row, organization);
    if (!portalAllowsUser(portal, user)) {
      throw new Error("This account cannot sign in on this page");
    }
    if (user.role === ROLES.MEMBER && user.memberId) {
      const { getMemberAccountStatus, isActiveDirectoryStatus } = require(
        "./membership-status-service"
      );
      const account = getMemberAccountStatus(user.memberId);
      if (!isActiveDirectoryStatus(account.status)) {
        throw new Error(
          "This membership is no longer active. Contact your Cooperative administrator."
        );
      }
    }
    if (user.mfaEnabled) {
      const { createMfaTicket } = require("./mfa-service");
      const mfaTicket = createMfaTicket(slug, row.id);
      return { mfaRequired: true, mfaTicket, organization };
    }
    return createSessionForUser(slug, row.id, organization);
  });
}

/** Create a registry session for a verified org user. Callers must already be
 * inside runWithOrg for member checks that need the org DB. */
function createSessionForUser(slug, userId, organization) {
  const org = organization || getOrganization(slug);
  const user = runWithOrg(slug, () => getUserById(userId, org));
  if (!user) throw new Error(LOGIN_INVALID_CREDENTIALS);
  const token = createSessionToken();
  getRegistryDb()
    .prepare(
      `INSERT INTO sessions (id, organization_slug, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`
    )
    .run(token, slug, userId, sessionExpiryIso(), new Date().toISOString());
  return { token, user, mustChangePassword: user.mustChangePassword, organization: org };
}

function logout(token) {
  if (!token) return;
  getRegistryDb().prepare(`DELETE FROM sessions WHERE id = ?`).run(token);
}

function verifyUserPassword(userId, password) {
  const db = getDb();
  const row = db
    .prepare(`SELECT password_hash FROM users WHERE id = ? AND active = 1`)
    .get(Number(userId));
  return Boolean(row && verifyPassword(password, row.password_hash));
}

function changePassword(userId, currentPassword, newPassword) {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, password_hash FROM users WHERE id = ? AND active = 1`)
    .get(userId);
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    throw new Error("Current password is incorrect");
  }
  if (!newPassword || String(newPassword).length < 8) {
    throw new Error("New password must be at least 8 characters");
  }
  db.prepare(
    `UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`
  ).run(hashPassword(newPassword), userId);
  getRegistryDb()
    .prepare(`DELETE FROM sessions WHERE user_id = ? AND organization_slug = ?`)
    .run(userId, getOrgSlug());
  return getUserById(userId, getOrganization(getOrgSlug()));
}

function ensureAssuranceAdminUser() {
  const db = getDb();
  const existing = db
    .prepare(`SELECT id, role FROM users WHERE lower(email) = lower(?)`)
    .get(ASSURANCE_ADMIN_EMAIL);

  if (existing) {
    db.prepare(
      `UPDATE users
       SET role = 'admin', active = 1, must_change_password = 0
       WHERE id = ?`
    ).run(existing.id);
  } else {
    const seedPassword = process.env.ASSURANCE_ADMIN_PASSWORD || "123456789";
    if (!process.env.ASSURANCE_ADMIN_PASSWORD && process.env.NODE_ENV === "production") {
      console.warn(
        "[security] ASSURANCE_ADMIN_PASSWORD is not set; the seeded admin uses the repository default password. Set it in the environment."
      );
    }
    db.prepare(
      `INSERT INTO users (email, password_hash, role, display_name, active, must_change_password)
       VALUES (?, ?, 'admin', 'Administrator', 1, 0)`
    ).run(ASSURANCE_ADMIN_EMAIL, hashPassword(seedPassword));
  }

  db.prepare(
    `UPDATE users SET role = 'staff'
     WHERE role = 'admin' AND lower(email) != lower(?)`
  ).run(ASSURANCE_ADMIN_EMAIL);
}

function registerOrganizationWithAdmin({
  name,
  slug,
  adminEmail,
  adminPassword,
  adminDisplayName,
  countryCode,
}) {
  const normalizedEmail = normalizeEmail(adminEmail);
  if (!normalizedEmail) throw new Error("Administrator email is required");
  if (!adminPassword || String(adminPassword).length < 8) {
    throw new Error("Administrator password must be at least 8 characters");
  }

  const organization = registerOrganization({ name, slug, countryCode });
  updateOrganizationAdminEmail(organization.slug, normalizedEmail);
  return runWithOrg(organization.slug, () => {
    const db = getDb();
    const result = db
      .prepare(
        `INSERT INTO users (email, password_hash, role, display_name, active, must_change_password)
         VALUES (?, ?, 'admin', ?, 1, 0)`
      )
      .run(
        normalizedEmail,
        hashPassword(adminPassword),
        adminDisplayName || "Administrator"
      );
    const { applyCountryProfileDefaults } = require("./country-profile");
    applyCountryProfileDefaults(organization.countryCode || countryCode, {
      forceLocaleSettings: true,
    });
    const admin = getUserById(result.lastInsertRowid, organization);
    return { organization: getOrganization(organization.slug), admin };
  });
}

function listUsers() {
  const db = getDb();
  return db
    .prepare(
      `SELECT u.id, u.email, u.username, u.role, u.member_id, u.display_name, u.must_change_password,
              u.mfa_secret, u.mfa_enabled_at,
              u.active, u.created_at, m.name AS member_name
       FROM users u
       LEFT JOIN members m ON m.id = u.member_id
       ORDER BY u.role, u.email`
    )
    .all()
    .map((row) => ({
      id: row.id,
      email: row.email,
      username: row.username,
      role: row.role,
      memberId: row.member_id,
      memberName: row.member_name,
      displayName: row.display_name,
      mustChangePassword: Boolean(row.must_change_password),
      mfaEnabled: Boolean(row.mfa_enabled_at && row.mfa_secret),
      active: Boolean(row.active),
      createdAt: row.created_at,
    }));
}

function createUser({ email, username, password, role, memberId, displayName, mustChangePassword }) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedUsername = username ? normalizeUsername(username) : null;
  if (!normalizedEmail) throw new Error("Email is required");
  if (!password || String(password).length < 8) {
    throw new Error("Password must be at least 8 characters");
  }
  if (![ROLES.STAFF, ROLES.MEMBER].includes(role)) {
    throw new Error("New accounts can only be staff or member");
  }
  if (role === ROLES.MEMBER) {
    if (!memberId) throw new Error("Member accounts must be linked to a ledger member");
    if (!normalizedUsername) throw new Error("Member accounts require a username");
    const db = getDb();
    const member = db.prepare(`SELECT id FROM members WHERE id = ?`).get(memberId);
    if (!member) throw new Error("Linked member not found");
    const taken = db
      .prepare(`SELECT id FROM users WHERE member_id = ? AND active = 1`)
      .get(memberId);
    if (taken) throw new Error("This member already has a login account");
  }

  const db = getDb();
  try {
    const result = db
      .prepare(
        `INSERT INTO users (email, username, password_hash, role, member_id, display_name, active, must_change_password)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        normalizedEmail,
        role === ROLES.MEMBER ? normalizedUsername : null,
        hashPassword(password),
        role,
        role === ROLES.MEMBER ? memberId : null,
        displayName || null,
        mustChangePassword ? 1 : 0
      );
    return getUserById(result.lastInsertRowid, getOrganization(getOrgSlug()));
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      if (String(err.message).includes("users.username")) {
        throw new Error("This username is already taken");
      }
      throw new Error("An account with this email already exists");
    }
    throw err;
  }
}

function slugifyMemberName(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .replace(/\.{2,}/g, ".");
}

function generateUsername(memberName, memberId, db) {
  const base = slugifyMemberName(memberName) || `member.${memberId}`;
  let candidate = base;
  let suffix = 0;
  while (
    db.prepare(`SELECT id FROM users WHERE lower(username) = lower(?)`).get(candidate)
  ) {
    suffix += 1;
    candidate = `${base}.${suffix}`;
  }
  return candidate;
}

function generateTempPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(10);
  let out = "";
  for (let i = 0; i < 10; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function memberLoginEmail(username, profileEmail, db, organizationSlug) {
  const profile = normalizeEmail(profileEmail);
  if (profile && profile.includes("@")) {
    const taken = db
      .prepare(`SELECT id FROM users WHERE lower(email) = lower(?)`)
      .get(profile);
    if (!taken) return profile;
  }
  return `${username}@members.${normalizeSlug(organizationSlug)}.local`;
}

function resolveMemberNotifyEmail(profileEmail, loginEmail) {
  const profile = normalizeEmail(profileEmail);
  if (profile && profile.includes("@") && !profile.endsWith(".local")) {
    return profile;
  }
  const login = normalizeEmail(loginEmail);
  if (login && login.includes("@") && !login.endsWith(".local")) {
    return login;
  }
  return null;
}

async function emailMemberTempPassword({
  to,
  memberName,
  username,
  tempPassword,
  organizationName,
  organizationSlug,
  purpose = "reset",
  userId = null,
}) {
  const { sendEmail, isEmailConfigured } = require("./email-service");
  if (!isEmailConfigured()) {
    return { sent: false, skipped: true, reason: "not_configured" };
  }
  if (!to) {
    return { sent: false, skipped: true, reason: "no_email" };
  }
  const { memberEmailNotificationsEnabled } = require("./member-email-gate");
  if (purpose === "welcome" && !memberEmailNotificationsEnabled()) {
    return { sent: false, skipped: true, reason: "member_email_disabled" };
  }

  const { renderAutomatedEmail } = require("./automated-message-service");
  const portalUrl = getMemberPortalLoginUrl(organizationSlug);
  const orgLabel = organizationName || "Your Cooperative";
  const isWelcome = purpose === "welcome";
  let setupUrl = null;
  if (userId) {
    const {
      createPasswordSetupToken,
      buildPasswordSetupUrl,
    } = require("./password-setup-service");
    setupUrl = buildPasswordSetupUrl(
      createPasswordSetupToken(userId),
      organizationSlug
    );
  }
  const message = renderAutomatedEmail(
    isWelcome ? "member_welcome_login" : "member_password_reset",
    {
      memberName,
      orgName: orgLabel,
      organizationCode: organizationSlug,
      username,
      setupUrl,
      portalUrl,
    }
  );

  return sendEmail({
    to,
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
}

function buildMemberLoginCopyText({
  organizationSlug,
  portalUrl,
  username,
  tempPassword,
  memberName = null,
  purpose = "reset",
}) {
  const greeting = memberName ? `Hello ${memberName},` : "Hello,";
  if (purpose === "welcome") {
    return (
      `${greeting}\n\n` +
      `Your membership has been accepted. Sign in here:\n` +
      `${portalUrl}\n` +
      `Organization: ${organizationSlug}\n` +
      `Username: ${username}\n` +
      `Temporary password: ${tempPassword}\n` +
      `Please change your password after you sign in.`
    );
  }
  return (
    `Organization: ${organizationSlug}\n` +
    `Sign-in: ${portalUrl}\n` +
    `Username: ${username}\n` +
    `Temporary password: ${tempPassword}\n` +
    `Change password after first sign-in.`
  );
}

function escapeHtmlAuth(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Reset (or create) one active member's portal login and return a new temp password.
 * Optionally emails the member. Former members are rejected.
 */
async function resetMemberPortalPassword({
  memberId = null,
  memberName = null,
  sendEmailToMember = true,
  emailPurpose = "reset",
} = {}) {
  const db = getDb();
  const {
    assertActiveDirectoryMember,
    listActiveDirectoryMembers,
  } = require("./membership-status-service");

  let member = null;
  if (memberId) {
    member = db
      .prepare(
        `SELECT m.id, m.name, mp.email, mp.display_name
         FROM members m
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         WHERE m.id = ?`
      )
      .get(Number(memberId));
  } else if (memberName && String(memberName).trim()) {
    const needle = String(memberName).trim().toLowerCase();
    const matches = listActiveDirectoryMembers().filter((m) => {
      const name = String(m.name || "").toLowerCase();
      const display = String(m.display_name || "").toLowerCase();
      return name.includes(needle) || display.includes(needle);
    });
    if (!matches.length) {
      throw new Error(`No active member matching "${memberName}"`);
    }
    if (matches.length > 1) {
      throw new Error(
        `Multiple active members match "${memberName}": ${matches
          .map((m) => m.name)
          .join(", ")}. Use a more specific name or member id.`
      );
    }
    member = matches[0];
  } else {
    throw new Error("Member id or member name is required");
  }

  if (!member) throw new Error("Member not found");
  assertActiveDirectoryMember(member.id, { action: "Portal login reset" });

  const displayName = member.display_name || member.name;
  const existing = db
    .prepare(
      `SELECT id, username, email FROM users WHERE member_id = ? AND role = 'member'`
    )
    .get(member.id);
  const tempPassword = generateTempPassword();
  const orgSlug = getOrgSlug();
  let username;
  let loginEmail;
  let wasReset = false;
  let portalUserId = null;

  if (existing) {
    username = existing.username || generateUsername(member.name, member.id, db);
    loginEmail = memberLoginEmail(username, member.email, db, orgSlug);
    db.prepare(
      `UPDATE users
       SET email = ?, username = ?, password_hash = ?, display_name = ?,
           active = 1, must_change_password = 1
       WHERE id = ?`
    ).run(loginEmail, username, hashPassword(tempPassword), displayName, existing.id);
    getRegistryDb()
      .prepare(`DELETE FROM sessions WHERE user_id = ? AND organization_slug = ?`)
      .run(existing.id, orgSlug);
    wasReset = true;
    portalUserId = existing.id;
  } else {
    username = generateUsername(member.name, member.id, db);
    loginEmail = memberLoginEmail(username, member.email, db, orgSlug);
    const created = createUser({
      email: loginEmail,
      username,
      password: tempPassword,
      role: ROLES.MEMBER,
      memberId: member.id,
      displayName,
      mustChangePassword: true,
    });
    portalUserId = created?.id || null;
  }

  const notifyEmail = resolveMemberNotifyEmail(member.email, loginEmail);
  let emailResult = { sent: false, skipped: true, reason: "not_requested" };
  if (sendEmailToMember) {
    const organization = getOrganization(orgSlug);
    try {
      emailResult = await emailMemberTempPassword({
        to: notifyEmail,
        memberName: displayName,
        username,
        tempPassword,
        organizationName: organization?.name,
        organizationSlug: orgSlug,
        purpose: emailPurpose === "welcome" ? "welcome" : "reset",
        userId: portalUserId,
      });
    } catch (err) {
      emailResult = {
        sent: false,
        skipped: false,
        reason: "send_failed",
        error: err.message,
      };
    }
  }

  const portalUrl = getMemberPortalLoginUrl(orgSlug);
  const purpose = emailPurpose === "welcome" ? "welcome" : "reset";
  return {
    memberId: member.id,
    memberName: member.name,
    displayName,
    username,
    email: loginEmail,
    notifyEmail,
    tempPassword,
    reset: wasReset,
    portalUrl,
    organizationSlug: orgSlug,
    emailResult,
    purpose,
    copyText: buildMemberLoginCopyText({
      organizationSlug: orgSlug,
      portalUrl,
      username,
      tempPassword,
      memberName: displayName,
      purpose,
    }),
  };
}

function provisionAllMemberAccounts({ forceReset = false } = {}) {
  const db = getDb();
  const { listActiveDirectoryMembers } = require("./membership-status-service");
  const members = listActiveDirectoryMembers();

  const created = [];
  const skipped = [];

  for (const member of members) {
    const existing = db
      .prepare(`SELECT id, username FROM users WHERE member_id = ? AND active = 1`)
      .get(member.id);

    if (existing && !forceReset) {
      skipped.push({
        memberId: member.id,
        memberName: member.name,
        username: existing.username,
        reason: "Account already exists",
      });
      continue;
    }

    const displayName = member.display_name || member.name;

    if (existing && forceReset) {
      const username = existing.username || generateUsername(member.name, member.id, db);
      const tempPassword = generateTempPassword();
      const email = memberLoginEmail(username, member.email, db, getOrgSlug());
      db.prepare(
        `UPDATE users SET email = ?, username = ?, password_hash = ?, display_name = ?,
         must_change_password = 1 WHERE id = ?`
      ).run(email, username, hashPassword(tempPassword), displayName, existing.id);
      created.push({
        memberId: member.id,
        memberName: member.name,
        username,
        tempPassword,
        email,
        reset: true,
      });
      continue;
    }

    const username = generateUsername(member.name, member.id, db);
    const tempPassword = generateTempPassword();
    const email = memberLoginEmail(username, member.email, db, getOrgSlug());

    try {
      createUser({
        email,
        username,
        password: tempPassword,
        role: ROLES.MEMBER,
        memberId: member.id,
        displayName,
        mustChangePassword: true,
      });
      created.push({
        memberId: member.id,
        memberName: member.name,
        username,
        tempPassword,
        email,
      });
    } catch (err) {
      skipped.push({
        memberId: member.id,
        memberName: member.name,
        reason: err.message,
      });
    }
  }

  const exportPath = writeMemberCredentialsExport(created, skipped);
  return { created, skipped, exportPath };
}

function writeMemberCredentialsExport(created, skipped) {
  const { DATA_DIR } = require("../db/database");
  const exportDir = path.join(DATA_DIR, "exports");
  fs.mkdirSync(exportDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  const exportPath = path.join(exportDir, `member-credentials-${stamp}.csv`);

  const csvSafe = (v) => {
    let s = String(v ?? "");
    if (/^[\t\r ]*[=+\-@]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines = [
    "Member Name,Username,Temporary Password,Email,Member ID,Status",
    ...created.map(
      (row) =>
        `${csvSafe(row.memberName)},${csvSafe(row.username)},${csvSafe(row.tempPassword)},${csvSafe(row.email)},${row.memberId},"${row.reset ? "Reset" : "New"}"`
    ),
    ...skipped.map(
      (row) =>
        `${csvSafe(row.memberName)},${csvSafe(row.username || "")},,,${row.memberId},"Skipped: ${csvSafe(row.reason).slice(1, -1)}"`
    ),
  ];
  for (const old of fs
    .readdirSync(exportDir)
    .filter((f) => f.startsWith("member-credentials-") && f.endsWith(".csv"))) {
    try {
      fs.unlinkSync(path.join(exportDir, old));
    } catch (_) {}
  }
  fs.writeFileSync(exportPath, lines.join("\n"), "utf8");
  return exportPath;
}

function syncMemberPortalLoginEmail(db, memberId, profileEmail) {
  const user = db
    .prepare(
      `SELECT id, email FROM users WHERE member_id = ? AND role = 'member' AND active = 1`
    )
    .get(memberId);
  if (!user) return null;

  const email = normalizeEmail(profileEmail);
  if (!email || !email.includes("@")) return user.email;

  const current = normalizeEmail(user.email);
  if (email === current) return current;

  const taken = db
    .prepare(`SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?`)
    .get(email, user.id);
  if (taken) {
    throw new Error("That email is already used by another login account");
  }

  if (email !== normalizeEmail(user.email)) {
    db.prepare(`UPDATE users SET email = ? WHERE id = ?`).run(email, user.id);
  }
  return email;
}

function listMemberCredentialsSummary() {
  const db = getDb();
  const { ACTIVE_DIRECTORY_SQL, ensureMembershipStatusColumns } = require(
    "./membership-status-service"
  );
  ensureMembershipStatusColumns(db);
  return db
    .prepare(
      `SELECT u.username, u.email AS login_email, u.must_change_password,
              m.id AS member_id, m.name AS member_name, mp.email AS profile_email
       FROM users u
       JOIN members m ON m.id = u.member_id
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       WHERE u.role = 'member' AND u.active = 1
         AND ${ACTIVE_DIRECTORY_SQL}
       ORDER BY m.name`
    )
    .all()
    .map((row) => {
      const profileEmail = normalizeEmail(row.profile_email);
      const loginEmail = row.login_email;
      return {
        memberId: row.member_id,
        memberName: row.member_name,
        username: row.username,
        email: profileEmail && profileEmail.includes("@") ? profileEmail : loginEmail,
        mustChangePassword: Boolean(row.must_change_password),
      };
    });
}

function canAccessMember(user, memberId) {
  if (!user) return false;
  if (user.role === ROLES.ADMIN || user.role === ROLES.STAFF) return true;
  return user.role === ROLES.MEMBER && Number(user.memberId) === Number(memberId);
}

function canWrite(user) {
  return user?.role === ROLES.ADMIN;
}

function canViewCooperative(user) {
  return user?.role === ROLES.ADMIN || user?.role === ROLES.STAFF;
}

function setPasswordFromSetupToken({ token, password, organizationSlug }) {
  const slug = normalizeSlug(organizationSlug);
  const org = slug ? getOrganization(slug) : null;
  if (!org) throw new Error("Organization not found.");
  if (!password || String(password).length < 8) {
    throw new Error("Password must be at least 8 characters.");
  }
  return runWithOrg(org.slug, () => {
    const { consumePasswordSetupToken } = require("./password-setup-service");
    const userId = consumePasswordSetupToken(token);
    if (!userId) {
      throw new Error(
        "This password link is invalid or has expired. Ask your Cooperative administrator for a new one."
      );
    }
    getDb()
      .prepare(
        `UPDATE users SET password_hash = ?, must_change_password = 0, active = 1 WHERE id = ?`
      )
      .run(hashPassword(password), userId);
    getRegistryDb()
      .prepare(`DELETE FROM sessions WHERE user_id = ? AND organization_slug = ?`)
      .run(userId, org.slug);
    return { userId, organizationSlug: org.slug };
  });
}

module.exports = {
  ROLES,
  PORTALS,
  ASSURANCE_ADMIN_EMAIL,
  ASSURANCE_SLUG,
  ASSURANCE_NAME,
  LOGIN_INVALID_CREDENTIALS,
  normalizeEmail,
  ensureAssuranceAdminUser,
  setPasswordFromSetupToken,
  registerOrganizationWithAdmin,
  login,
  logout,
  changePassword,
  verifyUserPassword,
  createSessionForUser,
  getSession,
  getUserById,
  listUsers,
  createUser,
  provisionAllMemberAccounts,
  resetMemberPortalPassword,
  buildMemberLoginCopyText,
  syncMemberPortalLoginEmail,
  listMemberCredentialsSummary,
  portalAllowsUser,
  canAccessMember,
  canWrite,
  canViewCooperative,
};
