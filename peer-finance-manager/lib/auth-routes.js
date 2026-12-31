const {
  login,
  logout,
  changePassword,
  listUsers,
  createUser,
  provisionAllMemberAccounts,
  resetMemberPortalPassword,
  listMemberCredentialsSummary,
  registerOrganizationWithAdmin,
  canAccessMember,
  createSessionForUser,
  ROLES,
  PORTALS,
} = require("./auth-service");
const { getOrganization } = require("./organization-service");
const { getMemberProfile } = require("./member-profile-service");
const {
  getMemberDepositAccountBalance,
  getMemberTransactions,
  attachDepositRunningBalances,
} = require("./balance-service");
const { TRANSACTION_TYPES } = require("./constants");
const {
  getMemberLoanLedgerSummary,
  hasBankLoanLedger,
} = require("./loan-ledger-service");
const path = require("path");
const {
  requireAuth,
  requireAdmin,
  requireActiveMemberAccount,
  requireMemberSelf,
  getToken,
} = require("./auth-middleware");
const { runWithOrg } = require("./org-context");
const {
  saveMemberPhotoUpload,
  updateMemberEmergencyContact,
  resolveMemberPhotoFile,
} = require("./member-self-service");
const { recordSecurityEvent, clientIp, listSecurityEvents } = require("./security-events");

function requestOrgSlug(req) {
  return req.user?.organizationSlug || req.organization?.slug || null;
}

function registerAuthRoutes(app, deps = {}) {
  const upload = deps.upload;
  app.get("/api/countries", (_req, res) => {
    const { listCountryProfiles } = require("./country-profile");
    res.json({ countries: listCountryProfiles() });
  });

  app.get("/api/organizations/lookup", (req, res) => {
    try {
      const organization = getOrganization(req.query.slug || "");
      if (!organization) return res.status(404).json({ error: "Organization not found" });
      // Public endpoint: only the fields the login screen needs. Never expose
      // admin emails, billing details, or Stripe identifiers here.
      res.json({
        organization: {
          slug: organization.slug,
          name: organization.name,
          countryCode: organization.countryCode || null,
        },
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/auth/register-organization", async (req, res) => {
    try {
      const { name, slug, adminEmail, adminPassword, adminDisplayName, countryCode } = req.body || {};
      const result = registerOrganizationWithAdmin({
        name,
        slug,
        adminEmail,
        adminPassword,
        adminDisplayName,
        countryCode,
      });

      let flexxforms = { provisioned: false };
      try {
        const {
          provisionOrganization,
          updateOrganizationFlexxForms,
          isProvisioningConfigured,
        } = require("./flexxforms-service");
        if (isProvisioningConfigured()) {
          flexxforms = await provisionOrganization(result.organization.slug, {
            email: adminEmail,
            fullName: adminDisplayName,
            organizationName: result.organization.name,
            sessionUser: { role: "admin", email: adminEmail },
          });
        } else {
          flexxforms = {
            provisioned: false,
            provisionError: "FlexxForms provisioning is not configured on the server",
          };
        }
      } catch (ffErr) {
        console.error("FlexxForms provision failed:", ffErr.message);
        try {
          const { updateOrganizationFlexxForms } = require("./flexxforms-service");
          updateOrganizationFlexxForms(result.organization.slug, {
            provisionError: ffErr.message,
            adminEmail: String(adminEmail || "").trim().toLowerCase() || null,
          });
        } catch (_) {}
        flexxforms = {
          provisioned: false,
          provisionError: ffErr.message,
          message:
            "Cooperative created, but FlexxForms setup failed. Sign in as administrator and use Retry FlexxForms Setup under Manage Forms & Documents.",
        };
      }

      recordSecurityEvent({
        organizationSlug: result.organization?.slug || null,
        eventType: "org.registered",
        severity: "info",
        actorLabel: String(adminEmail || "").trim().toLowerCase() || null,
        ip: clientIp(req),
        detail: `name=${result.organization?.name || name || ""}; country=${countryCode || ""}`,
      });

      let welcomeEmail = { sent: false, skipped: true, reason: "not_attempted" };
      try {
        const { sendOrganizationAdminWelcomeEmail } = require("./organization-welcome-email");
        welcomeEmail = await sendOrganizationAdminWelcomeEmail({
          slug: result.organization.slug,
          organizationName: result.organization.name,
          countryCode: result.organization.countryCode,
          adminEmail,
          adminDisplayName,
        });
      } catch (emailErr) {
        welcomeEmail = {
          sent: false,
          skipped: false,
          reason: "send_failed",
          error: emailErr.message,
        };
      }

      res.json({ success: true, ...result, flexxforms, welcomeEmail });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/auth/login", (req, res) => {
    const { email, username, identifier, password, portal, organizationSlug } = req.body || {};
    const loginId = identifier || username || email;
    try {
      const result = login(
        loginId,
        password,
        portal || PORTALS.MEMBER,
        organizationSlug
      );
      recordSecurityEvent({
        organizationSlug: result.organization?.slug || (organizationSlug ? String(organizationSlug).trim().toLowerCase() : null),
        eventType: result.mfaRequired ? "auth.login_mfa_pending" : "auth.login",
        actorLabel: loginId ? String(loginId).slice(0, 200) : null,
        ip: clientIp(req),
        detail: `portal=${portal || PORTALS.MEMBER}`,
      });
      const { getCooperativeTimezone } = require("./cooperative-time");
      const { getPublicCountryProfile } = require("./country-profile");
      const orgSlug = result.organization?.slug || null;
      const localeInfo = orgSlug
        ? runWithOrg(orgSlug, () => ({
            cooperativeTimezone: getCooperativeTimezone(),
            countryProfile: getPublicCountryProfile(),
          }))
        : {
            cooperativeTimezone: getCooperativeTimezone(),
            countryProfile: getPublicCountryProfile(),
          };
      const { setAuthCookie } = require("./session-cookie");
      setAuthCookie(res, req, result.token);
      res.json({
        success: true,
        ...result,
        ...localeInfo,
      });
    } catch (err) {
      recordSecurityEvent({
        organizationSlug: organizationSlug ? String(organizationSlug).trim().toLowerCase() : null,
        eventType: "auth.login_failed",
        severity: "warning",
        actorLabel: loginId ? String(loginId).slice(0, 200) : null,
        ip: clientIp(req),
        detail: `portal=${portal || PORTALS.MEMBER}; reason=${String(err.message || "").slice(0, 120)}`,
      });
      res.status(401).json({ error: err.message });
    }
  });

  app.post("/api/auth/mfa-verify", (req, res) => {
    try {
      const { ticket, code } = req.body || {};
      const { verifyMfaChallenge } = require("./mfa-service");
      const { organizationSlug, userId } = verifyMfaChallenge(ticket, code);
      const result = createSessionForUser(organizationSlug, userId);
      recordSecurityEvent({
        organizationSlug,
        eventType: "auth.mfa_verified",
        actorUserId: userId,
        ip: clientIp(req),
      });
      const { getCooperativeTimezone } = require("./cooperative-time");
      const { getPublicCountryProfile } = require("./country-profile");
      const localeInfo = runWithOrg(organizationSlug, () => ({
        cooperativeTimezone: getCooperativeTimezone(),
        countryProfile: getPublicCountryProfile(),
      }));
      const { setAuthCookie } = require("./session-cookie");
      setAuthCookie(res, req, result.token);
      res.json({ success: true, ...result, ...localeInfo });
    } catch (err) {
      recordSecurityEvent({
        organizationSlug,
        eventType: "auth.mfa_verify_failed",
        severity: "warning",
        ip: clientIp(req),
        detail: String(err.message || "").slice(0, 120),
      });
      res.status(401).json({ error: err.message });
    }
  });

  app.get("/api/mfa/status", requireAuth, (req, res) => {
    try {
      const { getMfaStatus } = require("./mfa-service");
      res.json(getMfaStatus(req.user));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/mfa/start", requireAuth, (req, res) => {
    try {
      const { startMfaEnrollment } = require("./mfa-service");
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "mfa.enroll_started",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
      });
      res.json({ success: true, ...startMfaEnrollment(req.user) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/mfa/confirm", requireAuth, (req, res) => {
    try {
      const { confirmMfaEnrollment } = require("./mfa-service");
      res.json({ success: true, ...confirmMfaEnrollment(req.user.id, req.body?.code) });
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "mfa.enrolled",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
      });
    } catch (err) {
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "mfa.enroll_failed",
        severity: "warning",
        actorUserId: req.user.id,
        ip: clientIp(req),
        detail: String(err.message || "").slice(0, 120),
      });
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/mfa/disable", requireAuth, (req, res) => {
    try {
      const { verifyUserPassword } = require("./auth-service");
      if (!verifyUserPassword(req.user.id, req.body?.password)) {
        return res.status(400).json({ error: "Current password is incorrect" });
      }
      const { disableMfa } = require("./mfa-service");
      res.json({ success: true, ...disableMfa(req.user.id) });
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "mfa.disabled",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/users/:userId/reset-mfa", requireAuth, requireAdmin, (req, res) => {
    try {
      const targetId = Number(req.params.userId);
      if (!targetId) return res.status(400).json({ error: "Invalid user id" });
      const { adminResetMfa } = require("./mfa-service");
      res.json({ success: true, ...adminResetMfa(targetId) });
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "mfa.admin_reset",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
        detail: `target_user_id=${targetId}`,
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/auth/set-password", (req, res) => {
    try {
      const { setPasswordFromSetupToken } = require("./auth-service");
      const { token, password, organizationSlug } = req.body || {};
      const result = setPasswordFromSetupToken({ token, password, organizationSlug });
      recordSecurityEvent({
        organizationSlug: result.organizationSlug || null,
        eventType: "auth.set_password",
        ip: clientIp(req),
      });
      res.json({ success: true, organizationSlug: result.organizationSlug });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/auth/logout", requireAuth, (req, res) => {
    logout(getToken(req));
    recordSecurityEvent({
      organizationSlug: requestOrgSlug(req),
      eventType: "auth.logout",
      actorUserId: req.user?.id || null,
      actorLabel: req.user?.email || req.user?.username || null,
      ip: clientIp(req),
    });
    const { clearAuthCookie } = require("./session-cookie");
    clearAuthCookie(res, req);
    res.json({ success: true });
  });

  app.get("/api/auth/me", requireAuth, (req, res) => {
    const { getCooperativeTimezone } = require("./cooperative-time");
    const { getPublicCountryProfile } = require("./country-profile");
    const user = { ...(req.user || {}) };
    if (user.role === "member" && user.memberId) {
      try {
        const { memberHasActiveExcoDashboardAccess } = require("./exco-service");
        user.excoDashboard = memberHasActiveExcoDashboardAccess(user.memberId);
      } catch (_) {
        user.excoDashboard = false;
      }
    }
    res.json({
      user,
      cooperativeTimezone: getCooperativeTimezone(),
      countryProfile: getPublicCountryProfile(),
    });
  });

  app.post("/api/auth/change-password", requireAuth, (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      const user = changePassword(req.user.id, currentPassword, newPassword);
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "auth.password_changed",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
      });
      res.json({ success: true, user });
    } catch (err) {
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "auth.password_change_failed",
        severity: "warning",
        actorUserId: req.user?.id || null,
        ip: clientIp(req),
        detail: String(err.message || "").slice(0, 120),
      });
      res.status(400).json({ error: err.message });
    }
  });

  app.get("/api/users", requireAuth, requireAdmin, (req, res) => {
    res.json({ users: listUsers() });
  });

  // Read-only view of the org's security event log (recorded by
  // lib/security-events.js). No UI surface yet; API for audits and future use.
  app.get("/api/security-events", requireAuth, requireAdmin, (req, res) => {
    try {
      const limit = Math.min(Number(req.query?.limit) || 200, 1000);
      res.json({ events: listSecurityEvents({ organizationSlug: requestOrgSlug(req), limit }) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/users", requireAuth, requireAdmin, (req, res) => {
    try {
      const user = createUser(req.body || {});
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "user.created",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
        detail: `target_email=${user?.email || req.body?.email || ""}; role=${user?.role || ""}`,
      });
      res.json({ success: true, user });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/users/provision-members", requireAuth, requireAdmin, (req, res) => {
    try {
      const result = provisionAllMemberAccounts({
        forceReset: Boolean(req.body?.forceReset),
      });
      res.json({
        success: true,
        created: result.created,
        skipped: result.skipped,
        exportPath: result.exportPath,
        exportFileName: path.basename(result.exportPath),
      });
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "user.provision_members",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
        detail: `created=${result.created}; skipped=${result.skipped}`,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/users/reset-member-password", requireAuth, requireAdmin, async (req, res) => {
    try {
      const sendEmailToMember = req.body?.sendEmail !== false;
      const result = await resetMemberPortalPassword({
        memberId: req.body?.memberId,
        memberName: req.body?.memberName,
        sendEmailToMember,
      });
      recordSecurityEvent({
        organizationSlug: requestOrgSlug(req),
        eventType: "user.member_password_reset",
        actorUserId: req.user.id,
        actorLabel: req.user.email || req.user.username || null,
        ip: clientIp(req),
        detail: `member_id=${req.body?.memberId || ""}; emailed=${sendEmailToMember}`,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get("/api/users/member-credentials", requireAuth, requireAdmin, (req, res) => {
    res.json({ accounts: listMemberCredentialsSummary() });
  });

  app.get("/api/users/member-credentials-export", requireAuth, requireAdmin, (req, res) => {
    try {
      const fs = require("fs");
      const { getDataDir } = require("./paths");
      const exportDir = path.join(getDataDir(), "exports");
      if (!fs.existsSync(exportDir)) {
        return res.status(404).json({ error: "No credentials file found. Generate member credentials first." });
      }
      const files = fs
        .readdirSync(exportDir)
        .filter((f) => f.startsWith("member-credentials-") && f.endsWith(".csv"))
        .sort()
        .reverse();
      if (!files.length) {
        return res.status(404).json({ error: "No credentials file found. Generate member credentials first." });
      }
      const filePath = path.join(exportDir, files[0]);
      res.download(filePath, files[0]);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/members/:id/photo", requireAuth, requireMemberSelf("id"), (req, res) => {
    try {
      const memberId = Number(req.params.id);
      const filePath = resolveMemberPhotoFile(memberId);
      if (!filePath) return res.status(404).end();
      res.sendFile(filePath);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put("/api/me/profile", requireAuth, requireActiveMemberAccount, (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER || !user.memberId) {
        return res.status(403).json({ error: "Member account required" });
      }
      const result = updateMemberEmergencyContact(user.memberId, req.body || {});
      const profile = getMemberProfile(user.memberId);
      res.json({ success: true, ...result, profile });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  if (upload) {
    function handleMemberPhotoUpload(req, res, memberId) {
      const slug = requestOrgSlug(req);
      if (!slug) {
        return res.status(400).json({ error: "No organization selected" });
      }
      runWithOrg(slug, () => {
        try {
          const result = saveMemberPhotoUpload(memberId, req.file);
          const profile = getMemberProfile(memberId);
          res.json({ success: true, ...result, profile });
        } catch (err) {
          res.status(400).json({ error: err.message });
        }
      });
    }

    app.post(
      "/api/me/profile/photo",
      requireAuth,
      requireActiveMemberAccount,
      upload.single("photo"),
      (req, res) => {
        const user = req.user;
        if (user.role !== ROLES.MEMBER || !user.memberId) {
          return res.status(403).json({ error: "Member account required" });
        }
        handleMemberPhotoUpload(req, res, user.memberId);
      }
    );

    app.post(
      "/api/members/:id/photo",
      requireAuth,
      requireAdmin,
      upload.single("photo"),
      (req, res) => {
        const memberId = Number(req.params.id);
        if (!memberId) {
          return res.status(400).json({ error: "Invalid member id" });
        }
        handleMemberPhotoUpload(req, res, memberId);
      }
    );
  }

  app.get("/api/me/account", requireAuth, requireActiveMemberAccount, (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER || !user.memberId) {
        return res.status(403).json({ error: "Member account required" });
      }
      const profile = getMemberProfile(user.memberId);
      const depositBalance = getMemberDepositAccountBalance(user.memberId);
      const depositTypes = [
        TRANSACTION_TYPES.DEPOSIT,
        TRANSACTION_TYPES.WITHDRAWAL,
        TRANSACTION_TYPES.DISTRIBUTION,
        TRANSACTION_TYPES.MEMBERSHIP_FEE,
      ];
      const depositTransactions = attachDepositRunningBalances(
        user.memberId,
        getMemberTransactions(user.memberId, 500).filter((tx) => depositTypes.includes(tx.type))
      ).map((tx) => ({
        id: tx.id,
        type: tx.type,
        amount: tx.amount,
        transaction_date: tx.transaction_date,
        description: tx.description,
        balance_after: tx.balance_after,
      }));
      const {
        listMemberDepositStatementMonths,
      } = require("./member-deposit-statement");
      let loanSummary = null;
      if (hasBankLoanLedger()) {
        loanSummary = getMemberLoanLedgerSummary(user.memberId);
      }
      const {
        isShareCapitalEnabled,
        getMemberShareCapitalBalance,
        attachShareCapitalRunningBalances,
        SHARE_CAPITAL_TYPES,
      } = require("./share-capital-service");
      const shareCapitalEnabled = isShareCapitalEnabled();
      const shareCapitalTransactions = shareCapitalEnabled
        ? attachShareCapitalRunningBalances(
            getMemberTransactions(user.memberId, 500).filter((tx) =>
              SHARE_CAPITAL_TYPES.includes(tx.type)
            )
          ).map((tx) => ({
            id: tx.id,
            type: tx.type,
            amount: tx.amount,
            transaction_date: tx.transaction_date,
            description: tx.description,
            balance_after: tx.balance_after,
          }))
        : [];
      res.json({
        user,
        profile,
        depositBalance,
        depositTransactions,
        statementMonths: listMemberDepositStatementMonths(user.memberId),
        loanSummary,
        shareCapitalEnabled,
        shareCapitalBalance: shareCapitalEnabled
          ? getMemberShareCapitalBalance(user.memberId)
          : 0,
        shareCapitalTransactions,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/me/cooperative-status-reports", requireAuth, requireActiveMemberAccount, (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER) {
        return res.status(403).json({ error: "Member account required" });
      }
      const { listCooperativeStatusReports } = require("./monthly-status-report-service");
      const reports = listCooperativeStatusReports({ publishedOnly: true });
      const latest = reports[0] || null;
      res.json({
        reports,
        latestReport: latest,
        performanceOverview: latest?.performanceOverview || null,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/me/cooperative-status-reports/:periodSlug/view", requireAuth, requireActiveMemberAccount, (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER) {
        return res.status(403).json({ error: "Member account required" });
      }
      const { getReportDownloadPath } = require("./monthly-status-report-service");
      const file = getReportDownloadPath(req.params.periodSlug, { requirePublished: true });
      res.type("application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${String(file.fileName).replace(/"/g, "")}"`
      );
      res.sendFile(file.filePath);
    } catch (err) {
      res.status(err.message.includes("not found") || err.message.includes("published") ? 404 : 500).json({
        error: err.message,
      });
    }
  });

  app.get("/api/me/cooperative-status-reports/:periodSlug/file", requireAuth, requireActiveMemberAccount, (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER) {
        return res.status(403).json({ error: "Member account required" });
      }
      const { getReportDownloadPath } = require("./monthly-status-report-service");
      const file = getReportDownloadPath(req.params.periodSlug, { requirePublished: true });
      res.download(file.filePath, file.fileName);
    } catch (err) {
      res.status(err.message.includes("not found") || err.message.includes("published") ? 404 : 500).json({
        error: err.message,
      });
    }
  });

  app.get("/api/me/meetings", requireAuth, requireActiveMemberAccount, (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER) {
        return res.status(403).json({ error: "Member account required" });
      }
      const { listMemberMeetings } = require("./cooperative-meeting-service");
      res.json({ meetings: listMemberMeetings() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/me/operational-expenses-summary", requireAuth, requireActiveMemberAccount, (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER) {
        return res.status(403).json({ error: "Member account required" });
      }
      const { listCooperativeStatusReports, getLatestPublishedReportPerformanceOverview } = require("./monthly-status-report-service");
      const published = listCooperativeStatusReports({ publishedOnly: true });
      if (!published.length) {
        return res.json({ summary: null });
      }
      const { getOperationalExpensesSummary } = require("./expense-report-label-service");
      res.json({
        summary: getOperationalExpensesSummary(),
        performanceOverview: getLatestPublishedReportPerformanceOverview(),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/me/deposit-statement", requireAuth, requireActiveMemberAccount, async (req, res) => {
    try {
      const user = req.user;
      if (user.role !== ROLES.MEMBER || !user.memberId) {
        return res.status(403).json({ error: "Member account required" });
      }
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      if (!year || !month) {
        return res.status(400).json({ error: "Select a statement month to download" });
      }
      const { generateMemberDepositStatementPdf } = require("./member-deposit-statement");
      const result = await generateMemberDepositStatementPdf(user.memberId, { year, month });
      res.download(result.outputPath, result.fileName);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/members/:id/deposit-statement", requireAuth, async (req, res) => {
    try {
      const memberId = Number(req.params.id);
      if (!canAccessMember(req.user, memberId)) {
        return res.status(403).json({ error: "Access denied" });
      }
      // Members may only download their own statements while active.
      // Admins/staff may download historical statements for former members for the books.
      if (req.user.role === ROLES.MEMBER) {
        const { assertActiveDirectoryMember } = require("./membership-status-service");
        assertActiveDirectoryMember(memberId, { action: "Statement downloads" });
      }
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      const { generateMemberDepositStatementPdf } = require("./member-deposit-statement");
      const result = await generateMemberDepositStatementPdf(memberId, {
        year: year || undefined,
        month: month || undefined,
      });
      res.download(result.outputPath, result.fileName);
    } catch (err) {
      const status = /only available to active members/i.test(err.message) ? 403 : 500;
      res.status(status).json({ error: err.message });
    }
  });
}

module.exports = { registerAuthRoutes };
