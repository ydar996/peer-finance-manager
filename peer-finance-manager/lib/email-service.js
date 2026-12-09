const nodemailer = require("nodemailer");
const { trace } = require("./trace-log");

function isRelayConfigured() {
  return Boolean(
    process.env.EMAIL_RELAY_URL &&
      process.env.EMAIL_RELAY_SECRET &&
      process.env.SMTP_FROM
  );
}

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}

function isEmailConfigured() {
  return isRelayConfigured() || isSmtpConfigured();
}

let smtpTransport = null;
function getSmtpTransport() {
  if (!isSmtpConfigured()) return null;
  if (!smtpTransport) {
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = process.env.SMTP_SECURE === "true" || port === 465;
    smtpTransport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure,
      pool: true,
      maxConnections: 3,
      maxMessages: 200,
      auth:
        process.env.SMTP_USER && process.env.SMTP_PASS
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
    });
    smtpTransport.on("error", () => {
      smtpTransport = null;
    });
  }
  return smtpTransport;
}

function resolveFromName(explicit) {
  if (explicit && String(explicit).trim()) {
    return String(explicit).trim();
  }
  try {
    const { getOrgSlugOrNull } = require("./org-context");
    const slug = getOrgSlugOrNull();
    if (slug) {
      const { getOrganization } = require("./organization-service");
      const org = getOrganization(slug);
      const name = org?.smtpFromName || org?.name;
      if (name) return String(name).trim();
    }
  } catch (_) {
    /* fall back to env default */
  }
  return process.env.SMTP_FROM_NAME || "Peer Finance Manager";
}

function resolveFromAddress(explicit) {
  if (explicit && String(explicit).includes("@")) {
    return String(explicit).trim().toLowerCase();
  }
  try {
    const { getOrgSlugOrNull } = require("./org-context");
    const slug = getOrgSlugOrNull();
    if (slug) {
      const { getOrganization } = require("./organization-service");
      const custom = getOrganization(slug)?.smtpFromAddress;
      if (custom && String(custom).includes("@")) {
        return String(custom).trim().toLowerCase();
      }
    }
  } catch (_) {
    /* fall back to env default */
  }
  return process.env.SMTP_FROM;
}

function resolveReplyTo(explicit) {
  if (explicit && String(explicit).includes("@")) {
    return String(explicit).trim();
  }
  try {
    const { getOrgSlugOrNull } = require("./org-context");
    const slug = getOrgSlugOrNull();
    if (slug) {
      const { getOrganization } = require("./organization-service");
      const email =
        getOrganization(slug)?.adminEmail || getOrganization(slug)?.admin_email;
      if (email && String(email).includes("@")) return String(email).trim();
    }
  } catch (_) {
    /* optional */
  }
  return null;
}

function formatFromAddress(fromName, fromAddress) {
  const address = resolveFromAddress(fromAddress);
  const name = resolveFromName(fromName);
  return `"${name.replace(/"/g, "")}" <${address}>`;
}

async function sendViaRelay({ to, subject, text, html, fromName, fromAddress, replyTo }) {
  const response = await fetch(process.env.EMAIL_RELAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-PFM-Relay-Secret": process.env.EMAIL_RELAY_SECRET,
    },
    body: JSON.stringify({
      to,
      subject,
      text,
      html,
      from: resolveFromAddress(fromAddress),
      fromName: resolveFromName(fromName),
      replyTo: resolveReplyTo(replyTo) || undefined,
    }),
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      (payload && payload.error) ||
      `Relay HTTP ${response.status}`;
    throw new Error(message);
  }

  if (!payload || payload.ok !== true) {
    throw new Error((payload && payload.error) || "Relay send failed");
  }

  return { sent: true, to, via: "relay" };
}

async function sendEmail({ to, subject, text, html, fromName, fromAddress, replyTo }) {
  if (!isEmailConfigured()) {
    trace.warn("Email skipped — not configured", { to, subject });
    return { sent: false, skipped: true, reason: "not_configured" };
  }

  if (isRelayConfigured()) {
    const result = await sendViaRelay({ to, subject, text, html, fromName, fromAddress, replyTo });
    return result;
  }

  const transport = getSmtpTransport();
  await transport.sendMail({
    from: formatFromAddress(fromName, fromAddress),
    replyTo: resolveReplyTo(replyTo) || undefined,
    to,
    subject,
    text,
    html,
  });
  return { sent: true, to, via: "smtp" };
}

function resolveSenderIdentity() {
  return {
    from: resolveFromAddress(),
    fromName: resolveFromName(),
    replyTo: resolveReplyTo(),
    via: isRelayConfigured() ? "relay" : isSmtpConfigured() ? "smtp" : null,
  };
}

module.exports = {
  isEmailConfigured,
  isRelayConfigured,
  isSmtpConfigured,
  resolveSenderIdentity,
  sendEmail,
};
