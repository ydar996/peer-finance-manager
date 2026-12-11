/**
 * Email + portal notices for loan application terms and approval.
 */
const { sendEmail, isEmailConfigured } = require("./email-service");
const { getOrgSlugOrNull } = require("./org-context");
const { getMemberPortalLoginUrl } = require("./portal-urls");
const { formatMoney } = require("./money-format");
const { formatCooperativeDate } = require("./cooperative-date-format");
const { recordDeliveryBatch } = require("./email-audit-service");
const { renderAutomatedEmail } = require("./automated-message-service");
const { postMemberNoticeFromAutomatedEmail } = require("./messaging-service");

function organizationBranding() {
  const slug = getOrgSlugOrNull();
  let name = "Your Cooperative";
  if (slug) {
    try {
      const { getOrganization } = require("./organization-service");
      const org = getOrganization(slug);
      if (org?.name) name = org.name;
    } catch (_) {
      /* tests and missing registry fall back */
    }
  }
  return { slug, name, portalUrl: getMemberPortalLoginUrl(slug) };
}

function formatRatePercent(annualRate) {
  const pct = Math.round(Number(annualRate || 0) * 10000) / 100;
  return String(pct).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

function formatScheduleText(schedule = []) {
  return (schedule || [])
    .map((row) => {
      const due = formatCooperativeDate(row.dueDate) || row.dueDate;
      return `${due}  ${formatMoney(row.totalDue)}  Principal ${formatMoney(
        row.principalDue
      )}  Interest ${formatMoney(row.interestDue)}`;
    })
    .join("\n");
}

function formatScheduleHtml(schedule = []) {
  const { escapeHtml } = require("./markdown-lite");
  const rows = (schedule || [])
    .map((row) => {
      const due = formatCooperativeDate(row.dueDate) || row.dueDate || "";
      return (
        `<tr><td>${escapeHtml(due)}<br>Principal ${escapeHtml(formatMoney(row.principalDue))}  Interest ${escapeHtml(
          formatMoney(row.interestDue)
        )}</td>` + `<td>${escapeHtml(formatMoney(row.totalDue))}</td></tr>`
      );
    })
    .join("");
  return `<table><thead><tr><th>Due Date</th><th>Payment</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function buildPortalApprovedHtml({ memberName, terms }) {
  const { escapeHtml } = require("./markdown-lite");
  const name = escapeHtml(memberName || "Member");
  return [
    `<p>Hello ${name},</p>`,
    `<p>Your Cooperative has approved your loan application.</p>`,
    `<p><strong>Principal:</strong> ${escapeHtml(formatMoney(terms.principal))}<br>`,
    `<strong>Term:</strong> ${escapeHtml(String(terms.termMonths))} Months<br>`,
    `<strong>Monthly Payment:</strong> ${escapeHtml(formatMoney(terms.monthlyPayment))}</p>`,
    `<p>Your loan account opens after the Cooperative sends these funds. That outflow is recorded from the next bank statement. Repayment tracking starts then.</p>`,
  ].join("");
}

function buildPortalTermsHtml({ memberName, terms }) {
  const { escapeHtml } = require("./markdown-lite");
  const name = escapeHtml(memberName || "Member");
  const rate = escapeHtml(formatRatePercent(terms.annualRate));
  return [
    `<p>Hello ${name},</p>`,
    `<p>Your Cooperative has prepared repayment terms for your loan application.</p>`,
    `<p><strong>Principal:</strong> ${escapeHtml(formatMoney(terms.principal))}<br>`,
    `<strong>Annual Interest Rate:</strong> ${rate}%<br>`,
    `<strong>Term:</strong> ${escapeHtml(String(terms.termMonths))} Months<br>`,
    `<strong>Monthly Payment:</strong> ${escapeHtml(formatMoney(terms.monthlyPayment))}</p>`,
    `<p><strong>Repayment Schedule</strong></p>`,
    formatScheduleHtml(terms.schedule),
    `<p>Use Accept Terms or Reject Terms below.</p>`,
  ].join("");
}

function lookupMemberContact(memberId) {
  const { getDb } = require("../db/database");
  const id = Number(memberId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const db = getDb();
  return (
    db
      .prepare(
        `SELECT m.id AS memberId,
                COALESCE(NULLIF(TRIM(mp.display_name), ''), m.name) AS memberName,
                mp.email AS profileEmail,
                u.email AS loginEmail
         FROM members m
         LEFT JOIN member_profiles mp ON mp.member_id = m.id
         LEFT JOIN users u ON u.member_id = m.id AND u.role = 'member'
         WHERE m.id = ?
         LIMIT 1`
      )
      .get(id) || null
  );
}

function usableEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!email.includes("@") || email.endsWith(".local")) return null;
  return email;
}

async function sendLoanApplicationNotice({
  triggerType,
  memberId,
  message,
  dedupeKey,
  portalHtml = null,
}) {
  const contact = lookupMemberContact(memberId) || {};
  const email = usableEmail(contact.profileEmail) || usableEmail(contact.loginEmail);
  const portal = postMemberNoticeFromAutomatedEmail({
    memberId,
    message: {
      subject: message.subject,
      html: portalHtml || message.html,
      text: message.text,
    },
  });
  const { memberEmailNotificationsEnabled } = require("./member-email-gate");
  const memberEmailOn = memberEmailNotificationsEnabled();
  const record = (status, errorMessage) => {
    try {
      recordDeliveryBatch({
        triggerType,
        dedupeKey,
        subject: message.subject,
        deliveries: [
          {
            memberId,
            memberName: contact.memberName || "Member",
            email: email || "none",
            subject: message.subject,
            bodyText: message.text,
            bodyHtml: message.html,
            status,
            errorMessage,
          },
        ],
      });
    } catch (_) {
      /* audit is best-effort */
    }
  };

  if (email && memberEmailOn && isEmailConfigured()) {
    // Fire-and-forget: the portal notice is already posted, so respond now and
    // let SMTP/relay delivery (plus the audit write) finish in the background.
    sendEmail({
      to: email,
      subject: message.subject,
      text: message.text,
      html: message.html,
    })
      .then((result) => {
        if (result?.sent) record("sent", null);
        else if (portal?.created) record("sent", result?.reason || "portal_only");
        else record("skipped", result?.reason || "not_sent");
      })
      .catch((err) => record(portal?.created ? "sent" : "failed", err.message));
    return { portalPosted: Boolean(portal?.created), emailStatus: "queued" };
  }

  const status = portal?.created ? "sent" : "skipped";
  const errorMessage = portal?.created
    ? email
      ? `portal_only:${!memberEmailOn ? "member_email_disabled" : "not_configured"}`
      : "portal_only"
    : !email
      ? "no_email"
      : !memberEmailOn
        ? "member_email_disabled"
        : "not_configured";
  record(status, errorMessage);
  return { portalPosted: Boolean(portal?.created), emailStatus: status };
}

async function notifyLoanTermsOffered({ memberId, terms, applicationId }) {
  const contact = lookupMemberContact(memberId);
  const branding = organizationBranding();
  const firstDue = terms?.schedule?.[0]?.dueDate || terms?.startDate;
  const message = renderAutomatedEmail("loan_terms_offered", {
    memberName: contact?.memberName || "Member",
    orgName: branding.name,
    portalUrl: branding.portalUrl,
    principal: formatMoney(terms.principal),
    annualRatePercent: formatRatePercent(terms.annualRate),
    termMonths: String(terms.termMonths),
    monthlyPayment: formatMoney(terms.monthlyPayment),
    startDate: formatCooperativeDate(firstDue) || firstDue || "",
    scheduleText: formatScheduleText(terms.schedule),
  });
  return sendLoanApplicationNotice({
    triggerType: "loan_terms_offered",
    memberId,
    message,
    portalHtml: buildPortalTermsHtml({
      memberName: contact?.memberName || "Member",
      terms,
    }),
    dedupeKey: `loan-terms:${applicationId}:${terms.offeredAt || Date.now()}`,
  });
}

async function notifyLoanDocumentSigner({
  memberId,
  signerName,
  borrowerName,
  documentName,
  signingUrl,
  dedupeKey,
}) {
  const contact = lookupMemberContact(memberId);
  const branding = organizationBranding();
  const name = signerName || contact?.memberName || "Member";
  const { escapeHtml } = require("./markdown-lite");
  const portalHtml = [
    `<p>${escapeHtml(name)},</p>`,
    `<p>A <strong>${escapeHtml(documentName)}</strong> for ${escapeHtml(
      borrowerName || "the borrower"
    )}'s loan needs your signature.</p>`,
    `<p><a href="${escapeHtml(signingUrl)}">Open Your Signing Link</a> (secure, no FlexxForms account needed)</p>`,
  ].join("");
  const message = renderAutomatedEmail("loan_signature_request", {
    memberName: name,
    orgName: branding.name,
    documentName,
    borrowerName: borrowerName || "the borrower",
    signingUrl,
    portalUrl: branding.portalUrl,
  });
  return sendLoanApplicationNotice({
    triggerType: "loan_signature_request",
    memberId,
    message,
    portalHtml,
    dedupeKey,
  });
}

async function notifyExecutedDocumentSigner({
  memberId,
  signerName,
  borrowerName,
  documentName,
  downloadUrl,
  dedupeKey,
}) {
  const contact = lookupMemberContact(memberId);
  const branding = organizationBranding();
  const name = signerName || contact?.memberName || "Member";
  const { escapeHtml } = require("./markdown-lite");
  const portalHtml = [
    `<p>${escapeHtml(name)},</p>`,
    `<p>All parties have signed the <strong>${escapeHtml(documentName)}</strong> for ${escapeHtml(
      borrowerName || "the borrower"
    )}'s loan.</p>`,
    downloadUrl
      ? `<p><a href="${escapeHtml(downloadUrl)}">Download Your Executed Copy (PDF)</a></p>`
      : "",
    `<p>Keep it for your records.</p>`,
  ]
    .filter(Boolean)
    .join("");
  const message = renderAutomatedEmail("loan_document_executed", {
    memberName: name,
    orgName: branding.name,
    documentName,
    borrowerName: borrowerName || "the borrower",
    downloadUrl: downloadUrl || branding.portalUrl,
    portalUrl: branding.portalUrl,
  });
  return sendLoanApplicationNotice({
    triggerType: "loan_document_executed",
    memberId,
    message,
    portalHtml,
    dedupeKey,
  });
}

function buildPortalDisbursedHtml({ memberName, terms, disbursementDate, firstDueDate }) {
  const { escapeHtml } = require("./markdown-lite");
  const name = escapeHtml(memberName || "Member");
  return [
    `<p>Hello ${name},</p>`,
    `<p>Your Cooperative disbursed your loan on <strong>${escapeHtml(
      formatCooperativeDate(disbursementDate) || disbursementDate || ""
    )}</strong>.</p>`,
    `<p><strong>Principal:</strong> ${escapeHtml(formatMoney(terms.principal))}<br>`,
    `<strong>Term:</strong> ${escapeHtml(String(terms.termMonths))} Months<br>`,
    `<strong>Monthly Payment:</strong> ${escapeHtml(formatMoney(terms.monthlyPayment))}<br>`,
    `<strong>First Repayment Due:</strong> ${escapeHtml(
      formatCooperativeDate(firstDueDate) || firstDueDate || ""
    )}</p>`,
    `<p>Your first repayment is due 30 days after the disbursement date. Later payments are due on that same calendar day each month. Download the repayment plan from My Account.</p>`,
  ].join("");
}

async function notifyLoanDisbursed({
  memberId,
  terms,
  applicationId,
  loanId,
  disbursementDate,
  transactionId,
} = {}) {
  const contact = lookupMemberContact(memberId);
  const branding = organizationBranding();
  const firstDue = terms?.firstDueDate || terms?.schedule?.[0]?.dueDate || "";
  const message = renderAutomatedEmail("loan_disbursed", {
    memberName: contact?.memberName || "Member",
    orgName: branding.name,
    portalUrl: branding.portalUrl,
    disbursementDate: formatCooperativeDate(disbursementDate) || disbursementDate || "",
    principal: formatMoney(terms.principal),
    termMonths: String(terms.termMonths),
    monthlyPayment: formatMoney(terms.monthlyPayment),
    firstDueDate: formatCooperativeDate(firstDue) || firstDue || "",
  });
  return sendLoanApplicationNotice({
    triggerType: "loan_disbursed",
    memberId,
    message,
    portalHtml: buildPortalDisbursedHtml({
      memberName: contact?.memberName || "Member",
      terms,
      disbursementDate,
      firstDueDate: firstDue,
    }),
    dedupeKey: `loan-disbursed:${applicationId}:${transactionId || loanId || disbursementDate}`,
  });
}

async function notifyImportedLoanDisbursements(insertedRows = []) {
  const { getDb } = require("../db/database");
  const db = getDb();
  let sent = 0;
  let failed = 0;
  for (const row of insertedRows || []) {
    if (String(row.type || "") !== "loan_disbursement" || !row.transactionId) continue;
    let app = null;
    try {
      app = db
        .prepare(
          `SELECT id, member_id AS memberId, loan_id AS loanId, terms_json AS termsJson
           FROM flexxforms_applications
           WHERE kind = 'loan' AND disbursement_tx_id = ?
           LIMIT 1`
        )
        .get(Number(row.transactionId));
    } catch (_) {
      app = null;
    }
    if (!app) continue;
    let terms = null;
    try {
      terms = typeof app.termsJson === "string" ? JSON.parse(app.termsJson) : app.termsJson;
    } catch (_) {
      terms = null;
    }
    if (!terms) continue;
    try {
      await notifyLoanDisbursed({
        memberId: app.memberId,
        terms,
        applicationId: app.id,
        loanId: app.loanId,
        disbursementDate: row.date,
        transactionId: row.transactionId,
      });
      sent += 1;
    } catch (_) {
      failed += 1;
    }
  }
  return { sent, failed };
}

async function backfillMissingLoanDisbursementNotices() {
  const { listLoanApplications } = require("./flexxforms-loan-service");
  const { getDb } = require("../db/database");
  const { ensureEmailAuditTables } = require("./email-audit-service");
  const db = getDb();
  ensureEmailAuditTables(db);
  const apps = listLoanApplications().filter(
    (row) => row.status === "approved" && row.memberId && row.terms && row.disbursementTxId
  );
  let sent = 0;
  for (const app of apps) {
    const dedupeKey = `loan-disbursed:${app.id}:${app.disbursementTxId}`;
    const exists = db
      .prepare(`SELECT 1 AS ok FROM member_report_email_log WHERE dedupe_key = ?`)
      .get(dedupeKey);
    if (exists) continue;
    try {
      await notifyLoanDisbursed({
        memberId: app.memberId,
        terms: app.terms,
        applicationId: app.id,
        loanId: app.loanId,
        disbursementDate: app.terms.disbursedAt || app.terms.startDate,
        transactionId: app.disbursementTxId,
      });
      sent += 1;
    } catch (_) {
      /* best-effort */
    }
  }
  return { sent, considered: apps.length };
}

async function notifyLoanApplicationApproved({ memberId, terms, applicationId, loanId }) {
  const contact = lookupMemberContact(memberId);
  const branding = organizationBranding();
  const message = renderAutomatedEmail("loan_application_approved", {
    memberName: contact?.memberName || "Member",
    orgName: branding.name,
    portalUrl: branding.portalUrl,
    principal: formatMoney(terms.principal),
    termMonths: String(terms.termMonths),
    monthlyPayment: formatMoney(terms.monthlyPayment),
  });
  return sendLoanApplicationNotice({
    triggerType: "loan_application_approved",
    memberId,
    message,
    portalHtml: buildPortalApprovedHtml({
      memberName: contact?.memberName || "Member",
      terms,
    }),
    dedupeKey: `loan-approved:${applicationId}:${loanId}`,
  });
}

async function backfillMissingLoanApprovalNotices() {
  const { listLoanApplications } = require("./flexxforms-loan-service");
  const { getDb } = require("../db/database");
  const { ensureEmailAuditTables } = require("./email-audit-service");
  const db = getDb();
  ensureEmailAuditTables(db);
  const apps = listLoanApplications().filter(
    (row) => row.status === "approved" && row.memberId && row.terms && row.loanId
  );
  let sent = 0;
  for (const app of apps) {
    const dedupeKey = `loan-approved:${app.id}:${app.loanId}`;
    const exists = db
      .prepare(`SELECT 1 AS ok FROM member_report_email_log WHERE dedupe_key = ?`)
      .get(dedupeKey);
    if (exists) continue;
    try {
      await notifyLoanApplicationApproved({
        memberId: app.memberId,
        terms: app.terms,
        applicationId: app.id,
        loanId: app.loanId,
      });
      sent += 1;
    } catch (_) {
      /* best-effort for already-approved applications */
    }
  }
  return { sent, considered: apps.length };
}

module.exports = {
  formatScheduleText,
  formatScheduleHtml,
  buildPortalTermsHtml,
  buildPortalApprovedHtml,
  buildPortalDisbursedHtml,
  notifyLoanTermsOffered,
  notifyLoanDocumentSigner,
  notifyExecutedDocumentSigner,
  notifyLoanApplicationApproved,
  notifyLoanDisbursed,
  notifyImportedLoanDisbursements,
  backfillMissingLoanApprovalNotices,
  backfillMissingLoanDisbursementNotices,
};
