const path = require("path");
const fs = require("fs");
const express = require("express");
const multer = require("multer");
const { getDb } = require("./db/database");
const { listMembersWithBalances, getMemberTransactions } = require("./lib/balance-service");
const {
  listMembersWithProfiles,
  getMemberProfile,
} = require("./lib/member-profile-service");
const {
  createMember,
  updateMemberProfile,
  recordMembershipFee,
} = require("./lib/member-service");
const { getCooperativeBooks, getBookDetail } = require("./lib/cooperative-books");
const {
  getCdBalanceSnapshot,
  updateCdBalance,
  parseCdTermPayload,
} = require("./lib/cd-balance-service");
const {
  getCheckingBalanceSnapshot,
  updateCheckingBalance,
} = require("./lib/checking-balance-service");
const { importWpformsProfiles } = require("./lib/import-wpforms-profiles");
const { importFromSpreadsheet } = require("./lib/import-spreadsheet");
const {
  listLoans,
  validateLoanApplication,
  maxLoanAmount,
  isEligibleForLoan,
} = require("./lib/loan-service");
const {
  recordMemberDepositEntry,
  recordExpense,
  listExpenses,
  getExpenseCategories,
  createManualLoan,
  recordManualLoanRepayment,
} = require("./lib/manual-entry-service");
const {
  recordMemberDistribution,
  importDistributionFromFile,
  listRecentDistributions,
} = require("./lib/import-distribution-file");
const { importScheduleFromFile } = require("./lib/import-loan-schedule");
const { importBankLedger } = require("./lib/import-bank-ledger");
const {
  getAllBankLoanLots,
  getBankLoanLot,
  hasBankLoanLedger,
} = require("./lib/loan-ledger-service");
const {
  registerBankImport,
  parseBankStatementPreview,
  listBankImports,
  runBankImportFromUpload,
  bankUploadFromMulter,
} = require("./lib/bank-import");
const {
  MEMBERSHIP_FEE,
  LATE_FEE_AMOUNT,
  DEFAULT_LOAN_ANNUAL_RATE,
  MIN_MEMBERSHIP_MONTHS_FOR_LOAN,
} = require("./lib/constants");

const { getDataDir, getPublicDir } = require("./lib/paths");
const { getOrgDataDir } = require("./lib/organization-service");
const { registerStatementRoutes } = require("./lib/statement-routes");
const { registerAuthRoutes } = require("./lib/auth-routes");
const { registerCooperativePublicRoutes } = require("./lib/cooperative-public-routes");
const {
  registerPlatformRoutes,
  registerBillingRoutes,
  requireActiveSubscription,
} = require("./lib/platform-routes");
const {
  attachUser,
  requireAuth,
  requireAdmin,
  requireActiveMemberAccount,
  requireCooperativeView,
  requireCooperativeViewOrExco,
  requireMemberSelf,
  blockWritesUnlessAdmin,
  restoreOrgContext,
} = require("./lib/auth-middleware");
const { canAccessMember, canViewCooperative, ROLES } = require("./lib/auth-service");

const upload = multer({
  dest: (req, file, cb) => {
    const slug = req.user?.organizationSlug || req.organization?.slug;
    if (!slug) return cb(new Error("No organization selected"));
    const dir = path.join(getOrgDataDir(slug), "uploads");
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  limits: { fileSize: 12 * 1024 * 1024, files: 8 },
});

const app = express();
const { capitalizeCooperativeWording } = require("./lib/text-format");
const { rateLimit } = require("./lib/rate-limit");
const { httpErrorMonitor, installProcessHandlers } = require("./lib/error-monitor");

// Behind a single proxy hop (Render edge / Netlify) so req.ip is the real client.
app.set("trust proxy", 1);

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      // FlexxForms embed script + hosted-form iframes come from their origin.
      "script-src 'self' https://flexxforms.netlify.app https://*.flexxforms.netlify.app",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: https:",
      "connect-src 'self' https://flexxforms.netlify.app https://*.flexxforms.netlify.app https://api.stripe.com",
      "frame-src 'self' https://flexxforms.netlify.app https://*.flexxforms.netlify.app https://checkout.stripe.com https://js.stripe.com",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; ")
  );
  next();
});

app.use(httpErrorMonitor());

app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowed = String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  if (origin && (allowed.includes(origin) || allowed.includes("*"))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// CSRF guard for cookie-authenticated requests. Bearer/header-token clients
// are immune to CSRF by construction (no ambient credentials), so only check
// mutating requests that carry a session cookie: a cross-site Origin on such
// a request means a hostile page is trying to ride the user's session.
// SameSite=Lax already blocks the cookie on real cross-site POSTs; this is
// defense-in-depth for legacy/edge clients.
app.use((req, res, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  const cookieHeader = String(req.headers.cookie || "");
  if (!cookieHeader.includes("pfm_session=") && !cookieHeader.includes("pfm_platform=")) {
    return next();
  }
  if (req.headers.authorization || req.headers["x-session-token"] || req.headers["x-platform-token"]) {
    return next();
  }
  const origin = String(req.headers.origin || "");
  if (!origin) return next();
  let originHost = null;
  try {
    originHost = new URL(origin).host;
  } catch (_) {
    return res.status(403).json({ error: "Cross-origin request blocked." });
  }
  if (originHost === req.headers.host) return next();
  const allowed = String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  try {
    if (allowed.some((o) => o === "*" || new URL(o).host === originHost)) return next();
  } catch (_) {}
  return res.status(403).json({ error: "Cross-origin request blocked." });
});

// Abuse throttles on the unauthenticated attack surface.
const loginRateLimit = rateLimit("login", {
  windowMs: 15 * 60 * 1000,
  max: 30,
  persist: true,
  message: "Too many sign-in attempts. Try again in a few minutes.",
});
const registerOrgRateLimit = rateLimit("register-org", {
  windowMs: 60 * 60 * 1000,
  max: 10,
  persist: true,
  message: "Too many registration attempts. Try again later.",
});
const orgLookupRateLimit = rateLimit("org-lookup", {
  windowMs: 60 * 1000,
  max: 30,
  persist: true,
  message: "Too many lookups. Try again shortly.",
});

const mfaVerifyRateLimit = rateLimit("mfa-verify", {
  windowMs: 10 * 60 * 1000,
  max: 20,
  persist: true,
  message: "Too many code attempts. Log in again.",
});

const passwordSetupRateLimit = rateLimit("password-setup", {
  windowMs: 15 * 60 * 1000,
  max: 20,
  persist: true,
  message: "Too many attempts. Try again later.",
});

app.use("/api/auth/login", loginRateLimit);
app.use("/api/platform/auth/login", loginRateLimit);
app.use("/api/auth/mfa-verify", mfaVerifyRateLimit);
app.use("/api/auth/set-password", passwordSetupRateLimit);
app.use("/api/auth/change-password", passwordSetupRateLimit);
app.use("/api/platform/auth/change-password", passwordSetupRateLimit);
app.use("/api/platform/auth/forgot-password", passwordSetupRateLimit);
app.use("/api/platform/auth/reset-password", passwordSetupRateLimit);
app.use("/api/auth/register-organization", registerOrgRateLimit);
app.use("/api/organizations/lookup", orgLookupRateLimit);

// Flood damper for everything else under /api (health checks, webhooks,
// authenticated traffic). Generous per-IP ceiling: damps volumetric abuse
// without touching real Cooperative usage, including shared office NAT IPs.
const apiFloodLimit = rateLimit("api-flood", {
  windowMs: 60 * 1000,
  max: 600,
  message: "Too many requests. Try again shortly.",
});
app.use("/api", apiFloodLimit);

// API responses are live ledger data: never let browsers or the Netlify Edge
// cache serve a stale snapshot. Static assets keep their own cache policy.
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.post(
  "/api/billing/stripe-webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    try {
      const { handleStripeWebhook } = require("./lib/platform-billing-service");
      const result = await handleStripeWebhook(req.body, req.headers["stripe-signature"]);
      res.json(result);
    } catch (err) {
      console.error("Stripe webhook error:", err.message);
      res.status(400).json({ error: err.message });
    }
  }
);

app.post(
  "/api/flexxforms/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    try {
      const { handleWebhook } = require("./lib/flexxforms-service");
      const result = await handleWebhook(req.body, req.headers);
      console.log(
        "[flexxforms-webhook]",
        JSON.stringify({
          at: new Date().toISOString(),
          organizationSlug: result.organizationSlug,
          ok: result.ok,
          kind: result.kind,
          applicationId: result.applicationId,
          ignored: result.ignored,
          eventType: result.eventType,
        })
      );
      res.json({ success: true, ...result });
    } catch (err) {
      console.error("FlexxForms webhook error:", err.message);
      res.status(400).json({ error: err.message });
    }
  }
);

app.use(express.json());
app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (payload) => {
    if (payload && typeof payload === "object" && typeof payload.error === "string") {
      payload = { ...payload, error: capitalizeCooperativeWording(payload.error) };
    }
    return originalJson(payload);
  };
  next();
});
app.use(attachUser);

app.get("/api/health", (req, res) => {
  const fs = require("fs");
  const { migrateLegacyDatabaseIfNeeded, ASSURANCE_SLUG, getOrgDataDir } = require("./lib/organization-service");
  const { loadBetterSqlite3 } = require("./lib/native-sqlite");
  const { runWithOrg } = require("./lib/org-context");
  migrateLegacyDatabaseIfNeeded();
  const payload = {
    ok: true,
    name: "Peer Finance Manager",
    build: {
      commit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || null,
      branch: process.env.RENDER_GIT_BRANCH || null,
    },
  };
  try {
    const dbPath = path.join(getOrgDataDir(ASSURANCE_SLUG), "peerfinance.db");
    if (fs.existsSync(dbPath)) {
      const stat = fs.statSync(dbPath);
      const Database = loadBetterSqlite3();
      const db = new Database(dbPath, { readonly: true });
      const latest = db.prepare(`SELECT MAX(transaction_date) AS d FROM transactions`).get().d;
      const bankImport = db
        .prepare(`SELECT COUNT(1) AS c FROM transactions WHERE source = 'bank_import'`)
        .get().c;
      db.close();
      payload.ledger = {
        dbSize: stat.size,
        latestTransaction: latest,
        bankImportRows: bankImport,
      };
      try {
        const { getBankReconcileStatus } = require("./lib/bank-reconcile-service");
        payload.ledger.bankReconcile = runWithOrg(ASSURANCE_SLUG, () => getBankReconcileStatus());
      } catch (_) {
        /* reconcile probe optional */
      }
    }
  } catch (_) {
    /* health check stays ok even if ledger probe fails */
  }
  try {
    const { isEmailConfigured } = require("./lib/report-notification-service");
    payload.emailConfigured = isEmailConfigured();
  } catch (_) {}
  try {
    const { isStripeConfigured } = require("./lib/platform-billing-service");
    payload.stripeConfigured = isStripeConfigured();
  } catch (_) {}
  try {
    const { isProvisioningConfigured } = require("./lib/flexxforms-service");
    payload.flexxformsProvisioningConfigured = isProvisioningConfigured();
  } catch (_) {}
  try {
    const { todayIso, getCooperativeTimezone } = require("./lib/cooperative-time");
    payload.cooperativeToday = todayIso();
    payload.timezone = getCooperativeTimezone();
  } catch (_) {}
  res.json(payload);
});

registerPlatformRoutes(app);
registerAuthRoutes(app, { upload });
registerCooperativePublicRoutes(app, { requireAdmin, restoreOrgContext });
registerBillingRoutes(app, { requireAdmin, requireAuth, restoreOrgContext });
const { registerFlexxFormsRoutes } = require("./lib/flexxforms-routes");
registerFlexxFormsRoutes(app);

app.get("/", (req, res) => res.redirect("/member"));
app.get("/product", (req, res) => {
  res.sendFile(path.join(getPublicDir(), "product.html"));
});
app.get("/productngn", (req, res) => {
  res.sendFile(path.join(getPublicDir(), "productngn.html"));
});
app.get("/brochure", (req, res) => {
  res.sendFile(path.join(getPublicDir(), "brochure.html"));
});
app.get("/brochurengn", (req, res) => {
  res.sendFile(path.join(getPublicDir(), "brochurengn.html"));
});
app.get("/features", (req, res) => {
  res.sendFile(path.join(getPublicDir(), "features.html"));
});
app.get("/featuresng", (req, res) => {
  res.sendFile(path.join(getPublicDir(), "featuresng.html"));
});
app.get("/security", (req, res) => {
  res.sendFile(path.join(getPublicDir(), "security.html"));
});
for (const portalPath of ["/member", "/staff", "/admin", "/register", "/platform", "/set-password"]) {
  app.get(portalPath, (req, res) => {
    res.sendFile(path.join(getPublicDir(), "index.html"));
  });
}
for (const publicPage of ["about", "bylaws", "apply"]) {
  app.get(`/c/:slug/${publicPage}`, (req, res) => {
    res.sendFile(path.join(getPublicDir(), "cooperative-public.html"));
  });
}

app.use("/api", (req, res, next) => {
  if (
    req.path === "/auth/login" ||
    req.path === "/auth/mfa-verify" ||
    req.path === "/auth/register-organization" ||
    req.path === "/organizations/lookup" ||
    req.path === "/countries" ||
    req.path.startsWith("/public/") ||
    req.path.startsWith("/platform/") ||
    req.path === "/billing/stripe-webhook" ||
    req.path === "/flexxforms/webhook"
  ) {
    return next();
  }
  requireAuth(req, res, next);
});
app.use("/api", requireActiveSubscription);
app.use("/api", blockWritesUnlessAdmin);

const { registerAdminDataRoutes } = require("./lib/admin-data-routes");
registerAdminDataRoutes(app, { requireAdmin, restoreOrgContext, upload });

const { registerExcoRoutes } = require("./lib/exco-routes");
registerExcoRoutes(app, { requireAdmin, requireCooperativeViewOrExco, restoreOrgContext });

const { registerMessagingRoutes } = require("./lib/messaging-routes");
registerMessagingRoutes(app, {
  requireAuth,
  requireAdmin,
  requireActiveMemberAccount,
  requireCooperativeView,
  restoreOrgContext,
  upload,
});

app.use(express.static(getPublicDir()));
registerStatementRoutes(app);

app.get("/api/config", (req, res) => {
  res.json({
    organization: req.user?.organizationName || req.organization?.name || null,
    organizationSlug: req.user?.organizationSlug || req.organization?.slug || null,
    membershipFee: (() => {
      try {
        return require("./lib/membership-policy-service").getMembershipPolicy().membershipFee;
      } catch (_) {
        return MEMBERSHIP_FEE;
      }
    })(),
    lateFeeAmount: LATE_FEE_AMOUNT,
    defaultLoanRate: DEFAULT_LOAN_ANNUAL_RATE,
    minMembershipMonthsForLoan: MIN_MEMBERSHIP_MONTHS_FOR_LOAN,
  });
});

app.get("/api/members", (req, res) => {
  try {
    const withProfiles = req.query.profiles === "true";
    const { isShareCapitalEnabled } = require("./lib/share-capital-service");
    const shareCapitalEnabled = isShareCapitalEnabled();
    let feeModel = "one_time";
    let loansEnabled = true;
    try {
      feeModel = require("./lib/membership-policy-service").getMembershipPolicy().feeModel || feeModel;
    } catch (_) {}
    try {
      loansEnabled = require("./lib/loan-feature-service").isLoansEnabled();
    } catch (_) {}
    // Admins/staff may include former members for pickers and Show Former Members.
    // Members always see only their own active row.
    const includeFormer =
      req.user.role !== ROLES.MEMBER &&
      (req.query.includeFormer === "true" || req.query.includeFormer === "1");
    const listOpts = { includeFormer };
    if (req.user.role === ROLES.MEMBER) {
      const all = withProfiles
        ? listMembersWithProfiles({ includeFormer: true })
        : listMembersWithBalances({ includeFormer: true });
      const mine = all.filter((m) => m.id === req.user.memberId);
      return res.json({ members: mine, shareCapitalEnabled, feeModel, loansEnabled });
    }
    res.json({
      members: withProfiles
        ? listMembersWithProfiles(listOpts)
        : listMembersWithBalances(listOpts),
      shareCapitalEnabled,
      feeModel,
      loansEnabled,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch(
  "/api/members/:id/account-status",
  requireAdmin,
  // Multer leaves AsyncLocalStorage; restore org after upload (same as bank-import).
  upload.single("document"),
  restoreOrgContext,
  (req, res) => {
    try {
      const {
        setMemberAccountStatus,
        saveMembershipStatusDocument,
        listAdminStatusOptions,
      } = require("./lib/membership-status-service");
      const memberId = Number(req.params.id);
      const result = setMemberAccountStatus(memberId, {
        status: req.body?.status,
        effectiveDate: req.body?.effectiveDate,
        note: req.body?.note,
      });
      let documentResult = null;
      if (req.file) {
        documentResult = saveMembershipStatusDocument(memberId, req.file);
      }
      res.json({
        success: true,
        ...result,
        ...(documentResult || {}),
        statusOptions: listAdminStatusOptions(),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.get(
  "/api/members/:id/account-status/document",
  requireAdmin,
  restoreOrgContext,
  (req, res) => {
    try {
      const {
        resolveMembershipStatusDocumentFile,
        getMemberAccountStatus,
      } = require("./lib/membership-status-service");
      const memberId = Number(req.params.id);
      const filePath = resolveMembershipStatusDocumentFile(memberId);
      if (!filePath) return res.status(404).json({ error: "No status document on file" });
      const meta = getMemberAccountStatus(memberId);
      const downloadName = meta.documentName || path.basename(filePath);
      res.download(filePath, downloadName);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.get("/api/members/account-status-options", requireAdmin, restoreOrgContext, (_req, res) => {
  try {
    const { listAdminStatusOptions } = require("./lib/membership-status-service");
    res.json({ options: listAdminStatusOptions() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/members/:id/profile", requireMemberSelf("id"), (req, res) => {
  try {
    const profile = getMemberProfile(Number(req.params.id));
    if (!profile) return res.status(404).json({ error: "Member not found" });
    res.json({ profile });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/members", (req, res) => {
  try {
    const result = createMember(req.body);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/members/:id/profile", (req, res) => {
  try {
    const result = updateMemberProfile(Number(req.params.id), req.body);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/transactions/membership-fee", (req, res) => {
  try {
    const memberId = Number(req.body.memberId);
    if (!memberId) return res.status(400).json({ error: "Member is required" });
    const result = recordMembershipFee(memberId, {
      feeDate: req.body.feeDate,
      amount: req.body.amount,
      duesYear: req.body.duesYear,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/import/wpforms-profiles", upload.single("file"), (req, res) => {
  try {
    const filePath = req.file?.path;
    if (!filePath) return res.status(400).json({ error: "No file uploaded" });
    const result = importWpformsProfiles(filePath);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/members/:id/transactions", requireMemberSelf("id"), (req, res) => {
  try {
    res.json({
      transactions: getMemberTransactions(Number(req.params.id)),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/import/spreadsheet", upload.single("file"), (req, res) => {
  try {
    const filePath = req.file?.path;
    const sheetName = req.body.sheetName || "April 2026";
    if (!filePath) return res.status(400).json({ error: "No file uploaded" });
    const result = importFromSpreadsheet(filePath, sheetName, {
      replaceExisting: req.body.replace === "true",
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/import/bank-ledger", (req, res) => {
  try {
    const { getCoopRoot } = require("./lib/paths");
    const root = getCoopRoot();
    const result = importBankLedger({
      xlsxPath: path.join(root, "All deposits.xlsx"),
      csvPath: path.join(root, "data", "bank-statement-2026.csv"),
      cdBalance: req.body.cdBalance || "7193.74",
      replaceSpreadsheetDeposits: true,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/loans", requireCooperativeView, (req, res) => {
  try {
    if (hasBankLoanLedger()) {
      const lots = getAllBankLoanLots({ status: req.query.status });
      res.json({
        loans: lots.map((lot) => ({
          id: lot.ledgerKey,
          borrower_id: lot.memberId,
          borrower_name: lot.borrower,
          principal: lot.principal,
          bank_disbursement_amount: lot.bankDisbursementAmount,
          principal_note: lot.principalNote,
          agreed_principal: lot.agreedPrincipal,
          collected: lot.collected,
          outstanding: lot.outstanding,
          interest_income: lot.interestIncome,
          scheduled_total_interest: lot.scheduledTotalInterest,
          scheduled_monthly_payment: lot.scheduledMonthlyPayment,
          scheduled_total_payable: lot.scheduledTotalPayable,
          schedule_title: lot.scheduleTitle,
          schedule: lot.schedule,
          start_date: lot.disbursementDate,
          status: lot.status,
          loan_number: lot.loanNumber,
          source: "bank_ledger",
          repayment_count: lot.repayments.length,
          disbursement_description: lot.disbursementDescription,
          repayment_policy: lot.repaymentPolicy || "flexible",
          late_fee_amount: lot.lateFeeAmount ?? 25,
          late_fees_assessed: lot.lateFeesAssessed ?? 0,
        })),
      });
      return;
    }
    res.json({ loans: listLoans(req.query.status) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/loans/ledger/:memberId/:loanNumber", (req, res) => {
  try {
    const memberId = Number(req.params.memberId);
    if (!canAccessMember(req.user, memberId)) {
      return res.status(403).json({ error: "Access denied" });
    }
    const loan = getBankLoanLot(
      Number(req.params.memberId),
      Number(req.params.loanNumber)
    );
    if (!loan) {
      res.status(404).json({ error: "Loan not found" });
      return;
    }
    res.json({ loan });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/loans/ledger/:memberId/:loanNumber/statement", async (req, res) => {
  try {
    const memberId = Number(req.params.memberId);
    if (!canAccessMember(req.user, memberId)) {
      return res.status(403).json({ error: "Access denied" });
    }
    const loan = getBankLoanLot(
      Number(req.params.memberId),
      Number(req.params.loanNumber)
    );
    if (!loan) {
      res.status(404).json({ error: "Loan not found" });
      return;
    }
    const { generateLoanStatementPdf } = require("./lib/loan-statement-generator");
    const result = await generateLoanStatementPdf(loan, {
      year: Number(req.query.year) || undefined,
      month: Number(req.query.month) || undefined,
    });
    res.download(result.outputPath, result.fileName);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/loans/ledger/:memberId/:loanNumber/repayment-plan", async (req, res) => {
  try {
    const memberId = Number(req.params.memberId);
    if (!canAccessMember(req.user, memberId)) {
      return res.status(403).json({ error: "Access denied" });
    }
    const loan = getBankLoanLot(
      Number(req.params.memberId),
      Number(req.params.loanNumber)
    );
    if (!loan) {
      res.status(404).json({ error: "Loan not found" });
      return;
    }
    const { planFromBankLot, generateRepaymentPlan, sendDownloadedFile } = require("./lib/loan-repayment-plan");
    const result = await generateRepaymentPlan(planFromBankLot(loan), req.query.format);
    sendDownloadedFile(res, result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post("/api/loans/validate", (req, res) => {
  try {
    const result = validateLoanApplication(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/loans", (req, res) => {
  try {
    require("./lib/loan-feature-service").assertLoansEnabled();
    const { loanId } = createManualLoan(req.body);
    res.json({ success: true, loanId });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/loans/:id/repayments", (req, res) => {
  try {
    require("./lib/loan-feature-service").assertLoansEnabled();
    const result = recordManualLoanRepayment({
      loanId: Number(req.params.id),
      amount: req.body.amount,
      paymentDate: req.body.paymentDate,
      description: req.body.description,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/transactions/member", (req, res) => {
  try {
    const result = recordMemberDepositEntry(req.body);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/transactions/member-share-capital", (req, res) => {
  try {
    const { recordMemberShareCapitalEntry } = require("./lib/share-capital-service");
    const result = recordMemberShareCapitalEntry(req.body);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/distributions/member", (req, res) => {
  try {
    const result = recordMemberDistribution(req.body);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/distributions/import", upload.single("file"), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const result = importDistributionFromFile({
      filePath: req.file.path,
      creditedDate: req.body.creditedDate,
      label: req.body.label,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post(
  "/api/loan-reference/workbook",
  requireAdmin,
  restoreOrgContext,
  upload.single("file"),
  (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const ext = path.extname(req.file.originalname || "").toLowerCase();
      if (ext !== ".xlsx" && ext !== ".xls") {
        fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: "Only .xlsx or .xls files allowed" });
      }
      const slug = req.user?.organizationSlug || req.organization?.slug;
      const dir = path.join(getOrgDataDir(slug), "workbooks");
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, "loan details and interest.xlsx");
      fs.renameSync(req.file.path, target);
      const { clearLoanDetailsCache } = require("./lib/loan-details-reference");
      clearLoanDetailsCache();
      res.json({ success: true, path: target });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.get("/api/distributions/recent", requireCooperativeView, (req, res) => {
  try {
    const limit = Number(req.query.limit) || 50;
    res.json({ distributions: listRecentDistributions(limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/expenses", requireCooperativeView, (req, res) => {
  try {
    const limit = Number(req.query.limit) || 100;
    res.json({ expenses: listExpenses(limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/expense-categories", requireCooperativeView, (req, res) => {
  try {
    res.json({ categories: getExpenseCategories() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/expenses", (req, res) => {
  try {
    const result = recordExpense(req.body);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/loans/:id/import-schedule", upload.single("file"), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const count = importScheduleFromFile(Number(req.params.id), req.file.path);
    res.json({ success: true, installmentsImported: count });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/bank-import/preview", upload.single("file"), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const preview = parseBankStatementPreview(req.file.path);
    const importId = registerBankImport(req.file.originalname);
    res.json({ importId, ...preview });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post(
  "/api/bank-import/check-conflicts",
  requireAdmin,
  upload.fields([
    { name: "workbook", maxCount: 1 },
    { name: "statement", maxCount: 1 },
  ]),
  restoreOrgContext,
  (req, res) => {
    try {
      const upload = bankUploadFromMulter(req.files);
      if (!upload.workbookPath && !upload.statementPath) {
        return res.status(400).json({
          error: "Upload your master ledger file (cooperative-bank-ledger-reference.csv).",
        });
      }
      const { findManualLedgerMissingFromImport } = require("./lib/bank-import-conflicts");
      const conflicts = findManualLedgerMissingFromImport(upload);
      res.json({ conflicts });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.post(
  "/api/bank-import/run",
  requireAdmin,
  upload.fields([
    { name: "workbook", maxCount: 1 },
    { name: "statement", maxCount: 1 },
  ]),
  restoreOrgContext,
  (req, res) => {
    try {
      const upload = bankUploadFromMulter(req.files);
      if (!upload.workbookPath && !upload.statementPath) {
        return res.status(400).json({
          error: "Upload your master ledger file (cooperative-bank-ledger-reference.csv).",
        });
      }
      const { findManualLedgerMissingFromImport } = require("./lib/bank-import-conflicts");
      const conflicts = findManualLedgerMissingFromImport(upload);
      const acknowledged =
        req.body?.acknowledgeManualLoss === "true" ||
        req.body?.acknowledgeManualLoss === true;
      if (conflicts.hasConflicts && !acknowledged) {
        return res.status(409).json({
          error:
            "This import would remove manual transactions that are not in the uploaded file. Download the reference CSV, include those rows, or confirm to proceed.",
          conflicts,
        });
      }
      const result = runBankImportFromUpload({
        ...upload,
        cdBalance: req.body?.cdBalance,
      });
      res.json({ success: true, result, conflicts });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.post(
  "/api/bank-import/missing-rows/download",
  requireAdmin,
  upload.fields([
    { name: "workbook", maxCount: 1 },
    { name: "statement", maxCount: 1 },
  ]),
  restoreOrgContext,
  (req, res) => {
    try {
      const upload = bankUploadFromMulter(req.files);
      if (!upload.workbookPath && !upload.statementPath) {
        return res.status(400).json({
          error: "Upload your master ledger file (cooperative-bank-ledger-reference.csv).",
        });
      }
      const { findManualLedgerMissingFromImport } = require("./lib/bank-import-conflicts");
      const {
        buildMissingManualRowsCsvContent,
        MISSING_MANUAL_ROWS_CSV_BASENAME,
      } = require("./lib/cooperative-bank-ledger-csv");
      const conflicts = findManualLedgerMissingFromImport(upload);
      if (!conflicts.missingFromImport.length) {
        return res.status(404).json({
          error: "No missing manual transactions for the file you selected.",
        });
      }
      const csv = buildMissingManualRowsCsvContent(conflicts.missingFromImport);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${MISSING_MANUAL_ROWS_CSV_BASENAME}"`
      );
      res.send(csv);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.post(
  "/api/bank-import/sync-missing",
  requireAdmin,
  restoreOrgContext,
  (req, res) => {
    try {
      const { syncMissingBankLedgerRows } = require("./lib/import-bank-ledger");
      const result = syncMissingBankLedgerRows();
      res.json({ success: true, result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.get("/api/bank-accounts", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { listBankAccounts } = require("./lib/bank-account-service");
    res.json({ accounts: listBankAccounts() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/bank-accounts", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { createBankAccount } = require("./lib/bank-account-service");
    const account = createBankAccount(req.body || {});
    res.json({ account });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch("/api/bank-accounts/:id", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { updateBankAccount } = require("./lib/bank-account-service");
    const account = updateBankAccount(req.params.id, req.body || {});
    res.json({ account });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/bank-accounts/:id", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { deleteBankAccount } = require("./lib/bank-account-service");
    const result = deleteBankAccount(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/investment-accounts", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const {
      listInvestmentAccounts,
      listInvestmentEntries,
    } = require("./lib/investment-account-service");
    res.json({
      accounts: listInvestmentAccounts(),
      entries: listInvestmentEntries(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/investment-accounts", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { createInvestmentAccount } = require("./lib/investment-account-service");
    const account = createInvestmentAccount(req.body || {});
    res.json({ account });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch("/api/investment-accounts/:id", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { updateInvestmentAccount } = require("./lib/investment-account-service");
    const account = updateInvestmentAccount(req.params.id, req.body || {});
    res.json({ account });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/investment-accounts/:id", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { deleteInvestmentAccount } = require("./lib/investment-account-service");
    const result = deleteInvestmentAccount(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post(
  "/api/investment-accounts/assign",
  requireAdmin,
  restoreOrgContext,
  (req, res) => {
    try {
      const { assignInvestmentEntries } = require("./lib/investment-account-service");
      const result = assignInvestmentEntries(
        req.body?.accountId,
        req.body?.transactionIds
      );
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.post("/api/investments", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { recordInvestment } = require("./lib/investment-account-service");
    const result = recordInvestment(req.body || {});
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/cooperative/loan-policy", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { getLoanPaymentPolicy } = require("./lib/loan-policy-service");
    res.json(getLoanPaymentPolicy());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/cooperative/loan-policy", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { setLoanPaymentPolicy } = require("./lib/loan-policy-service");
    const policy = setLoanPaymentPolicy({
      mode: req.body?.mode,
      lateFeeAmount: req.body?.lateFeeAmount,
      annualRate: req.body?.annualRate,
      annualRatePercent: req.body?.annualRatePercent,
    });
    res.json(policy);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/cooperative/membership-policy", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const {
      getMembershipPolicy,
      duesRequirementForYear,
    } = require("./lib/membership-policy-service");
    const { getPublicCountryProfile } = require("./lib/country-profile");
    const policy = getMembershipPolicy();
    const currentDuesYear = new Date().getUTCFullYear();
    res.json({
      ...policy,
      countryProfile: getPublicCountryProfile(),
      currentDuesYear,
      currentDuesYearRequirement: duesRequirementForYear(currentDuesYear, policy.annualDuesAmount),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/cooperative/membership-policy", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { setMembershipPolicy } = require("./lib/membership-policy-service");
    const policy = setMembershipPolicy({
      feeModel: req.body?.feeModel,
      membershipFee: req.body?.membershipFee,
      initialContribution: req.body?.initialContribution,
      annualDuesAmount: req.body?.annualDuesAmount,
      annualDuesSchedule: req.body?.annualDuesSchedule,
      annualDuesReminderEnabled: req.body?.annualDuesReminderEnabled,
      annualDuesReminderFrequency: req.body?.annualDuesReminderFrequency,
      shareCapitalEnabled: req.body?.shareCapitalEnabled,
      loansEnabled: req.body?.loansEnabled,
      changedBy: req.user?.displayName || req.user?.username || req.user?.email,
    });
    res.json({ success: true, ...policy });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/cooperative/annual-dues", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { getAnnualDuesStatus, currentDuesYear } = require("./lib/annual-dues-service");
    const year = Number.isInteger(Number(req.query.year))
      ? Number(req.query.year)
      : currentDuesYear();
    res.json(getAnnualDuesStatus(year));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/cooperative/annual-dues/send-reminders", requireAdmin, restoreOrgContext, async (req, res) => {
  try {
    const { sendDuesReminders } = require("./lib/annual-dues-reminder-service");
    const { currentDuesYear } = require("./lib/annual-dues-service");
    const year = Number.isInteger(Number(req.body?.year))
      ? Number(req.body.year)
      : currentDuesYear();
    const outcome = await sendDuesReminders({ year, manual: true });
    res.json({ success: true, ...outcome });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/cooperative/import-settings", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const {
      getCooperativeDateFormat,
      DATE_FORMAT_OPTIONS,
    } = require("./lib/cooperative-date-format");
    const { getCooperativeTimezone, timezoneLabel } = require("./lib/cooperative-time");
    const { getImportRulesForUi } = require("./lib/import-rules-service");
    const { listPaymentAliases } = require("./lib/member-payment-alias-service");
    const { STATEMENT_FORMATS } = require("./lib/import-format-service");
    const { getPublicCountryProfile } = require("./lib/country-profile");
    res.json({
      dateFormat: getCooperativeDateFormat(),
      dateFormatOptions: DATE_FORMAT_OPTIONS,
      timezone: getCooperativeTimezone(),
      timezoneLabel: timezoneLabel(getCooperativeTimezone()),
      importRules: getImportRulesForUi(),
      paymentAliases: listPaymentAliases(),
      statementFormats: STATEMENT_FORMATS,
      countryProfile: getPublicCountryProfile(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/cooperative/import-settings", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { setCooperativeDateFormat } = require("./lib/cooperative-date-format");
    const { setCooperativeTimezone } = require("./lib/cooperative-time");
    if (req.body?.dateFormat != null) {
      setCooperativeDateFormat(req.body.dateFormat);
    }
    if (req.body?.timezone != null) {
      setCooperativeTimezone(req.body.timezone);
    }
    if (req.body?.importRules != null) {
      const { setImportRules } = require("./lib/import-rules-service");
      setImportRules(req.body.importRules);
    }
    if (req.body?.paymentAliases != null) {
      const { replacePaymentAliases } = require("./lib/member-payment-alias-service");
      replacePaymentAliases(req.body.paymentAliases);
    }
    const { getCooperativeDateFormat } = require("./lib/cooperative-date-format");
    const { getCooperativeTimezone, timezoneLabel } = require("./lib/cooperative-time");
    const { getImportRulesForUi } = require("./lib/import-rules-service");
    const { listPaymentAliases } = require("./lib/member-payment-alias-service");
    res.json({
      dateFormat: getCooperativeDateFormat(),
      timezone: getCooperativeTimezone(),
      timezoneLabel: timezoneLabel(getCooperativeTimezone()),
      importRules: getImportRulesForUi(),
      paymentAliases: listPaymentAliases(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/bank-import/template.csv", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { buildImportTemplateCsv } = require("./lib/import-template-service");
    const content = buildImportTemplateCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="pfm-transaction-import-template.csv"'
    );
    res.send(content);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/bank-import/template.xlsx", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { buildImportTemplateXlsxBuffer } = require("./lib/import-template-service");
    const buffer = buildImportTemplateXlsxBuffer();
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="pfm-transaction-import-template.xlsx"'
    );
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/member-import/template.csv", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { buildMemberImportTemplateCsv } = require("./lib/member-import-service");
    const content = buildMemberImportTemplateCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="pfm-member-import-template.csv"'
    );
    res.send(content);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/member-import/template.xlsx", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { buildMemberImportTemplateXlsxBuffer } = require("./lib/member-import-service");
    const buffer = buildMemberImportTemplateXlsxBuffer();
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="pfm-member-import-template.xlsx"'
    );
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post(
  "/api/member-import",
  requireAdmin,
  upload.single("file"),
  restoreOrgContext,
  (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Upload the completed member template file." });
      const { importMemberTemplate } = require("./lib/member-import-service");
      const result = importMemberTemplate(req.file.path);
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.get("/api/bank-account-import/template.csv", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { buildBankAccountImportTemplateCsv } = require("./lib/bank-account-import-service");
    const content = buildBankAccountImportTemplateCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="pfm-bank-account-import-template.csv"'
    );
    res.send(content);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/bank-account-import/template.xlsx", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { buildBankAccountImportTemplateXlsxBuffer } = require("./lib/bank-account-import-service");
    const buffer = buildBankAccountImportTemplateXlsxBuffer();
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="pfm-bank-account-import-template.xlsx"'
    );
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post(
  "/api/bank-account-import",
  requireAdmin,
  upload.single("file"),
  restoreOrgContext,
  (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Upload the completed bank account template file." });
      const { importBankAccountTemplate } = require("./lib/bank-account-import-service");
      const result = importBankAccountTemplate(req.file.path);
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.post(
  "/api/bank-import/append/preview",
  requireAdmin,
  upload.single("statement"),
  restoreOrgContext,
  (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Upload a statement or template file." });
      const { previewBankStatementAppend } = require("./lib/bank-import-append");
      const preview = previewBankStatementAppend({
        filePath: req.file.path,
        originalName: req.file.originalname,
        bankAccountId: req.body?.bankAccountId,
      });
      res.json({ preview });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.post(
  "/api/bank-import/append/apply",
  requireAdmin,
  upload.single("statement"),
  restoreOrgContext,
  async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Upload a statement or template file." });
      const { applyBankStatementAppend } = require("./lib/bank-import-append");
      let rowOverrides = null;
      if (req.body?.rowOverrides) {
        try {
          rowOverrides = JSON.parse(req.body.rowOverrides);
        } catch (_parseErr) {
          return res.status(400).json({ error: "rowOverrides must be valid JSON." });
        }
      }
      const result = applyBankStatementAppend({
        filePath: req.file.path,
        originalName: req.file.originalname,
        bankAccountId: req.body?.bankAccountId,
        allowPartial: req.body?.allowPartial !== "false",
        rowOverrides,
      });
      if (result.applied && result.insertedRows?.length) {
        try {
          const {
            notifyImportedMemberDeposits,
            formatDepositAlertStatus,
          } = require("./lib/deposit-credit-alert");
          result.depositAlerts = await notifyImportedMemberDeposits(result.insertedRows);
          result.message = `${result.message || ""}${formatDepositAlertStatus(result.depositAlerts)}`.trim();
        } catch (_alertErr) {
          result.depositAlerts = { sent: 0, failed: 1, skipped: 0 };
        }
        try {
          const {
            notifyImportedLoanDisbursements,
          } = require("./lib/loan-application-notify");
          result.disbursementAlerts = await notifyImportedLoanDisbursements(result.insertedRows);
        } catch (_disburseErr) {
          result.disbursementAlerts = { sent: 0, failed: 1 };
        }
      }
      res.json({ success: true, result });
    } catch (err) {
      res.status(400).json({ error: err.message, preview: err.preview || null });
    }
  }
);

app.get("/api/bank-imports", requireCooperativeView, (req, res) => {
  try {
    res.json({ imports: listBankImports() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post(
  "/api/bank-import/deposits/notify-latest",
  requireAdmin,
  restoreOrgContext,
  async (req, res) => {
    try {
      const {
        notifyLatestImportedDeposits,
        formatDepositAlertStatus,
      } = require("./lib/deposit-credit-alert");
      const maxAgeHours = Number(req.body?.maxAgeHours);
      const depositAlerts = await notifyLatestImportedDeposits({
        maxAgeHours: Number.isFinite(maxAgeHours) && maxAgeHours > 0 ? maxAgeHours : 72,
      });
      res.json({
        success: true,
        result: depositAlerts,
        message: formatDepositAlertStatus(depositAlerts).trim() || "No new deposit alerts to send.",
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Resend notifications suppressed while member messaging was toggled off.
// importId: resend deposit/loan repayment credit alerts for that bank
// import (defaults to the latest applied import, any filename).
// loanDueDates: re-send loan due notices for those dates (dedupe rows
// written for skipped sends are cleared first).
// includePortal: also post portal notices (use when alerts were fully
// held - members who already got a portal notice will see a duplicate).
app.post(
  "/api/notifications/resend-missed",
  requireAdmin,
  restoreOrgContext,
  async (req, res) => {
    try {
      const out = {};
      const emailOnly = !req.body?.includePortal;
      const wantImport = req.body?.importId !== undefined || req.body?.resendImport;
      if (wantImport) {
        const {
          resendDepositsForBankImport,
          findLatestAppliedImport,
        } = require("./lib/deposit-credit-alert");
        const importId = Number(req.body?.importId);
        const target =
          Number.isInteger(importId) && importId > 0
            ? { id: importId }
            : findLatestAppliedImport();
        if (!target) {
          out.depositAlerts = { error: "No applied bank import found." };
        } else {
          out.depositAlerts = await resendDepositsForBankImport(target.id, { emailOnly });
        }
      }
      const dates = Array.isArray(req.body?.loanDueDates) ? req.body.loanDueDates : [];
      if (dates.length || req.body?.resendLoanDues) {
        const {
          resendMissedLoanDueNotices,
          resendLoanDueNoticesForDate,
        } = require("./lib/loan-due-notice");
        if (dates.length) {
          out.loanDueNotices = [];
          for (const d of dates.slice(0, 14)) {
            const iso = String(d).slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
            out.loanDueNotices.push(await resendLoanDueNoticesForDate(iso, { emailOnly }));
          }
        } else {
          // auto-discover every due date whose notices were held
          const res = await resendMissedLoanDueNotices({ emailOnly });
          out.loanDueNotices = res.results;
          out.loanDueReset = res.reset;
        }
      }
      if (!Object.keys(out).length) {
        return res.status(400).json({
          error: "Pass resendImport:true (or importId) and/or resendLoanDues:true.",
        });
      }
      res.json({ success: true, result: out });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.post(
  "/api/bank-ledger/reference/sort-upload",
  requireAdmin,
  upload.fields([
    { name: "workbook", maxCount: 1 },
    { name: "statement", maxCount: 1 },
  ]),
  restoreOrgContext,
  (req, res) => {
    try {
      const upload = bankUploadFromMulter(req.files);
      if (!upload.workbookPath && !upload.statementPath) {
        return res.status(400).json({
          error: "Upload your master ledger file (cooperative-bank-ledger-reference.csv).",
        });
      }
      const {
        buildSortedReferenceCsvFromUpload,
        CSV_BASENAME,
      } = require("./lib/cooperative-bank-ledger-csv");
      const { content } = buildSortedReferenceCsvFromUpload(upload);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${CSV_BASENAME}"`);
      res.send(content);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.get("/api/bank-ledger/reference/filenames", requireAdmin, restoreOrgContext, (_req, res) => {
  const {
    CSV_BASENAME,
    XLSX_BASENAME,
    REFERENCE_LEDGER_BASENAME,
  } = require("./lib/cooperative-bank-ledger-csv");
  res.json({
    basename: REFERENCE_LEDGER_BASENAME,
    csv: CSV_BASENAME,
    xlsx: XLSX_BASENAME,
  });
});

app.get("/api/bank-ledger/reference/download", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const fs = require("fs");
    const {
      syncCooperativeBankLedgerCsvFiles,
      getCooperativeBankLedgerCsvPath,
      CSV_BASENAME,
    } = require("./lib/cooperative-bank-ledger-csv");
    syncCooperativeBankLedgerCsvFiles();
    const filePath = getCooperativeBankLedgerCsvPath();
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: "Reference CSV not found" });
    }
    res.download(filePath, CSV_BASENAME);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/bank-ledger/reference/download.xlsx", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const fs = require("fs");
    const path = require("path");
    const os = require("os");
    const {
      buildReferenceWorkbookFromDb,
      writeWorkbook,
      XLSX_BASENAME,
    } = require("./lib/cooperative-bank-ledger-csv");
    const { exportRows } = buildReferenceWorkbookFromDb();
    const tempPath = path.join(os.tmpdir(), `pfm-${Date.now()}-${XLSX_BASENAME}`);
    writeWorkbook(exportRows, tempPath);
    res.download(tempPath, XLSX_BASENAME, (err) => {
      try {
        fs.unlinkSync(tempPath);
      } catch (_) {}
      if (err && !res.headersSent) {
        res.status(500).json({ error: err.message });
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/ledger-adjustments", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { listLedgerAdjustments } = require("./lib/ledger-adjustment-service");
    res.json({ adjustments: listLedgerAdjustments() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/ledger-adjustments/reclassify", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { saveReclassifyAdjustment } = require("./lib/ledger-adjustment-service");
    const result = saveReclassifyAdjustment({
      transactionDate: req.body.transactionDate,
      amount: req.body.amount,
      description: req.body.description,
      ledgerType: req.body.ledgerType,
      memberId: req.body.memberId,
      memberName: req.body.memberName,
      userId: req.user?.id,
      notes: req.body.notes,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/ledger-adjustments/split", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { saveSplitAdjustment } = require("./lib/ledger-adjustment-service");
    const result = saveSplitAdjustment({
      transactionDate: req.body.transactionDate,
      amount: req.body.amount,
      description: req.body.description,
      lines: req.body.lines,
      userId: req.user?.id,
      notes: req.body.notes,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/books", requireCooperativeViewOrExco, (req, res) => {
  try {
    res.json({ books: getCooperativeBooks() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/books/detail/:slug", requireCooperativeView, (req, res) => {
  try {
    res.json({ detail: getBookDetail(req.params.slug) });
  } catch (err) {
    res.status(err.message === "Unknown book detail" ? 404 : 500).json({
      error: err.message,
    });
  }
});

app.get("/api/books/monthly-status-report/status", requireCooperativeView, (req, res) => {
  try {
    const {
      getMonthlyStatusReportStatus,
      listCooperativeStatusReports,
    } = require("./lib/monthly-status-report-service");
    const { getCooperativeStatusReportData } = require("./lib/cooperative-status-report");
    const published = listCooperativeStatusReports({ publishedOnly: true });
    const latestPublished = published[0] || null;
    const periodOptions =
      req.query.year || req.query.month
        ? {
            year: req.query.year ? Number(req.query.year) : undefined,
            month: req.query.month ? Number(req.query.month) : undefined,
            useMonthEnd: true,
          }
        : { asOfToday: true };
    const performanceOverview =
      latestPublished?.performanceOverview ||
      getCooperativeStatusReportData(periodOptions).performanceOverview;
    res.json({
      status: {
        ...getMonthlyStatusReportStatus(periodOptions),
        performanceOverview,
      },
      reports: listCooperativeStatusReports(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/books/monthly-status-report/settings", requireCooperativeView, (req, res) => {
  try {
    const { getMonthlyStatusReportSettings } = require("./lib/monthly-status-report-service");
    res.json({ settings: getMonthlyStatusReportSettings() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/books/monthly-status-report/settings", requireAdmin, (req, res) => {
  try {
    const { updateMonthlyStatusReportSettings } = require("./lib/monthly-status-report-service");
    const settings = updateMonthlyStatusReportSettings(req.body || {});
    res.json({ settings });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/books/monthly-status-report/generate", requireAdmin, async (req, res) => {
  try {
    const { generateMonthlyStatusReport } = require("./lib/monthly-status-report-service");
    const year = req.body?.year ? Number(req.body.year) : undefined;
    const month = req.body?.month ? Number(req.body.month) : undefined;
    const result = await generateMonthlyStatusReport(
      year != null && month != null ? { year, month, useMonthEnd: true } : { asOfToday: true }
    );
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/books/monthly-status-report/publish", requireAdmin, async (req, res) => {
  try {
    const {
      publishMonthlyStatusReport,
      generateMonthlyStatusReport,
      getMonthlyStatusReportStatus,
    } = require("./lib/monthly-status-report-service");
    const { defaultReportAsOfToday } = require("./lib/cooperative-status-report");
    const today = defaultReportAsOfToday();
    const periodSlug = req.body?.periodSlug || today.slug;
    if (periodSlug === today.slug) {
      const current = getMonthlyStatusReportStatus({ asOfToday: true });
      if (current.generated && current.period.dateIso !== today.dateIso) {
        await generateMonthlyStatusReport({ asOfToday: true });
      }
    }
    const status = publishMonthlyStatusReport(periodSlug, {
      allowWithoutPreview: Boolean(req.body?.confirmedNoPreview),
    });
    res.json({ success: true, status });
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code || null });
  }
});

app.post("/api/books/monthly-status-report/test-send", requireAdmin, async (req, res) => {
  try {
    const { sendCooperativeReportPreviewEmail } = require("./lib/report-notification-service");
    const { defaultReportAsOfToday } = require("./lib/cooperative-status-report");
    const periodSlug = req.body?.periodSlug || defaultReportAsOfToday().slug;
    const result = await sendCooperativeReportPreviewEmail(periodSlug, req.user);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/books/monthly-status-report/unpublish", requireAdmin, (req, res) => {
  try {
    const { unpublishMonthlyStatusReport } = require("./lib/monthly-status-report-service");
    const { defaultReportAsOfToday } = require("./lib/cooperative-status-report");
    const periodSlug = req.body?.periodSlug || defaultReportAsOfToday().slug;
    const status = unpublishMonthlyStatusReport(periodSlug);
    res.json({ success: true, status });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/books/monthly-status-report/download", requireCooperativeView, (req, res) => {
  try {
    const { getReportDownloadPath } = require("./lib/monthly-status-report-service");
    const { defaultReportAsOfToday } = require("./lib/cooperative-status-report");
    const periodSlug = req.query.periodSlug || defaultReportAsOfToday().slug;
    const file = getReportDownloadPath(periodSlug, { requirePublished: false });
    if (req.query.inline === "1") {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${file.fileName}"`);
      return res.sendFile(file.filePath);
    }
    res.download(file.filePath, file.fileName);
  } catch (err) {
    res.status(err.message.includes("not found") ? 404 : 500).json({ error: err.message });
  }
});

app.get("/api/books/meetings", requireCooperativeView, (req, res) => {
  try {
    const { listMeetings, getMeetingSettings } = require("./lib/cooperative-meeting-service");
    res.json({
      meetings: listMeetings({ includeDrafts: true, includeCancelled: true }),
      settings: getMeetingSettings(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/books/meetings/settings", requireCooperativeView, (req, res) => {
  try {
    const { getMeetingSettings } = require("./lib/cooperative-meeting-service");
    res.json({ settings: getMeetingSettings() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/books/meetings/settings", requireAdmin, (req, res) => {
  try {
    const { updateMeetingSettings } = require("./lib/cooperative-meeting-service");
    res.json({ settings: updateMeetingSettings(req.body || {}) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/books/meetings", requireAdmin, (req, res) => {
  try {
    const { createMeeting } = require("./lib/cooperative-meeting-service");
    const meeting = createMeeting(req.body || {}, req.user?.id || null);
    res.json({ success: true, meeting });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/books/meetings/:id", requireAdmin, (req, res) => {
  try {
    const { updateMeeting } = require("./lib/cooperative-meeting-service");
    const meeting = updateMeeting(Number(req.params.id), req.body || {});
    res.json({ success: true, meeting });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/books/meetings/:id", requireAdmin, (req, res) => {
  try {
    const { deleteMeeting } = require("./lib/cooperative-meeting-service");
    res.json(deleteMeeting(Number(req.params.id)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/books/meetings/:id/announce", requireAdmin, (req, res) => {
  try {
    const { announceMeeting } = require("./lib/cooperative-meeting-service");
    res.json({ success: true, meeting: announceMeeting(Number(req.params.id)) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/books/meetings/:id/cancel", requireAdmin, (req, res) => {
  try {
    const { cancelMeeting } = require("./lib/cooperative-meeting-service");
    res.json({ success: true, meeting: cancelMeeting(Number(req.params.id)) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/books/meetings/:id/resend-announcement", requireAdmin, async (req, res) => {
  try {
    const { getMeetingById } = require("./lib/cooperative-meeting-service");
    const { sendMeetingAnnouncedEmails } = require("./lib/meeting-notification-service");
    const meeting = getMeetingById(Number(req.params.id));
    if (!meeting || meeting.status !== "announced") {
      return res.status(400).json({ error: "Only announced meetings can be re-notified" });
    }
    const emailResult = await sendMeetingAnnouncedEmails(meeting, { bypassDedupe: true });
    res.json({ success: true, emailResult });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/cooperative/automated-messages", requireAdmin, restoreOrgContext, (_req, res) => {
  try {
    const { listAutomatedMessages } = require("./lib/automated-message-service");
    res.json({ messages: listAutomatedMessages() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/cooperative/automated-messages/:id", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { getAutomatedMessage } = require("./lib/automated-message-service");
    res.json({ message: getAutomatedMessage(req.params.id) });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.put("/api/cooperative/automated-messages/:id", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { saveAutomatedMessage } = require("./lib/automated-message-service");
    res.json({
      message: saveAutomatedMessage(req.params.id, {
        subject: req.body?.subject,
        body: req.body?.body,
      }),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/cooperative/automated-messages/:id/reset", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { resetAutomatedMessage } = require("./lib/automated-message-service");
    res.json({ message: resetAutomatedMessage(req.params.id) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/cooperative/member-email-notifications", requireAdmin, restoreOrgContext, (_req, res) => {
  try {
    const { memberEmailNotificationsEnabled } = require("./lib/member-email-gate");
    res.json({ enabled: memberEmailNotificationsEnabled() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/cooperative/member-email-notifications", requireAdmin, restoreOrgContext, (req, res) => {
  try {
    const { setMemberEmailNotificationsEnabled } = require("./lib/member-email-gate");
    res.json({ enabled: setMemberEmailNotificationsEnabled(req.body?.enabled === true) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/cooperative/email-sender", requireAdmin, restoreOrgContext, (_req, res) => {
  try {
    const { resolveSenderIdentity, isEmailConfigured } = require("./lib/email-service");
    res.json({ configured: isEmailConfigured(), sender: resolveSenderIdentity() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/cooperative/test-email", requireAdmin, restoreOrgContext, async (req, res) => {
  try {
    const to = String(req.body?.to || "").trim().toLowerCase();
    if (!to.includes("@")) return res.status(400).json({ error: "Enter a valid email address" });
    const { sendEmail, isEmailConfigured, resolveSenderIdentity } = require("./lib/email-service");
    if (!isEmailConfigured()) {
      return res.status(400).json({ error: "Email is not configured on this server" });
    }
    const sender = resolveSenderIdentity();
    const result = await sendEmail({
      to,
      subject: "Peer Finance Manager Email Test",
      text: `This is a test email from ${sender.fromName}. If you can see the Cooperative name and domain address in the From line, email sending is configured correctly.`,
      html: `<p>This is a test email from <strong>${sender.fromName}</strong>.</p><p>If you can see the Cooperative name and domain address in the From line, email sending is configured correctly.</p>`,
    });
    res.json({ success: result.sent !== false, via: result.via, sender });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/books/email-audit", requireAdmin, (req, res) => {
  try {
    const {
      getEmailAuditSummary,
      listEmailSendBatches,
    } = require("./lib/email-audit-service");
    const limit = Number(req.query.limit) || 50;
    res.json({
      summary: getEmailAuditSummary(),
      batches: listEmailSendBatches(limit),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/books/email-audit/batches/:id", requireAdmin, (req, res) => {
  try {
    const {
      listEmailSendBatches,
      listEmailDeliveriesForBatch,
    } = require("./lib/email-audit-service");
    const batchId = Number(req.params.id);
    const batches = listEmailSendBatches(200);
    const batch = batches.find((row) => Number(row.id) === batchId) || null;
    if (!batch) {
      return res.status(404).json({ error: "Email send batch not found" });
    }
    res.json({
      batch,
      deliveries: listEmailDeliveriesForBatch(batchId),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/books/expense-report-labels", requireCooperativeView, (req, res) => {
  try {
    const {
      listExpenseReportLabels,
      listExpenseReportLines,
    } = require("./lib/expense-report-label-service");
    res.json({
      labels: listExpenseReportLabels(),
      lines: listExpenseReportLines(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/books/expense-report-labels", requireAdmin, (req, res) => {
  try {
    const {
      findOrCreateExpenseReportLabel,
      listExpenseReportLabels,
    } = require("./lib/expense-report-label-service");
    const label = findOrCreateExpenseReportLabel(req.body?.label, req.body?.parentId ?? null);
    res.json({ success: true, label, labels: listExpenseReportLabels() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/books/expense-report-labels", requireAdmin, (req, res) => {
  try {
    const { updateExpenseReportLineLabels } = require("./lib/expense-report-label-service");
    const result = updateExpenseReportLineLabels(req.body?.assignments || []);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/books/operational-expenses-summary", requireCooperativeView, (req, res) => {
  try {
    const { getOperationalExpensesSummary } = require("./lib/expense-report-label-service");
    const {
      listCooperativeStatusReports,
      getLatestPublishedReportPerformanceOverview,
    } = require("./lib/monthly-status-report-service");
    const published = listCooperativeStatusReports({ publishedOnly: true });
    res.json({
      summary: getOperationalExpensesSummary(),
      performanceOverview: published.length
        ? getLatestPublishedReportPerformanceOverview()
        : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/settings/cd-balance", requireCooperativeView, (req, res) => {
  try {
    res.json({ cdBalance: getCdBalanceSnapshot() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/settings/checking-balance", requireCooperativeView, (req, res) => {
  try {
    res.json({ checkingBalance: getCheckingBalanceSnapshot() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/settings/timezones", requireCooperativeView, (req, res) => {
  try {
    const {
      listSupportedTimezones,
      getCooperativeTimezone,
      timezoneLabel,
    } = require("./lib/cooperative-time");
    const timezones = listSupportedTimezones().map((id) => ({
      id,
      label: timezoneLabel(id),
    }));
    res.json({
      cooperativeTimezone: getCooperativeTimezone(),
      timezones,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/settings/cd-balance", requireAdmin, (req, res) => {
  try {
    const result = updateCdBalance({
      balance: req.body.balance,
      asOfDate: req.body.asOfDate,
      note: req.body.note,
      termSettings: parseCdTermPayload(req.body),
    });
    res.json({ success: true, cdBalance: result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/settings/checking-balance", (req, res) => {
  try {
    const result = updateCheckingBalance({
      balance: req.body.balance,
      asOfDate: req.body.asOfDate,
      note: req.body.note,
    });
    res.json({ success: true, checkingBalance: result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const { trace } = require("./lib/trace-log");

function startServer(port, callback) {
  const listenPort = Number(
    port || process.env.PORT || process.env.PFM_PORT || 3457
  );
  trace.info("Binding HTTP server", { port: listenPort });
  const server = app.listen(listenPort, "0.0.0.0", () => {
    trace.info("HTTP server listening", { port: listenPort });
    try {
      const {
        runScheduledMonthlyStatusJobsForAllOrganizations,
      } = require("./lib/monthly-status-report-service");
      runScheduledMonthlyStatusJobsForAllOrganizations().catch((err) => {
        trace.info("Monthly status report scheduler error", { error: err.message });
      });
      setInterval(() => {
        runScheduledMonthlyStatusJobsForAllOrganizations().catch((err) => {
          trace.info("Monthly status report scheduler error", { error: err.message });
        });
      }, 6 * 60 * 60 * 1000);

      const {
        runScheduledMeetingJobsForAllOrganizations,
      } = require("./lib/cooperative-meeting-service");
      runScheduledMeetingJobsForAllOrganizations().catch((err) => {
        trace.info("Meeting reminder scheduler error", { error: err.message });
      });
      setInterval(() => {
        runScheduledMeetingJobsForAllOrganizations().catch((err) => {
          trace.info("Meeting reminder scheduler error", { error: err.message });
        });
      }, 6 * 60 * 60 * 1000);

      const {
        runScheduledLoanDueNoticesForAllOrganizations,
      } = require("./lib/loan-due-notice");
      runScheduledLoanDueNoticesForAllOrganizations().catch((err) => {
        trace.info("Loan due notice scheduler error", { error: err.message });
      });
      setInterval(() => {
        runScheduledLoanDueNoticesForAllOrganizations().catch((err) => {
          trace.info("Loan due notice scheduler error", { error: err.message });
        });
      }, 6 * 60 * 60 * 1000);

      const {
        runScheduledDuesRemindersForAllOrganizations,
      } = require("./lib/annual-dues-reminder-service");
      runScheduledDuesRemindersForAllOrganizations().catch((err) => {
        trace.info("Annual dues reminder scheduler error", { error: err.message });
      });
      setInterval(() => {
        runScheduledDuesRemindersForAllOrganizations().catch((err) => {
          trace.info("Annual dues reminder scheduler error", { error: err.message });
        });
      }, 6 * 60 * 60 * 1000);

      const { listOrganizations } = require("./lib/organization-service");
      const { runWithOrg } = require("./lib/org-context");
      const { queueCooperativeBankLedgerCsvSync } = require("./lib/cooperative-bank-ledger-csv");
      const { backfillMembershipFeesFromFirstDeposits } = require("./lib/member-service");
      for (const org of listOrganizations()) {
        runWithOrg(org.slug, () => {
          try {
            queueCooperativeBankLedgerCsvSync("server_startup");
          } catch (err) {
            trace.info("Ledger CSV export skipped", { orgSlug: org.slug, error: err.message });
          }
          try {
            const feeBackfill = backfillMembershipFeesFromFirstDeposits();
            if (feeBackfill.appliedCount) {
              trace.info("Membership fee backfill from first deposits", {
                orgSlug: org.slug,
                appliedCount: feeBackfill.appliedCount,
              });
            }
          } catch (err) {
            trace.info("Membership fee backfill skipped", {
              orgSlug: org.slug,
              error: err.message,
            });
          }
          try {
            const {
              backfillPaymentAliasesFromDeposits,
            } = require("./lib/member-payment-alias-service");
            const aliasBackfill = backfillPaymentAliasesFromDeposits();
            if (aliasBackfill.created) {
              trace.info("Payment name mappings learned from deposits", {
                orgSlug: org.slug,
                created: aliasBackfill.created,
              });
            }
          } catch (err) {
            trace.info("Payment name mapping backfill skipped", {
              orgSlug: org.slug,
              error: err.message,
            });
          }
          const {
            backfillMissingLoanApprovalNotices,
            backfillMissingLoanDisbursementNotices,
          } = require("./lib/loan-application-notify");
          backfillMissingLoanApprovalNotices()
            .then((result) => {
              if (result.sent) {
                trace.info("Missing loan approval notices posted", {
                  orgSlug: org.slug,
                  sent: result.sent,
                  considered: result.considered,
                });
              }
            })
            .catch((err) => {
              trace.info("Loan approval notice backfill skipped", {
                orgSlug: org.slug,
                error: err.message,
              });
            });
          backfillMissingLoanDisbursementNotices()
            .then((result) => {
              if (result.sent) {
                trace.info("Missing loan disbursement notices posted", {
                  orgSlug: org.slug,
                  sent: result.sent,
                  considered: result.considered,
                });
              }
            })
            .catch((err) => {
              trace.info("Loan disbursement notice backfill skipped", {
                orgSlug: org.slug,
                error: err.message,
              });
            });
          const {
            correctMismatchedDepositsVerifiedNotices,
          } = require("./lib/flexxforms-membership-service");
          correctMismatchedDepositsVerifiedNotices()
            .then((result) => {
              if (result.rewritten || result.emailed) {
                trace.info("Deposits verified notice amounts corrected", {
                  orgSlug: org.slug,
                  rewritten: result.rewritten,
                  emailed: result.emailed,
                });
              }
            })
            .catch((err) => {
              trace.info("Deposits verified notice correction skipped", {
                orgSlug: org.slug,
                error: err.message,
              });
            });
        });
      }
    } catch (err) {
      trace.info("Monthly status report scheduler unavailable", { error: err.message });
    }
    if (callback) callback(null, listenPort);
  });
  server.on("error", (err) => {
    if (callback) callback(err);
    else throw err;
  });
  return server;
}

module.exports = { app, startServer };

if (require.main === module) {
  installProcessHandlers();
  const port = Number(process.env.PORT || process.env.PFM_PORT || 3457);
  const { initPaths } = require("./lib/paths");
  initPaths();

  if (process.env.NODE_ENV === "production") {
    const { migrateLegacyDatabaseIfNeeded, migrateLegacyOrgBillingDefaults } = require("./lib/organization-service");
    const { ensureCooperativeData } = require("./lib/startup-seed");
    const { ensurePlatformAdminUser } = require("./lib/platform-auth-service");
    migrateLegacyDatabaseIfNeeded();
    migrateLegacyOrgBillingDefaults();
    ensureCooperativeData();
    try {
      const { seedDefaultSubscriptionGrace } = require("./lib/platform-billing-service");
      seedDefaultSubscriptionGrace();
    } catch (err) {
      console.error("Subscription grace seed failed:", err.message);
    }
    try {
      const result = ensurePlatformAdminUser();
      console.log(`Platform admin ready (${result.email}, ${result.created ? "created" : "updated"})`);
    } catch (err) {
      console.error("Platform admin setup failed:", err.message);
    }
  } else {
    const { ensureSingleInstance } = require("./lib/kill-existing-instances");
    const { killPort } = require("./lib/kill-port");
    const { migrateLegacyDatabaseIfNeeded, migrateLegacyOrgBillingDefaults } = require("./lib/organization-service");
    const { ensurePlatformAdminUser } = require("./lib/platform-auth-service");
    ensureSingleInstance(port);
    killPort(port);
    migrateLegacyDatabaseIfNeeded();
    migrateLegacyOrgBillingDefaults();
    try {
      const { seedDefaultSubscriptionGrace } = require("./lib/platform-billing-service");
      seedDefaultSubscriptionGrace();
    } catch (err) {
      console.error("Subscription grace seed failed:", err.message);
    }
    try {
      ensurePlatformAdminUser();
    } catch (err) {
      console.error("Platform admin setup failed:", err.message);
    }
  }

  startServer(port, (err) => {
    if (err) {
      console.error(err.message);
      process.exit(1);
    }
  });
}
