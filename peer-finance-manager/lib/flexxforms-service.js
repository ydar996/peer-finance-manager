/**
 * FlexxForms Plan B: each Cooperative owns its own FlexxForms workspace.
 * Credentials live on the registry organizations row (server-side only for secrets).
 */
const crypto = require("crypto");
const {
  getRegistryDb,
  getOrganization,
  normalizeSlug,
  listOrganizations,
  updateOrganizationAdminEmail,
  ASSURANCE_SLUG,
} = require("./organization-service");
const { getDb, DATA_DIR } = require("../db/database");
const { runWithOrg } = require("./org-context");

const FLEXXFORMS_LOGIN_URL = "https://flexxforms.netlify.app/login";
const FLEXXFORMS_EMBED_BASE = "https://flexxforms.netlify.app/embed";
const FLEXXFORMS_PUBLIC_FORM_BASE = "https://flexxforms.netlify.app/p";
const ASSURANCE_FLEXXFORMS_ADMIN_EMAIL = "assuranceflex@eworkchop.com";

/** Public respondent URL: /p/{formId} (embed.js uses data-form-path="p"). */
function buildFlexxFormsEmbedUrl(formId) {
  if (!formId) return null;
  return `${FLEXXFORMS_PUBLIC_FORM_BASE}/${encodeURIComponent(formId)}`;
}

function getApiBase() {
  return String(process.env.FLEXXFORMS_API_BASE || "https://flexxforms.netlify.app/api").replace(
    /\/$/,
    ""
  );
}

function getProvisioningSecret() {
  return String(process.env.FLEXXFORMS_PROVISIONING_SECRET || "").trim();
}

function isProvisioningConfigured() {
  const secret = getProvisioningSecret();
  return Boolean(secret && secret.length >= 32);
}

function resolveFlexxFormsAdminEmail(organization, sessionUser) {
  const slug = normalizeSlug(organization?.slug || organization?.organizationSlug);
  if (slug === ASSURANCE_SLUG) {
    return ASSURANCE_FLEXXFORMS_ADMIN_EMAIL;
  }
  const fromOrg = organization?.admin_email || organization?.adminEmail || "";
  if (fromOrg && String(fromOrg).includes("@")) {
    return String(fromOrg).trim().toLowerCase();
  }
  if (sessionUser?.role === "admin" && sessionUser?.email?.includes("@")) {
    return String(sessionUser.email).trim().toLowerCase();
  }
  return null;
}

function ensureFlexxFormsSchema(db) {
  const columns = db.prepare(`PRAGMA table_info(organizations)`).all();
  const names = new Set(columns.map((c) => c.name));
  const add = (sql) => {
    const col = sql.match(/ADD COLUMN (\w+)/i)?.[1];
    if (!col || names.has(col)) return;
    try {
      db.exec(`ALTER TABLE organizations ${sql}`);
      names.add(col);
    } catch (_) {
      /* column may exist */
    }
  };
  add(`ADD COLUMN flexxforms_tenant_id TEXT`);
  add(`ADD COLUMN flexxforms_api_key TEXT`);
  add(`ADD COLUMN flexxforms_webhook_secret TEXT`);
  add(`ADD COLUMN flexxforms_admin_email TEXT`);
  add(`ADD COLUMN membership_form_id TEXT`);
  add(`ADD COLUMN loan_form_id TEXT`);
  add(`ADD COLUMN guarantor_master_doc_id TEXT`);
  add(`ADD COLUMN borrower_master_doc_id TEXT`);
  add(`ADD COLUMN flexxforms_temp_password TEXT`);
  add(`ADD COLUMN flexxforms_provision_error TEXT`);
  add(`ADD COLUMN flexxforms_provisioned_at TEXT`);
  add(`ADD COLUMN loan_docs_auto_issue INTEGER NOT NULL DEFAULT 0`);
  add(`ADD COLUMN doc_venue_county TEXT`);
  add(`ADD COLUMN doc_venue_state TEXT`);
  add(`ADD COLUMN doc_lender_address1 TEXT`);
  add(`ADD COLUMN doc_lender_address2 TEXT`);
  add(`ADD COLUMN doc_lender_city TEXT`);
  add(`ADD COLUMN doc_lender_state TEXT`);
  add(`ADD COLUMN doc_lender_zip TEXT`);
  add(`ADD COLUMN doc_lender_phone TEXT`);
  add(`ADD COLUMN doc_signatory_member_ids TEXT`);
}

function ensureLoanDocumentSchema(db) {
  const cols = db.prepare(`PRAGMA table_info(loans)`).all().map((c) => c.name);
  const add = (name, sql) => {
    if (cols.includes(name)) return;
    try {
      db.exec(`ALTER TABLE loans ${sql}`);
      cols.push(name);
    } catch (_) {}
  };
  add("guarantor_document_id", "ADD COLUMN guarantor_document_id TEXT");
  add("guarantor_sign_url", "ADD COLUMN guarantor_sign_url TEXT");
  add("guarantor_embed_url", "ADD COLUMN guarantor_embed_url TEXT");
  add("guarantor_doc_status", "ADD COLUMN guarantor_doc_status TEXT");
  add("borrower_document_id", "ADD COLUMN borrower_document_id TEXT");
  add("borrower_sign_url", "ADD COLUMN borrower_sign_url TEXT");
  add("borrower_embed_url", "ADD COLUMN borrower_embed_url TEXT");
  add("borrower_doc_status", "ADD COLUMN borrower_doc_status TEXT");

  db.exec(`
    CREATE TABLE IF NOT EXISTS flexxforms_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      flexxforms_submission_id TEXT,
      form_id TEXT,
      payload_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      member_id INTEGER,
      loan_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ff_apps_kind ON flexxforms_applications(kind, status);

    CREATE TABLE IF NOT EXISTS loan_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL,
      application_id INTEGER,
      kind TEXT NOT NULL,
      guarantor_member_id INTEGER,
      guarantor_name TEXT,
      flexxforms_document_id TEXT,
      sign_url TEXT,
      embed_url TEXT,
      signers_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      UNIQUE(loan_id, kind, guarantor_member_id)
    );
    CREATE INDEX IF NOT EXISTS idx_loan_docs_loan ON loan_documents(loan_id);
    CREATE INDEX IF NOT EXISTS idx_loan_docs_doc ON loan_documents(flexxforms_document_id);
  `);

  const docCols = db.prepare(`PRAGMA table_info(loan_documents)`).all().map((c) => c.name);
  const addDoc = (name, sql) => {
    if (docCols.includes(name)) return;
    try {
      db.exec(`ALTER TABLE loan_documents ${sql}`);
      docCols.push(name);
    } catch (_) {}
  };
  addDoc("signed_pdf_path", "ADD COLUMN signed_pdf_path TEXT");
  addDoc("signed_pdf_fetched_at", "ADD COLUMN signed_pdf_fetched_at TEXT");
}

function mapFlexxFormsRow(row) {
  if (!row) return null;
  return {
    tenantId: row.flexxforms_tenant_id || null,
    apiKey: row.flexxforms_api_key || null,
    webhookSecret: row.flexxforms_webhook_secret || null,
    adminEmail: row.flexxforms_admin_email || null,
    membershipFormId: row.membership_form_id || null,
    loanFormId: row.loan_form_id || null,
    guarantorMasterDocId: row.guarantor_master_doc_id || null,
    borrowerMasterDocId: row.borrower_master_doc_id || null,
    tempPassword: row.flexxforms_temp_password || null,
    provisionError: row.flexxforms_provision_error || null,
    provisionedAt: row.flexxforms_provisioned_at || null,
    autoIssueLoanDocs: Number(row.loan_docs_auto_issue) === 1,
    docVenueCounty: row.doc_venue_county || null,
    docVenueState: row.doc_venue_state || null,
    docLenderAddress1: row.doc_lender_address1 || null,
    docLenderAddress2: row.doc_lender_address2 || null,
    docLenderCity: row.doc_lender_city || null,
    docLenderState: row.doc_lender_state || null,
    docLenderZip: row.doc_lender_zip || null,
    docLenderPhone: row.doc_lender_phone || null,
    docSignatoryMemberIds: (() => {
      try {
        const arr = JSON.parse(row.doc_signatory_member_ids || "[]");
        return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
      } catch (_) {
        return [];
      }
    })(),
  };
}

function getOrganizationFlexxForms(slug) {
  const db = getRegistryDb();
  ensureFlexxFormsSchema(db);
  const normalized = normalizeSlug(slug);
  const row = db
    .prepare(
      `SELECT flexxforms_tenant_id, flexxforms_api_key, flexxforms_webhook_secret,
              flexxforms_admin_email, membership_form_id, loan_form_id,
              guarantor_master_doc_id, borrower_master_doc_id, flexxforms_temp_password,
              flexxforms_provision_error, flexxforms_provisioned_at, loan_docs_auto_issue,
              doc_venue_county, doc_venue_state,
              doc_lender_address1, doc_lender_address2, doc_lender_city,
              doc_lender_state, doc_lender_zip, doc_lender_phone,
              doc_signatory_member_ids
       FROM organizations WHERE slug = ?`
    )
    .get(normalized);
  return mapFlexxFormsRow(row);
}

function updateOrganizationFlexxForms(slug, fields) {
  const db = getRegistryDb();
  ensureFlexxFormsSchema(db);
  const normalized = normalizeSlug(slug);
  if (!getOrganization(normalized)) throw new Error("Organization not found");

  const allowed = {
    tenantId: "flexxforms_tenant_id",
    apiKey: "flexxforms_api_key",
    webhookSecret: "flexxforms_webhook_secret",
    adminEmail: "flexxforms_admin_email",
    membershipFormId: "membership_form_id",
    loanFormId: "loan_form_id",
    guarantorMasterDocId: "guarantor_master_doc_id",
    borrowerMasterDocId: "borrower_master_doc_id",
    tempPassword: "flexxforms_temp_password",
    provisionError: "flexxforms_provision_error",
    provisionedAt: "flexxforms_provisioned_at",
    autoIssueLoanDocs: "loan_docs_auto_issue",
    docVenueCounty: "doc_venue_county",
    docVenueState: "doc_venue_state",
    docLenderAddress1: "doc_lender_address1",
    docLenderAddress2: "doc_lender_address2",
    docLenderCity: "doc_lender_city",
    docLenderState: "doc_lender_state",
    docLenderZip: "doc_lender_zip",
    docLenderPhone: "doc_lender_phone",
    docSignatoryMemberIds: "doc_signatory_member_ids",
  };

  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(allowed)) {
    if (fields[key] !== undefined) {
      sets.push(`${column} = ?`);
      values.push(
        column === "loan_docs_auto_issue"
          ? (fields[key] ? 1 : 0)
          : column === "doc_signatory_member_ids"
            ? JSON.stringify(Array.isArray(fields[key]) ? fields[key] : [])
            : fields[key]
      );
    }
  }
  if (!sets.length) return getOrganizationFlexxForms(normalized);
  values.push(normalized);
  db.prepare(`UPDATE organizations SET ${sets.join(", ")} WHERE slug = ?`).run(...values);
  return getOrganizationFlexxForms(normalized);
}

function findOrganizationByWebhookSecret(secret) {
  if (!secret) return null;
  const db = getRegistryDb();
  ensureFlexxFormsSchema(db);
  const row = db
    .prepare(
      `SELECT slug FROM organizations WHERE flexxforms_webhook_secret = ? LIMIT 1`
    )
    .get(String(secret));
  return row ? getOrganization(row.slug) : null;
}

function findOrganizationByFlexxFormsTenantId(tenantId) {
  if (!tenantId) return null;
  const db = getRegistryDb();
  ensureFlexxFormsSchema(db);
  const row = db
    .prepare(`SELECT slug FROM organizations WHERE flexxforms_tenant_id = ? LIMIT 1`)
    .get(String(tenantId));
  return row ? getOrganization(row.slug) : null;
}

/** Safe for admin UI: never includes apiKey or webhookSecret. */
function getFlexxFormsAdminView(slug, { consumeTempPassword = false, sessionUser = null } = {}) {
  const org = getOrganization(slug);
  if (!org) return null;
  const ff = getOrganizationFlexxForms(slug) || {};
  let tempPassword = ff.tempPassword || null;
  if (consumeTempPassword && tempPassword) {
    updateOrganizationFlexxForms(slug, { tempPassword: null });
  }
  const resolvedAdminEmail = resolveFlexxFormsAdminEmail(org, sessionUser);
  return {
    organizationSlug: org.slug,
    organizationName: org.name,
    provisioned: Boolean(ff.tenantId && ff.apiKey),
    // Boolean only: the secret value itself never leaves the server.
    webhookSecured: Boolean(ff.webhookSecret),
    adminEmail: resolvedAdminEmail || ff.adminEmail || org.adminEmail || null,
    tempPassword,
    provisionError: ff.provisionError || null,
    provisionedAt: ff.provisionedAt || null,
    membershipFormId: ff.membershipFormId || null,
    loanFormId: ff.loanFormId || null,
    guarantorMasterDocId: ff.guarantorMasterDocId || null,
    borrowerMasterDocId: ff.borrowerMasterDocId || null,
    autoIssueLoanDocs: ff.autoIssueLoanDocs === true,
    docVenueCounty: ff.docVenueCounty || null,
    docVenueState: ff.docVenueState || null,
    docLenderAddress1: ff.docLenderAddress1 || null,
    docLenderAddress2: ff.docLenderAddress2 || null,
    docLenderCity: ff.docLenderCity || null,
    docLenderState: ff.docLenderState || null,
    docLenderZip: ff.docLenderZip || null,
    docLenderPhone: ff.docLenderPhone || null,
    docSignatoryMemberIds: Array.isArray(ff.docSignatoryMemberIds) ? ff.docSignatoryMemberIds : [],
    loginUrl: FLEXXFORMS_LOGIN_URL,
    embedBaseUrl: FLEXXFORMS_EMBED_BASE,
    membershipEmbedUrl: buildFlexxFormsEmbedUrl(ff.membershipFormId),
    loanEmbedUrl: buildFlexxFormsEmbedUrl(ff.loanFormId),
    publicApplyUrl: ff.membershipFormId
      ? `/c/${encodeURIComponent(org.slug)}/apply`
      : null,
    provisioningConfigured: isProvisioningConfigured(),
  };
}

/** Public embed config (no secrets). */
function getFlexxFormsPublicConfig(slug) {
  const view = getFlexxFormsAdminView(slug, { consumeTempPassword: false });
  if (!view) return null;
  return {
    organizationSlug: view.organizationSlug,
    organizationName: view.organizationName,
    membershipFormId: view.membershipFormId,
    loanFormId: view.loanFormId,
    membershipEmbedUrl: view.membershipEmbedUrl,
    loanEmbedUrl: view.loanEmbedUrl,
    embedBaseUrl: view.embedBaseUrl,
    publicApplyUrl: view.publicApplyUrl,
  };
}

async function flexxformsFetch(path, { method = "GET", apiKey, body, provisioning = false } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (provisioning) {
    const secret = getProvisioningSecret();
    if (!secret) throw new Error("FlexxForms provisioning is not configured on the server");
    headers.Authorization = `Bearer ${secret}`;
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const res = await fetch(`${getApiBase()}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {
    data = { raw: text };
  }
  if (!res.ok) {
    const message =
      data?.error || data?.message || data?.raw || `FlexxForms request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function applyEnsureResponse(slug, data, adminEmailOverride) {
  const current = getOrganizationFlexxForms(slug) || {};
  const ready = data?.readyToUse || data?.ready_to_use || {};
  const resolvedAdminEmail =
    adminEmailOverride ||
    data.email ||
    data.adminEmail ||
    data.admin_email ||
    null;
  const fields = {
    tenantId: data.tenantId || data.tenant_id || null,
    apiKey: data.apiKey || data.api_key || null,
    webhookSecret: data.webhookSecret || data.webhook_secret || null,
    adminEmail: resolvedAdminEmail
      ? String(resolvedAdminEmail).trim().toLowerCase()
      : current.adminEmail || null,
    provisionError: null,
    provisionedAt: new Date().toISOString(),
  };

  const readyMembership =
    ready.membershipFormId || ready.membership_form_id || data.membershipFormId || null;
  const readyLoan = ready.loanFormId || ready.loan_form_id || data.loanFormId || null;
  const readyGuarantor =
    ready.guarantorMasterDocId ||
    ready.guarantor_master_doc_id ||
    data.guarantorMasterDocId ||
    null;
  const readyBorrower =
    ready.borrowerMasterDocId ||
    ready.borrower_master_doc_id ||
    data.borrowerMasterDocId ||
    null;

  if (readyMembership && !current.membershipFormId) fields.membershipFormId = readyMembership;
  if (readyLoan && !current.loanFormId) fields.loanFormId = readyLoan;
  if (readyGuarantor && !current.guarantorMasterDocId) {
    fields.guarantorMasterDocId = readyGuarantor;
  }
  if (readyBorrower && !current.borrowerMasterDocId) {
    fields.borrowerMasterDocId = readyBorrower;
  }

  const tempPassword = data.temporaryPassword || data.temporary_password || null;
  if (tempPassword) fields.tempPassword = tempPassword;

  if (fields.adminEmail) {
    updateOrganizationAdminEmail(slug, fields.adminEmail, { onlyIfEmpty: true });
  }

  return updateOrganizationFlexxForms(slug, fields);
}

async function provisionFlexxFormsForOrganization(org, adminEmail, { fullName, organizationName } = {}) {
  const secret = getProvisioningSecret();
  if (!secret || secret.length < 32) {
    throw new Error("FlexxForms provisioning not configured");
  }
  const email = String(adminEmail || "")
    .trim()
    .toLowerCase();
  if (!email || !email.includes("@")) {
    throw new Error("Administrator email is required for FlexxForms setup");
  }

  const data = await flexxformsFetch("/platform/workspaces/ensure", {
    method: "POST",
    provisioning: true,
    body: {
      email,
      organizationName: organizationName || org.name,
      fullName: fullName || undefined,
      hostApp: "peer-finance-manager",
      externalId: String(org.id || org.slug),
      plan: "pro",
    },
  });

  applyEnsureResponse(org.slug, data, email);
  const view = getFlexxFormsAdminView(org.slug, { consumeTempPassword: false });
  // Fresh one-time sign-in link issued on every ensure call; surfaced in the
  // retry response only (never persisted), for admins who never saw the
  // initial temporary password.
  if (data?.magicLinkUrl) view.magicLinkUrl = data.magicLinkUrl;
  return view;
}

async function provisionOrganization(slug, { email, fullName, organizationName, sessionUser } = {}) {
  const org = getOrganization(slug);
  if (!org) throw new Error("Organization not found");
  const adminEmail =
    resolveFlexxFormsAdminEmail(org, sessionUser) ||
    (email ? String(email).trim().toLowerCase() : null);
  if (!adminEmail) {
    throw new Error("Administrator email is required for FlexxForms setup");
  }

  updateOrganizationAdminEmail(org.slug, adminEmail);
  return provisionFlexxFormsForOrganization(org, adminEmail, { fullName, organizationName });
}

async function retryProvision(slug, sessionUser) {
  const org = getOrganization(slug);
  if (!org) throw new Error("Organization not found");
  const email = resolveFlexxFormsAdminEmail(org, sessionUser);
  if (!email) {
    throw new Error("No FlexxForms admin email on file. Re-register or contact support.");
  }
  updateOrganizationAdminEmail(org.slug, email);
  try {
    return await provisionFlexxFormsForOrganization(org, email);
  } catch (err) {
    updateOrganizationFlexxForms(slug, { provisionError: err.message });
    throw err;
  }
}

async function listIntegrationForms(slug) {
  const ff = getOrganizationFlexxForms(slug);
  if (!ff?.apiKey) {
    throw new Error(
      "FlexxForms workspace is not connected yet. Click Retry FlexxForms Setup and wait for the Ready badge before loading forms."
    );
  }
  const data = await flexxformsFetch("/integrations/forms", { apiKey: ff.apiKey });
  return data?.forms || data?.items || data || [];
}

async function listIntegrationDocumentTemplates(slug) {
  const ff = getOrganizationFlexxForms(slug);
  if (!ff?.apiKey) {
    throw new Error(
      "FlexxForms workspace is not connected yet. Click Retry FlexxForms Setup and wait for the Ready badge before loading forms."
    );
  }
  const data = await flexxformsFetch("/integrations/documents/templates", { apiKey: ff.apiKey });
  return data?.templates || data?.items || [];
}

function parseFlexxFormsDocumentResponse(data) {
  const documentId = data?.documentId || data?.id || data?.document_id || null;
  const signingUrl = data?.signingUrl || data?.signing_url || data?.signUrl || data?.sign_url || null;
  const sessions = data?.signingSessions || data?.signing_sessions || [];
  const sessionUrl =
    sessions.map((s) => s?.signingUrl || s?.signing_url).find(Boolean) || null;
  const signUrl = signingUrl || sessionUrl;
  const embedUrl = data?.embedUrl || data?.embed_url || signUrl || null;
  const signers = Array.isArray(data?.signers)
    ? data.signers.map((s) => ({
        id: s?.id || null,
        label: s?.label || s?.role || s?.name || null,
        name: s?.name || null,
        email: s?.email || null,
        memberId: s?.memberId != null ? Number(s.memberId) : null,
        signingUrl: s?.signingUrl || s?.signing_url || null,
      }))
    : [];
  return { documentId, signUrl, embedUrl, signers, signingStatus: data?.signingStatus || null };
}

function memberSignerInfo(memberId) {
  const id = Number(memberId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT m.id AS memberId,
              COALESCE(NULLIF(TRIM(mp.display_name), ''), m.name) AS name,
              COALESCE(NULLIF(TRIM(mp.email), ''), NULLIF(TRIM(u.email), '')) AS email
       FROM members m
       LEFT JOIN member_profiles mp ON mp.member_id = m.id
       LEFT JOIN users u ON u.member_id = m.id AND u.active = 1
       WHERE m.id = ?`
    )
    .get(id);
  if (!row) return null;
  return { memberId: row.memberId, name: row.name || "Member", email: row.email || "" };
}

function excoSignerInfo(slug, sessionUser) {
  const org = getOrganization(slug);
  const email =
    resolveFlexxFormsAdminEmail(org, sessionUser) ||
    sessionUser?.email ||
    org?.adminEmail ||
    org?.admin_email ||
    "";
  const name =
    sessionUser?.displayName ||
    sessionUser?.display_name ||
    sessionUser?.username ||
    org?.name ||
    "Cooperative Representative";
  return { label: "Cooperative Representative", name, email: String(email || "").trim() };
}

function listLoanDocumentRows(loanId) {
  const db = getDb();
  ensureLoanDocumentSchema(db);
  try {
    return db
      .prepare(
        `SELECT id, loan_id, application_id, kind, guarantor_member_id, guarantor_name,
                flexxforms_document_id, sign_url, embed_url, signers_json, status,
                created_at, completed_at
         FROM loan_documents WHERE loan_id = ? ORDER BY id ASC`
      )
      .all(Number(loanId))
      .map((row) => ({
        id: row.id,
        loanId: row.loan_id,
        applicationId: row.application_id,
        kind: row.kind,
        guarantorMemberId: row.guarantor_member_id,
        guarantorName: row.guarantor_name,
        documentId: row.flexxforms_document_id,
        signUrl: row.sign_url,
        embedUrl: row.embed_url,
        signers: (() => {
          try {
            return JSON.parse(row.signers_json || "[]");
          } catch {
            return [];
          }
        })(),
        status: row.status,
        createdAt: row.created_at,
        completedAt: row.completed_at,
      }));
  } catch (_) {
    return [];
  }
}

function syncLoanDocumentLegacyColumns(db, loanId) {
  const docs = listLoanDocumentRows(loanId);
  const borrowerDoc = docs.find((d) => d.kind === "borrower");
  const guarantorDocs = docs.filter((d) => d.kind === "guarantor");
  const firstGuarantor = guarantorDocs[0];
  const allGuarantorComplete =
    guarantorDocs.length > 0 && guarantorDocs.every((d) => d.status === "completed");
  const guarantorStatus = firstGuarantor
    ? allGuarantorComplete
      ? "completed"
      : guarantorDocs.some((d) => d.status === "completed")
        ? "partially_signed"
        : "pending"
    : null;
  db.prepare(
    `UPDATE loans SET
       borrower_document_id = COALESCE(?, borrower_document_id),
       borrower_sign_url = COALESCE(?, borrower_sign_url),
       borrower_embed_url = COALESCE(?, borrower_embed_url),
       borrower_doc_status = COALESCE(?, borrower_doc_status),
       guarantor_document_id = COALESCE(?, guarantor_document_id),
       guarantor_sign_url = COALESCE(?, guarantor_sign_url),
       guarantor_embed_url = COALESCE(?, guarantor_embed_url),
       guarantor_doc_status = COALESCE(?, guarantor_doc_status)
     WHERE id = ?`
  ).run(
    borrowerDoc?.documentId || null,
    borrowerDoc?.signUrl || null,
    borrowerDoc?.embedUrl || null,
    borrowerDoc?.status || null,
    firstGuarantor?.documentId || null,
    firstGuarantor?.signUrl || null,
    firstGuarantor?.embedUrl || null,
    guarantorStatus,
    Number(loanId)
  );
}

function loanDocRequirements(slug, loan) {
  const ff = getOrganizationFlexxForms(slug) || {};
  const issued = loan ? listLoanDocumentRows(loan.id) : [];
  const required = [];
  if (ff.borrowerMasterDocId || issued.some((d) => d.kind === "borrower")) {
    required.push({ kind: "borrower", guarantorMemberId: null, label: "Personal Loan Agreement" });
  }
  const guarantorIds = [loan?.guarantor1Id, loan?.guarantor2Id]
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
  const seen = new Set();
  for (const gid of guarantorIds) {
    if (seen.has(gid)) continue;
    seen.add(gid);
    const issuedRow = issued.find((d) => d.kind === "guarantor" && d.guarantorMemberId === gid);
    if (ff.guarantorMasterDocId || issuedRow) {
      const member = memberSignerInfo(gid);
      required.push({
        kind: "guarantor",
        guarantorMemberId: gid,
        guarantorName: member?.name || issuedRow?.guarantorName || null,
        label: "Personal Loan Guaranty",
      });
    }
  }
  return { required, issued };
}

function getLoanRowForDocs(loanId) {
  const db = getDb();
  ensureLoanDocumentSchema(db);
  const row = db
    .prepare(
      `SELECT id, borrower_id AS borrowerId, guarantor1_id AS guarantor1Id,
              guarantor2_id AS guarantor2Id, principal, annual_rate AS annualRate,
              term_months AS termMonths, start_date AS startDate
       FROM loans WHERE id = ?`
    )
    .get(Number(loanId));
  if (!row) return null;
  return {
    id: row.id,
    borrowerId: row.borrowerId,
    guarantor1Id: row.guarantor1Id,
    guarantor2Id: row.guarantor2Id,
    principal: row.principal != null ? Number(row.principal) : null,
    annualRate: row.annualRate != null ? Number(row.annualRate) : null,
    termMonths: row.termMonths != null ? Number(row.termMonths) : null,
    startDate: row.startDate || null,
  };
}

function memberProfileDetails(memberId) {
  const id = Number(memberId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT mp.first_name AS firstName, mp.last_name AS lastName,
              mp.email AS email, mp.phone AS phone,
              mp.address_line1 AS address1, mp.address_line2 AS address2,
              mp.city AS city, mp.state AS state, mp.postal_code AS postalCode,
              mp.country AS country
       FROM member_profiles mp WHERE mp.member_id = ?`
    )
    .get(id);
  return row || null;
}

function docDateIso(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function docLabelSlug(label) {
  return String(label || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const DOC_DIAL_CODES = { US: "+1", NG: "+234" };

/** Locale context for doc field values: currency, phone dial code, address
 *  country - derived from the Cooperative's country profile. */
function docLocaleFor(slug) {
  const org = slug ? getOrganization(slug) : null;
  const { getCountryProfileByCode } = require("./country-profile");
  const profile = getCountryProfileByCode(org?.countryCode || "US");
  return {
    currency: profile.currency || "USD",
    phoneCode: DOC_DIAL_CODES[profile.code] || "+1",
    country: profile.name,
    countryCode: profile.code,
  };
}

/** Semantic values keyed by label slug variants (matches FlexxForms slugKey). */
function buildLoanDocLabelValues({ loan, borrower, guarantor, slug }) {
  const borrowerProfile = memberProfileDetails(loan.borrowerId) || {};
  const guarantorProfile = guarantor ? memberProfileDetails(guarantor.memberId) || {} : {};
  const org = slug ? getOrganization(slug) : null;
  const ff = slug ? getOrganizationFlexxForms(slug) : {};
  const locale = docLocaleFor(slug);
  const {
    generateAmortizationSchedule,
    summarizeSchedule,
  } = require("./loan-service");
  const { getMemberDepositAccountBalance } = require("./balance-service");
  const schedule = generateAmortizationSchedule(
    loan.principal,
    loan.annualRate,
    loan.termMonths,
    loan.startDate
  );
  const scheduleSummary = summarizeSchedule(schedule) || {};
  const monthlyPayment =
    loan.monthlyPayment != null ? Number(loan.monthlyPayment) : scheduleSummary.monthlyPayment;
  const firstDue = loan.firstDueDate || schedule[0]?.dueDate || null;
  const today = new Date().toISOString().slice(0, 10);
  const addrObj = (p) => {
    const o = {
      line1: String(p.address1 || "").trim(),
      line2: String(p.address2 || "").trim(),
      city: String(p.city || "").trim(),
      state: String(p.state || "").trim(),
      zip: String(p.postalCode || "").trim(),
      country: locale.country,
      countryCode: locale.countryCode,
    };
    return o.line1 || o.city || o.state ? o : null;
  };
  const phoneObj = (p) =>
    p.phone ? { number: String(p.phone), phoneCode: locale.phoneCode } : null;
  const borrowerAddr = addrObj(borrowerProfile);
  const borrowerPhone = phoneObj(borrowerProfile);
  const borrowerEmail = borrower?.email || borrowerProfile.email || null;
  const guarantorAddr = guarantor ? addrObj(guarantorProfile) : null;
  const guarantorPhone = guarantor ? phoneObj(guarantorProfile) : null;
  const guarantorDeposits = guarantor?.memberId
    ? getMemberDepositAccountBalance(guarantor.memberId)
    : null;
  const orgEmail = org?.adminEmail || org?.admin_email || null;
  const spread = (...vals) => vals.find((v) => v != null && v !== "") ?? null;
  const ratePercent =
    loan.annualRate != null
      ? Number(loan.annualRate) > 1
        ? Number(loan.annualRate)
        : Number(loan.annualRate) * 100
      : null;
  const values = {};
  const put = (slugs, value) => {
    if (value == null || value === "") return;
    for (const s of slugs) values[s] = value;
  };
  const name = spread(borrower?.name);
  const gname = spread(guarantor?.name);
  put(["borrower_s_name", "borrowers_name", "borrower_name", "applicant_name"], name);
  put(["borrower_s_address", "borrowers_address", "borrower_address"], borrowerAddr);
  put(["borrower_s_phone", "borrowers_phone", "borrower_phone"], borrowerPhone);
  put(["borrower_s_email", "borrowers_email", "borrower_email"], borrowerEmail);
  put(["guarantor_s_name", "guarantors_name", "guarantor_name"], gname);
  put(["guarantor_s_address", "guarantors_address", "guarantor_address"], guarantorAddr);
  put(["guarantor_s_phone", "guarantors_phone", "guarantor_phone"], guarantorPhone);
  put(["guarantor_s_email", "guarantors_email", "guarantor_email"], guarantor?.email || null);
  put(["lender_s_name", "lenders_name", "lender_name"], org?.name || null);
  put(["lender_s_email", "lenders_email", "lender_email"], orgEmail);
  put(["lender_s_address", "lenders_address", "lender_address"], addrObj({
    address1: ff.docLenderAddress1,
    address2: ff.docLenderAddress2,
    city: ff.docLenderCity,
    state: ff.docLenderState,
    postalCode: ff.docLenderZip,
  }));
  put(["lender_s_phone", "lenders_phone", "lender_phone"], phoneObj({ phone: ff.docLenderPhone }));
  put(
    ["borrowed_amount", "amount_to_borrow", "amount_requested", "loan_amount", "principal"],
    loan.principal
  );
  put(
    ["guarantors_amount", "guarantor_s_amount", "guarantor_contributions", "guarantor_balance"],
    guarantorDeposits != null ? Number(guarantorDeposits) : null
  );
  put(["annual_rate", "interest_rate", "rate"], ratePercent);
  put(["total_installments", "number_of_installments"], loan.termMonths);
  put(["installment_amount", "monthly_payment"], monthlyPayment);
  put(["disbursement_date"], docDateIso(loan.startDate));
  put(["repayment_commencement_date", "first_repayment_date"], docDateIso(firstDue));
  put(["effective_date"], docDateIso(loan.startDate || today));
  put(["date"], docDateIso(today));
  put(["county"], ff.docVenueCounty || null);
  put(["state"], ff.docVenueState || null);
  return values;
}

const DOC_FIELD_ID_CACHE = new Map();
const DOC_FIELD_ID_TTL_MS = 10 * 60 * 1000;

async function getMasterDocBlocks(apiKey, masterDocId) {
  const cached = DOC_FIELD_ID_CACHE.get(masterDocId);
  if (cached?.blocks && Date.now() - cached.at <= DOC_FIELD_ID_TTL_MS) {
    return cached;
  }
  const doc = await flexxformsFetch(
    `/integrations/documents/${encodeURIComponent(masterDocId)}`,
    { apiKey }
  );
  const blocks = doc?.blocks || doc?.document?.blocks || [];
  const entry = { blocks, name: doc?.name || doc?.document?.name || null, at: Date.now() };
  DOC_FIELD_ID_CACHE.set(masterDocId, entry);
  return entry;
}

/** Index a doc's fillable fields: slug -> [fieldIds], fid -> field meta. */
function collectDocFields(blocks) {
  const idsBySlug = new Map();
  const fieldById = new Map();
  const push = (slug, fid, field) => {
    if (!slug || !fid) return;
    if (!idsBySlug.has(slug)) idsBySlug.set(slug, []);
    if (!idsBySlug.get(slug).includes(fid)) idsBySlug.get(slug).push(fid);
    if (field?.type) fieldById.set(fid, field);
  };
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b) continue;
    if (b.type === "signature" || b.type === "signature_row" || b.type === "page_initials") {
      continue;
    }
    if ((b.type === "doc_field" || b.type === "form_field") && b.id) {
      push(docLabelSlug(b.label || b.field?.label || b.preset || b.caption), b.id, { type: b.field?.type || b.type, ...(b.field || {}) });
    }
    for (const [fid, f] of Object.entries(b.inlineFields || {})) {
      push(docLabelSlug(f?.label || fid), fid, f);
    }
  }
  return { idsBySlug, fieldById };
}

function splitNameValue(full) {
  const parts = String(full || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  return {
    firstName: parts[0],
    lastName: parts.length > 1 ? parts[parts.length - 1] : "",
    middleName: parts.slice(1, -1).join(" "),
  };
}

/** Currency words metadata for amount-in-words rendering (parity with
 *  FlexxForms amountFieldValues: e.g. $1,000 -> "One Thousand Dollars Only"). */
const DOC_AMOUNT_CURRENCIES = [
  { code: "USD", symbol: "$", major: "dollar", majorPlural: "dollars", minor: "cent", minorPlural: "cents" },
  { code: "NGN", symbol: "₦", major: "naira", majorPlural: "naira", minor: "kobo", minorPlural: "kobo" },
  { code: "GBP", symbol: "£", major: "pound", majorPlural: "pounds", minor: "penny", minorPlural: "pence" },
  { code: "EUR", symbol: "€", major: "euro", majorPlural: "euros", minor: "cent", minorPlural: "cents" },
  { code: "JPY", symbol: "¥", major: "yen", majorPlural: "yen", minor: null, minorPlural: null, decimals: 0 },
];

const DOC_WORDS_ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const DOC_WORDS_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function docUnder1000ToWords(n) {
  if (n === 0) return "";
  if (n < 20) return DOC_WORDS_ONES[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const o = n % 10;
    return o ? `${DOC_WORDS_TENS[t]}-${DOC_WORDS_ONES[o]}` : DOC_WORDS_TENS[t];
  }
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return rest ? `${DOC_WORDS_ONES[h]} hundred ${docUnder1000ToWords(rest)}` : `${DOC_WORDS_ONES[h]} hundred`;
}

function docIntegerToWords(n) {
  let num = Math.floor(Math.abs(Number(n) || 0));
  if (num === 0) return "zero";
  const parts = [];
  for (const [scale, name] of [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) {
    if (num >= scale) {
      parts.push(`${docUnder1000ToWords(Math.floor(num / scale))} ${name}`);
      num %= scale;
    }
  }
  if (num > 0) parts.push(docUnder1000ToWords(num));
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function docTitleCaseWords(s) {
  return String(s || "").split(" ").map((w) =>
    w.includes("-")
      ? w.split("-").map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : p)).join("-")
      : (w ? w.charAt(0).toUpperCase() + w.slice(1) : w)
  ).join(" ");
}

/** e.g. 1000 USD -> "One Thousand Dollars Only"; 1000.50 -> "...And Fifty Cents Only". */
function docAmountToWords(amount, currencyCode) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  const meta = DOC_AMOUNT_CURRENCIES.find((c) => c.code === String(currencyCode || "USD").toUpperCase()) || DOC_AMOUNT_CURRENCIES[0];
  const negative = n < 0;
  const abs = Math.abs(n);
  const decimals = meta.decimals === 0 ? 0 : 2;
  const major = Math.floor(abs + 1e-9);
  const minor = decimals === 0 ? 0 : Math.round((abs - major) * 100 + 1e-9);
  let phrase = `${docIntegerToWords(major)} ${major === 1 ? meta.major : meta.majorPlural}`;
  if (decimals > 0 && meta.minor && minor > 0) {
    phrase += ` and ${docIntegerToWords(minor)} ${minor === 1 ? meta.minor : meta.minorPlural}`;
  }
  if (negative) phrase = `minus ${phrase}`;
  return docTitleCaseWords(`${phrase} only`);
}

function docAmountSymbol(currency) {
  return DOC_AMOUNT_CURRENCIES.find((c) => c.code === String(currency || "USD").toUpperCase())?.symbol || `${currency || ""} `;
}

/** Shape a semantic value into the structure the field type stores. */
function shapeDocValue(field, raw, locale) {
  const type = field?.type || field;
  if (raw == null || raw === "") return null;
  if (type === "name") return typeof raw === "string" ? splitNameValue(raw) : raw;
  if (type === "amount") {
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    const currency = locale?.currency || "USD";
    const amount = Math.round(n * 100) / 100;
    const out = { amount, currency };
    if (field?.translateAmountToWords) {
      out.amountWords = docAmountToWords(amount, currency);
    }
    return out;
  }
  if (type === "phone" && typeof raw === "string") {
    return { number: raw, phoneCode: locale?.phoneCode || "+1" };
  }
  if (type === "address" && typeof raw === "string") {
    return {
      line1: raw,
      line2: "",
      city: "",
      state: "",
      zip: "",
      country: locale?.country || "United States",
      countryCode: locale?.countryCode || "US",
    };
  }
  return raw;
}

/** Map label-slug values to real field ids on the doc's blocks; every
 *  unfilled field is set null so stale master values do not leak into
 *  issued documents. */
function mapLabelValuesToFieldIds(blocks, valuesByLabel, locale) {
  const { idsBySlug, fieldById } = collectDocFields(blocks);
  const out = {};
  for (const [slug, value] of Object.entries(valuesByLabel)) {
    for (const fid of idsBySlug.get(slug) || []) {
      out[fid] = shapeDocValue(fieldById.get(fid), value, locale);
    }
  }
  for (const fid of fieldById.keys()) {
    if (!(fid in out)) out[fid] = null;
  }
  return out;
}

/** Display text for a (possibly structured) doc field value in previews. */
function displayDocValue(field, value) {
  const type = field?.type || field;
  if (value == null || value === "") return null;
  if (typeof value !== "object") return String(value);
  if (type === "name") {
    return [value.firstName, value.middleName, value.lastName].filter(Boolean).join(" ");
  }
  if (type === "amount") {
    const n = Number(value.amount);
    const cur = docAmountSymbol(value.currency);
    let out = Number.isFinite(n)
      ? `${cur}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : String(value.amount ?? "");
    const words = field?.translateAmountToWords
      ? (value.amountWords || docAmountToWords(n, value.currency))
      : null;
    if (words) out = `${out} (${words})`;
    return out;
  }
  if (type === "address") {
    return [value.line1, value.line2, value.city, value.state, value.zip].filter(Boolean).join(", ");
  }
  if (type === "phone") return String(value.number || "");
  if (typeof value.amount !== "undefined") return String(value.amount);
  return Object.values(value).filter((v) => v != null && v !== "").join(" ");
}

const DOC_PREVIEW_SKIP_TYPES = new Set(["logo", "letterhead", "page_break", "spacer", "divider"]);

function escapeDocHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Replace [Label] placeholders in doc html with the resolved values. */
function substituteDocInlineFields(html, fieldValues, fieldById) {
  let out = String(html || "");
  for (const [fid, value] of Object.entries(fieldValues || {})) {
    const re = new RegExp(
      `(<span[^>]*data-doc-inline-field="${fid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>)[\\s\\S]*?(</span>)`,
      "g"
    );
    if (value == null || value === "") {
      out = out.replace(re, (_m, open, close) => `${open}<span class="ff-doc-empty">(blank)</span>${close}`);
      continue;
    }
    const display = displayDocValue(fieldById?.get(fid), value);
    if (display == null || display === "") continue;
    const fill = `<span class="ff-doc-fill">${escapeDocHtml(display)}</span>`;
    out = out.replace(re, (_m, open, close) => `${open}${fill}${close}`);
  }
  return out;
}

function signerForCaption(signers, caption) {
  const cap = String(caption || "").toLowerCase();
  const match = (signers || []).find(
    (s) => s?.role && cap.includes(String(s.role).toLowerCase())
  );
  return match || (signers || [])[0] || null;
}

/** Render a document's blocks to preview HTML with prefilled values highlighted. */
function renderLoanDocPreviewHtml(blocks, fieldValues, signers, fieldById) {
  const parts = [];
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b || DOC_PREVIEW_SKIP_TYPES.has(b.type)) continue;
    if (b.type === "rich_text" || b.type === "content") {
      parts.push(`<div class="ff-doc-block">${substituteDocInlineFields(b.html || b.content || "", fieldValues, fieldById)}</div>`);
    } else if (b.type === "table") {
      const headers = b.headersEnabled && Array.isArray(b.headers) ? b.headers : null;
      const rows = Array.isArray(b.rows) ? b.rows : [];
      const headHtml = headers
        ? `<thead><tr>${headers
            .map((h) => `<th>${substituteDocInlineFields(h, fieldValues, fieldById)}</th>`)
            .join("")}</tr></thead>`
        : "";
      const bodyHtml = rows
        .map(
          (row) =>
            `<tr>${(Array.isArray(row) ? row : [])
              .map((cell) => `<td>${substituteDocInlineFields(cell, fieldValues, fieldById)}</td>`)
              .join("")}</tr>`
        )
        .join("");
      parts.push(`<table class="ff-doc-table${b.showBorders ? " bordered" : ""}">${headHtml}<tbody>${bodyHtml}</tbody></table>`);
    } else if (b.type === "signature_row") {
      const slots = (Array.isArray(b.slots) ? b.slots : []).filter(Boolean);
      parts.push(
        `<div class="ff-doc-sig-row">${slots
          .map((s) => {
            const caption = s.caption || s.titleLine || "Signer";
            const signer = signerForCaption(signers, caption);
            return `<div class="ff-doc-sig-slot"><div class="ff-doc-sig-line"></div><div class="ff-doc-sig-caption">${escapeDocHtml(caption)}</div><div class="ff-doc-sig-name">${escapeDocHtml(signer?.name || "")}</div></div>`;
          })
          .join("")}</div>`
      );
    } else if (b.type === "signature") {
      const caption = b.caption || b.titleLine || "Signer";
      const signer = signerForCaption(signers, caption);
      parts.push(
        `<div class="ff-doc-sig-slot"><div class="ff-doc-sig-line"></div><div class="ff-doc-sig-caption">${escapeDocHtml(caption)}</div><div class="ff-doc-sig-name">${escapeDocHtml(signer?.name || "")}</div></div>`
      );
    } else if (b.type === "doc_field" || b.type === "form_field") {
      const label = b.label || b.field?.label || b.preset || b.caption || "Field";
      const value = fieldValues?.[b.id];
      const display = displayDocValue(fieldById?.get(b.id), value);
      parts.push(
        `<div class="ff-doc-field"><span class="ff-doc-field-label">${escapeDocHtml(label)}</span>: ${display != null && display !== "" ? `<span class="ff-doc-fill">${escapeDocHtml(display)}</span>` : `<span class="ff-doc-empty">(blank)</span>`}</div>`
      );
    } else if (b.type === "page_initials") {
      const caption = b.caption || b.label || "Initials";
      const signer = signerForCaption(signers, caption);
      parts.push(
        `<div class="ff-doc-field"><span class="ff-doc-field-label">${escapeDocHtml(caption)}</span>: <span class="ff-doc-empty">(${escapeDocHtml(signer?.name || "signer")} initials)</span></div>`
      );
    }
  }
  return parts.join("");
}

/** Dry-run of what issueLoanDocument will send: same signers + prefilled fields,
 *  rendered as preview HTML. Creates nothing and notifies nobody. */
async function previewLoanSigningDocuments({ slug, applicationId, overrides = {}, sessionUser = null }) {
  const ff = getOrganizationFlexxForms(slug);
  if (!ff?.apiKey) throw new Error("FlexxForms is not set up for this Cooperative yet");
  const { resolveLoanDocPreviewInputs } = require("./flexxforms-loan-service");
  const inputs = resolveLoanDocPreviewInputs(applicationId, overrides);
  const loan = {
    id: null,
    borrowerId: inputs.borrowerId,
    guarantor1Id: inputs.coveredByDeposits ? null : inputs.guarantor1Id,
    guarantor2Id: inputs.coveredByDeposits ? null : inputs.guarantor2Id,
    principal: inputs.principal,
    annualRate: inputs.annualRate,
    termMonths: inputs.termMonths,
    startDate: inputs.startDate,
    monthlyPayment: inputs.monthlyPayment,
    firstDueDate: inputs.firstDueDate,
  };
  const docs = [];
  const borrower = memberSignerInfo(loan.borrowerId);
  const specs = [];
  if (ff.borrowerMasterDocId) {
    specs.push({ purpose: "borrower", masterId: ff.borrowerMasterDocId, guarantorMemberId: null });
  }
  if (ff.guarantorMasterDocId) {
    const seen = new Set();
    for (const gid of [loan.guarantor1Id, loan.guarantor2Id].map(Number).filter((n) => Number.isInteger(n) && n > 0)) {
      if (seen.has(gid)) continue;
      seen.add(gid);
      specs.push({ purpose: "guarantor", masterId: ff.guarantorMasterDocId, guarantorMemberId: gid });
    }
  }
  for (const spec of specs) {
    const guarantor = spec.guarantorMemberId ? memberSignerInfo(spec.guarantorMemberId) : null;
    const signers = buildDocSigners({
      purpose: spec.purpose,
      loan,
      slug,
      sessionUser,
      guarantorMemberId: spec.guarantorMemberId,
    });
    const { blocks, name } = await getMasterDocBlocks(ff.apiKey, spec.masterId);
    const { fieldById } = collectDocFields(blocks);
    const fieldValues = mapLabelValuesToFieldIds(
      blocks,
      buildLoanDocLabelValues({ loan, borrower, guarantor, slug }),
      docLocaleFor(slug)
    );
    docs.push({
      purpose: spec.purpose,
      masterDocumentId: spec.masterId,
      name: name || (spec.purpose === "guarantor" ? "Personal Loan Guaranty Agreement" : "Personal Loan Agreement"),
      guarantorName: guarantor?.name || null,
      signers: signers.map((s) => ({ role: s.role, name: s.name, email: s.email, viaName: s.notifyName || null })),
      filledFields: Object.values(fieldValues).filter((v) => v != null).length,
      html: renderLoanDocPreviewHtml(blocks, fieldValues, signers, fieldById),
    });
  }
  return {
    applicationId: inputs.applicationId,
    configured: {
      borrowerMasterDocId: Boolean(ff.borrowerMasterDocId),
      guarantorMasterDocId: Boolean(ff.guarantorMasterDocId),
      autoIssueLoanDocs: ff.autoIssueLoanDocs === true,
    },
    documents: docs,
  };
}

function computeLoanSigningState(slug, loanId) {
  const loan = getLoanRowForDocs(loanId);
  if (!loan) return null;
  const { required, issued } = loanDocRequirements(slug, loan);
  const checklist = required.map((req) => {
    const doc = issued.find(
      (d) => d.kind === req.kind && (req.kind === "borrower" || Number(d.guarantorMemberId) === Number(req.guarantorMemberId))
    );
    return { ...req, document: doc || null, done: doc?.status === "completed" };
  });
  const missing = checklist.filter((c) => !c.document);
  const unsigned = checklist.filter((c) => c.document && c.document.status !== "completed");
  const allSigned = checklist.length > 0 && checklist.every((c) => c.done);
  const stage =
    checklist.length === 0
      ? "documents_not_required"
      : missing.length > 0
        ? "awaiting_documents"
        : unsigned.length > 0
          ? "awaiting_signatures"
          : "ready_for_disbursement";
  return {
    loanId: Number(loanId),
    required: checklist,
    documents: issued,
    missingCount: missing.length,
    pendingSignatureCount: unsigned.length,
    allSigned,
    documentsRequired: checklist.length > 0,
    stage,
  };
}

function saveFormDocumentIds(slug, ids = {}) {
  const fields = {};
  for (const key of [
    "membershipFormId",
    "loanFormId",
    "guarantorMasterDocId",
    "borrowerMasterDocId",
    "docVenueCounty",
    "docVenueState",
    "docLenderAddress1",
    "docLenderAddress2",
    "docLenderCity",
    "docLenderState",
    "docLenderZip",
    "docLenderPhone",
  ]) {
    if (ids[key] !== undefined) {
      const value = String(ids[key] || "").trim();
      fields[key] = value || null;
    }
  }
  if (ids.docSignatoryMemberIds !== undefined) {
    const arr = Array.isArray(ids.docSignatoryMemberIds) ? ids.docSignatoryMemberIds : [];
    fields.docSignatoryMemberIds = arr.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  }
  if (ids.autoIssueLoanDocs !== undefined) {
    fields.autoIssueLoanDocs = ids.autoIssueLoanDocs === true || ids.autoIssueLoanDocs === "true" || ids.autoIssueLoanDocs === 1;
  }
  updateOrganizationFlexxForms(slug, fields);
  return getFlexxFormsAdminView(slug, { consumeTempPassword: false });
}

function mapLoanDocRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    borrowerId: row.borrower_id,
    guarantorDocumentId: row.guarantor_document_id || null,
    guarantorSignUrl: row.guarantor_sign_url || null,
    guarantorEmbedUrl: row.guarantor_embed_url || null,
    guarantorDocStatus: row.guarantor_doc_status || null,
    borrowerDocumentId: row.borrower_document_id || null,
    borrowerSignUrl: row.borrower_sign_url || null,
    borrowerEmbedUrl: row.borrower_embed_url || null,
    borrowerDocStatus: row.borrower_doc_status || null,
  };
}

function getLoanDocuments(loanId, slug = null) {
  const db = getDb();
  ensureLoanDocumentSchema(db);
  const row = db
    .prepare(
      `SELECT id, borrower_id, guarantor_document_id, guarantor_sign_url, guarantor_embed_url,
              guarantor_doc_status, borrower_document_id, borrower_sign_url, borrower_embed_url,
              borrower_doc_status
       FROM loans WHERE id = ?`
    )
    .get(Number(loanId));
  const mapped = mapLoanDocRow(row);
  if (!mapped) return null;
  const orgSlug = slug || getOrgSlugOrNull();
  const signing = orgSlug ? computeLoanSigningState(orgSlug, loanId) : null;
  return { ...mapped, loanDocuments: listLoanDocumentRows(loanId), signing };
}

function buildDocSigners({ purpose, loan, slug, sessionUser, guarantorMemberId }) {
  const signers = [];
  const borrower = memberSignerInfo(loan.borrowerId);
  signers.push({
    role: "Borrower",
    name: borrower?.name || "Borrower",
    email: borrower?.email || "",
    memberId: borrower?.memberId ?? loan.borrowerId ?? null,
  });
  if (purpose === "guarantor") {
    const guarantor = memberSignerInfo(guarantorMemberId);
    signers.push({
      role: "Guarantor",
      name: guarantor?.name || "Guarantor",
      email: guarantor?.email || "",
      memberId: guarantor?.memberId ?? guarantorMemberId ?? null,
    });
  }
  signers.push(docLenderSigner(slug, sessionUser));
  return signers;
}

/** The Cooperative's document signatory: the first configured member in
 *  docSignatoryMemberIds, else the acting admin (legacy behavior). The
 *  signatory executes on behalf of the Cooperative, so the Lender name on
 *  the document is the organization, not the person; notifyName keeps the
 *  member's own name for the signing-link notice. */
function docLenderSigner(slug, sessionUser) {
  const org = slug ? getOrganization(slug) : null;
  const entityName = org?.name || "Cooperative";
  const ff = slug ? getOrganizationFlexxForms(slug) : null;
  for (const id of Array.isArray(ff?.docSignatoryMemberIds) ? ff.docSignatoryMemberIds : []) {
    const m = memberSignerInfo(id);
    if (m) return { role: "Lender", name: entityName, email: m.email, memberId: m.memberId, notifyName: m.name };
  }
  const exco = excoSignerInfo(slug, sessionUser);
  return { role: "Lender", name: entityName, email: exco.email };
}

/** Printed signer-name lines for signature slots, keyed {slotId}__signerName.
 *  FlexxForms requires the name line when a slot collects signer names;
 *  prefilling it keeps signers from hitting 'Name is required' on submit. */
function signatureNameSlotValues(blocks, signers) {
  const norm = (s) => String(s || "").trim().toLowerCase();
  const nameForCaption = (caption) => {
    const cap = norm(caption);
    if (!cap) return null;
    const hit = (signers || []).find((s) => {
      const lab = norm(s?.role);
      return lab && (cap === lab || cap.includes(lab) || lab.includes(cap));
    });
    return hit?.name || null;
  };
  const out = {};
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b) continue;
    if (b.type === "signature_row") {
      for (const slot of Array.isArray(b.slots) ? b.slots : []) {
        if (!slot?.id) continue;
        const name = nameForCaption(slot.caption || slot.titleLine);
        if (name) out[`${slot.id}__signerName`] = name;
      }
    } else if (b.type === "signature") {
      const name = nameForCaption(b.caption || b.titleLine);
      if (name) out[`${b.id}__signerName`] = name;
    }
  }
  return out;
}

async function issueLoanDocument(slug, loan, purpose, { sessionUser, guarantorMemberId = null, applicationId = null } = {}) {
  const ff = getOrganizationFlexxForms(slug);
  if (!ff?.apiKey) throw new Error("FlexxForms is not set up for this Cooperative yet");
  const masterId =
    purpose === "guarantor" ? ff.guarantorMasterDocId : ff.borrowerMasterDocId;
  if (!masterId) {
    throw new Error(
      purpose === "guarantor"
        ? "Set Guarantor Master Document Id in Manage Forms & Documents"
        : "Set Borrower Master Document Id in Manage Forms & Documents"
    );
  }
  const db = getDb();
  ensureLoanDocumentSchema(db);
  if (applicationId == null) {
    try {
      const appRow = db
        .prepare(
          `SELECT id FROM flexxforms_applications
           WHERE loan_id = ? AND kind = 'loan' ORDER BY id DESC LIMIT 1`
        )
        .get(loan.id);
      if (appRow) applicationId = Number(appRow.id);
    } catch (_) {}
  }
  const signers = buildDocSigners({ purpose, loan, slug, sessionUser, guarantorMemberId });
  const guarantor = purpose === "guarantor" ? memberSignerInfo(guarantorMemberId) : null;
  const borrower = memberSignerInfo(loan.borrowerId);
  let fieldValues = {};
  try {
    const { blocks } = await getMasterDocBlocks(ff.apiKey, masterId);
    fieldValues = {
      ...signatureNameSlotValues(blocks, signers),
      ...mapLabelValuesToFieldIds(
        blocks,
        buildLoanDocLabelValues({ loan, borrower, guarantor, slug }),
        docLocaleFor(slug)
      ),
    };
  } catch (err) {
    console.error("[loan-docs] field prefill lookup failed:", err.message);
  }
  const data = await flexxformsFetch("/integrations/documents", {
    method: "POST",
    apiKey: ff.apiKey,
    body: {
      sourceDocumentId: masterId,
      signers,
      fieldValues,
      metadata: {
        cooperativeId: slug,
        loanId: String(loan.id),
        applicationId: applicationId != null ? String(applicationId) : undefined,
        memberId: loan.borrowerId != null ? String(loan.borrowerId) : undefined,
        guarantorMemberId:
          guarantorMemberId != null ? String(guarantorMemberId) : undefined,
        purpose,
      },
    },
  });
  const { documentId, signUrl, embedUrl, signers: signerUrls } =
    parseFlexxFormsDocumentResponse(data);
  if (!documentId) throw new Error("FlexxForms did not return a document id");
  if (!embedUrl && !signUrl && !signerUrls.length) {
    throw new Error("FlexxForms did not return a signing URL for this document");
  }
  const storedSigners = signerUrls.map((s, i) => ({
    ...s,
    name: s?.name || signers[i]?.name || null,
    memberId: signers[i]?.memberId ?? s.memberId ?? null,
    notifyName: signers[i]?.notifyName || s?.notifyName || null,
  }));
  const iframeUrl = embedUrl || signUrl || null;
  db.prepare(
    `INSERT INTO loan_documents
       (loan_id, application_id, kind, guarantor_member_id, guarantor_name,
        flexxforms_document_id, sign_url, embed_url, signers_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
     ON CONFLICT(loan_id, kind, guarantor_member_id) DO UPDATE SET
       application_id = excluded.application_id,
       guarantor_name = excluded.guarantor_name,
       flexxforms_document_id = excluded.flexxforms_document_id,
       sign_url = excluded.sign_url,
       embed_url = excluded.embed_url,
       signers_json = excluded.signers_json,
       status = 'pending',
       completed_at = NULL`
  ).run(
    loan.id,
    applicationId != null ? Number(applicationId) : null,
    purpose,
    purpose === "guarantor" ? Number(guarantorMemberId) : null,
    purpose === "guarantor" ? guarantor?.name || null : null,
    documentId,
    signUrl || signerUrls[0]?.signingUrl || null,
    iframeUrl,
    JSON.stringify(storedSigners)
  );
  syncLoanDocumentLegacyColumns(db, loan.id);
  const { notifyLoanDocumentSigner } = require("./loan-application-notify");
  const documentName =
    purpose === "guarantor"
      ? "Personal Loan Guaranty Agreement"
      : "Personal Loan Agreement";
  for (const s of storedSigners) {
    if (!s?.memberId || !s?.signingUrl) continue;
    try {
      await notifyLoanDocumentSigner({
        memberId: s.memberId,
        signerName: s.notifyName || s.name,
        borrowerName: borrower?.name,
        documentName,
        signingUrl: s.signingUrl,
        dedupeKey: `loan-doc:${documentId}:${s.memberId}`,
      });
    } catch (err) {
      console.error("[loan-docs] signer notice failed:", err.message);
    }
  }
  return { documentId, signUrl: signUrl || signerUrls[0]?.signingUrl || null, embedUrl: iframeUrl, signers: signerUrls };
}

async function createLoanAgreementDocument(slug, loanId, purpose, { sessionUser = null, guarantorMemberId = null, applicationId = null } = {}) {
  if (!["guarantor", "borrower", "all"].includes(purpose)) {
    throw new Error("Purpose must be guarantor, borrower, or all");
  }
  const loan = getLoanRowForDocs(loanId);
  if (!loan) throw new Error("Loan not found");

  const results = [];
  if (purpose === "borrower" || purpose === "all") {
    results.push(await issueLoanDocument(slug, loan, "borrower", { sessionUser, applicationId }));
  }
  if (purpose === "guarantor") {
    if (guarantorMemberId != null) {
      results.push(
        await issueLoanDocument(slug, loan, "guarantor", { sessionUser, guarantorMemberId, applicationId })
      );
    } else {
      const ids = [...new Set(
        [loan.guarantor1Id, loan.guarantor2Id]
          .map((id) => Number(id))
          .filter((id) => Number.isInteger(id) && id > 0)
      )];
      if (!ids.length) throw new Error("This loan has no guarantors recorded");
      for (const gid of ids) {
        results.push(
          await issueLoanDocument(slug, loan, "guarantor", { sessionUser, guarantorMemberId: gid, applicationId })
        );
      }
    }
  }
  if (purpose === "all") {
    const ids = [...new Set(
      [loan.guarantor1Id, loan.guarantor2Id]
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0)
    )];
    const { issued } = loanDocRequirements(slug, loan);
    for (const gid of ids) {
      const existing = issued.find(
        (d) => d.kind === "guarantor" && Number(d.guarantorMemberId) === gid
      );
      if (existing?.status === "completed") continue;
      results.push(
        await issueLoanDocument(slug, loan, "guarantor", { sessionUser, guarantorMemberId: gid, applicationId })
      );
    }
  }
  return getLoanDocuments(loanId, slug);
}

function verifyWebhookSignature(rawBody, signatureHeader, timestampHeader, secret) {
  if (!secret || !signatureHeader || !timestampHeader) return false;
  // Reject stale timestamps: the signature covers `ts.body`, so without a
  // freshness window a captured payload could be replayed indefinitely.
  const tsValue = String(timestampHeader).trim();
  let tsMs = /^\d+$/.test(tsValue)
    ? Number(tsValue) * (tsValue.length <= 10 ? 1000 : 1)
    : Date.parse(tsValue);
  if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
    return false;
  }
  const payload = `${timestampHeader}.${rawBody}`;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  const provided = String(signatureHeader).replace(/^sha256=/i, "").trim();
  try {
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(provided, "hex");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (_) {
    return expected === provided;
  }
}

/**
 * Enforces webhook authentication for a resolved organization.
 * Every webhook must carry a valid, fresh HMAC signature against the org's
 * webhookSecret. Orgs without a configured secret cannot verify senders, so
 * their webhooks are rejected outright — re-running FlexxForms provisioning
 * (Retry FlexxForms Setup) stores a fresh secret and restores ingestion.
 */
function assertWebhookAuthentic(org, headers, rawBody) {
  const ff = getOrganizationFlexxForms(org.slug);
  if (!ff?.webhookSecret) {
    console.warn(
      `[flexxforms-webhook] rejected webhook for ${org.slug}: no webhook secret configured`
    );
    throw new Error("FlexxForms webhook secret is not configured for this Cooperative");
  }
  const sig =
    headers["x-flexxforms-signature"] || headers["X-FlexxForms-Signature"];
  const ts =
    headers["x-flexxforms-timestamp"] || headers["X-FlexxForms-Timestamp"];
  if (!sig || !ts || !verifyWebhookSignature(rawBody, sig, ts, ff.webhookSecret)) {
    throw new Error("Invalid FlexxForms webhook signature");
  }
}

function resolveWebhookOrganization(payload, headers, rawBody) {
  const meta = payload?.metadata || payload?.data?.metadata || {};
  const cooperativeId = meta.cooperativeId || meta.cooperative_id || payload?.cooperativeId;
  if (cooperativeId) {
    const org = getOrganization(cooperativeId);
    if (org) {
      assertWebhookAuthentic(org, headers, rawBody);
      return org;
    }
  }

  const sig = headers["x-flexxforms-signature"] || headers["X-FlexxForms-Signature"];
  const ts = headers["x-flexxforms-timestamp"] || headers["X-FlexxForms-Timestamp"];
  if (sig && ts) {
    for (const org of listOrganizations()) {
      const ff = getOrganizationFlexxForms(org.slug);
      if (!ff?.webhookSecret) continue;
      if (verifyWebhookSignature(rawBody, sig, ts, ff.webhookSecret)) return org;
    }
    // Signed request matched no known secret: reject rather than fall through
    // to unauthenticated resolution paths.
    throw new Error("Invalid FlexxForms webhook signature");
  }

  const tenantId = payload?.tenantId || payload?.tenant_id || payload?.data?.tenantId;
  if (tenantId) {
    const org = findOrganizationByFlexxFormsTenantId(tenantId);
    if (org) {
      assertWebhookAuthentic(org, headers, rawBody);
      return org;
    }
  }

  return null;
}

async function fetchFlexxFormsSubmissionDetail(slug, submissionId, formId) {
  if (!submissionId) return null;
  const ff = getOrganizationFlexxForms(slug);
  if (!ff?.apiKey) return null;
  const resolvedFormId = formId || ff.membershipFormId;
  if (!resolvedFormId) return null;

  const detailPath = `/integrations/forms/${encodeURIComponent(resolvedFormId)}/submissions/${encodeURIComponent(submissionId)}`;
  try {
    const data = await flexxformsFetch(detailPath, { apiKey: ff.apiKey });
    if (data) return data;
  } catch (_) {}

  try {
    const list = await flexxformsFetch(
      `/integrations/forms/${encodeURIComponent(resolvedFormId)}/submissions?limit=50`,
      { apiKey: ff.apiKey }
    );
    const items = list?.submissions || list?.items || (Array.isArray(list) ? list : []);
    return (
      items.find(
        (row) => String(row.id || row.submissionId || row.submission_id) === String(submissionId)
      ) || null
    );
  } catch (_) {}
  return null;
}

async function enrichMembershipSubmissionPayload(slug, payload) {
  const {
    diagnoseMembershipPayload,
    mergeSubmissionPayload,
  } = require("./flexxforms-membership-service");
  const initial = diagnoseMembershipPayload(payload);
  if (initial.hasFlexxFormsAnswers) return { payload, fetched: false, diagnosis: initial };

  const data = payload?.data || payload;
  const submissionId =
    data?.id ||
    data?.submissionId ||
    data?.submission_id ||
    payload?.submissionId ||
    payload?.submission_id ||
    null;
  const formId =
    data?.formId ||
    data?.form_id ||
    payload?.formId ||
    getOrganizationFlexxForms(slug)?.membershipFormId ||
    null;
  const fetched = await fetchFlexxFormsSubmissionDetail(slug, submissionId, formId);
  if (!fetched) {
    return { payload, fetched: false, diagnosis: initial };
  }

  const merged = mergeSubmissionPayload(payload, fetched);
  const diagnosis = diagnoseMembershipPayload(merged);
  return { payload: merged, fetched: true, diagnosis };
}

async function reprocessMembershipApplicationWithFetch(slug, applicationId) {
  const { runWithOrg } = require("./org-context");
  return runWithOrg(slug, async () => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, payload_json AS payloadJson, flexxforms_submission_id AS submissionId, form_id AS formId
         FROM flexxforms_applications WHERE id = ?`
      )
      .get(applicationId);
    if (!row) throw new Error("Application not found");

    let payload = row.payloadJson ? JSON.parse(row.payloadJson) : {};
    const enrich = await enrichMembershipSubmissionPayload(slug, payload);
    payload = enrich.payload;

    const { reprocessMembershipApplication, assertReliableSubmissionPayload, diagnoseMembershipPayload } =
      require("./flexxforms-membership-service");
    assertReliableSubmissionPayload(diagnoseMembershipPayload(payload), {
      fetchedFromApi: enrich.fetched,
    });

    const result = reprocessMembershipApplication(applicationId, payload);
    return {
      ...result,
      fetchedFromApi: enrich.fetched,
      diagnosis: result.diagnosis || enrich.diagnosis,
    };
  });
}

async function handleFormSubmitted(slug, payload) {
  const enrich = await enrichMembershipSubmissionPayload(slug, payload);
  payload = enrich.payload;

  return runWithOrg(slug, () => {
    const db = getDb();
    ensureLoanDocumentSchema(db);
    const data = payload?.data || payload;
    const formId = data.formId || data.form_id || payload.formId;
    const submissionId = data.id || data.submissionId || data.submission_id || null;
    const ff = getOrganizationFlexxForms(slug);
    let kind = "other";
    if (formId && ff?.membershipFormId && formId === ff.membershipFormId) kind = "membership";
    if (formId && ff?.loanFormId && formId === ff.loanFormId) kind = "loan";
    if (payload?.purpose === "membership" || data?.purpose === "membership") kind = "membership";
    if (payload?.purpose === "loan" || data?.purpose === "loan") kind = "loan";

    const insert = db.prepare(
      `INSERT INTO flexxforms_applications (kind, flexxforms_submission_id, form_id, payload_json, status)
       VALUES (?, ?, ?, ?, 'pending')`
    ).run(kind, submissionId, formId || null, JSON.stringify(payload));
    const applicationId = insert.lastInsertRowid;

    if (kind === "membership") {
      try {
        const {
          processMembershipFormSubmission,
          parseFlexxFormsMembershipPayload,
          assertReliableSubmissionPayload,
          diagnoseMembershipPayload,
        } = require("./flexxforms-membership-service");
        assertReliableSubmissionPayload(diagnoseMembershipPayload(payload), {
          fetchedFromApi: enrich.fetched,
        });
        const parsed = parseFlexxFormsMembershipPayload(payload);
        db.prepare(
          `UPDATE flexxforms_applications SET applicant_name = ?, applicant_email = ? WHERE id = ?`
        ).run(parsed.displayName || null, parsed.email || null, applicationId);
        const result = processMembershipFormSubmission(applicationId, payload);
        try {
          const { notifyAdminsOfMembershipApplication } = require("./messaging-service");
          notifyAdminsOfMembershipApplication({
            applicationId,
            applicantName: parsed.displayName,
            applicantEmail: parsed.email,
            status: result?.status || "pending",
          });
        } catch (_) {
          /* notice is best-effort */
        }
        try {
          const { emailApplicantApplicationReceived } = require("./membership-application-notify");
          emailApplicantApplicationReceived({
            to: parsed.email,
            memberName: parsed.displayName,
          }).catch(() => {});
        } catch (_) {
          /* applicant email is best-effort */
        }
        return {
          ok: true,
          kind,
          applicationId,
          fetchedFromApi: enrich.fetched,
          ...result,
        };
      } catch (err) {
        db.prepare(
          `UPDATE flexxforms_applications SET status = 'error', processing_error = ? WHERE id = ?`
        ).run(err.message, applicationId);
        try {
          const { notifyAdminsOfMembershipApplication } = require("./messaging-service");
          const nameGuess =
            db
              .prepare(`SELECT applicant_name, applicant_email FROM flexxforms_applications WHERE id = ?`)
              .get(applicationId) || {};
          notifyAdminsOfMembershipApplication({
            applicationId,
            applicantName: nameGuess.applicant_name || "Applicant",
            applicantEmail: nameGuess.applicant_email || null,
            status: "error",
            processingError: err.message,
          });
        } catch (_) {
          /* notice is best-effort */
        }
        return { ok: false, kind, applicationId, error: err.message };
      }
    }

    if (kind === "loan") {
      try {
        const { processLoanFormSubmission, parseFlexxFormsLoanPayload } = require(
          "./flexxforms-loan-service"
        );
        const parsed = parseFlexxFormsLoanPayload(payload);
        db.prepare(
          `UPDATE flexxforms_applications SET applicant_name = ?, applicant_email = ? WHERE id = ?`
        ).run(parsed.applicantName || null, parsed.email || null, applicationId);
        const result = processLoanFormSubmission(applicationId, payload);
        return {
          ok: true,
          kind,
          applicationId,
          fetchedFromApi: enrich.fetched,
          ...result,
        };
      } catch (err) {
        db.prepare(
          `UPDATE flexxforms_applications SET status = 'error', processing_error = ? WHERE id = ?`
        ).run(err.message, applicationId);
        return { ok: false, kind, applicationId, error: err.message };
      }
    }

    return { ok: true, kind, applicationId };
  });
}

/**
 * Once all signers have signed, every party gets a copy of the executed
 * document (borrower, guarantor, and the Cooperative's signatory). Delivery is
 * a member-portal notice plus email carrying FlexxForms' tokenized downloadUrl
 * for the flattened signed PDF - same bearer-link model as the signing link.
 */
function resolveExecutedCopyRecipients(db, loanId, signers) {
  const borrowerSigner = signers.find((s) => /borrower/i.test(s?.role || ""));
  const borrowerRow = db
    .prepare(`SELECT borrower_id FROM loans WHERE id = ?`)
    .get(Number(loanId));
  const borrowerName =
    borrowerSigner?.name || memberSignerInfo(borrowerRow?.borrower_id)?.name;

  const emailLookup = db.prepare(
    `SELECT m.id
     FROM members m
     LEFT JOIN member_profiles mp ON mp.member_id = m.id
     LEFT JOIN users u ON u.member_id = m.id
     WHERE lower(mp.email) = ? OR lower(u.email) = ?
     LIMIT 1`
  );
  const seen = new Set();
  const recipients = [];
  for (const signer of signers || []) {
    let memberId = signer?.memberId != null ? Number(signer.memberId) : null;
    if (!memberId && signer?.email) {
      const email = String(signer.email).trim().toLowerCase();
      memberId = Number(emailLookup.get(email, email)?.id) || null;
    }
    if (!memberId || seen.has(memberId)) continue;
    seen.add(memberId);
    recipients.push({ memberId, signer });
  }
  return { borrowerName, recipients };
}

function deliverExecutedDocumentCopies(
  db,
  { loanId, docRowId, kind, signersJson, documentName, downloadUrl, documentId, apiKey, occurredAt }
) {
  try {
    let signers = [];
    try {
      signers = JSON.parse(signersJson || "[]");
    } catch (_) {}
    if (!Array.isArray(signers) || !signers.length) return;

    const { borrowerName, recipients } = resolveExecutedCopyRecipients(
      db,
      loanId,
      signers
    );

    const { notifyExecutedDocumentSigner } = require("./loan-application-notify");
    const deliveries = recipients.map(({ memberId, signer }) =>
      (async () => {
        // Block-built documents arrive with no downloadUrl (the flattened-PDF
        // token only exists for uploaded source PDFs). Fall back to a fresh
        // signing-token link so recipients can still open the executed copy.
        let link = downloadUrl || null;
        if (!link && documentId && apiKey) {
          try {
            const tokenData = await flexxformsFetch(
              `/integrations/documents/${encodeURIComponent(documentId)}/signing-token`,
              {
                method: "POST",
                apiKey,
                body: {
                  signerId: signer?.id || undefined,
                  signerEmail: signer?.email || undefined,
                  ttlSeconds: 604800,
                },
              }
            );
            link = tokenData?.signingUrl || null;
          } catch (_) {
            /* fall through with no link */
          }
        }
        return notifyExecutedDocumentSigner({
          memberId,
          signerName: signer?.notifyName || signer?.name || null,
          borrowerName,
          documentName: documentName || `${kind} document`,
          downloadUrl: link,
          dedupeKey: `loan-doc-executed:${docRowId}:${memberId}:${occurredAt || "initial"}`,
        });
      })().catch(() => null)
    );
    Promise.all(deliveries).catch(() => {});
  } catch (_) {
    /* executed-copy delivery is best-effort */
  }
}

async function resendExecutedDocumentCopies(slug, loanId, docRowId) {
  return runWithOrg(slug, async () => {
    const db = getDb();
    ensureLoanDocumentSchema(db);
    const docRow = db
      .prepare(
        `SELECT id, kind, guarantor_name, signers_json, status, flexxforms_document_id
         FROM loan_documents WHERE id = ? AND loan_id = ?`
      )
      .get(Number(docRowId), Number(loanId));
    if (!docRow) throw new Error("Document not found for this loan");
    if (docRow.status !== "completed") {
      throw new Error("Document is not fully signed yet");
    }
    const ff = getOrganizationFlexxForms(slug);
    if (!ff?.apiKey) throw new Error("FlexxForms is not connected");

    // Verify against live signing state — a stored completed flag can be
    // wrong (document.updated webhooks used to mark unfinished docs complete).
    const live = await flexxformsFetch(
      `/integrations/documents/${encodeURIComponent(docRow.flexxforms_document_id)}`,
      { apiKey: ff.apiKey }
    ).catch(() => null);
    const liveStatus = live?.signingStatus || live?.status || null;
    if (liveStatus && liveStatus !== "completed") {
      const next =
        liveStatus === "partially_signed" ? "partially_signed" : "pending";
      db.prepare(
        `UPDATE loan_documents SET status = ?, completed_at = NULL WHERE id = ?`
      ).run(next, docRow.id);
      syncLoanDocumentLegacyColumns(db, Number(loanId));
      throw new Error("Document is not fully signed yet");
    }

    let signers = [];
    try {
      signers = JSON.parse(docRow.signers_json || "[]");
    } catch (_) {}
    if (!Array.isArray(signers) || !signers.length) {
      throw new Error("Document has no recorded signers");
    }

    const { borrowerName, recipients } = resolveExecutedCopyRecipients(
      db,
      loanId,
      signers
    );
    const documentName =
      docRow.kind === "guarantor"
        ? "Personal Loan Guaranty Agreement"
        : "Personal Loan Agreement";

    const { notifyExecutedDocumentSigner } = require("./loan-application-notify");
    const results = [];
    for (const { memberId, signer } of recipients) {
      let link = null;
      try {
        const tokenData = await flexxformsFetch(
          `/integrations/documents/${encodeURIComponent(docRow.flexxforms_document_id)}/signing-token`,
          {
            method: "POST",
            apiKey: ff.apiKey,
            body: {
              signerId: signer?.id || undefined,
              signerEmail: signer?.email || undefined,
              ttlSeconds: 604800,
            },
          }
        );
        link = tokenData?.signingUrl || null;
      } catch (_) {
        /* fall back to no link */
      }
      const res = await Promise.resolve(
        notifyExecutedDocumentSigner({
          memberId,
          signerName: signer?.notifyName || signer?.name || null,
          borrowerName,
          documentName,
          downloadUrl: link,
          dedupeKey: `loan-doc-executed-resend:${docRowId}:${memberId}:${Date.now()}`,
        })
      ).catch((err) => ({ error: err.message }));
      results.push({ memberId, signer: signer?.email || null, result: res });
    }
    return { docRowId: docRow.id, loanId: Number(loanId), deliveries: results };
  });
}

function collectUnsignedSignerIds(live) {
  const signatures =
    live?.signatures && typeof live.signatures === "object" ? live.signatures : {};
  const blocks = Array.isArray(live?.blocks) ? live.blocks : [];
  const unsigned = new Set();
  const markTarget = (targetId, signerId) => {
    if (!targetId || !signerId) return;
    const entry = signatures[targetId];
    const signed =
      typeof entry?.imageDataUrl === "string" &&
      entry.imageDataUrl.startsWith("data:image/");
    if (!signed) unsigned.add(String(signerId));
  };
  for (const block of blocks) {
    if (!block) continue;
    if (block.type === "signature") {
      markTarget(block.id, block.signerId);
      continue;
    }
    if (block.type === "signature_row" || block.type === "page_initials") {
      for (const slot of Array.isArray(block.slots) ? block.slots : []) {
        markTarget(slot?.id, slot?.signerId);
      }
      continue;
    }
    const inline = block.inlineFields && typeof block.inlineFields === "object"
      ? block.inlineFields
      : {};
    for (const field of Object.values(inline)) {
      if (field?.type === "signature" || field?.type === "initials") {
        markTarget(field.id, field.signerId);
      }
    }
  }
  return unsigned;
}

async function remindPendingDocumentSigners(slug, loanId, docRowId) {
  return runWithOrg(slug, async () => {
    const db = getDb();
    ensureLoanDocumentSchema(db);
    const docRow = db
      .prepare(
        `SELECT id, kind, guarantor_name, signers_json, status, flexxforms_document_id
         FROM loan_documents WHERE id = ? AND loan_id = ?`
      )
      .get(Number(docRowId), Number(loanId));
    if (!docRow) throw new Error("Document not found for this loan");
    const ff = getOrganizationFlexxForms(slug);
    if (!ff?.apiKey) throw new Error("FlexxForms is not connected");

    const live = await flexxformsFetch(
      `/integrations/documents/${encodeURIComponent(docRow.flexxforms_document_id)}`,
      { apiKey: ff.apiKey }
    ).catch(() => null);
    const liveStatus = live?.signingStatus || live?.status || null;
    if (liveStatus === "completed" || (!liveStatus && docRow.status === "completed")) {
      db.prepare(
        `UPDATE loan_documents SET status = 'completed', completed_at = COALESCE(completed_at, datetime('now')) WHERE id = ?`
      ).run(docRow.id);
      syncLoanDocumentLegacyColumns(db, Number(loanId));
      throw new Error("Document is already fully signed");
    }
    const nextStatus =
      liveStatus === "partially_signed"
        ? "partially_signed"
        : liveStatus === "pending"
          ? "pending"
          : docRow.status;
    if (nextStatus !== docRow.status) {
      db.prepare(`UPDATE loan_documents SET status = ? WHERE id = ?`).run(
        nextStatus,
        docRow.id
      );
      syncLoanDocumentLegacyColumns(db, Number(loanId));
    }

    let signers = [];
    try {
      signers = JSON.parse(docRow.signers_json || "[]");
    } catch (_) {}
    if (!Array.isArray(signers) || !signers.length) {
      throw new Error("Document has no recorded signers");
    }

    // The document detail response does not carry the signatures map; the
    // signing-token view does. Mint one token, then read which slots signed.
    let unsignedIds = new Set();
    try {
      const probe = await flexxformsFetch(
        `/integrations/documents/${encodeURIComponent(docRow.flexxforms_document_id)}/signing-token`,
        {
          method: "POST",
          apiKey: ff.apiKey,
          body: {
            signerId: signers[0]?.id || undefined,
            signerEmail: signers[0]?.email || undefined,
            ttlSeconds: 300,
          },
        }
      );
      if (probe?.signingToken) {
        const signView = await flexxformsFetch(
          `/integrations/documents/${encodeURIComponent(docRow.flexxforms_document_id)}/sign?token=${encodeURIComponent(probe.signingToken)}`
        );
        unsignedIds = collectUnsignedSignerIds(signView);
      }
    } catch (_) {
      /* detection best-effort; falls back to all signers below */
    }
    const pendingSigners = signers.filter(
      (s) => s?.id && unsignedIds.has(String(s.id))
    );
    const targets = pendingSigners.length ? pendingSigners : signers;
    if (!targets.length) throw new Error("No unsigned signers found");

    const { borrowerName, recipients } = resolveExecutedCopyRecipients(
      db,
      loanId,
      signers
    );
    const memberIdBySignerId = new Map();
    for (const { memberId, signer } of recipients) {
      if (signer?.id) memberIdBySignerId.set(String(signer.id), memberId);
    }
    const documentName =
      docRow.kind === "guarantor"
        ? "Personal Loan Guaranty Agreement"
        : "Personal Loan Agreement";
    const { notifyLoanDocumentSigner } = require("./loan-application-notify");

    const deliveries = [];
    let signersChanged = false;
    for (const signer of targets) {
      let link = null;
      try {
        const tokenData = await flexxformsFetch(
          `/integrations/documents/${encodeURIComponent(docRow.flexxforms_document_id)}/signing-token`,
          {
            method: "POST",
            apiKey: ff.apiKey,
            body: {
              signerId: signer?.id || undefined,
              signerEmail: signer?.email || undefined,
              ttlSeconds: 604800,
            },
          }
        );
        link = tokenData?.signingUrl || null;
      } catch (_) {
        /* leave link null */
      }
      if (link) {
        signer.signingUrl = link;
        signersChanged = true;
      }
      const memberId = memberIdBySignerId.get(String(signer?.id)) ?? null;
      let notice = null;
      if (memberId) {
        notice = await Promise.resolve(
          notifyLoanDocumentSigner({
            memberId,
            signerName: signer.notifyName || signer.name || null,
            borrowerName: borrowerName || null,
            documentName,
            signingUrl: link || signer?.signingUrl || "",
            dedupeKey: `loan-doc-remind:${docRowId}:${memberId}:${Date.now()}`,
          })
        ).catch((err) => ({ error: err.message }));
      }
      deliveries.push({
        memberId,
        signer: signer?.email || null,
        label: signer?.label || null,
        signingUrl: link,
        result: notice,
      });
    }
    if (signersChanged) {
      db.prepare(`UPDATE loan_documents SET signers_json = ? WHERE id = ?`).run(
        JSON.stringify(signers),
        docRow.id
      );
    }
    return {
      docRowId: docRow.id,
      loanId: Number(loanId),
      status: nextStatus,
      deliveries,
    };
  });
}

/**
 * Remove a recorded signature (e.g. a blank/empty capture) so the signer can
 * sign again. Accepts a signature target id or a signer id; FlexxForms fires
 * document.updated which also corrects the local row via the webhook.
 */
async function clearLoanDocumentSignature(slug, loanId, docRowId, targetRef) {
  return runWithOrg(slug, async () => {
    const db = getDb();
    ensureLoanDocumentSchema(db);
    const docRow = db
      .prepare(
        `SELECT id, kind, status, signers_json, flexxforms_document_id
         FROM loan_documents WHERE id = ? AND loan_id = ?`
      )
      .get(Number(docRowId), Number(loanId));
    if (!docRow) throw new Error("Document not found for this loan");
    if (!docRow.flexxforms_document_id) throw new Error("Document is not linked to FlexxForms");
    const ff = getOrganizationFlexxForms(slug);
    if (!ff?.apiKey) throw new Error("FlexxForms is not connected");
    if (!targetRef) throw new Error("targetId or signerId is required");

    const cleared = await flexxformsFetch(
      `/integrations/documents/${encodeURIComponent(docRow.flexxforms_document_id)}/signatures/${encodeURIComponent(String(targetRef))}`,
      { method: "DELETE", apiKey: ff.apiKey }
    );
    const liveStatus =
      cleared?.signingStatus === "completed"
        ? "completed"
        : cleared?.signingStatus === "partially_signed"
          ? "partially_signed"
          : "pending";
    db.prepare(
      `UPDATE loan_documents
       SET status = ?, completed_at = CASE WHEN ? = 'completed' THEN completed_at ELSE NULL END
       WHERE id = ?`
    ).run(liveStatus, liveStatus, docRow.id);
    syncLoanDocumentLegacyColumns(db, Number(loanId));

    return {
      docRowId: docRow.id,
      loanId: Number(loanId),
      status: liveStatus,
      clearedSignerId: cleared?.clearedSignerId || null,
    };
  });
}

async function fetchFlexxFormsPdf(url, { apiKey } = {}) {
  const headers = { Accept: "application/pdf" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    let message = `FlexxForms download failed (${res.status})`;
    try {
      const data = await res.json();
      message = data?.error || message;
    } catch (_) {}
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return Buffer.from(await res.arrayBuffer());
}

function signedPdfPathFor(docRowId) {
  const path = require("path");
  return path.join(DATA_DIR, "uploads", "loan-documents", `doc-${docRowId}.pdf`);
}

/** Block-built docs have no source PDF to flatten server-side; print the
 *  signing view headlessly instead (same DOM signers see, signatures baked). */
async function renderSignViewPdf(documentId, apiKey) {
  const probe = await flexxformsFetch(
    `/integrations/documents/${encodeURIComponent(documentId)}/signing-token`,
    { method: "POST", apiKey, body: { ttlSeconds: 600 } }
  );
  const signUrl = probe?.signingUrl;
  if (!signUrl) throw new Error("Could not mint a signing token");
  const { launchBrowser } = require("./puppeteer-launch");
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1000, height: 1400 });
    await page.goto(`${signUrl}&embed=1`, {
      waitUntil: "networkidle2",
      timeout: 60000,
    });
    await page.waitForSelector(".document-preview-root", { timeout: 45000 });
    await page.emulateMediaType("print");
    return await page.pdf({ format: "Letter", printBackground: true });
  } finally {
    await browser.close();
  }
}

async function storeSignedPdfForDoc(db, docRowId, { url, documentId, apiKey } = {}) {
  try {
    const fs = require("fs");
    const path = require("path");
    let pdf = null;
    if (url) {
      try {
        pdf = await fetchFlexxFormsPdf(url);
      } catch (_) {
        /* fall through to headless render */
      }
    }
    if (!pdf && documentId && apiKey) {
      pdf = await renderSignViewPdf(documentId, apiKey);
    }
    if (!pdf) return false;
    const filePath = signedPdfPathFor(docRowId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, pdf);
    db.prepare(
      `UPDATE loan_documents
       SET signed_pdf_path = ?, signed_pdf_fetched_at = datetime('now')
       WHERE id = ?`
    ).run(filePath, docRowId);
    return true;
  } catch (err) {
    console.error("[loan-docs] signed PDF archive failed:", err.message);
    return false;
  }
}

async function getLoanDocumentSignedPdf(slug, loanId, docRowId) {
  return runWithOrg(slug, async () => {
    const db = getDb();
    ensureLoanDocumentSchema(db);
    const docRow = db
      .prepare(
        `SELECT id, kind, guarantor_name, flexxforms_document_id, status,
                signed_pdf_path
         FROM loan_documents WHERE id = ? AND loan_id = ?`
      )
      .get(Number(docRowId), Number(loanId));
    if (!docRow) throw new Error("Document not found for this loan");
    const title =
      docRow.kind === "guarantor"
        ? `Guaranty-${docRow.guarantor_name || "Guarantor"}`
        : "Loan-Agreement";
    const fileName = `Loan-${loanId}-${title.replace(/[^\w-]/g, "-")}-signed.pdf`;

    const fs = require("fs");
    if (docRow.signed_pdf_path && fs.existsSync(docRow.signed_pdf_path)) {
      return { buffer: fs.readFileSync(docRow.signed_pdf_path), fileName, status: docRow.status };
    }
    if (!docRow.flexxforms_document_id) {
      throw new Error("Document has no FlexxForms id");
    }
    const ff = getOrganizationFlexxForms(slug);
    if (!ff?.apiKey) throw new Error("FlexxForms is not connected");
    const url = `${getApiBase()}/integrations/documents/${encodeURIComponent(
      docRow.flexxforms_document_id
    )}/download`;
    let pdf;
    try {
      pdf = await fetchFlexxFormsPdf(url, { apiKey: ff.apiKey });
    } catch (err) {
      // Block-built documents carry no source PDF for the flatten route;
      // render the signing view headlessly instead.
      pdf = await renderSignViewPdf(docRow.flexxforms_document_id, ff.apiKey);
    }
    const path = require("path");
    const filePath = signedPdfPathFor(docRow.id);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, pdf);
    db.prepare(
      `UPDATE loan_documents
       SET signed_pdf_path = ?, signed_pdf_fetched_at = datetime('now')
       WHERE id = ?`
    ).run(filePath, docRow.id);
    return { buffer: pdf, fileName, status: docRow.status };
  });
}

function handleDocumentCompleted(slug, payload) {
  return runWithOrg(slug, async () => {
    const db = getDb();
    ensureLoanDocumentSchema(db);
    const data = payload?.data || payload;
    const meta = data.metadata || payload?.metadata || {};
    const loanId = Number(meta.loanId || meta.loan_id);
    const purpose = meta.purpose;
    const documentId = data.id || data.documentId || data.document_id;
    if (!loanId) return { ok: false, reason: "missing loanId" };

    // Verify live signing state before stamping completed: document.updated
    // and other documentId-bearing webhooks used to fall through to the
    // completion branch and mark unfinished documents complete.
    let liveStatus = null;
    let liveSignersJson = null;
    const ff = getOrganizationFlexxForms(slug);
    if (documentId && ff?.apiKey) {
      try {
        const detail = await flexxformsFetch(
          `/integrations/documents/${encodeURIComponent(documentId)}`,
          { apiKey: ff.apiKey }
        );
        liveStatus = detail?.signingStatus || detail?.status || null;
        if (Array.isArray(detail?.signers)) {
          liveSignersJson = JSON.stringify(
            detail.signers.map((s) => ({
              id: s?.id || null,
              label: s?.label || s?.role || s?.name || null,
              name: s?.name || null,
              email: s?.email || null,
              signingUrl: s?.signingUrl || s?.signing_url || null,
            }))
          );
        }
      } catch (_) {
        /* live check best-effort */
      }
    }
    const declaresCompleted =
      liveStatus === "completed" ||
      (!liveStatus &&
        (data.signingStatus === "completed" ||
          data.status === "completed" ||
          String(payload?.type || payload?.event || payload?.eventType || "")
            .toLowerCase()
            .includes("complete")));

    if (documentId) {
      const docRow = db
        .prepare(
          `SELECT id, kind, guarantor_name, signers_json, flexxforms_document_id
           FROM loan_documents
           WHERE loan_id = ? AND flexxforms_document_id = ? LIMIT 1`
        )
        .get(loanId, String(documentId));
      if (docRow) {
        if (!declaresCompleted) {
          const next =
            liveStatus === "partially_signed" ? "partially_signed" : "pending";
          db.prepare(
            `UPDATE loan_documents
             SET status = ?, completed_at = NULL,
                 signers_json = COALESCE(?, signers_json)
             WHERE id = ?`
          ).run(next, liveSignersJson, docRow.id);
          syncLoanDocumentLegacyColumns(db, loanId);
          return {
            ok: true,
            corrected: true,
            status: next,
            loanId,
            loanDocumentId: docRow.id,
          };
        }
        db.prepare(
          `UPDATE loan_documents
           SET status = 'completed', completed_at = datetime('now'),
               signers_json = COALESCE(?, signers_json)
           WHERE id = ?`
        ).run(liveSignersJson, docRow.id);
        syncLoanDocumentLegacyColumns(db, loanId);
        deliverExecutedDocumentCopies(db, {
          loanId,
          docRowId: docRow.id,
          kind: docRow.kind,
          signersJson: docRow.signers_json,
          documentName: data.documentName || data.name || docRow.kind || "Loan Document",
          downloadUrl: data.downloadUrl || data.download_url || null,
          documentId: String(documentId || ""),
          apiKey: ff?.apiKey,
          occurredAt: data.occurredAt || data.signedAt || null,
        });
        // Archive the signed copy locally: the webhook downloadUrl token
        // expires in 24h, so pull it now while it is still valid.
        await storeSignedPdfForDoc(db, docRow.id, {
          url: data.downloadUrl || data.download_url || null,
          documentId: docRow.flexxforms_document_id || String(documentId || ""),
          apiKey: ff?.apiKey,
        });
        return { ok: true, purpose, loanId, loanDocumentId: docRow.id };
      }
    }

    if (!declaresCompleted) {
      return { ok: true, ignored: true, reason: "document not completed" };
    }

    if (purpose === "guarantor" || (!purpose && documentId)) {
      const loan = getLoanDocuments(loanId);
      if (loan?.guarantorDocumentId && documentId && loan.guarantorDocumentId === documentId) {
        db.prepare(`UPDATE loans SET guarantor_doc_status = 'completed' WHERE id = ?`).run(loanId);
        return { ok: true, purpose: "guarantor", loanId };
      }
    }
    if (purpose === "borrower" || (!purpose && documentId)) {
      const loan = getLoanDocuments(loanId);
      if (loan?.borrowerDocumentId && documentId && loan.borrowerDocumentId === documentId) {
        db.prepare(`UPDATE loans SET borrower_doc_status = 'completed' WHERE id = ?`).run(loanId);
        return { ok: true, purpose: "borrower", loanId };
      }
    }
    if (purpose === "guarantor") {
      db.prepare(`UPDATE loans SET guarantor_doc_status = 'completed' WHERE id = ?`).run(loanId);
      return { ok: true, purpose: "guarantor", loanId };
    }
    if (purpose === "borrower") {
      db.prepare(`UPDATE loans SET borrower_doc_status = 'completed' WHERE id = ?`).run(loanId);
      return { ok: true, purpose: "borrower", loanId };
    }
    return { ok: false, reason: "unmatched document" };
  });
}

async function refreshLoanDocumentStatuses(slug, loanId) {
  const ff = getOrganizationFlexxForms(slug);
  if (!ff?.apiKey) return { refreshed: 0 };
  const docs = listLoanDocumentRows(loanId).filter((d) => d.documentId);
  if (!docs.length) return { refreshed: 0 };
  const db = getDb();
  ensureLoanDocumentSchema(db);
  let refreshed = 0;
  for (const doc of docs) {
    try {
      const data = await flexxformsFetch(
        `/integrations/documents/${encodeURIComponent(doc.documentId)}`,
        { apiKey: ff.apiKey }
      );
      const status = data?.signingStatus || data?.status || null;
      const signers = Array.isArray(data?.signers)
        ? data.signers.map((s) => ({
            id: s?.id || null,
            label: s?.label || s?.role || s?.name || null,
            name: s?.name || null,
            email: s?.email || null,
            signingUrl: s?.signingUrl || s?.signing_url || null,
          }))
        : null;
      const next = status === "completed" ? "completed" : status === "partially_signed" ? "partially_signed" : "pending";
      db.prepare(
        `UPDATE loan_documents
         SET status = ?, signers_json = COALESCE(?, signers_json),
             completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, datetime('now')) ELSE NULL END
         WHERE id = ?`
      ).run(next, signers ? JSON.stringify(signers) : null, next, doc.id);
      refreshed += 1;
    } catch (_) {
      /* best-effort per document */
    }
  }
  if (refreshed > 0) syncLoanDocumentLegacyColumns(db, Number(loanId));
  return { refreshed };
}

async function issueAllLoanDocuments(slug, loanId, { sessionUser = null, applicationId = null } = {}) {
  const result = await createLoanAgreementDocument(slug, loanId, "all", {
    sessionUser,
    applicationId,
  });
  return { ok: true, documents: result };
}

async function maybeAutoIssueLoanDocuments(slug, loanId, { sessionUser = null, applicationId = null } = {}) {
  const ff = getOrganizationFlexxForms(slug);
  if (!ff?.autoIssueLoanDocs || !ff?.apiKey) return { issued: false };
  try {
    const out = await issueAllLoanDocuments(slug, loanId, { sessionUser, applicationId });
    return { issued: true, documents: out.documents };
  } catch (err) {
    return { issued: false, error: err.message };
  }
}

async function handleWebhook(rawBody, headers) {
  const bodyText = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody || "");
  let payload;
  try {
    payload = JSON.parse(bodyText);
  } catch (_) {
    throw new Error("Invalid JSON body");
  }

  const org = resolveWebhookOrganization(payload, headers, bodyText);
  if (!org) throw new Error("Unknown Cooperative for FlexxForms webhook");

  const eventType =
    payload.type || payload.event || payload.eventType || payload.name || "";
  const normalized = String(eventType).toLowerCase();

  if (normalized.includes("form") && normalized.includes("submit")) {
    return { organizationSlug: org.slug, ...(await handleFormSubmitted(org.slug, payload)) };
  }
  if (
    normalized.includes("document") &&
    (normalized.includes("complete") ||
      normalized.includes("signed") ||
      (normalized.includes("updated") &&
        (payload?.data?.status === "completed" || payload?.status === "completed")))
  ) {
    return { organizationSlug: org.slug, ...(await handleDocumentCompleted(org.slug, payload)) };
  }

  // Fallback by payload shape
  if (payload.formId || payload.data?.formId || payload.submission) {
    return { organizationSlug: org.slug, ...(await handleFormSubmitted(org.slug, payload)) };
  }
  if (payload.documentId || payload.data?.documentId || payload.data?.status === "completed") {
    return { organizationSlug: org.slug, ...(await handleDocumentCompleted(org.slug, payload)) };
  }

  return { organizationSlug: org.slug, ok: true, ignored: true, eventType };
}

function listPendingApplications(slug) {
  return runWithOrg(slug, () => {
    const { listMembershipApplications } = require("./flexxforms-membership-service");
    return listMembershipApplications();
  });
}

function summarizePendingApplications(slug) {
  return runWithOrg(slug, () => {
    const { summarizeMembershipApplications } = require("./flexxforms-membership-service");
    return summarizeMembershipApplications();
  });
}

module.exports = {
  FLEXXFORMS_LOGIN_URL,
  FLEXXFORMS_EMBED_BASE,
  isProvisioningConfigured,
  ensureFlexxFormsSchema,
  ensureLoanDocumentSchema,
  getOrganizationFlexxForms,
  updateOrganizationFlexxForms,
  getFlexxFormsAdminView,
  getFlexxFormsPublicConfig,
  resolveFlexxFormsAdminEmail,
  provisionFlexxFormsForOrganization,
  provisionOrganization,
  retryProvision,
  listIntegrationForms,
  listIntegrationDocumentTemplates,
  saveFormDocumentIds,
  getLoanDocuments,
  createLoanAgreementDocument,
  issueAllLoanDocuments,
  maybeAutoIssueLoanDocuments,
  previewLoanSigningDocuments,
  refreshLoanDocumentStatuses,
  computeLoanSigningState,
  listLoanDocumentRows,
  resendExecutedDocumentCopies,
  remindPendingDocumentSigners,
  clearLoanDocumentSignature,
  getLoanDocumentSignedPdf,
  handleWebhook,
  reprocessMembershipApplicationWithFetch,
  listPendingApplications,
  summarizePendingApplications,
  findOrganizationByWebhookSecret,
  approveMembershipApplication: async (slug, applicationId, userId) =>
    runWithOrg(slug, () => {
      const { approveMembershipApplication } = require("./flexxforms-membership-service");
      return approveMembershipApplication(applicationId, userId);
    }),
  verifyMembershipDeposits: async (slug, applicationId, options) =>
    runWithOrg(slug, () => {
      const { verifyMembershipDeposits } = require("./flexxforms-membership-service");
      return verifyMembershipDeposits(applicationId, options);
    }),
};
