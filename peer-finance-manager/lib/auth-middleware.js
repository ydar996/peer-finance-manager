const {
  getSession,
  canAccessMember,
  canWrite,
  canViewCooperative,
  ROLES,
} = require("./auth-service");
const { runWithOrg } = require("./org-context");

function getToken(req) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  if (req.headers["x-session-token"]) return String(req.headers["x-session-token"]);
  const { parseCookies, SESSION_COOKIE } = require("./session-cookie");
  return parseCookies(req)[SESSION_COOKIE] || null;
}

function attachUser(req, res, next) {
  const token = getToken(req);
  const session = getSession(token);
  req.authToken = token;
  req.user = session?.user || null;
  req.organization = session
    ? { slug: session.organizationSlug, name: session.organizationName }
    : null;
  if (session?.organizationSlug) {
    return runWithOrg(session.organizationSlug, () => next());
  }
  next();
}

function requireAuth(req, res, next) {
  if (req.user) return next();
  res.status(401).json({ error: "Login required" });
}

/** Member portal routes: former/ceased memberships cannot use active-member features. */
function requireActiveMemberAccount(req, res, next) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ error: "Login required" });
    if (user.role !== ROLES.MEMBER) return next();
    if (!user.memberId) {
      return res.status(403).json({ error: "Member account required" });
    }
    const { assertActiveDirectoryMember } = require("./membership-status-service");
    assertActiveDirectoryMember(user.memberId, {
      action: "The member portal",
    });
    return next();
  } catch (err) {
    return res.status(403).json({ error: err.message });
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role === ROLES.ADMIN) return next();
  res.status(403).json({ error: "Administrator access required" });
}

function requireCooperativeView(req, res, next) {
  if (canViewCooperative(req.user)) return next();
  res.status(403).json({ error: "Access denied" });
}

/** Cooperative Books dashboard + exco organogram reads: admins/staff, or a
 * member holding an active exco position with the dashboard grant. Runs
 * inside the org context set by attachUser. */
function requireCooperativeViewOrExco(req, res, next) {
  if (canViewCooperative(req.user)) return next();
  const user = req.user;
  if (user?.role === ROLES.MEMBER && user.memberId) {
    try {
      const { memberHasActiveExcoDashboardAccess } = require("./exco-service");
      if (memberHasActiveExcoDashboardAccess(user.memberId)) return next();
    } catch (_) {}
  }
  res.status(403).json({ error: "Access denied" });
}

function requireMemberSelf(paramName = "id") {
  return (req, res, next) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: "Login required" });
    if (user.role === ROLES.ADMIN || user.role === ROLES.STAFF) return next();
    const targetId = Number(req.params[paramName]);
    if (canAccessMember(user, targetId)) return next();
    res.status(403).json({ error: "You can only access your own account" });
  };
}

function blockWritesUnlessAdmin(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (canWrite(req.user)) return next();
  // Member self-service namespace: /api/me/* routes enforce their own
  // requireAuth + requireActiveMemberAccount + participant checks.
  if (req.path.startsWith("/me/")) return next();
  res.status(403).json({
    error:
      req.user?.role === ROLES.STAFF
        ? "Staff accounts are read-only"
        : "You do not have permission to make changes",
  });
}

/** Multer file uploads run outside AsyncLocalStorage; re-bind org before DB access. */
function restoreOrgContext(req, res, next) {
  const slug = req.organization?.slug || req.user?.organizationSlug;
  if (!slug) {
    return res.status(400).json({
      error: "Organization session not found. Sign out and sign in again at /admin.",
    });
  }
  return runWithOrg(slug, () => next());
}

module.exports = {
  attachUser,
  requireAuth,
  requireActiveMemberAccount,
  requireAdmin,
  requireCooperativeView,
  requireCooperativeViewOrExco,
  requireMemberSelf,
  blockWritesUnlessAdmin,
  restoreOrgContext,
  getToken,
};
