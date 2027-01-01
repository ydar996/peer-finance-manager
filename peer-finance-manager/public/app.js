let fmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const PLACEHOLDER_PHOTO = "/placeholder-avatar.svg";
const SESSION_KEY = "pfm_session";
const PLATFORM_SESSION_KEY = "pfm_platform_session";
const ORG_SLUG_KEY = "pfm_org_slug";
const DEFAULT_ORG_SLUG = "";
// Session rides on the HttpOnly pfm_session cookie. sessionToken/platformToken
// stay in memory as a Bearer fallback for contexts where the cookie cannot be
// set; they are never persisted to storage (localStorage tokens were an
// XSS-readable session store).
let sessionToken = "";
let platformToken = "";
localStorage.removeItem(SESSION_KEY);
localStorage.removeItem(PLATFORM_SESSION_KEY);
let currentUser = null;
let platformUser = null;
let cooperativeTimezone = "America/Los_Angeles";
let timezoneOptionsLoaded = false;
let countryProfile = {
  code: "US",
  name: "United States",
  currency: "USD",
  currencySymbol: null,
  locale: "en-US",
  dateFormat: "MDY",
  dateFormatLabel: "MM/DD/YYYY",
  paymentRailLabel: "Zelle/Bank",
  bankInstitutions: [],
  states: [],
  statementHint: "",
};

function moneyFormatterFor(profile) {
  const locale = profile?.locale || "en-US";
  const currency = profile?.currency || "USD";
  const symbol = profile?.currencySymbol || null;
  if (symbol) {
    const numberFormat = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return {
      format: (value) => `${symbol}${numberFormat.format(Math.abs(Number(value) || 0))}`,
    };
  }
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
}

function applyCountryProfile(profile) {
  if (!profile?.code) return;
  countryProfile = profile;
  fmt = moneyFormatterFor(profile);
  const currencyInput = $("#newBankAccountCurrency");
  if (currencyInput && (!currencyInput.value || currencyInput.value === "USD" || currencyInput.dataset.autoCurrency === "1")) {
    currencyInput.value = profile.currency || "USD";
    currencyInput.placeholder = profile.currency || "USD";
    currencyInput.dataset.autoCurrency = "1";
  }
  const hint = $("#countryStatementHint");
  if (hint) hint.textContent = profile.statementHint || "";
  const dateHint = $("#countryDateFormatHint");
  if (dateHint) {
    dateHint.textContent =
      profile.dateFormat === "DMY"
        ? "Nigeria uses DD/MM/YYYY (for example 21/08/2026). Import reads statement dates in this order."
        : "United States uses MM/DD/YYYY (for example 08/21/2026). Import reads statement dates in this order.";
  }
  const aliasHint = $("#paymentAliasHint");
  if (aliasHint) {
    aliasHint.textContent =
      profile.code === "NG"
        ? "When your bank shows a different name than the member ledger, map it here. Use the name exactly as it appears on the statement. Separate multiple names with commas. Set Default Type when the bank description does not say contribution or loan (e.g. payer name only)."
        : "When Zelle or your bank shows a different name than the member ledger, map it here. Use the name exactly as it appears on the statement. Separate multiple names with commas. Set Default Type when the bank description does not say contribution or loan (e.g. payer name only).";
  }
  populateCountrySelect($("#cooperativeCountry"), profile.code);
  applyPaymentRailLabels(profile);
  applyDepositInstrumentLabelToUi();
  initSuggestPickers();
}

function applyDepositInstrumentLabelToUi() {
  const instrument = depositInstrumentLabel();
  const navLink = document.querySelector('a[href="#recordSectionCdBalance"]');
  if (navLink) navLink.textContent = `${instrument} Account`;
  const summary = document.querySelector("#recordSectionCdBalance > summary");
  if (summary) summary.textContent = `${instrument} Account Balance and Term`;
  const hint = document.querySelector(
    "#recordSectionCdBalance .profile-disclosure-body > .subtle"
  );
  if (hint) {
    hint.textContent = `When a ${instrument} is new or rolls over, enter the beginning balance, annual rate, APY, renewal date, and maturity date for the new term. Set Beginning Balance (This Term) to the principal on the renewal date.`;
  }
  const current = $("#cdBalanceCurrent");
  if (current && current.textContent.startsWith("Loading")) {
    current.textContent = `Loading Current ${instrument} Balance…`;
  }
  const button = document.querySelector("#cdBalanceForm button[type='submit']");
  if (button) button.textContent = `Save ${instrument} Balance and Term`;
  const recordHint = document.querySelector("#panel-record .hint .hint-line:first-child");
  if (recordHint) {
    recordHint.textContent = `Register Members, Record Contributions, Withdrawals, Distributions, Membership Fees, Loans, Loan Repayments, ${instrument} Balance Updates, and Expenses: All Without Excel.`;
  }
}

function paymentRailHeading() {
  return countryProfile.code === "NG"
    ? `Payments (${countryProfile.paymentRailLabel})`
    : "Payments (Zelle/Bank)";
}

function paymentRailNameLabel() {
  return countryProfile.code === "NG" ? `${countryProfile.paymentRailLabel} Name` : "Bank/Zelle Name";
}

function applyPaymentRailLabels(profile) {
  const isNg = profile?.code === "NG";
  document.querySelectorAll("[data-payment-rail]").forEach((el) => {
    const kind = el.getAttribute("data-payment-rail");
    if (isNg) {
      el.textContent = kind === "optional" ? "Bank Transfer Name (Optional)" : "Bank Transfer Name";
    } else {
      el.textContent = kind === "optional" ? "Zelle/Bank Name (Optional)" : "Zelle/Bank Name";
    }
  });
  document.querySelectorAll("[data-district-label]").forEach((el) => {
    el.textContent = profile?.districtLabel || (isNg ? "LGA" : "County/District");
  });
}

function coopCopy(text) {
  if (text == null || text === "") return text;
  return String(text)
    .replace(/\bcooperatives\b(?![-])/g, "Cooperatives")
    .replace(/\bcooperative\b(?![-])/g, "Cooperative");
}

const APP_NOTICE_ICONS = {
  info: "i",
  success: "✓",
  warning: "!",
  danger: "×",
};

let appNoticeResolver = null;

function formatAppNoticeMessage(message) {
  return coopCopy(String(message ?? ""));
}

function setAppNoticeVariant(variant) {
  const card = $("#appNoticeCard");
  const icon = $("#appNoticeIcon");
  if (!card) return;
  card.className = `app-notice-card variant-${variant}`;
  if (icon) {
    icon.textContent = APP_NOTICE_ICONS[variant] || APP_NOTICE_ICONS.info;
    icon.classList.remove("hidden");
  }
}

function closeAppNotice(result) {
  $("#appNoticeModal")?.classList.add("hidden");
  const input = $("#appNoticeInput");
  if (input) input.value = "";
  const resolve = appNoticeResolver;
  appNoticeResolver = null;
  if (resolve) resolve(result);
}

function openAppNotice({
  title = "Notice",
  message = "",
  variant = "info",
  confirmLabel = "OK",
  cancelLabel = "Cancel",
  showCancel = false,
  input = false,
  inputLabel = "",
  inputDefault = "",
  inputType = "text",
} = {}) {
  return new Promise((resolve) => {
    const modal = $("#appNoticeModal");
    const titleEl = $("#appNoticeTitle");
    const messageEl = $("#appNoticeMessage");
    const confirmBtn = $("#appNoticeConfirm");
    const cancelBtn = $("#appNoticeCancel");
    const inputWrap = $("#appNoticeInputWrap");
    const inputLabelEl = $("#appNoticeInputLabel");
    const inputEl = $("#appNoticeInput");
    if (!modal || !titleEl || !messageEl || !confirmBtn || !cancelBtn) {
      resolve(showCancel ? false : undefined);
      return;
    }
    appNoticeResolver = resolve;
    setAppNoticeVariant(variant);
    titleEl.textContent = coopCopy(title);
    messageEl.textContent = formatAppNoticeMessage(message);
    confirmBtn.textContent = coopCopy(confirmLabel);
    cancelBtn.textContent = coopCopy(cancelLabel);
    cancelBtn.classList.toggle("hidden", !showCancel);
    if (inputWrap && inputEl) {
      inputWrap.classList.toggle("hidden", !input);
      if (inputLabelEl) inputLabelEl.textContent = coopCopy(inputLabel || "");
      inputEl.type = inputType;
      inputEl.value = inputDefault ?? "";
    }
    modal.classList.remove("hidden");
    (input && inputEl ? inputEl : confirmBtn).focus();
    if (input && inputEl) inputEl.select();
  });
}

function appAlert(message, { title = "Notice", variant = "info" } = {}) {
  return openAppNotice({ title, message, variant, confirmLabel: "OK", showCancel: false });
}

function appConfirm(message, { title = "Confirm", variant = "warning", confirmLabel = "Confirm", cancelLabel = "Cancel" } = {}) {
  return openAppNotice({
    title,
    message,
    variant,
    confirmLabel,
    cancelLabel,
    showCancel: true,
  }).then((ok) => Boolean(ok));
}

// Surface subscription-blocked writes as a prominent alert instead of a
// quiet red status line that is easy to miss. The server returns 402 with
// { error, subscriptionStatus } when a Cooperative's subscription gates a
// write; every fetch path benefits from this single interceptor.
const __pfmFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const res = await __pfmFetch(...args);
  try {
    if (res.status === 402 && String(res.headers.get("content-type") || "").includes("application/json")) {
      const data = await res.clone().json();
      if (data?.subscriptionStatus || /subscription/i.test(data?.error || "")) {
        void appAlert(
          `${data.error || "Your Cooperative's subscription is inactive, so changes cannot be saved."}`,
          { title: "Subscription Required", variant: "warning" }
        );
      }
    }
  } catch (_) {
    /* never block the caller */
  }
  return res;
};

function appPrompt(message, { title = "Input", variant = "info", label = "", defaultValue = "", confirmLabel = "OK", cancelLabel = "Cancel" } = {}) {
  return openAppNotice({
    title,
    message,
    variant,
    confirmLabel,
    cancelLabel,
    showCancel: true,
    input: true,
    inputLabel: label || message,
    inputDefault: defaultValue,
  }).then((value) => (value === false ? null : value));
}

function appToast(message, { title = "", variant = "info", durationMs = 5200 } = {}) {
  const stack = $("#appToastStack");
  if (!stack) return;
  const toast = document.createElement("div");
  toast.className = `app-toast variant-${variant}`;
  toast.innerHTML = `
    <div class="app-toast-icon" aria-hidden="true">${escapeHtml(APP_NOTICE_ICONS[variant] || APP_NOTICE_ICONS.info)}</div>
    <div class="app-toast-body">
      ${title ? `<p class="app-toast-title">${escapeHtml(coopCopy(title))}</p>` : ""}
      <p class="app-toast-message">${escapeHtml(formatAppNoticeMessage(message))}</p>
    </div>
    <button type="button" class="app-toast-close" aria-label="Dismiss">×</button>`;
  const dismiss = () => {
    toast.remove();
  };
  toast.querySelector(".app-toast-close")?.addEventListener("click", dismiss);
  stack.appendChild(toast);
  if (durationMs > 0) setTimeout(dismiss, durationMs);
}

function initAppNoticeModal() {
  $("#appNoticeConfirm")?.addEventListener("click", () => {
    const inputWrap = $("#appNoticeInputWrap");
    const inputEl = $("#appNoticeInput");
    const withInput = inputWrap && !inputWrap.classList.contains("hidden") && inputEl;
    closeAppNotice(withInput ? inputEl.value : true);
  });
  $("#appNoticeCancel")?.addEventListener("click", () => closeAppNotice(false));
  $("#appNoticeModal")?.addEventListener("click", (e) => {
    if (e.target?.id === "appNoticeModal") closeAppNotice(false);
  });
  $("#appNoticeInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      closeAppNotice(e.target.value);
    }
  });
  document.addEventListener("keydown", (e) => {
    const modal = $("#appNoticeModal");
    if (!modal || modal.classList.contains("hidden")) return;
    if (e.key === "Escape") closeAppNotice(false);
  });
}

const TIMEZONE_SELECT_PRIORITY = [
  "America/Los_Angeles",
  "America/Denver",
  "America/Phoenix",
  "America/Chicago",
  "America/New_York",
  "America/Anchorage",
  "Pacific/Honolulu",
  "UTC",
  "Europe/London",
  "Europe/Paris",
  "Africa/Lagos",
];

let activeTab = null;
let selectedMemberId = null;
let pendingAccountPanel = null;
let loadedProfileMemberId = null;
let membersListRequestId = 0;
let membersListCache = [];
let memberSearchQuery = "";
let profileRequestId = 0;
let bookDetailRequestId = 0;
let activeBookDetail = null;
let activeBookDetailSlug = null;
let booksRequestId = 0;
let loansRequestId = 0;
let loanDetailRequestId = 0;
let myAccountRequestId = 0;
let recordTabRequestId = 0;
let profileFormRequestId = 0;

function applyCooperativeTimezone(timeZone) {
  cooperativeTimezone = timeZone || "America/Los_Angeles";
}

let countrySelectOptions = [
  { code: "US", name: "United States" },
  { code: "NG", name: "Nigeria" },
];
let countryCatalogLoaded = false;

function populateCountrySelect(select, selected) {
  if (!select) return;
  const current = selected || select.value || "US";
  select.innerHTML = countrySelectOptions
    .map((row) => `<option value="${escapeHtml(row.code)}">${escapeHtml(row.name)}</option>`)
    .join("");
  select.value = countrySelectOptions.some((row) => row.code === current) ? current : "US";
}

async function loadCountryCatalog() {
  if (!countryCatalogLoaded) {
    try {
      const res = await nativeFetch("/api/countries");
      const data = await res.json();
      if (Array.isArray(data.countries) && data.countries.length) {
        countrySelectOptions = data.countries.map((row) => ({
          code: row.code,
          name: row.name,
        }));
      }
    } catch (_) {
      /* keep US/NG fallback so Register still works if the API is waking */
    }
    countryCatalogLoaded = true;
  }
  populateCountrySelect($("#cooperativeCountry"), countryProfile.code);
  const registerCountryParam = new URLSearchParams(window.location.search).get("country");
  const registerCountry =
    registerCountryParam &&
    countrySelectOptions.some((row) => row.code === registerCountryParam.toUpperCase())
      ? registerCountryParam.toUpperCase()
      : undefined;
  populateCountrySelect(
    document.querySelector("#registerOrganizationForm select[name='countryCode']"),
    registerCountry
  );
}

function populateTimezoneSelect(select, timezones, selected) {
  if (!select) return;
  const entries = (timezones || []).map((row) =>
    typeof row === "string" ? { id: row, label: row.replace(/_/g, " ") } : row
  );
  if (!entries.length) return;

  if (select.dataset.populated !== "1") {
    select.innerHTML = "";
    const ids = new Set(entries.map((row) => row.id));
    const appendOption = (parent, row) => {
      const opt = document.createElement("option");
      opt.value = row.id;
      opt.textContent = row.label || row.id.replace(/_/g, " ");
      parent.appendChild(opt);
    };

    for (const id of TIMEZONE_SELECT_PRIORITY) {
      if (!ids.has(id)) continue;
      appendOption(select, entries.find((row) => row.id === id));
    }

    const rest = entries
      .filter((row) => !TIMEZONE_SELECT_PRIORITY.includes(row.id))
      .sort((a, b) => a.label.localeCompare(b.label));
    if (rest.length) {
      const group = document.createElement("optgroup");
      group.label = "All time zones";
      rest.forEach((row) => appendOption(group, row));
      select.appendChild(group);
    }
    select.dataset.populated = "1";
  }

  if (selected) {
    const hasOption = [...select.options].some((opt) => opt.value === selected);
    if (!hasOption) {
      const opt = document.createElement("option");
      opt.value = selected;
      opt.textContent = selected.replace(/_/g, " ");
      select.insertBefore(opt, select.firstChild);
    }
    select.value = selected;
  }
}

async function ensureTimezoneOptions(selected) {
  const select = $("#cooperativeTimezone");
  if (!select || (timezoneOptionsLoaded && select.dataset.populated === "1")) {
    if (selected) populateTimezoneSelect(select, [], selected);
    return;
  }
  const res = await fetch("/api/settings/timezones");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to load time zones");
  populateTimezoneSelect(select, data.timezones, selected || data.cooperativeTimezone);
  applyCooperativeTimezone(selected || data.cooperativeTimezone);
  timezoneOptionsLoaded = true;
}

function setButtonBusy(button, busy, busyLabel = "Loading…") {
  if (!button) return;
  if (busy) {
    if (!button.dataset.busyLabel) button.dataset.busyLabel = button.textContent;
    button.disabled = true;
    button.textContent = busyLabel;
  } else {
    button.disabled = false;
    if (button.dataset.busyLabel) {
      button.textContent = button.dataset.busyLabel;
      delete button.dataset.busyLabel;
    }
  }
}

const nativeFetch = window.fetch.bind(window);
window.fetch = function patchedFetch(url, options = {}) {
  const path = typeof url === "string" ? url : url?.url || "";
  if (
    path.startsWith("/api/") &&
    !path.startsWith("/api/auth/login") &&
    !path.startsWith("/api/platform/auth/login")
  ) {
    const headers = new Headers(options.headers || {});
    if (path.startsWith("/api/platform/") && platformToken) {
      headers.set("Authorization", `Bearer ${platformToken}`);
    } else if (sessionToken && !path.startsWith("/api/platform/")) {
      headers.set("Authorization", `Bearer ${sessionToken}`);
    }
    return nativeFetch(url, { ...options, headers });
  }
  return nativeFetch(url, options);
};

function getPublicPageInfo() {
  const path = window.location.pathname.replace(/\/$/, "") || "/";
  const match = path.match(/^\/c\/([^/]+)\/(about|bylaws)$/i);
  if (!match) return null;
  return { slug: decodeURIComponent(match[1]).toLowerCase(), page: match[2].toLowerCase() };
}

function isPublicPagePath() {
  return !!getPublicPageInfo();
}

function getPortalFromPath() {
  const publicInfo = getPublicPageInfo();
  if (publicInfo) return publicInfo.page === "bylaws" ? "public-bylaws" : "public-about";
  const path = window.location.pathname.replace(/\/$/, "") || "/";
  if (path === "/register") return "register";
  if (path === "/platform") return "platform";
  if (path === "/set-password") return "set-password";
  if (path === "/admin") return "admin";
  if (path === "/staff") return "staff";
  return "member";
}

function getEmailNoticeIdFromUrl() {
  try {
    const raw = new URLSearchParams(window.location.search).get("emailNotice");
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch (_) {
    return null;
  }
}

function isEmailNoticeStandalone() {
  return Boolean(getEmailNoticeIdFromUrl());
}

function emailNoticeHref(batchId) {
  return `/admin?emailNotice=${encodeURIComponent(batchId)}`;
}

const APP_NAME = "Peer Finance Manager";

function applyAppBranding() {
  document.querySelectorAll(".org-brand").forEach((el) => {
    el.textContent = APP_NAME;
  });
}

function applyOrganizationBranding(organizationName) {
  applyAppBranding();

  const orgName = String(organizationName || "").trim();
  const appSubtitle = $("#appOrgSubtitle");
  if (appSubtitle) {
    appSubtitle.textContent = orgName
      ? `${orgName}: Cooperative Asset Management: Member Contributions Accounts, Loan Accounts, and Books`
      : "Cooperative Asset Management: Member Contributions Accounts, Loan Accounts, and Books";
  }
  const sidebarOrg = $("#sidebarOrgName");
  if (sidebarOrg) {
    sidebarOrg.textContent = orgName;
    sidebarOrg.hidden = !orgName;
  }

  document.querySelectorAll(".org-cooperative-name").forEach((el) => {
    if (orgName) {
      el.textContent = orgName;
      el.classList.remove("hidden");
    } else {
      el.textContent = "";
      el.classList.add("hidden");
    }
  });
}

function rememberOrgSlug(slug) {
  if (slug) localStorage.setItem(ORG_SLUG_KEY, slug);
}

function preferredOrgSlug() {
  return localStorage.getItem(ORG_SLUG_KEY) || DEFAULT_ORG_SLUG;
}

function fillOrgSlugInputs(slug = preferredOrgSlug(), { force = false } = {}) {
  document.querySelectorAll(".org-slug-input").forEach((input) => {
    if (force || !input.value) input.value = slug || "";
  });
  refreshOrganizationPreview(slug);
}

async function refreshPublicOrgLinks(slug) {
  const normalized = String(slug || "").trim().toLowerCase();
  const containers = document.querySelectorAll(".public-org-links, #memberPublicLinks");
  if (!normalized) {
    containers.forEach((el) => el.classList.add("hidden"));
    return;
  }
  try {
    const res = await nativeFetch(`/api/public/organizations/${encodeURIComponent(normalized)}`);
    const data = await res.json();
    if (!res.ok) {
      containers.forEach((el) => el.classList.add("hidden"));
      return;
    }
    document.querySelectorAll(".public-about-link").forEach((link) => {
      link.href = data.publicAboutUrl || `/c/${encodeURIComponent(normalized)}/about`;
      link.classList.toggle("hidden", !data.aboutAvailable);
    });
    document.querySelectorAll(".public-bylaws-link").forEach((link) => {
      link.href = data.publicBylawsUrl || `/c/${encodeURIComponent(normalized)}/bylaws`;
      link.classList.toggle("hidden", !data.bylawsAvailable);
    });
    document.querySelectorAll(".public-apply-link").forEach((link) => {
      link.href = data.publicApplyUrl
        ? data.publicApplyUrl + (data.publicApplyUrl.includes("?") ? "" : "?from=about")
        : `/c/${encodeURIComponent(normalized)}/apply?from=about`;
      link.classList.toggle("hidden", !data.applyAvailable);
    });
    document.querySelectorAll(".public-apply-sep").forEach((el) => {
      el.classList.toggle("hidden", !data.applyAvailable);
    });
    containers.forEach((el) => {
      el.classList.toggle(
        "hidden",
        !data.aboutAvailable && !data.bylawsAvailable && !data.applyAvailable
      );
    });
  } catch (_) {
    containers.forEach((el) => el.classList.add("hidden"));
  }
}

async function refreshOrganizationPreview(slug) {
  const normalized = String(slug || "").trim().toLowerCase();
  if (!normalized) {
    applyOrganizationBranding(null);
    await refreshPublicOrgLinks("");
    return;
  }
  try {
    const res = await nativeFetch(`/api/organizations/lookup?slug=${encodeURIComponent(normalized)}`);
    const data = await res.json();
    if (res.ok) applyOrganizationBranding(data.organization.name);
    else applyOrganizationBranding(null);
  } catch (_) {
    applyOrganizationBranding(null);
  }
  await refreshPublicOrgLinks(normalized);
}

function userMatchesPortal(user, portal) {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (portal === "admin") {
    // Exco members granted dashboard access sign in here for the
    // dashboard-only view (flag comes from /api/auth/me).
    return user.role === "admin" || (user.role === "member" && Boolean(user.excoDashboard));
  }
  if (portal === "staff") return user.role === "staff";
  if (portal === "member") return user.role === "member";
  return false;
}

// Effective role for UI gating: a member on the admin portal with an active
// exco dashboard grant behaves as "exco" (books dashboard + committee view).
function effectiveRole() {
  if (
    currentUser?.role === "member" &&
    currentUser.excoDashboard &&
    getPortalFromPath() === "admin"
  ) {
    return "exco";
  }
  return currentUser?.role || "";
}

function hideAllScreens() {
  $("#loginScreenMember")?.classList.add("hidden");
  $("#loginScreenStaff")?.classList.add("hidden");
  $("#loginScreenAdmin")?.classList.add("hidden");
  $("#loginScreenPlatform")?.classList.add("hidden");
  $("#registerScreen")?.classList.add("hidden");
  $("#changePasswordScreen")?.classList.add("hidden");
  $("#setPasswordScreen")?.classList.add("hidden");
  $("#membershipApplyScreen")?.classList.add("hidden");
  $("#appShell")?.classList.add("hidden");
  $("#platformShell")?.classList.add("hidden");
  $("#publicShell")?.classList.add("hidden");
  $("#bootSplash")?.classList.add("hidden");
}

function showLoginForPortal(portal = getPortalFromPath(), message = "", { probing = false } = {}) {
  if (portal === "set-password") {
    hideAllScreens();
    $("#setPasswordScreen")?.classList.remove("hidden");
    const params = new URLSearchParams(window.location.search);
    if (params.get("scope") === "platform") {
      const card = $("#setPasswordScreen .login-card");
      if (card) {
        const sub = card.querySelector(".subtle");
        if (sub) sub.textContent = "This Link Works Once and Expires in 1 Hour.";
      }
      const brandSub = $("#setPasswordScreen .login-brand-sub");
      if (brandSub) brandSub.textContent = "One-Time Link: Choose the Password for Your Platform Administrator Account";
    }
    if (!params.get("token")) {
      const status = $("#setPasswordStatus");
      if (status) {
        setFormStatus(
          status,
          "This link is missing its token. Open the full link from your email, or ask your Cooperative administrator for a new one.",
          false
        );
      }
      $("#setPasswordForm")?.classList.add("hidden");
    }
    return;
  }
  if (portal === "register") {
    hideAllScreens();
    $("#registerScreen")?.classList.remove("hidden");
    resetRegisterOrganizationForm();
    loadCountryCatalog();
    return;
  }
  hideAllScreens();
  const screenId =
    portal === "platform"
      ? "loginScreenPlatform"
      : portal === "admin"
        ? "loginScreenAdmin"
        : portal === "staff"
          ? "loginScreenStaff"
          : "loginScreenMember";
  const screen = $(`#${screenId}`);
  screen?.classList.remove("hidden");
  screen?.classList.toggle("login-probing", probing);
  if (portal === "platform") setPlatformForgotMode(false);
  const status = document.querySelector(`[data-login-status="${portal}"]`);
  if (status && message) setFormStatus(status, message, false);
  else if (status) status.textContent = "";
  fillOrgSlugInputs();
}

function showChangePassword(voluntary = false) {
  hideAllScreens();
  $("#changePasswordScreen")?.classList.remove("hidden");
  const cancel = $("#changePasswordCancel");
  if (cancel) cancel.classList.toggle("hidden", !voluntary);
}

function showApp() {
  hideAllScreens();
  $("#appShell")?.classList.remove("hidden");
  if (currentUser?.organizationName) applyOrganizationBranding(currentUser.organizationName);
  if (currentUser?.organizationSlug) refreshPublicOrgLinks(currentUser.organizationSlug);
}

function showPublicShell() {
  hideAllScreens();
  $("#publicShell")?.classList.remove("hidden");
}

function roleLabel(role) {
  if (role === "admin") return "Administrator";
  if (role === "staff") return "Staff (Read-Only)";
  if (role === "member") return "Member";
  if (role === "exco") return "Executive Committee";
  return role;
}

function sessionIdentityLabel(user) {
  const role = roleLabel(user?.role);
  const name = String(user?.displayName || "").trim();
  if (name && name.toLowerCase() !== String(role || "").toLowerCase()) return name;
  return user?.email || user?.username || "";
}

function applyRoleUi() {
  const role = effectiveRole();
  document.querySelectorAll("#mainTabs .tab").forEach((tab) => {
    const roles = (tab.dataset.roles || "").split(",").map((r) => r.trim());
    tab.classList.toggle("hidden", !roles.includes(role));
  });

  let banner = $("#readonlyBanner");
  if (role === "staff" || role === "exco") {
    const text =
      role === "staff"
        ? "You Are Signed In With a Read-Only Staff Account. Contact the Administrator to Record Changes."
        : "You Are Signed In as a Member of the Executive Committee With Dashboard-Only Access.";
    if (!banner) {
      banner = document.createElement("p");
      banner.id = "readonlyBanner";
      banner.className = "readonly-banner";
      banner.textContent = text;
      $("#mainTabs")?.insertAdjacentElement("afterend", banner);
    } else {
      banner.textContent = text;
    }
  } else if (banner) {
    banner.remove();
  }

  const sessionUser = $("#sessionUser");
  if (sessionUser && currentUser) {
    sessionUser.textContent = sessionIdentityLabel(currentUser);
  }
  const sessionRole = $("#sessionRole");
  if (sessionRole && currentUser) {
    const label = roleLabel(role);
    sessionRole.textContent = label ? `${label}:` : "";
  }

  const requestedTab = new URLSearchParams(window.location.search).get("tab");
  if (isEmailNoticeStandalone() && role === "admin") {
    /* Standalone email notice tab: skip the default workspace tab. */
  } else if (role === "member") {
    switchTab(requestedTab && tabAllowedForRole(requestedTab, role) ? requestedTab : "my-account");
  } else if (role === "admin" || role === "staff" || role === "exco") {
    switchTab(requestedTab && tabAllowedForRole(requestedTab, role) ? requestedTab : "books");
  }

  $("#appShell")?.classList.toggle("member-portal", role === "member");

  const registerBtn = $("#goRegisterMemberBtn");
  if (registerBtn) registerBtn.classList.toggle("hidden", role !== "admin");

  document.querySelectorAll(".admin-only-report-settings").forEach((el) => {
    el.classList.toggle("hidden", role !== "admin");
  });

  if (role === "admin") {
    refreshAdminAttentionBadges();
  } else {
    updateMembershipAppsNag({ pendingCount: 0 });
  }
}

async function restoreSession() {
  const portal = getPortalFromPath();
  if (portal === "register" || portal === "set-password") {
    showLoginForPortal(portal);
    return false;
  }
  // Always probe: the HttpOnly cookie may hold a live session even when no
  // in-memory token exists yet.
  const probeStatus = document.querySelector(`[data-login-status="${portal}"]`);
  if (probeStatus) probeStatus.textContent = "Checking Your Session…";
  try {
    const res = await fetch("/api/auth/me");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Session expired");
    currentUser = data.user;
    applyCooperativeTimezone(data.cooperativeTimezone);
    applyCountryProfile(data.countryProfile);
    if (!userMatchesPortal(currentUser, portal)) {
      sessionToken = "";
      localStorage.removeItem(SESSION_KEY);
      showLoginForPortal(portal, "Sign In With the Correct Account for This Page.");
      return false;
    }
    if (currentUser.mustChangePassword) {
      showChangePassword();
      return false;
    }
    showApp();
    applyRoleUi();
    return true;
  } catch (err) {
    sessionToken = "";
    localStorage.removeItem(SESSION_KEY);
    showLoginForPortal(portal, err.message);
    return false;
  }
}

function formatSaasPricingLine(pricing, stripeConfigured) {
  if (!pricing) return "";
  const stripeNote = stripeConfigured
    ? "Stripe: configured"
    : "Stripe: not configured: see STRIPE-SETUP.md";
  return `SaaS pricing: $${pricing.monthlyPriceUsd.toFixed(2)}/month, $${pricing.quarterlyPriceUsd.toFixed(2)}/quarter (${pricing.quarterlyDiscountPercent}% off 3 months), or $${pricing.annualPriceUsd.toFixed(2)}/year (${pricing.annualDiscountPercent}% off). ${stripeNote}.`;
}

let billingPaymentRail = "stripe";
let tenantSubscription = null;
let pendingTransferPlan = null;

const subAmountFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function formatSubscriptionAmount(pricing, amount) {
  return `${pricing?.currencySymbol || "$"}${subAmountFmt.format(amount ?? 0)}`;
}

function updateSubscriptionPayButtons(pricing) {
  if (!pricing) return;
  billingPaymentRail = pricing.paymentRail || "stripe";
  const monthlyBtn = $("#payMonthlyStripe");
  const quarterlyBtn = $("#payQuarterlyStripe");
  const annualBtn = $("#payAnnualStripe");
  const checkBtn = $("#requestCheckPayment");
  if (monthlyBtn) {
    monthlyBtn.textContent = `Pay Monthly (${formatSubscriptionAmount(pricing, pricing.monthlyPrice)})`;
  }
  if (quarterlyBtn) {
    quarterlyBtn.textContent = `Pay Quarterly (${formatSubscriptionAmount(pricing, pricing.quarterlyPrice)}: ${pricing.quarterlyDiscountPercent}% off)`;
  }
  if (annualBtn) {
    annualBtn.textContent = `Pay Annual (${formatSubscriptionAmount(pricing, pricing.annualPrice)}: ${pricing.annualDiscountPercent}% off)`;
  }
  if (checkBtn) {
    checkBtn.textContent =
      billingPaymentRail === "bank_transfer"
        ? "Bank Transfer Instructions"
        : "Request Check Payment";
  }
}

function showBankTransferInstructions(plan) {
  const checkBox = $("#platformCheckInstructions");
  if (!checkBox || !tenantSubscription) return;
  pendingTransferPlan = plan || null;
  const planPrice =
    plan === "monthly"
      ? tenantSubscription.pricing.monthlyPrice
      : plan === "quarterly"
        ? tenantSubscription.pricing.quarterlyPrice
        : plan === "annual"
          ? tenantSubscription.pricing.annualPrice
          : null;
  const planLine = plan
    ? `Transfer <strong>${escapeHtml(formatSubscriptionAmount(tenantSubscription.pricing, planPrice))}</strong> for the <strong>${escapeHtml(plan)} plan</strong> to:`
    : "Transfer the subscription amount for your chosen plan to:";
  checkBox.classList.remove("hidden");
  checkBox.innerHTML = `
    <p><strong>Pay by Bank Transfer.</strong> ${planLine}</p>
    <p>${escapeHtml(tenantSubscription.bankTransferDetails || "Contact the platform administrator for bank transfer instructions.").replace(/\n/g, "<br>")}</p>
    <p class="subtle">After transferring, click Notify Transfer Sent so the platform team can confirm receipt and activate your subscription.</p>
    <div class="field-row"><button type="button" class="btn primary" id="notifyTransferSent">Notify Transfer Sent</button></div>`;
  $("#notifyTransferSent")?.addEventListener("click", requestTenantCheckPayment);
}

function subscriptionStatusLabel(status) {
  const labels = {
    pending: "Pending",
    active: "Active",
    past_due: "Past Due",
    canceled: "Canceled",
    check_pending: "Payment Pending",
  };
  return labels[status] || status || "Unknown";
}

function paymentMethodLabel(method) {
  const labels = {
    stripe: "Stripe",
    check: "Check",
    bank_transfer: "Bank Transfer",
    legacy: "Legacy",
  };
  return labels[method] || method || ":";
}

function subscriptionStatusClass(status) {
  if (status === "active") return "subscription-active";
  if (status === "past_due" || status === "pending") return "subscription-warning";
  if (status === "check_pending") return "subscription-info";
  return "subscription-muted";
}

function formatSubscriptionDate(iso) {
  if (!iso) return ":";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: cooperativeTimezone,
    });
  } catch (_) {
    return iso.slice(0, 10);
  }
}

function showPlatformApp() {
  hideAllScreens();
  $("#platformShell")?.classList.remove("hidden");
  const sessionUser = $("#platformSessionUser");
  if (sessionUser && platformUser) {
    sessionUser.textContent = `${platformUser.displayName || platformUser.email} · Platform Admin`;
  }
}

async function restorePlatformSession() {
  try {
    const res = await nativeFetch("/api/platform/auth/me", {
      headers: platformToken ? { Authorization: `Bearer ${platformToken}` } : {},
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Session expired");
    platformUser = data.user;
    showPlatformApp();
    return true;
  } catch (err) {
    platformToken = "";
    localStorage.removeItem(PLATFORM_SESSION_KEY);
    showLoginForPortal("platform", err.message);
    return false;
  }
}

async function bootstrapPlatformApp() {
  const ok = await restorePlatformSession();
  if (!ok) return;
  await loadPlatformOrganizations();
}

async function loadPlatformOrganizations() {
  const body = $("#platformOrgsBody");
  const statusEl = $("#platformOrgsStatus");
  const pricingEl = $("#platformPricingSummary");
  if (!body) return;
  body.innerHTML = `<tr><td colspan="9">Loading…</td></tr>`;
  if (statusEl) statusEl.textContent = "";
  try {
    const res = await fetch("/api/platform/organizations");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load organizations");
    const pricing = data.pricing;
    if (pricingEl && pricing) {
      pricingEl.textContent = formatSaasPricingLine(pricing, data.stripeConfigured);
    }
    const ngBankEl = $("#platformNgBankDetails");
    if (ngBankEl && data.ngBankTransferDetails && document.activeElement !== ngBankEl) {
      ngBankEl.value = data.ngBankTransferDetails;
    }
    const checkPlanSelect = document.querySelector('#platformCheckPaymentForm select[name="plan"]');
    if (checkPlanSelect && pricing) {
      checkPlanSelect.innerHTML = `
        <option value="monthly">Monthly</option>
        <option value="quarterly">Quarterly (${pricing.quarterlyDiscountPercent}% discount)</option>
        <option value="annual">Annual (${pricing.annualDiscountPercent}% discount)</option>`;
    }
    const orgs = data.organizations || [];
    if (!orgs.length) {
      body.innerHTML = `<tr><td colspan="9" class="subtle">No Cooperatives registered yet.</td></tr>`;
      return;
    }
    body.innerHTML = orgs
      .map((org) => {
        const status = org.subscriptionStatus || "pending";
        return `
      <tr>
        <td>${escapeHtml(org.name)}</td>
        <td><code>${escapeHtml(org.slug)}</code></td>
        <td>${org.memberCount ?? ":"}</td>
        <td>${escapeHtml(org.adminEmail || ":")}</td>
        <td><span class="subscription-badge ${subscriptionStatusClass(status)}">${escapeHtml(subscriptionStatusLabel(status))}</span></td>
        <td>${escapeHtml(org.subscriptionPlan || ":")}</td>
        <td>${escapeHtml(formatSubscriptionDate(org.subscriptionCurrentPeriodEnd))}</td>
        <td>${escapeHtml(formatSubscriptionDate(org.subscriptionGraceUntil))}</td>
        <td class="platform-org-actions">
          <button type="button" class="btn btn-small" data-platform-action="extend-grace" data-slug="${escapeHtml(org.slug)}">+15 Days Grace</button>
          <button type="button" class="btn btn-small" data-platform-action="grant-legacy" data-slug="${escapeHtml(org.slug)}">Grant Legacy</button>
          <button type="button" class="btn btn-small" data-platform-action="cancel" data-slug="${escapeHtml(org.slug)}">Cancel</button>
          <button type="button" class="btn btn-small btn-danger" data-platform-action="delete" data-slug="${escapeHtml(org.slug)}">Delete</button>
        </td>
      </tr>`;
      })
      .join("");
  } catch (err) {
    body.innerHTML = `<tr><td colspan="9" class="status err">${escapeHtml(err.message)}</td></tr>`;
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function platformOrgAction(action, slug) {
  const statusEl = $("#platformOrgsStatus");
  if (action === "extend-grace") {
    const daysStr = await appPrompt("", {
      title: `Extend Grace: ${slug}`,
      label: "How many days should grace be extended?",
      defaultValue: "15",
    });
    if (daysStr === null) return;
    const days = Number(daysStr);
    if (!Number.isFinite(days) || days < 1) {
      if (statusEl) setFormStatus(statusEl, "Enter a positive number of days.", false);
      return;
    }
    try {
      const res = await fetch(`/api/platform/organizations/${encodeURIComponent(slug)}/extend-grace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to extend grace");
      if (statusEl) setFormStatus(statusEl, `Grace extended for ${slug}.`, true);
      await loadPlatformOrganizations();
    } catch (err) {
      if (statusEl) setFormStatus(statusEl, err.message, false);
    }
    return;
  }
  if (action === "delete") {
    const typed = await appPrompt(
      `This permanently deletes the Cooperative, its members, ledger, imports, and uploaded files. This cannot be undone.`,
      {
        title: `Delete Cooperative: ${slug}`,
        variant: "danger",
        label: `Type ${slug} to confirm`,
        defaultValue: "",
        confirmLabel: "Delete Cooperative",
      }
    );
    if (typed === null) return;
    if (String(typed).trim().toLowerCase() !== slug) {
      if (statusEl) setFormStatus(statusEl, "Organization code did not match; nothing was deleted.", false);
      return;
    }
    try {
      const res = await fetch(`/api/platform/organizations/${encodeURIComponent(slug)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmSlug: String(typed).trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to delete Cooperative");
      if (statusEl) setFormStatus(statusEl, `Deleted ${slug}.`, true);
      await loadPlatformOrganizations();
    } catch (err) {
      if (statusEl) setFormStatus(statusEl, err.message, false);
    }
    return;
  }
  const notes =
    action === "cancel"
      ? await appPrompt("", {
          title: `Cancel Subscription: ${slug}`,
          label: "Optional note",
          defaultValue: "",
        })
      : action === "grant-legacy"
        ? await appPrompt("", {
            title: `Grant Legacy Subscription: ${slug}`,
            label: "Optional note",
            defaultValue: "",
          })
        : undefined;
  if (action === "cancel" && notes === null) return;
  if (action === "grant-legacy" && notes === null) return;
  const path =
    action === "grant-legacy"
      ? `/api/platform/organizations/${encodeURIComponent(slug)}/grant-legacy`
      : `/api/platform/organizations/${encodeURIComponent(slug)}/cancel-subscription`;
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: notes || undefined }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Action failed");
    if (statusEl) setFormStatus(statusEl, `Updated ${slug}.`, true);
    await loadPlatformOrganizations();
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function loadPlatformSubscriptionPanel() {
  const panel = $("#platformSubscriptionPanel");
  const badge = $("#platformSubscriptionBadge");
  const summary = $("#platformSubscriptionSummary");
  const statusEl = $("#platformSubscriptionStatus");
  const checkBox = $("#platformCheckInstructions");
  const portalBtn = $("#openStripePortal");
  if (!panel) return;
  panel.classList.remove("hidden");
  if (badge) badge.textContent = "Loading…";
  try {
    const res = await fetch("/api/billing/subscription");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load subscription");
    const sub = data.subscription;
    tenantSubscription = sub;
    const status = sub.subscriptionStatus || "pending";
    const isTransferRail = sub.paymentRail === "bank_transfer";
    const hintEl = $("#platformSubscriptionHint");
    if (hintEl) {
      hintEl.textContent = isTransferRail
        ? "Peer Finance Manager SaaS fee for your Cooperative. Pay by bank transfer: the standard method for Nigerian Cooperatives."
        : "Peer Finance Manager SaaS fee for your Cooperative. Pay by credit/debit card (Stripe) or mail a check.";
    }
    if (badge) {
      if (sub.inGracePeriod && !sub.active) {
        badge.textContent = `Grace (${sub.graceDaysRemaining}d left)`;
        badge.className = "badge subscription-info";
      } else {
        badge.textContent = subscriptionStatusLabel(status);
        badge.className = `badge ${subscriptionStatusClass(status)}`;
      }
    }
    if (summary) {
      updateSubscriptionPayButtons(sub.pricing);
      let accessNote = "";
      if (sub.inGracePeriod && !sub.active) {
        accessNote = `<p class="subscription-grace-banner">Full access continues through <strong>${escapeHtml(formatSubscriptionDate(sub.subscriptionGraceUntil))}</strong> (${sub.graceDaysRemaining} day(s) remaining). You may pay now or before that date: restricted access begins after the grace period unless subscription is active.</p>`;
      } else if (!sub.active) {
        accessNote = `<p class="subscription-banner">An active subscription is required to record changes in Cooperative Books. Pay below or contact the platform administrator.</p>`;
      }
      summary.innerHTML = `
        <p><strong>Status:</strong> ${escapeHtml(subscriptionStatusLabel(status))}</p>
        <p><strong>Plan:</strong> ${escapeHtml(sub.subscriptionPlan || "Not selected")}</p>
        <p><strong>Payment method:</strong> ${escapeHtml(paymentMethodLabel(sub.paymentMethod))}</p>
        <p><strong>Current period ends:</strong> ${escapeHtml(formatSubscriptionDate(sub.subscriptionCurrentPeriodEnd))}</p>
        <p><strong>Monthly:</strong> ${escapeHtml(formatSubscriptionAmount(sub.pricing, sub.pricing.monthlyPrice))} · <strong>Quarterly:</strong> ${escapeHtml(formatSubscriptionAmount(sub.pricing, sub.pricing.quarterlyPrice))} (${sub.pricing.quarterlyDiscountPercent}% off) · <strong>Annual:</strong> ${escapeHtml(formatSubscriptionAmount(sub.pricing, sub.pricing.annualPrice))} (${sub.pricing.annualDiscountPercent}% off)</p>
        ${sub.subscriptionNotes ? `<p class="subtle">${escapeHtml(sub.subscriptionNotes)}</p>` : ""}
        ${accessNote}`;
    }
    if (portalBtn) {
      portalBtn.hidden =
        isTransferRail || !sub.stripeConfigured || !sub.active || sub.paymentMethod !== "stripe";
    }
    if (checkBox) {
      if (status === "check_pending" && isTransferRail) {
        checkBox.classList.remove("hidden");
        checkBox.innerHTML = `
          <p><strong>Bank transfer notification sent.</strong> We will activate your subscription once the transfer is confirmed.</p>
          <p>${escapeHtml(sub.bankTransferDetails || "").replace(/\n/g, "<br>")}</p>
          <p class="subtle">Reference: ${escapeHtml(sub.checkPaymentReference || ":")}</p>`;
      } else if (status === "check_pending") {
        checkBox.classList.remove("hidden");
        checkBox.innerHTML = `
          <p><strong>Check payment requested.</strong> Mail your check payable to <strong>${escapeHtml(sub.checkPayableTo)}</strong>.</p>
          <p>${escapeHtml(sub.checkMailingAddress)}</p>
          <p class="subtle">Reference: ${escapeHtml(sub.checkPaymentReference || ":")}</p>`;
      } else {
        checkBox.classList.add("hidden");
        checkBox.innerHTML = "";
      }
    }
    if (statusEl) statusEl.textContent = "";
  } catch (err) {
    if (badge) badge.textContent = "Error";
    if (summary) summary.textContent = err.message;
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

function handleBillingReturnParams() {
  const params = new URLSearchParams(window.location.search);
  const billing = params.get("billing");
  if (!billing) return;
  switchTab("subscription");
  const statusEl = $("#platformSubscriptionStatus");
  if (billing === "success") {
    if (statusEl) setFormStatus(statusEl, "Payment received. Subscription will activate shortly.", true);
    loadPlatformSubscriptionPanel();
  } else if (billing === "canceled") {
    if (statusEl) setFormStatus(statusEl, "Checkout canceled.", false);
  }
  params.delete("billing");
  params.delete("session_id");
  const next = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
  window.history.replaceState({}, "", next);
}

async function startStripeCheckout(plan) {
  if (billingPaymentRail === "bank_transfer") {
    showBankTransferInstructions(plan);
    return;
  }
  const statusEl = $("#platformSubscriptionStatus");
  if (statusEl) {
    statusEl.textContent = "Opening Stripe checkout…";
    statusEl.className = "status";
  }
  try {
    const res = await fetch("/api/billing/stripe/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan, billingEmail: currentUser?.email }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Checkout failed");
    window.location.href = data.url;
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function openStripeBillingPortal() {
  const statusEl = $("#platformSubscriptionStatus");
  try {
    const res = await fetch("/api/billing/stripe/portal", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Portal unavailable");
    window.location.href = data.url;
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function requestTenantCheckPayment() {
  const statusEl = $("#platformSubscriptionStatus");
  const isTransfer = billingPaymentRail === "bank_transfer";
  const prompted = await appPrompt("", {
    title: isTransfer ? "Bank Transfer Notification" : "Check Payment Request",
    label: isTransfer
      ? "Optional note for the platform administrator (e.g. sending bank, date, amount)"
      : "Optional note for the platform administrator (e.g. check mailed today)",
    defaultValue: "",
  });
  if (prompted === null) return;
  const notes = prompted || "";
  try {
    const res = await fetch("/api/billing/check-request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        notes,
        plan: isTransfer ? pendingTransferPlan || undefined : undefined,
        billingEmail: currentUser?.email,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed");
    if (statusEl) {
      setFormStatus(
        statusEl,
        isTransfer
          ? "Bank transfer notification sent. We will activate your subscription once the transfer is confirmed."
          : "Check payment requested. See mailing instructions below.",
        true
      );
    }
    await loadPlatformSubscriptionPanel();
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function bootstrapApp() {
  if (!currentUser) {
    const ok = await restoreSession();
    if (!ok) return;
  }
  const role = effectiveRole();
  if (role === "member") {
    loadMyAccount();
    return;
  }
  if (role === "exco") {
    // Exco members get the dashboard view only: books + committee organogram.
    loadBooks();
    loadExcoPanel();
    return;
  }
  if (role === "admin" && (await openEmailNoticeStandalone())) {
    return;
  }
  loadBooks();
  loadMembers();
  loadLoans();
  if (role === "admin") {
    loadLoanPaymentPolicyPanel();
    loadMembershipPolicyPanel();
    loadInvestmentAccounts();
    loadRecordTabData();
    loadUsers();
    handleBillingReturnParams();
  }
}

async function loadUsers() {
  const body = $("#usersBody");
  const memberBody = $("#memberCredentialsBody");
  if (!body) return;
  try {
    const [usersRes, credsRes] = await Promise.all([
      fetch("/api/users"),
      fetch("/api/users/member-credentials"),
    ]);
    const { users } = await usersRes.json();
    const { accounts } = await credsRes.json();

    if (memberBody) {
      if (!accounts?.length) {
        memberBody.innerHTML =
          '<tr><td colspan="5" class="subtle">No Member Portal Accounts Yet. Use Generate Member Credentials.</td></tr>';
      } else {
        memberBody.innerHTML = accounts
          .map(
            (a) => `
          <tr data-member-id="${a.memberId}">
            <td>${escapeHtml(a.memberName)}</td>
            <td>${escapeHtml(a.username || ":")}</td>
            <td>${escapeHtml(a.email || ":")}</td>
            <td>${a.mustChangePassword ? "Must Change on First Login" : "Password Set"}</td>
            <td>
              <button type="button" class="btn small" data-reset-member-password="${a.memberId}" data-member-name="${escapeHtml(a.memberName)}">Reset Password</button>
            </td>
          </tr>`
          )
          .join("");
        bindMemberPasswordResetButtons(memberBody);
      }
    }

    if (!users?.length) {
      body.innerHTML = '<tr><td colspan="6" class="subtle">No Accounts Yet</td></tr>';
      return;
    }
    body.innerHTML = users
      .map(
        (u) => `
      <tr>
        <td>${escapeHtml(u.email)}</td>
        <td>${escapeHtml(u.username || ":")}</td>
        <td>${escapeHtml(roleLabel(u.role))}</td>
        <td>${escapeHtml(u.memberName || ":")}</td>
        <td>${
          u.mfaEnabled
            ? `<span class="badge">On</span>${
                u.id !== currentUser?.id
                  ? ` <button type="button" class="btn small" data-reset-mfa="${u.id}" data-user-email="${escapeHtml(u.email || "")}">Reset</button>`
                  : ""
              }`
            : "Off"
        }</td>
        <td>${escapeHtml(u.createdAt || ":")}</td>
      </tr>`
      )
      .join("");
    body.querySelectorAll("[data-reset-mfa]").forEach((btn) => {
      btn.addEventListener("click", () => resetUserMfa(btn));
    });
  } catch (err) {
    body.innerHTML = `<tr><td colspan="6" class="status err">${escapeHtml(err.message)}</td></tr>`;
    if (memberBody) {
      memberBody.innerHTML = `<tr><td colspan="5" class="status err">${escapeHtml(err.message)}</td></tr>`;
    }
  }
}

function describePasswordEmailResult(emailResult, notifyEmail) {
  if (!emailResult) return "Email status unknown.";
  if (emailResult.sent) {
    return `Email sent to ${notifyEmail || emailResult.to || "member"}.`;
  }
  if (emailResult.reason === "not_configured") {
    return "Email is not configured on the server. Copy the temporary password below and send it yourself.";
  }
  if (emailResult.reason === "no_email") {
    return "No usable member email on file. Copy the temporary password below and send it yourself.";
  }
  if (emailResult.skipped) {
    return `Email not sent (${emailResult.reason || "skipped"}). Copy the temporary password below.`;
  }
  return `Email failed${emailResult.error ? `: ${emailResult.error}` : ""}. Copy the temporary password below.`;
}

function showMemberPasswordResetResult(data, container = null) {
  const box = container || $("#memberPasswordResetResult");
  if (!box) return;
  if (data?.error && !data.tempPassword) {
    box.classList.remove("hidden");
    box.innerHTML = `<p class="status err">${escapeHtml(data.error)}</p>`;
    return;
  }
  const emailNote = describePasswordEmailResult(data.emailResult, data.notifyEmail);
  const isWelcome = data.purpose === "welcome";
  const copyPwdId = `copyResetTempPassword-${Date.now()}`;
  const copyAllId = `copyResetLoginDetails-${Date.now()}`;
  const copyStatusId = `memberPasswordResetCopyStatus-${Date.now()}`;
  box.classList.remove("hidden");
  box.innerHTML = `
    <h4>${isWelcome ? "New Member Login Ready" : "Temporary Password Ready"}</h4>
    <p><strong>${escapeHtml(data.displayName || data.memberName)}</strong></p>
    <p class="subtle">${escapeHtml(emailNote)}</p>
    <dl class="member-password-reset-dl">
      <dt>Organization Code</dt><dd>${escapeHtml(data.organizationSlug || ":")}</dd>
      <dt>Sign-In Page</dt><dd><a href="${escapeHtml(data.portalUrl || "/member")}" target="_blank" rel="noopener">${escapeHtml(data.portalUrl || "/member")}</a></dd>
      <dt>Username</dt><dd><code>${escapeHtml(data.username || ":")}</code></dd>
      <dt>Temporary Password</dt><dd><code>${escapeHtml(data.tempPassword || ":")}</code></dd>
    </dl>
    <div class="member-password-reset-actions">
      <button type="button" class="btn primary" id="${copyPwdId}">Copy Temporary Password</button>
      <button type="button" class="btn" id="${copyAllId}">${
        isWelcome ? "Copy Welcome Message" : "Copy Full Login Details"
      }</button>
    </div>
    <p id="${copyStatusId}" class="status"></p>
  `;
  const copyStatus = document.getElementById(copyStatusId);
  document.getElementById(copyPwdId)?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(data.tempPassword || "");
      setFormStatus(copyStatus, "Temporary password copied.", true);
    } catch {
      setFormStatus(copyStatus, "Could not copy. Select the password and copy manually.", false);
    }
  });
  document.getElementById(copyAllId)?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(data.copyText || data.tempPassword || "");
      setFormStatus(
        copyStatus,
        isWelcome ? "Welcome message copied." : "Full login details copied.",
        true
      );
    } catch {
      setFormStatus(copyStatus, "Could not copy. Select the details and copy manually.", false);
    }
  });
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function bindMemberPasswordResetButtons(root) {
  root.querySelectorAll("[data-reset-member-password]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const memberId = Number(btn.getAttribute("data-reset-member-password"));
      const memberName = btn.getAttribute("data-member-name") || "this member";
      const ok = await appConfirm(
        `Reset portal password for ${memberName}? A new temporary password will be created and emailed when possible.`
      );
      if (!ok) return;
      setButtonBusy(btn, true);
      try {
        const res = await fetch("/api/users/reset-member-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ memberId, sendEmail: true }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Password reset failed");
        showMemberPasswordResetResult(data);
        await loadUsers();
      } catch (err) {
        const box = $("#memberPasswordResetResult");
        if (box) {
          box.classList.remove("hidden");
          box.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
        }
      } finally {
        setButtonBusy(btn, false);
      }
    });
  });
}

let myAccountAccordionBound = false;

function bindMyAccountAccordions() {
  if (myAccountAccordionBound) return;
  const cards = document.querySelectorAll(".my-account-panel[data-myaccount-panel]");
  if (!cards.length) return;
  myAccountAccordionBound = true;
  const detail = $("#myAccountDetail");
  cards.forEach((card) => {
    card.addEventListener("click", () => {
      const panel = card.dataset.myaccountPanel ? $(`#${card.dataset.myaccountPanel}`) : null;
      if (!panel || !detail) return;
      const willOpen = panel.classList.contains("hidden");
      detail.querySelectorAll(".my-account-detail-panel").forEach((p) => p.classList.add("hidden"));
      cards.forEach((c) => {
        c.classList.remove("selected");
        c.setAttribute("aria-expanded", "false");
      });
      if (willOpen) {
        panel.classList.remove("hidden");
        detail.classList.remove("hidden");
        card.classList.add("selected");
        card.setAttribute("aria-expanded", "true");
      } else {
        detail.classList.add("hidden");
      }
    });
  });
}

async function loadMyAccount() {
  const requestId = ++myAccountRequestId;
  const depositBalanceSummary = $("#myDepositBalanceSummary");
  const loanBalanceSummary = $("#myLoanBalanceSummary");
  const depositBody = $("#myDepositBody");
  const loanLots = $("#myLoanLots");
  const refreshBtn = $("#refreshMyAccount");
  bindMyAccountAccordions();
  if (depositBalanceSummary) depositBalanceSummary.textContent = "…";
  if (loanBalanceSummary) loanBalanceSummary.textContent = "…";
  if (depositBody) depositBody.innerHTML = '<tr><td colspan="5" class="subtle">Loading…</td></tr>';
  if (loanLots) loanLots.innerHTML = '<p class="subtle">Loading loans…</p>';
  setButtonBusy(refreshBtn, true);
  try {
    const res = await fetch("/api/me/account");
    if (requestId !== myAccountRequestId) return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const profile = data.profile;
    renderMyProfileSection(profile);
    await refreshMyMessagesEntry();
    await loadMyCooperativeReports();
    await loadMyMeetings();
    await loadMyLoanTermsCard();
    await loadMyLoanApplyEmbed();
    if (depositBalanceSummary) depositBalanceSummary.textContent = fmt.format(data.depositBalance || 0);
    if (loanBalanceSummary) loanBalanceSummary.textContent = fmt.format(data.loanSummary?.outstanding || 0);

    const sharePanel = $("#myShareCapitalCard");
    if (sharePanel) {
      sharePanel.classList.toggle("hidden", !data.shareCapitalEnabled);
      if (data.shareCapitalEnabled) {
        const shareSummary = $("#myShareCapitalBalanceSummary");
        if (shareSummary) shareSummary.textContent = fmt.format(data.shareCapitalBalance || 0);
        const shareBody = $("#myShareCapitalBody");
        const shareRows = data.shareCapitalTransactions || [];
        if (shareBody) {
          shareBody.innerHTML = shareRows.length
            ? shareRows
                .map(
                  (t) => `
              <tr>
                <td class="col-date">${escapeHtml(formatDate(t.transaction_date))}</td>
                <td class="col-type">${escapeHtml(formatTxType(t.type))}</td>
                <td class="money">${fmt.format(t.amount)}</td>
                <td class="money">${fmt.format(t.balance_after ?? 0)}</td>
                <td class="col-description">${escapeHtml(t.description || "")}</td>
              </tr>`
                )
                .join("")
            : '<tr><td colspan="5" class="subtle">No Share Capital Activity</td></tr>';
        }
      }
    }

    const depositTypes = DEPOSIT_LEDGER_TYPES;
    const depositRows = mergeFeeDepositPairs(
      withDepositRunningBalances(
        (data.depositTransactions || []).filter((t) => depositTypes.has(t.type))
      )
    );
    depositBody.innerHTML = depositRows.length
      ? depositRows
          .map(
            (t) => `
        <tr>
          <td class="col-date">${escapeHtml(formatDate(t.transaction_date))}</td>
          <td class="col-type">${escapeHtml(formatTxType(t.type))}</td>
          <td class="money">${fmt.format(t.amount)}</td>
          <td class="money">${fmt.format(t.balance_after ?? 0)}</td>
          <td class="col-description">${escapeHtml(t.description || "")}</td>
        </tr>`
          )
          .join("")
      : '<tr><td colspan="5" class="subtle">No Contributions Account Activity</td></tr>';

    const monthSelect = $("#myDepositStatementMonth");
    if (monthSelect) {
      const months =
        data.statementMonths?.length
          ? data.statementMonths
          : statementMonthsFromDates(depositRows.map((t) => t.transaction_date));
      monthSelect.innerHTML = months.length
        ? months
            .map(
              (m) =>
                `<option value="${m.year}-${m.month}">${escapeHtml(m.label)}</option>`
            )
            .join("")
        : '<option value="">No Monthly Statements Available</option>';
      $("#downloadMyDepositStatement").disabled = !months.length;
    }

    const lots = data.loanSummary?.lots || [];
    loanLots.innerHTML = lots.length
      ? lots
          .map((lot) => {
            const activityRows = buildLoanActivityRows(lot);
            const loanMonths = statementMonthsFromDates(activityRows.map((row) => row.date));
            const monthOptions = loanMonths.length
              ? loanMonths
                  .map(
                    (m) =>
                      `<option value="${m.year}-${m.month}">${escapeHtml(m.label)}</option>`
                  )
                  .join("")
              : '<option value="">No Monthly Statements Available</option>';
            const isPaid = lot.status === "paid";
            return `
        <details class="card loan-lot-disclosure profile-disclosure my-loan-card" style="margin-bottom:12px"${isPaid ? "" : " open"}>
          <summary class="loan-lot-summary my-loan-summary">
            <h4>Loan #${lot.loanNumber} · ${escapeHtml(lot.status || "active")}</h4>
            <span class="loan-lot-summary-meta subtle">${isPaid ? "Paid in Full" : `Outstanding ${fmt.format(lot.outstanding)}`}</span>
          </summary>
          <div class="loan-lot-body">
            <div class="panel-head">
              <p class="subtle">Principal ${fmt.format(lot.principal)} · Repaid ${fmt.format(lot.collected || 0)} · Outstanding ${fmt.format(lot.outstanding)}</p>
              <div class="panel-head-actions">
                <select class="statement-select my-loan-statement-month" data-loan-number="${lot.loanNumber}" aria-label="Loan statement month">
                  ${monthOptions}
                </select>
                <button type="button" class="btn primary" data-member-id="${profile.member_id}" data-loan-number="${lot.loanNumber}" data-action="my-loan-statement" ${loanMonths.length ? "" : "disabled"}>
                  Download Monthly Statement
                </button>
              </div>
            </div>
            ${repaymentPlanDownloadButtons({
              memberId: profile.member_id,
              loanNumber: lot.loanNumber,
              memberOwned: true,
            })}
            ${loanScheduleHtml(lot)}
            <div class="table-wrap compact">
              <table class="member-tx-table">
                <thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Balance</th><th class="col-description">Description</th></tr></thead>
                <tbody>${accountActivityTableRows(activityRows, { memberPortal: true, formatDates: true })}</tbody>
              </table>
            </div>
          </div>
        </details>`;
          })
          .join("")
      : '<p class="subtle">No Loan Accounts</p>';

    loanLots.querySelectorAll('[data-action="my-loan-statement"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const loanNumber = btn.dataset.loanNumber;
        const monthSelectEl = loanLots.querySelector(
          `.my-loan-statement-month[data-loan-number="${loanNumber}"]`
        );
        const [year, month] = String(monthSelectEl?.value || "").split("-").map(Number);
        downloadLoanStatement(btn.dataset.memberId, loanNumber, btn, { year, month }).catch((err) =>
          void appAlert(err.message, { title: "Error", variant: "danger" })
        );
      });
    });
    bindRepaymentPlanButtons(loanLots);
  } catch (err) {
    if (requestId !== myAccountRequestId) return;
    if (depositBalanceSummary) depositBalanceSummary.textContent = ":";
    if (loanBalanceSummary) loanBalanceSummary.textContent = ":";
    if (depositBody) depositBody.innerHTML = `<tr><td colspan="5" class="status err">${escapeHtml(err.message)}</td></tr>`;
    if (loanLots) loanLots.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
  } finally {
    if (requestId === myAccountRequestId) setButtonBusy(refreshBtn, false);
  }
}


function $(sel) {
  return document.querySelector(sel);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseStoredInstant(value) {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  if (!s || /^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  if (s.includes("T")) {
    const normalized =
      s.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`;
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(`${s.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function dateDisplayLocale() {
  return countryProfile.locale || "en-US";
}

function formatInstantDate(value) {
  const instant = parseStoredInstant(value);
  if (!instant) return null;
  return instant.toLocaleDateString(dateDisplayLocale(), {
    timeZone: cooperativeTimezone,
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDate(value) {
  if (!value) return ":";
  const s = String(value).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T12:00:00Z`).toLocaleDateString(dateDisplayLocale(), {
      timeZone: cooperativeTimezone,
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }
  const instantLabel = formatInstantDate(s);
  if (instantLabel) return instantLabel;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(dateDisplayLocale(), {
    timeZone: cooperativeTimezone,
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function tabAllowedForRole(name, role) {
  const btn = document.querySelector(`#mainTabs .tab[data-tab="${name}"]`);
  if (!btn) return false;
  const roles = (btn.dataset.roles || "").split(",").map((r) => r.trim());
  return roles.includes(role);
}

function syncTabParam(name) {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("tab") === name) return;
    url.searchParams.set("tab", name);
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  } catch (_) {}
}

function switchTab(name, options = {}) {
  const sameTab = activeTab === name;
  closeBookDetail();
  collapseLoanDetails(true);

  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === name);
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${name}`);
  });

  if (name === "members") resetMemberProfileView();
  if (name === "record" && !sameTab && !options.skipRecordLoad) {
    document.querySelectorAll("details.record-section").forEach((el) => {
      el.open = false;
    });
    loadRecordTabData();
  }
  if (name === "users" && currentUser?.role === "admin" && !sameTab) {
    initMemberPickers();
    loadUsers();
  }
  if (
    name === "security" &&
    ["admin", "staff"].includes(currentUser?.role || "") &&
    !sameTab
  ) {
    loadSecurityPanel();
  }
  if (activeTab === "import" && name !== "import") {
    resetImportTabSession();
  }
  if (name === "my-account" && currentUser?.role === "member" && !sameTab) loadMyAccount();
  if (name === "member-messages" && currentUser?.role === "member" && !sameTab) loadMemberMessagesPanel();
  if (name === "messages" && currentUser?.role === "admin" && !sameTab) loadAdminMessagesPanel();
  if (name === "exco" && !sameTab) loadExcoPanel();
  if (name === "import" && currentUser?.role === "admin" && !sameTab) loadBankImportPanel();
  if (name === "status-report" && !sameTab) loadMonthlyStatusReportPanel();
  if (name === "encumbrance" && currentUser?.role === "admin" && !sameTab) {
    loadEncumbrancePanel();
  }
  if (name === "meetings" && !sameTab) {
    loadCooperativeMeetingsPanel();
    if (currentUser?.role === "admin") loadEmailSendAudit();
  }
  if (name === "public-pages" && currentUser?.role === "admin" && !sameTab) loadPublicPagesPanel();
  if (name === "forms" && currentUser?.role === "admin" && !sameTab) loadFlexxFormsSettings();
  if (name === "subscription" && currentUser?.role === "admin" && !sameTab) loadPlatformSubscriptionPanel();
  if (name === "automated-messages" && currentUser?.role === "admin" && !sameTab) {
    loadAutomatedMessagesPanel();
  }
  if (name === "books" && (currentUser?.role === "admin" || currentUser?.role === "staff") && !sameTab) {
    loadBooks();
  }
  if (name === "maintenance" && currentUser?.role === "admin" && !sameTab) {
    loadEmailSenderIdentity();
  }

  activeTab = name;
  syncTabParam(name);
}

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

function hideLoanDetailRows(clearContent = false) {
  document.querySelectorAll(".loan-detail-row").forEach((row) => {
    row.classList.add("hidden");
    if (clearContent) {
      const cell = row.querySelector(".loan-detail-cell");
      if (cell) {
        cell.textContent = "Click the loan row to load disbursement and repayment details.";
      }
    }
  });
}

function cancelLoanDetailLoads() {
  loanDetailRequestId += 1;
}

function collapseLoanDetails(clearContent = false) {
  cancelLoanDetailLoads();
  hideLoanDetailRows(clearContent);
}

function resetMemberProfileView() {
  const root = $("#memberDetail");
  if (!root) return;
  root.querySelector("#memberAccountDetail")?.classList.add("hidden");
  root.querySelectorAll(".account-card[data-account-panel]").forEach((card) => {
    card.classList.remove("selected");
    card.setAttribute("aria-expanded", "false");
  });
  root.querySelectorAll("details.profile-disclosure, details.loan-lot-disclosure, details.loan-schedule-disclosure").forEach((el) => {
    el.open = false;
  });
}

function navigateToMemberFromBooks(memberId, accountPanel = "deposit") {
  const membersLoaded = Boolean($("#membersBody")?.querySelector(".member-row"));
  switchTab("members");
  if (membersLoaded) {
    selectMember(memberId, accountPanel);
  } else {
    selectedMemberId = memberId;
    pendingAccountPanel = accountPanel;
    loadMembers();
  }
}

function formatDetailCell(value, format) {
  if (format === "money") {
    const num = Number(value) || 0;
    // Accounting convention: negatives in parentheses so sign is unmistakable.
    return num < 0 ? `(${fmt.format(Math.abs(num))})` : fmt.format(num);
  }
  if (format === "date") return formatDate(value);
  return escapeHtml(value ?? "");
}

function resolveDetailCellFormat(row, col) {
  if (col.key === "line") return col.format;
  return row.format || col.format;
}

function bookCardHtml(slug, { accent, warn, label, amount, note = "" }) {
  const variantClass = warn ? " reconcile-warn" : accent ? " accent" : "";
  return `
    <button type="button" class="book-card${variantClass}" data-book-slug="${slug}">
      <p class="book-label">${label}</p>
      <p class="book-amount${typeof amount === "number" ? " money" : ""}">${typeof amount === "number" ? fmt.format(amount) : escapeHtml(amount)}</p>
      <p class="book-note">${note}</p>
    </button>`;
}

function bankReconcileCardNote(reconcile) {
  if (!reconcile) return "Run Import New Bank Activity or Full Ledger Refresh to verify";
  if (reconcile.status === "not_set") {
    return "No verified anchor yet. Import bank activity to record one.";
  }
  const anchor = reconcile.anchor;
  const parts = [
    anchor?.asOf ? `Verified through ${formatDate(anchor.asOf)}` : null,
    anchor?.balance != null ? fmt.format(anchor.balance) : null,
    anchor?.bankImportRows != null ? `${anchor.bankImportRows} bank rows` : null,
  ].filter(Boolean);
  if (reconcile.status === "out_of_sync" && reconcile.divergences?.length) {
    const hints = reconcile.divergences.map((d) => {
      if (d.field === "bankImportRows") {
        return `${d.live} rows now (was ${d.anchor})`;
      }
      if (d.field === "balanceAtAnchor") {
        return `balance ${fmt.format(d.live)} vs ${fmt.format(d.anchor)} on ${formatDate(d.asOf)}`;
      }
      return null;
    }).filter(Boolean);
    if (hints.length) parts.push(hints.join(" · "));
  }
  return parts.join(" · ") || "Verified against last successful bank import";
}

function dashboardCardHtml(slug, { accent, label, amount, note = "" }) {
  return `
    <button type="button" class="book-card dashboard-card${accent ? " accent" : ""}" data-book-slug="${slug}">
      <p class="book-label">${label}</p>
      <p class="book-amount${typeof amount === "number" ? " money" : ""}">${typeof amount === "number" ? fmt.format(amount) : escapeHtml(amount)}</p>
      <p class="book-note">${note}</p>
    </button>`;
}

function dashboardCardsHtml(dashboard) {
  if (!dashboard) return "";
  const month = dashboard.depositsThisMonth;
  const ytd = dashboard.depositsYtd;
  const due = dashboard.loanRepaymentsDue;
  const priorYearNotes = [ytd.lastYear, ytd.twoYearsAgo]
    .filter((entry) => entry && entry.total > 0)
    .map((entry) => `${entry.year} Total ${fmt.format(entry.total)}`);
  return [
    dashboardCardHtml("deposits-this-month", {
      accent: true,
      label: `Deposits This Month (${month.monthLabel})`,
      amount: month.total,
      note: "Member contributions recorded this calendar month",
    }),
    dashboardCardHtml("deposits-ytd", {
      label: `Deposits This Year (${ytd.year} YTD)`,
      amount: ytd.total,
      note: priorYearNotes.length
        ? `vs ${priorYearNotes.join(" · ")}`
        : `No member contributions recorded before ${ytd.year}`,
    }),
    loansUiEnabled()
      ? dashboardCardHtml("loan-repayments-due", {
          label: `Loan Repayments Due (${due.monthLabel})`,
          amount: due.total,
          note:
            due.borrowersStillDue > 0
              ? `${due.borrowersStillDue} borrower${due.borrowersStillDue === 1 ? "" : "s"} still owe scheduled payment${due.borrowersStillDue === 1 ? "" : "s"} this month`
              : "All active borrowers have paid this month’s scheduled amount",
        })
      : "",
  ].join("");
}

function closeBookDetail() {
  bookDetailRequestId += 1;
  activeBookDetail = null;
  activeBookDetailSlug = null;
  $("#booksDetailViewTabs")?.classList.add("hidden");
  $("#booksDetail")?.classList.add("hidden");
  $("#booksSummary")?.classList.remove("hidden");
}

function bindBookDetailMemberRows(slug) {
  $("#booksDetailBody")?.querySelectorAll(".detail-member-row").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.target.closest(".detail-expand-toggle")) return;
      const memberId = Number(row.dataset.memberId);
      const panel = slug === "loan-repayments-due" ? "loan" : "deposit";
      navigateToMemberFromBooks(memberId, panel);
    });
  });
}

function bindBookDetailExpandRows() {
  $("#booksDetailBody")?.querySelectorAll(".detail-expand-toggle").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const rowKey = button.dataset.expandTarget;
      const panel = document.querySelector(`tr.detail-expand-panel[data-expand-for="${rowKey}"]`);
      if (!panel) return;
      const expanded = panel.classList.toggle("hidden");
      button.setAttribute("aria-expanded", expanded ? "false" : "true");
      button.textContent = expanded ? "▸" : "▾";
    });
  });
}

function renderBookDetailFooter(view, showControls) {
  const table = $("#booksDetailBody")?.closest("table");
  if (!table) return;
  table.querySelector("tfoot")?.remove();
  if (!view.footer || !view.rows?.length) return;
  const foot = document.createElement("tfoot");
  foot.innerHTML = `<tr>${view.columns
    .map((col) => {
      const value = view.footer[col.key];
      const cls = col.format === "money" ? ' class="money"' : "";
      return `<td${cls}>${value == null || value === "" ? "" : formatDetailCell(value, col.format)}</td>`;
    })
    .join("")}${showControls ? "<td></td>" : ""}</tr>`;
  table.appendChild(foot);
}

function renderBookDetailTable(view, slug) {
  const head = $("#booksDetailHead");
  const body = $("#booksDetailBody");
  if (!head || !body) return;

  const showControls = Boolean(view.hasControls) && adminCanEditLedgerRows();
  head.innerHTML = `<tr>${view.columns.map((col) => `<th>${escapeHtml(col.label)}</th>`).join("")}${showControls ? "<th>Category</th>" : ""}</tr>`;

  if (!view.rows.length) {
    body.innerHTML = `<tr><td colspan="${view.columns.length}">${escapeHtml(view.emptyMessage || "No Records")}</td></tr>`;
    renderBookDetailFooter(view, showControls);
    return;
  }

  if (view.expandable) {
    const childColspan = view.childColumns.length;
    body.innerHTML = view.rows
      .map((row, index) => {
        const rowKey = String(row.memberId ?? index);
        const toggle = `<button type="button" class="detail-expand-toggle" data-expand-target="${rowKey}" aria-expanded="false" aria-label="Show deposits for ${escapeHtml(row.member)}">▸</button>`;
        const mainCells = view.columns
          .map((col, colIndex) => {
            const format = resolveDetailCellFormat(row, col);
            const cls = format === "money" ? ' class="money"' : "";
            const value =
              colIndex === 0
                ? `${toggle}<span class="detail-member-link">${formatDetailCell(row[col.key], format)}</span>`
                : formatDetailCell(row[col.key], format);
            return `<td${cls}>${value}</td>`;
          })
          .join("");
        const childRows = (row[view.expandKey] || [])
          .map((child) => {
            const cells = view.childColumns
              .map((col) => {
                const cls = col.format === "money" ? ' class="money"' : "";
                return `<td${cls}>${formatDetailCell(child[col.key], col.format)}</td>`;
              })
              .join("");
            return `<tr>${cells}</tr>`;
          })
          .join("");
        const nestedTable = childRows
          ? `<table class="detail-nested-table"><thead><tr>${view.childColumns
              .map((col) => `<th>${escapeHtml(col.label)}</th>`)
              .join("")}</tr></thead><tbody>${childRows}</tbody></table>`
          : `<p class="subtle detail-expand-empty">No deposit detail available.</p>`;
        return `
          <tr class="detail-member-row detail-expand-row" data-member-id="${row.memberId ?? ""}">
            ${mainCells}
          </tr>
          <tr class="detail-expand-panel hidden" data-expand-for="${rowKey}">
            <td colspan="${view.columns.length}">${nestedTable}</td>
          </tr>`;
      })
      .join("");
    bindBookDetailExpandRows();
    bindBookDetailMemberRows(slug);
    renderBookDetailFooter(view, showControls);
    return;
  }

  body.innerHTML = view.rows
    .map((row) => {
      const rowClasses = [];
      if (row.memberId) rowClasses.push("detail-member-row");
      else if (row.detailSlug) rowClasses.push("detail-drill-row");
      if (row.emphasize) rowClasses.push("detail-subtotal");
      const rowAttr =
        (rowClasses.length ? ` class="${rowClasses.join(" ")}"` : "") +
        (row.memberId
          ? ` data-member-id="${row.memberId}"`
          : row.detailSlug
            ? ` data-detail-slug="${escapeHtml(row.detailSlug)}"`
            : "");
      const cells = view.columns
        .map((col) => {
          const format = resolveDetailCellFormat(row, col);
          const cls = format === "money" ? ' class="money"' : "";
          return `<td${cls}>${formatDetailCell(row[col.key], format)}</td>`;
        })
        .join("");
      const controlsCell = showControls
        ? row.controlsTx
          ? ledgerTxControlCellHtml(row.controlsTx, row.memberId)
          : '<td class="subtle">:</td>'
        : "";
      return `<tr${rowAttr}>${cells}${controlsCell}</tr>`;
    })
    .join("");
  bindBookDetailMemberRows(slug);
  bindBookDetailDrillRows();
  renderBookDetailFooter(view, showControls);
}

function bindBookDetailDrillRows() {
  $("#booksDetailBody")?.querySelectorAll(".detail-drill-row").forEach((row) => {
    row.addEventListener("click", () => {
      const target = row.dataset.detailSlug;
      if (target) void openBookDetail(target);
    });
  });
}

function renderBookDetailView(viewId) {
  if (!activeBookDetail) return;
  const detail = activeBookDetail;
  const slug = activeBookDetailSlug;
  const view = detail.views.find((entry) => entry.id === viewId) || detail.views[0];
  if (!view) return;

  $("#booksDetailViewTabs")?.querySelectorAll("[data-book-view]").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.bookView === view.id);
  });

  if (view.id === "by-member" && detail.views.length > 1) {
    const memberCount = view.rows.length;
    const summaryLine = `Total: ${fmt.format(detail.summary)} · ${memberCount} member${memberCount === 1 ? "" : "s"} with deposits`;
    $("#booksDetailSummary").textContent = summaryLine;
  } else {
    const summaryLine =
      typeof detail.summary === "number"
        ? `Total: ${fmt.format(detail.summary)}`
        : `Count: ${detail.summary}`;
    $("#booksDetailSummary").textContent = summaryLine;
  }

  renderBookDetailTable(view, slug);
}

function renderBookDetail(detail, slug) {
  activeBookDetail = detail;
  activeBookDetailSlug = slug;

  const summaryLine =
    detail.summaryText ||
    (typeof detail.summary === "number"
      ? `Total: ${fmt.format(detail.summary)}`
      : `Count: ${detail.summary}`);
  $("#booksDetailSummary").textContent = summaryLine;

  const tabLink = $("#booksDetailTabLink");
  if (detail.navigateTab) {
    tabLink.hidden = false;
    const tabLabels = {
      members: "Members & Accounts",
      loans: "Loans",
      record: "Record",
    };
    tabLink.textContent = `Open ${tabLabels[detail.navigateTab] || detail.navigateTab}`;
    tabLink.onclick = () => {
      if (detail.navigateTab === "record" && detail.navigateSection) {
        switchTab("record", { skipRecordLoad: true });
        loadRecordTabData().then(() => {
          openRecordSection(detail.navigateSection);
          document.getElementById(detail.navigateSection)?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        });
        return;
      }
      switchTab(detail.navigateTab);
    };
  } else {
    tabLink.hidden = true;
  }

  const viewTabs = $("#booksDetailViewTabs");
  if (detail.views?.length) {
    viewTabs.classList.remove("hidden");
    viewTabs.innerHTML = detail.views
      .map(
        (view, index) =>
          `<button type="button" class="books-detail-view-tab${index === 0 ? " active" : ""}" data-book-view="${view.id}">${escapeHtml(view.label)}</button>`
      )
      .join("");
    viewTabs.querySelectorAll("[data-book-view]").forEach((tab) => {
      tab.addEventListener("click", () => renderBookDetailView(tab.dataset.bookView));
    });
    renderBookDetailView(detail.views[0].id);
    return;
  }

  viewTabs?.classList.add("hidden");
  renderBookDetailTable(
    {
      ...detail,
      rows: detail.rows || [],
      emptyMessage: detail.emptyMessage || "No Records",
    },
    slug
  );
}

async function openBookDetail(slug) {
  const requestId = ++bookDetailRequestId;
  const detailEl = $("#booksDetail");
  const summaryEl = $("#booksSummary");
  const body = $("#booksDetailBody");
  try {
    summaryEl?.classList.add("hidden");
    detailEl?.classList.remove("hidden");
    $("#booksDetailTitle").textContent = "Loading…";
    $("#booksDetailViewTabs")?.classList.add("hidden");
    body.innerHTML = `<tr><td>Loading…</td></tr>`;

    const res = await fetch(`/api/books/detail/${encodeURIComponent(slug)}`);
    const data = await res.json();
    if (requestId !== bookDetailRequestId) return;
    if (!res.ok) throw new Error(data.error || "Failed to load details");

    const detail = data.detail;
    $("#booksDetailTitle").textContent = detail.title;
    renderBookDetail(detail, slug);
  } catch (err) {
    if (requestId !== bookDetailRequestId) return;
    activeBookDetail = null;
    activeBookDetailSlug = null;
    $("#booksDetailTitle").textContent = "Details";
    body.innerHTML = `<tr><td class="status err">${escapeHtml(err.message)}</td></tr>`;
  }
}

function bindBookCards() {
  $("#booksGrid")?.querySelectorAll("[data-book-slug]").forEach((card) => {
    card.addEventListener("click", () => openBookDetail(card.dataset.bookSlug));
  });
}

// Renders every amount at the designed size, then shrinks only the ones
// that actually overflow their card - so a short balance keeps the full
// 30px while a long one gets just small enough to fit.
function fitBookAmounts() {
  $("#booksGrid")?.querySelectorAll(".book-amount").forEach((el) => {
    el.style.fontSize = "";
    let size = parseFloat(getComputedStyle(el).fontSize) || 30;
    while (el.scrollWidth > el.clientWidth + 0.5 && size > 11) {
      size -= 0.5;
      el.style.fontSize = `${size}px`;
    }
  });
}

let bookAmountResizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(bookAmountResizeTimer);
  bookAmountResizeTimer = setTimeout(() => {
    if ($("#panel-books")?.classList.contains("active")) fitBookAmounts();
  }, 150);
});
document.fonts?.ready.then(() => {
  if ($("#panel-books")?.classList.contains("active")) fitBookAmounts();
});

async function loadBooks() {
  const requestId = ++booksRequestId;
  const grid = $("#booksGrid");
  const refreshBtn = $("#refreshBooks");
  if (grid) grid.innerHTML = '<p class="subtle">Loading books…</p>';
  setButtonBusy(refreshBtn, true);
  try {
    const res = await fetch("/api/books");
    if (requestId !== booksRequestId) return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || data.books?.error || "Failed to load books");
    const { books } = data;
    grid.innerHTML = [
      dashboardCardsHtml(books.dashboard),
      bookCardHtml("deposit-accounts", {
        accent: true,
        label: "Member Contributions Accounts (Total)",
        amount: books.totalMemberDepositAccounts,
        note: "Net of Contributions, Withdrawals, Distributions &amp; Fees",
      }),
      bookCardHtml("deposits-withdrawals", {
        label: "Member Contributions &amp; Withdrawals",
        amount: books.memberDeposits,
        note: `Contributions Minus Withdrawals Only: Excludes Distributions &amp; ${membershipFeeLabel()}s`,
      }),
      books.shareCapitalEnabled
        ? bookCardHtml("share-capital", {
            label: "Member Share Capital (Total)",
            amount: books.totalMemberShareCapital,
            note: "Share Purchases Minus Redemptions Across All Members",
          })
        : "",
      bookCardHtml("registration-income", {
        label: `${membershipFeeLabel()} Income`,
        amount: books.registrationIncome,
        note: `${membershipFeeLabel()}s Collected to Date`,
      }),
      (books.cdInterestIncome || 0) > 0
        ? bookCardHtml("cd-interest-income", {
            label: `${depositInstrumentLabel()} Interest Income`,
            amount: books.cdInterestIncome,
            note: `Realized ${fmt.format(books.cdInterestRealized || 0)} · Accrued ${fmt.format(books.cdInterestAccrued || 0)}`,
          })
        : "",
      loansUiEnabled() && (books.loanCount || 0) > 0
        ? bookCardHtml("loan-interest-income", {
            label: "Loan Interest Income",
            amount: books.loanInterestIncome || 0,
            note: "Includes Interest From Active Loan Repayments",
          })
        : "",
      bookCardHtml("total-income", {
        accent: true,
        label: "Total Cooperative Income",
        amount: books.totalCooperativeIncome || 0,
        note: loansUiEnabled()
          ? `${membershipFeeLabel()} + Loan Interest + ${depositInstrumentLabel()} Interest`
          : `${membershipFeeLabel()} + ${depositInstrumentLabel()} Interest`,
      }),
      bookCardHtml("expenses", {
        label: "Cooperative Expenses",
        amount: books.expenses,
        note: "Operating Expenses Recorded to Date",
      }),
      bookCardHtml("distributions", {
        label: "Distributions Paid",
        amount: books.distributions,
        note: "Surplus Returned to Members to Date",
      }),
      bookCardHtml("net-income", {
        accent: true,
        label: "Cooperative Net Income",
        amount: books.cooperativeNetIncome || 0,
        note: `Income ${fmt.format(books.totalCooperativeIncome || 0)} − Expenses ${fmt.format(books.expenses || 0)}`,
      }),
      loansUiEnabled() && (books.loanCount || 0) > 0
        ? bookCardHtml("expected-loan-interest", {
            label: "Expected Future Loan Interest",
            amount: books.expectedLoanInterest || 0,
            note: "Scheduled Interest Remaining on Active Loans",
          })
        : "",
      loansUiEnabled()
        ? bookCardHtml("loans", {
            label: "Loans Outstanding",
            amount: books.loansOutstanding,
            note: books.loanCount
              ? `${books.loanCount} Loans · Disbursed ${fmt.format(books.loansPrincipal)} · Repaid ${fmt.format(books.loansCollected)}`
              : `Disbursed ${fmt.format(books.loansPrincipal)} · Repaid ${fmt.format(books.loansCollected)}`,
          })
        : "",
      books.checkingBalance != null || books.ledgerCheckingBalance != null
        ? bookCardHtml("checking-balance", {
            label: "Current Bank Balance",
            amount: books.checkingBalance ?? books.ledgerCheckingBalance ?? 0,
            note: [
              books.primaryCheckingCurrency && books.primaryCheckingCurrency !== "USD"
                ? `Currency ${books.primaryCheckingCurrency}`
                : null,
              books.checkingBalanceAsOf
                ? `Statement as of ${books.checkingBalanceAsOf}`
                : null,
              books.ledgerCheckingBalance != null
                ? `Ledger ${fmt.format(books.ledgerCheckingBalance)} through ${books.ledgerCheckingAsOf || ":"}`
                : null,
              books.bankAccounts?.length
                ? books.bankAccounts
                    .filter((a) => a.isPrimary)
                    .map((a) => a.institutionName || a.accountLabel)
                    .join(", ") || null
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || "Primary checking account",
          })
        : "",
      books.bankReconcile
        ? bookCardHtml("bank-reconcile", {
            accent: books.bankReconcile.status === "reconciled",
            warn: books.bankReconcile.status === "out_of_sync",
            label: "Bank Reconcile Status",
            amount:
              books.bankReconcile.status === "reconciled"
                ? "Reconciled"
                : books.bankReconcile.status === "out_of_sync"
                  ? "Out of Sync"
                  : "Not Verified",
            note: bankReconcileCardNote(books.bankReconcile),
          })
        : "",
      books.cdBalance != null
        ? bookCardHtml("cd-balance", {
            label: `${depositInstrumentLabel()} Account Balance`,
            amount: books.cdBalance,
            note: books.cdBalanceAsOf
              ? `As of ${books.cdBalanceAsOf} · Term start ${fmt.format(books.cdTermStartBalance ?? (books.cdBalance - (books.cdTermInterestEarned || 0)))} · Earned ${fmt.format(books.cdTermInterestEarned ?? books.cdInterestAccrued ?? 0)}`
              : countryProfile.code === "NG"
                ? "Fixed Deposit Account"
                : "Certificate of Deposit",
          })
        : "",
      books.cdBalance != null && books.expectedCdInterest != null
        ? bookCardHtml("expected-cd-interest", {
            label: `Expected ${depositInstrumentLabel()} Interest`,
            amount: books.expectedCdInterest,
            note: books.cdMaturityDate
              ? `To maturity ${books.cdMaturityDate} · ${(books.cdAnnualRate * 100).toFixed(2)}% rate · ${books.cdTermDaysRemaining ?? ":"} days left`
              : "Interest not yet received this term",
          })
        : "",
      (books.investments || 0) > 0
        ? bookCardHtml("investments", {
            label: "Cooperative Investments",
            amount: books.investments,
            note: books.investmentNote || "Cooperative Investment Accounts",
          })
        : "",
      bookCardHtml("members-profiles", {
        label: "Active Members/Profiles",
        amount: `${books.profileCount}/${books.memberCount}`,
        note:
          Number(books.formerMemberCount) > 0
            ? `${books.formerMemberCount} former not counted`
            : "Active Profiles vs Total Members",
      }),
    ].join("");
    bindBookCards();
    fitBookAmounts();
  } catch (err) {
    if (requestId !== booksRequestId) return;
    grid.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
  } finally {
    if (requestId === booksRequestId) setButtonBusy(refreshBtn, false);
  }
}

$("#booksDetailBack")?.addEventListener("click", closeBookDetail);

$("#memberDetail")?.addEventListener("click", (e) => {
  if (e.target.closest("#memberBackBtn")) closeMemberDetailView();
});

function updateMemberRowSelection() {
  $("#membersBody")?.querySelectorAll(".member-row").forEach((row) => {
    row.classList.toggle("selected", Number(row.dataset.memberId) === selectedMemberId);
  });
}

function bindMemberRowHandlers() {
  $("#membersBody")?.querySelectorAll(".member-row").forEach((row) => {
    row.querySelectorAll(".member-account-cell").forEach((cell) => {
      cell.addEventListener("click", (e) => {
        e.stopPropagation();
        selectMember(Number(row.dataset.memberId), cell.dataset.accountPanel);
      });
    });
    row.addEventListener("click", () => {
      selectMember(Number(row.dataset.memberId), null);
    });
  });
}

function selectMember(memberId, accountPanel = null, { force = false } = {}) {
  if (
    !force &&
    accountPanel &&
    selectedMemberId === memberId &&
    loadedProfileMemberId === memberId
  ) {
    const root = $("#memberDetail");
    if (root?.querySelector("#memberAccountDetail")) {
      openMemberDetailView();
      updateMemberRowSelection();
      selectMemberAccountPanel(root, accountPanel);
      root.querySelector("#memberAccountDetail")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
  }
  if (!force && !accountPanel && selectedMemberId === memberId && loadedProfileMemberId === memberId) {
    openMemberDetailView();
    updateMemberRowSelection();
    return;
  }
  selectedMemberId = memberId;
  pendingAccountPanel = accountPanel;
  updateMemberRowSelection();
  showProfile(memberId);
}

async function loadMembers() {
  const requestId = ++membersListRequestId;
  const body = $("#membersBody");
  const refreshBtn = $("#refreshMembers");
  if (body) body.innerHTML = '<tr><td colspan="5" class="subtle">Loading members…</td></tr>';
  setButtonBusy(refreshBtn, true);
  try {
    // Always load former members for pickers; the Show Former Members toggle filters the table.
    const res = await fetch("/api/members?profiles=true&includeFormer=true");
    if (requestId !== membersListRequestId) return;
    const data = await res.json();
    shareCapitalEnabledFromMembers = Boolean(data.shareCapitalEnabled);
    if (data.feeModel != null) feeModelFromMembers = data.feeModel;
    if (data.loansEnabled != null) loansEnabledFromMembers = Boolean(data.loansEnabled);
    applyShareCapitalUi();
    applyLoansUi();
    membersListCache = data.members || [];
    renderMembersList();
  } catch (err) {
    if (requestId !== membersListRequestId) return;
    if (body) {
      body.innerHTML = `<tr><td colspan="5" class="status err">${escapeHtml(err.message)}</td></tr>`;
    }
  } finally {
    if (requestId === membersListRequestId) setButtonBusy(refreshBtn, false);
  }
}

function normalizeMemberSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\s-]+/g, "");
}

function memberMatchesSearch(member, query) {
  const needle = normalizeMemberSearchText(query);
  if (!needle) return true;
  const haystacks = [
    member.member_number,
    member.display_name,
    member.name,
  ].filter(Boolean);
  return haystacks.some((value) => {
    const normalized = normalizeMemberSearchText(value);
    return normalized.includes(needle);
  });
}

function renderMembersList() {
  const body = $("#membersBody");
  if (!body) return;

  const showFormer = Boolean($("#showFormerMembers")?.checked);
  const directory = membersListCache.filter((m) => {
    if (showFormer) return true;
    return !m.is_former_member;
  });
  const filtered = directory.filter((m) => memberMatchesSearch(m, memberSearchQuery));
  if (!directory.length) {
    body.innerHTML = showFormer
      ? '<tr><td colspan="5">No Members. Import Spreadsheet on the Import Tab.</td></tr>'
      : '<tr><td colspan="5" class="subtle">No Active Members. Turn On Show Former Members to Review Resigned or Other Former Accounts.</td></tr>';
    return;
  }
  if (!filtered.length) {
    body.innerHTML =
      '<tr><td colspan="5" class="subtle">No members match your search.</td></tr>';
    return;
  }

  body.innerHTML = filtered
    .map(
      (m) => `
    <tr class="member-row${selectedMemberId === m.id ? " selected" : ""}" data-member-id="${m.id}">
      <td><span class="member-number">${escapeHtml(m.member_number || ":")}</span></td>
      <td><strong>${escapeHtml(m.display_name || m.name)}</strong><br /><span class="subtle">${escapeHtml(m.name)}</span>${
        m.is_former_member
          ? `<br /><span class="badge former">${escapeHtml(m.account_status_label || formatAccountStatus(m.cooperative_account_status))}</span>`
          : ""
      }</td>
      <td class="money member-account-cell" data-account-panel="deposit">${fmt.format(m.deposit_balance ?? m.balance)}</td>
      <td class="money member-account-cell share-capital-col" data-account-panel="share">${fmt.format(m.share_capital_balance || 0)}</td>
      <td class="money member-account-cell loans-col" data-account-panel="loan">${fmt.format(m.loan_balance || 0)}</td>
      <td>${m.profile_id ? '<span class="badge ok">On File</span>' : '<span class="badge warn">Missing</span>'}</td>
    </tr>`
    )
    .join("");

  bindMemberRowHandlers();

  if (selectedMemberId && !filtered.some((m) => m.id === selectedMemberId)) {
    selectedMemberId = filtered[0]?.id || null;
  } else if (!selectedMemberId && filtered.length) {
    selectedMemberId = filtered[0].id;
  }
  updateMemberRowSelection();
  if (selectedMemberId && isMemberDetailOpen()) {
    showProfile(selectedMemberId);
  }
}

$("#memberSearch")?.addEventListener("input", (e) => {
  memberSearchQuery = e.target.value || "";
  renderMembersList();
});

$("#showFormerMembers")?.addEventListener("change", () => {
  renderMembersList();
});

function addressBlock(profile) {
  const lines = [
    profile.address_line1,
    profile.address_line2,
    [profile.district, profile.city].filter(Boolean).join(", "),
    [profile.state, profile.postal_code].filter(Boolean).join(", "),
    profile.country,
  ].filter(Boolean);
  return lines.length ? lines.map(escapeHtml).join("<br />") : ":";
}

async function bindProfilePhotoImage(img, memberId) {
  if (!img || !memberId) return;
  try {
    const res = await fetch(`/api/members/${memberId}/photo`);
    if (!res.ok) {
      img.src = PLACEHOLDER_PHOTO;
      return;
    }
    const blob = await res.blob();
    if (img.dataset.objectUrl) URL.revokeObjectURL(img.dataset.objectUrl);
    const objectUrl = URL.createObjectURL(blob);
    img.dataset.objectUrl = objectUrl;
    img.src = objectUrl;
  } catch {
    img.src = PLACEHOLDER_PHOTO;
  }
}

function bindAdminProfilePhotoUpload(root, memberId) {
  const form = root?.querySelector("#adminProfilePhotoForm");
  if (!form) return;

  const status = root.querySelector("#adminProfilePhotoStatus");
  const img = root.querySelector(".profile-photo");
  const caption = root.querySelector(".photo-caption");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    setFormStatus(status, "Uploading…");
    try {
      const file = form.querySelector('input[type="file"]')?.files?.[0];
      if (!file) throw new Error("Choose a photo first");
      const fd = new FormData();
      fd.append("photo", file);
      const res = await fetch(`/api/members/${memberId}/photo`, { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setFormStatus(status, "Profile photo saved.", true);
      form.reset();
      if (caption) caption.textContent = "Member Photo";
      await bindProfilePhotoImage(img, memberId);
    } catch (err) {
      setFormStatus(status, err.message, false);
    }
  });
}

function emergencyContactName(profile) {
  return [profile?.next_of_kin_first_name, profile?.next_of_kin_last_name]
    .filter(Boolean)
    .join(" ");
}

function formatAccountStatus(status) {
  const raw = String(status || "active").trim().toLowerCase();
  const labels = {
    active: "Active",
    pending_approval: "Pending Approval",
    resigned: "Resigned",
    deceased: "Deceased",
    expelled: "Expelled",
    suspended: "Suspended",
  };
  if (labels[raw]) return labels[raw];
  if (!raw) return "Active";
  return raw.charAt(0).toUpperCase() + raw.slice(1).replace(/_/g, " ");
}

function membershipStatusFormHtml(profile, memberId) {
  if (currentUser?.role !== "admin") return "";
  const current = String(profile.cooperative_account_status || "active").toLowerCase();
  const isFormer = ["resigned", "deceased", "expelled", "suspended"].includes(current);
  const options = isFormer
    ? [
        ["resigned", "Resigned"],
        ["deceased", "Deceased"],
        ["expelled", "Expelled"],
        ["suspended", "Suspended"],
      ]
    : [
        ["active", "Active"],
        ["resigned", "Resigned"],
        ["deceased", "Deceased"],
        ["expelled", "Expelled"],
        ["suspended", "Suspended"],
      ];
  const optionHtml = options
    .map(
      ([value, label]) =>
        `<option value="${value}"${value === current ? " selected" : ""}>${label}</option>`
    )
    .join("");
  const changedAt = profile.membership_status_changed_at
    ? escapeHtml(String(profile.membership_status_changed_at).slice(0, 10))
    : "";
  const note = escapeHtml(profile.membership_status_note || "");
  const docName = profile.membership_status_document_name
    ? escapeHtml(profile.membership_status_document_name)
    : "";
  const hasDoc = Boolean(profile.membership_status_document_path || profile.membership_status_document_name);
  const policyNote = isFormer
    ? "This Membership Cannot Be Restored to Active. If the Person Returns, Register a New Member with a New Member Number and New Account History."
    : "Choose the Type of Cessation (or Keep Active). Former Members Leave the Active List and Member Emails. Ledger History Is Kept. Membership Cannot Be Restored Later: Returning People Must Register Anew.";
  return `
    <form id="membershipStatusForm" class="membership-status-form" data-member-id="${memberId}" enctype="multipart/form-data">
      <p class="subtle">${policyNote} Optionally Attach a PDF or Image of the Written Notice.</p>
      <label>Status Type
        <select name="status" required>${optionHtml}</select>
      </label>
      <label>Effective Date
        <input type="date" name="effectiveDate" value="${changedAt}" />
      </label>
      <label>Note (Optional)
        <textarea name="note" rows="2" placeholder="e.g. Written Resignation Received">${note}</textarea>
      </label>
      <label>Resignation/Termination Document (Optional)
        <input type="file" name="document" accept=".pdf,application/pdf,image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif" />
      </label>
      ${
        hasDoc
          ? `<p class="subtle">On File: <button type="button" class="btn" id="downloadMembershipStatusDoc">${
              docName || "Download Document"
            }</button></p>`
          : '<p class="subtle">No Document on File Yet.</p>'
      }
      <button type="submit" class="btn primary">Update Membership Status</button>
      <p id="membershipStatusFormStatus" class="status"></p>
    </form>`;
}

function bindMembershipStatusForm(el, memberId) {
  const form = el.querySelector("#membershipStatusForm");
  if (!form) return;
  form.querySelector("#downloadMembershipStatusDoc")?.addEventListener("click", async () => {
    const statusEl = $("#membershipStatusFormStatus");
    setFormStatus(statusEl, "Downloading document…", true);
    try {
      const res = await fetch(`/api/members/${memberId}/account-status/document`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to download document");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename="?([^"]+)"?/i);
      const fileName = match?.[1] || "membership-status-document";
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(link.href);
      setFormStatus(statusEl, "Document downloaded.", true);
    } catch (err) {
      setFormStatus(statusEl, err.message, false);
    }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const statusEl = $("#membershipStatusFormStatus");
    const fd = new FormData(form);
    setFormStatus(statusEl, "Saving…", true);
    try {
      const res = await fetch(`/api/members/${memberId}/account-status`, {
        method: "PATCH",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update status");
      const docBit = data.documentName
        ? ` Document Saved: ${data.documentName}.`
        : "";
      setFormStatus(
        statusEl,
        `Updated: ${data.label || formatAccountStatus(data.status)}. ${
          data.directoryListed
            ? "Shown on Active Member List."
            : "Removed from Active Member List and Member Emails."
        }${docBit}`,
        true
      );
      await loadMembers();
      await refreshProfileIfOpen(memberId);
    } catch (err) {
      setFormStatus(statusEl, err.message, false);
    }
  });
}

function formatFlexxFormsApplicationStatus(status) {
  const map = {
    pending: "Received",
    awaiting_payment: "Awaiting Acceptance",
    awaiting_approval: "Awaiting Acceptance",
    accepted: "Accepted",
    deposits_verified: "Deposits Verified",
    approved: "Approved",
    duplicate: "Duplicate",
    rejected: "Disregarded",
    error: "Processing Error",
  };
  return map[status] || formatAccountStatus(status);
}

function profileFieldValue(value, { asDate = false } = {}) {
  if (asDate) {
    if (!value) return "";
    const formatted = formatDate(value);
    return formatted === ":" ? "" : formatted;
  }
  const text = value == null ? "" : String(value).trim();
  return text ? escapeHtml(text) : "";
}

function profileFieldRow(label, value, { asDate = false } = {}) {
  const display = profileFieldValue(value, { asDate });
  const valueHtml = display
    ? `<span class="profile-field-value">${display}</span>`
    : `<span class="profile-field-value profile-field-empty"></span>`;
  return `<p class="profile-field"><span class="profile-field-label">${escapeHtml(label)}:</span> ${valueHtml}</p>`;
}

function profileDisclosureHtml(summary, bodyHtml, { extraClass = "" } = {}) {
  const cls = extraClass ? ` profile-disclosure ${extraClass}` : " profile-disclosure";
  return `
    <details class="${cls.trim()}">
      <summary>${escapeHtml(summary)}</summary>
      <div class="profile-disclosure-body">
        ${bodyHtml}
      </div>
    </details>`;
}

function profileDemographicsGridHtml(p) {
  const hasProfile = Boolean(p?.id || p?.first_name || p?.email || p?.phone);
  if (!hasProfile) {
    return '<p class="subtle">No Membership Biodata on File Yet. You Can Still Add an Emergency Contact Below.</p>';
  }
  return `
    <div class="profile-grid">
      <section>
        <h4>Identity</h4>
        ${profileFieldRow("First Name", p.first_name)}
        ${profileFieldRow("Middle Name", p.middle_name)}
        ${profileFieldRow("Last Name", p.last_name)}
        ${profileFieldRow("Display Name", p.display_name || p.ledger_account_name)}
        ${profileFieldRow("Gender", p.gender)}
        ${profileFieldRow("Date of Birth", p.date_of_birth, { asDate: true })}
      </section>
      <section>
        <h4>Contact</h4>
        ${profileFieldRow("Email", p.email)}
        ${profileFieldRow("Phone", p.phone)}
      </section>
      <section>
        <h4>Address</h4>
        <p class="profile-field-value">${addressBlock(p)}</p>
      </section>
      <section>
        <h4>${paymentRailHeading()}</h4>
        ${profileFieldRow("Method", p.preferred_payment_method)}
        ${profileFieldRow(paymentRailNameLabel(), p.zelle_bank_name)}
        ${profileFieldRow(`${membershipFeeLabel()} Paid`, p.membership_fee_paid ? "Yes" : "No")}
        ${profileFieldRow("Joined", p.joined_at)}
      </section>
      <section>
        <h4>Membership Application</h4>
        ${profileFieldRow("Signed", p.application_signed_at, { asDate: true })}
        ${profileFieldRow("Signature", p.signature_name)}
        ${profileFieldRow("Account Status", formatAccountStatus(p.cooperative_account_status))}
      </section>
    </div>`;
}

function renderMyProfileSection(profile) {
  const section = $("#myProfileSection");
  if (!section || currentUser?.role !== "member") return;

  const p = profile || {};
  const memberId = p.member_id || currentUser?.memberId;
  section.classList.remove("hidden");
  section.innerHTML = `
    <div class="profile-header">
      <div class="profile-photo-wrap">
        <img class="profile-photo" id="myProfilePhoto" src="${PLACEHOLDER_PHOTO}" alt="" />
        <form id="myProfilePhotoForm" class="profile-photo-upload">
          <label class="subtle profile-photo-file-label">Choose Photo (Optional)
            <input type="file" name="photo" accept="image/jpeg,image/png,image/webp,image/gif" />
          </label>
          <button type="submit" class="btn primary profile-photo-submit-btn">Upload Photo</button>
        </form>
        <p id="myProfilePhotoStatus" class="status"></p>
      </div>
      <div class="profile-summary">
        <h3>${escapeHtml(p.display_name || p.ledger_account_name || currentUser?.memberName || "My Profile")}</h3>
        <p class="profile-field"><span class="profile-field-label">Account Name:</span> <span class="profile-field-value">${escapeHtml(p.ledger_account_name || currentUser?.memberName || "")}</span></p>
        <p class="subtle profile-summary-hint">Expand a section below to review biodata or update your emergency contact.</p>
      </div>
    </div>
    ${profileDisclosureHtml(
      "Membership Biodata",
      `
      <p class="subtle profile-disclosure-note">Review your membership details. Contact the Cooperative to change biodata other than emergency contact.</p>
      ${profileDemographicsGridHtml(p)}
    `
    )}
    ${profileDisclosureHtml(
      "Emergency Contact",
      `
      <p class="subtle profile-disclosure-note">Optional. Saved to your membership record and visible to Cooperative administrators.</p>
      <form id="myEmergencyContactForm" class="entry-form">
        <label>First Name
          <input type="text" name="emergencyFirstName" value="${escapeHtml(p.next_of_kin_first_name || "")}" />
        </label>
        <label>Last Name
          <input type="text" name="emergencyLastName" value="${escapeHtml(p.next_of_kin_last_name || "")}" />
        </label>
        <label>Email Address
          <input type="email" name="emergencyEmail" value="${escapeHtml(p.next_of_kin_email || "")}" />
        </label>
        <label>Phone Number
          <input type="tel" name="emergencyPhone" value="${escapeHtml(p.next_of_kin_phone || "")}" />
        </label>
        <label>Relationship (Optional)
          <input type="text" name="emergencyRelationship" value="${escapeHtml(p.next_of_kin_relationship || "")}" placeholder="e.g. Spouse, Parent" />
        </label>
        <button type="submit" class="btn primary">Save Emergency Contact</button>
      </form>
      <p id="myEmergencyContactStatus" class="status"></p>
    `,
      { extraClass: "profile-disclosure-emergency" }
    )}`;

  bindProfilePhotoImage($("#myProfilePhoto"), memberId);

  $("#myProfilePhotoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = $("#myProfilePhotoStatus");
    status.textContent = "Uploading…";
    status.className = "status";
    try {
      const fileInput = e.target.querySelector('input[type="file"]');
      const file = fileInput?.files?.[0];
      if (!file) throw new Error("Choose a photo first");
      const fd = new FormData();
      fd.append("photo", file);
      const res = await fetch("/api/me/profile/photo", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setFormStatus(status, "Profile photo updated.", true);
      fileInput.value = "";
      await bindProfilePhotoImage($("#myProfilePhoto"), memberId);
    } catch (err) {
      setFormStatus(status, err.message, false);
    }
  });

  $("#myEmergencyContactForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = $("#myEmergencyContactStatus");
    status.textContent = "Saving…";
    status.className = "status";
    try {
      const payload = formJson(e.target);
      const res = await fetch("/api/me/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setFormStatus(status, "Emergency contact saved.", true);
      if (data.profile) renderMyProfileSection(data.profile);
    } catch (err) {
      setFormStatus(status, err.message, false);
    }
  });
}

function formatTxType(type) {
  const labels = {
    deposit: "Contribution",
    withdrawal: "Withdrawal",
    distribution: "Distribution",
    membership_fee: membershipFeeLabel(),
    loan_disbursement: "Loan Disbursement",
    loan_repayment: "Loan Repayment",
    loan_overpayment: "Loan Overpayment",
    late_fee: "Late Fee",
    share_capital: "Share Purchase",
    share_capital_redemption: "Share Redemption",
    other_income: "Other Cooperative Income",
  };
  return labels[type] || String(type || "").replace(/_/g, " ");
}

const LEDGER_RECLASSIFY_TYPES = [
  { value: "deposit", label: "Member Deposit" },
  { value: "loan_repayment", label: "Loan Repayment" },
  { value: "loan_disbursement", label: "Loan Disbursement" },
  { value: "membership_fee", label: "Registration Fee" },
  { value: "withdrawal", label: "Member Withdrawal" },
  { value: "distribution", label: "Distribution" },
  { value: "expense", label: "Expense" },
  { value: "cd_purchase", label: "CD Purchase" },
  { value: "cd_liquidation", label: "CD Liquidation" },
  { value: "investment", label: "Investment" },
  { value: "other_income", label: "Other Cooperative Income" },
];

const LEDGER_RECLASSIFY_SHARE_TYPES = [
  { value: "share_capital", label: "Share Capital" },
  { value: "share_capital_redemption", label: "Share Redemption" },
];

const LOAN_RECLASSIFY_TYPES = new Set([
  "loan_repayment",
  "loan_disbursement",
]);

function ledgerReclassifyTypes() {
  const base = LEDGER_RECLASSIFY_TYPES.map((t) =>
    t.value === "membership_fee" ? { ...t, label: membershipFeeLabel() } : t
  ).filter((t) => loansUiEnabled() || !LOAN_RECLASSIFY_TYPES.has(t.value));
  return shareCapitalUiEnabled()
    ? [...base, ...LEDGER_RECLASSIFY_SHARE_TYPES]
    : base;
}

function ledgerAdjustableTypes() {
  return new Set(ledgerReclassifyTypes().map((t) => t.value));
}
const LEDGER_SPLIT_MEMBER_OPTIONAL = new Set([
  "expense",
  "cd_purchase",
  "cd_liquidation",
  "investment",
  "other_income",
]);

function adminCanEditLedgerRows() {
  return currentUser?.role === "admin";
}

function ledgerReclassifyOptionsHtml(currentType) {
  return ledgerReclassifyTypes().map(
    (t) =>
      `<option value="${escapeHtml(t.value)}"${t.value === currentType ? " selected" : ""}>${escapeHtml(t.label)}</option>`
  ).join("");
}

function ledgerTxControlCellHtml(tx, memberId) {
  if (!adminCanEditLedgerRows()) return "";
  if (!ledgerAdjustableTypes().has(tx.type)) {
    return '<td class="subtle">:</td>';
  }
  const amount = Number(tx.amount) || 0;
  return `<td class="ledger-tx-controls">
    <label class="subtle ledger-tx-label">Category</label>
    <select class="ledger-tx-type"
      data-tx-date="${escapeHtml(tx.transaction_date)}"
      data-tx-amount="${amount}"
      data-tx-description="${escapeHtml(tx.description || "")}"
      data-tx-type="${escapeHtml(tx.type)}"
      data-member-id="${memberId || ""}"
      aria-label="Reclassify transaction category">
      ${ledgerReclassifyOptionsHtml(tx.type)}
    </select>
    <button type="button" class="btn ledger-tx-split-btn"
      data-tx-date="${escapeHtml(tx.transaction_date)}"
      data-tx-amount="${amount}"
      data-tx-description="${escapeHtml(tx.description || "")}"
      data-tx-type="${escapeHtml(tx.type)}"
      data-member-id="${memberId || ""}">Split</button>
  </td>`;
}

function ledgerAdjustmentDownloadPromptHtml(result) {
  const balance =
    result?.afterBalance != null
      ? fmt.format(result.afterBalance)
      : result?.beforeBalance != null
        ? fmt.format(result.beforeBalance)
        : null;
  const splitNote =
    result?.splitLineCount > 1
      ? `<p>This bank deposit was saved as <strong>${result.splitLineCount} ledger lines</strong>. Bank cash balance is unchanged when the split amounts add up.</p>`
      : "";
  return `
    <div class="ledger-adjustment-prompt status ok">
      <p><strong>Ledger Updated.</strong> Download the updated ledger now so your PC master file matches the cloud.</p>
      ${splitNote}
      ${balance ? `<p>Ending bank balance: <strong>${balance}</strong></p>` : ""}
      <p>Replace your local <strong>cooperative-bank-ledger-reference.xlsx</strong> (and .csv if you use it) with these downloads before the next Full Ledger Refresh.</p>
      <p>
        <button type="button" class="btn primary" id="ledgerAdjDownloadXlsx">Download Xlsx Ledger</button>
        <button type="button" class="btn" id="ledgerAdjDownloadCsv">Download Csv Ledger</button>
      </p>
    </div>`;
}

function showLedgerAdjustmentPrompt(result) {
  const host = $("#ledgerAdjustmentPrompt");
  if (!host) return;
  host.innerHTML = ledgerAdjustmentDownloadPromptHtml(result);
  host.classList.remove("hidden");
  host.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function submitLedgerReclassify(selectEl) {
  const memberId = Number(selectEl.dataset.memberId) || null;
  const newType = selectEl.value;
  const oldType = selectEl.dataset.txType;
  if (newType === oldType) return;
  if (
    !(await appConfirm(
      `Reclassify this ${formatTxType(oldType)} entry as ${formatTxType(newType)}?\n\nThe Cooperative ledger will rebuild and balances will update.`,
      { title: "Reclassify Transaction", variant: "warning", confirmLabel: "Reclassify" }
    ))
  ) {
    selectEl.value = oldType;
    return;
  }
  selectEl.disabled = true;
  try {
    const res = await fetch("/api/ledger-adjustments/reclassify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transactionDate: selectEl.dataset.txDate,
        amount: Number(selectEl.dataset.txAmount),
        description: selectEl.dataset.txDescription,
        ledgerType: newType,
        memberId,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Reclassification failed");
    showLedgerAdjustmentPrompt(data);
    if (memberId) await refreshProfileIfOpen(memberId);
    loadMembers();
    loadBooks();
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
    selectEl.value = oldType;
  } finally {
    selectEl.disabled = false;
  }
}

let ledgerSplitContext = null;

function openLedgerSplitModal(ctx) {
  ledgerSplitContext = ctx;
  const modal = $("#ledgerSplitModal");
  const body = $("#ledgerSplitModalBody");
  const status = $("#ledgerSplitModalStatus");
  if (!modal || !body) return;
  const total = Math.abs(Number(ctx.amount) || 0);
  const half = Math.round((total / 2) * 100) / 100;
  const rest = Math.round((total - half) * 100) / 100;
  body.innerHTML = `
    <p class="subtle">Original amount: <strong>${fmt.format(total)}</strong> on ${escapeHtml(formatDate(ctx.date))}</p>
    <p class="subtle">${escapeHtml(ctx.description || "")}</p>
    <p class="hint">Add as many lines as you need (2 or more). Categories may mix contributions, loans, expenses, and other types. Line amounts must total the original exactly.</p>
    <div class="ledger-split-lines" id="ledgerSplitLines">
      ${ledgerSplitLineHtml({ ledgerType: ctx.type, amount: half, memberId: ctx.memberId }, 0)}
      ${ledgerSplitLineHtml({ ledgerType: "deposit", amount: rest, memberId: ctx.memberId }, 1)}
    </div>
    <p id="ledgerSplitSumStatus" class="subtle" aria-live="polite"></p>
    <button type="button" class="btn" id="ledgerSplitAddLine">Add Line</button>`;
  if (status) {
    status.textContent = "";
    status.className = "status";
  }
  modal.classList.remove("hidden");
  updateLedgerSplitSumStatus();
}

function ledgerSplitMemberOptions(selectedMemberId) {
  const names = membersListCache.map((m) => ({
    id: m.id,
    label: m.display_name || m.name,
    ledgerName: m.name,
  }));
  return names
    .map(
      (m) =>
        `<option value="${m.id}"${Number(selectedMemberId) === m.id ? " selected" : ""}>${escapeHtml(m.label)}</option>`
    )
    .join("");
}

function ledgerSplitLineHtml(line, index) {
  const type = line.ledgerType || "deposit";
  const memberOptional = LEDGER_SPLIT_MEMBER_OPTIONAL.has(type);
  return `<div class="ledger-split-line" data-line-index="${index}">
    <label>Line ${index + 1}
      <select class="ledger-split-type">${ledgerReclassifyOptionsHtml(type)}</select>
    </label>
    <label>Member${memberOptional ? " (Optional)" : ""}
      <select class="ledger-split-member">
        <option value="">${memberOptional ? "None" : "Select Member"}</option>
        ${ledgerSplitMemberOptions(line.memberId)}
      </select>
    </label>
    <label>Amount
      <input type="number" class="ledger-split-amount" min="0.01" step="0.01" value="${line.amount ?? ""}" />
    </label>
    <label>Note (Optional)
      <input type="text" class="ledger-split-note" value="${escapeHtml(line.descriptionNote || "")}" />
    </label>
  </div>`;
}

function collectLedgerSplitLines() {
  const lines = [];
  document.querySelectorAll("#ledgerSplitLines .ledger-split-line").forEach((row) => {
    lines.push({
      ledgerType: row.querySelector(".ledger-split-type")?.value,
      memberId: Number(row.querySelector(".ledger-split-member")?.value) || null,
      amount: Number(row.querySelector(".ledger-split-amount")?.value),
      descriptionNote: row.querySelector(".ledger-split-note")?.value?.trim() || null,
    });
  });
  return lines;
}

function updateLedgerSplitSumStatus() {
  const ctx = ledgerSplitContext;
  const el = $("#ledgerSplitSumStatus");
  const saveBtn = $("#ledgerSplitSave");
  if (!ctx || !el) return;
  const original = Math.round(Math.abs(Number(ctx.amount) || 0) * 100) / 100;
  const lines = collectLedgerSplitLines();
  const total = Math.round(
    lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) * 100
  ) / 100;
  const remaining = Math.round((original - total) * 100) / 100;
  const ok = lines.length >= 2 && Math.abs(remaining) < 0.005;
  el.textContent = ok
    ? `Lines total ${fmt.format(total)}: Ready to Save (${lines.length} lines)`
    : `Lines total ${fmt.format(total)} · Remaining ${fmt.format(remaining)} · Need ${Math.max(0, 2 - lines.length)} more line(s) if under 2, and exact total before Save`;
  el.className = ok ? "subtle status ok" : "subtle status err";
  if (saveBtn) saveBtn.disabled = !ok;
}

async function submitLedgerSplit() {
  const ctx = ledgerSplitContext;
  const status = $("#ledgerSplitModalStatus");
  if (!ctx) return;
  const lines = collectLedgerSplitLines();
  const original = Math.round(Math.abs(Number(ctx.amount) || 0) * 100) / 100;
  const total = Math.round(
    lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) * 100
  ) / 100;
  if (lines.length < 2) {
    if (status) setFormStatus(status, "Add at least two lines before saving a split.", false);
    updateLedgerSplitSumStatus();
    return;
  }
  if (Math.abs(total - original) > 0.005) {
    if (status) {
      setFormStatus(
        status,
        `Split lines must total ${fmt.format(original)} (got ${fmt.format(total)}).`,
        false
      );
    }
    updateLedgerSplitSumStatus();
    return;
  }
  if (status) setFormStatus(status, "Saving split…", true);
  try {
    const res = await fetch("/api/ledger-adjustments/split", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transactionDate: ctx.date,
        amount: Number(ctx.amount),
        description: ctx.description,
        lines,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Split failed");
    $("#ledgerSplitModal")?.classList.add("hidden");
    showLedgerAdjustmentPrompt(data);
    await appAlert(
      `Split saved as ${data.splitLineCount || lines.length} ledger lines. Download the updated Xlsx (and Csv) ledger now and replace your local master file so cloud and PC stay in sync.`,
      { title: "Download Updated Ledger", variant: "success", confirmLabel: "Got It" }
    );
    if (ctx.memberId) await refreshProfileIfOpen(ctx.memberId);
    loadMembers();
    loadBooks();
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  }
}

const MONTH_LABELS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const DEPOSIT_LEDGER_TYPES = new Set([
  "deposit",
  "withdrawal",
  "distribution",
  "membership_fee",
]);

function withDepositRunningBalances(transactions) {
  const sorted = [...transactions]
    .filter((t) => DEPOSIT_LEDGER_TYPES.has(t.type))
    .sort((a, b) => {
      const byDate = String(a.transaction_date).localeCompare(String(b.transaction_date));
      return byDate !== 0 ? byDate : (Number(a.id) || 0) - (Number(b.id) || 0);
    });

  let balance = 0;
  const balanceById = new Map();
  for (const tx of sorted) {
    balance += Number(tx.amount) || 0;
    balanceById.set(Number(tx.id), balance);
  }

  return transactions.map((tx) => ({
    ...tx,
    balance_after: DEPOSIT_LEDGER_TYPES.has(tx.type)
      ? balanceById.get(Number(tx.id)) ?? Number(tx.balance_after) ?? 0
      : tx.balance_after,
  }));
}

function statementMonthsFromDates(dates) {
  const months = new Map();
  for (const dateValue of dates) {
    const match = String(dateValue || "").match(/^(\d{4})-(\d{2})/);
    if (!match) continue;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const slug = `${year}-${String(month).padStart(2, "0")}`;
    if (!months.has(slug)) {
      months.set(slug, {
        year,
        month,
        label: `${MONTH_LABELS[month - 1]} ${year}`,
      });
    }
  }
  return [...months.values()].sort((a, b) => b.year - a.year || b.month - a.month);
}

function schedulePeriodAmount(row) {
  const interest = Number(row.interest) || 0;
  const principal = Number(row.principal) || 0;
  const totalDue = Number(row.totalDue);
  if (totalDue > 0.005) return totalDue;
  return Math.round((interest + principal) * 100) / 100;
}

function loanTotalDue(lot) {
  if (lot?.scheduledTotalPayable != null && lot.scheduledTotalPayable > 0) {
    return lot.scheduledTotalPayable;
  }
  const scheduleSum = (lot?.schedule || []).reduce(
    (sum, row) => sum + schedulePeriodAmount(row),
    0
  );
  if (scheduleSum > 0.005) return scheduleSum;
  return Number(lot?.principal) || 0;
}

function sortRepaymentsChronological(repayments) {
  return [...(repayments || [])].sort((a, b) => {
    const byDate = String(a.date).localeCompare(String(b.date));
    return byDate !== 0 ? byDate : (Number(a.transactionId) || 0) - (Number(b.transactionId) || 0);
  });
}

function loanRepaymentRowsWithBalance(lot, loanTransactions) {
  const txById = new Map((loanTransactions || []).map((tx) => [Number(tx.id), tx]));
  let cumulative = 0;
  const rows = sortRepaymentsChronological(lot.repayments).map((payment) => {
    cumulative = Math.round((cumulative + (Number(payment.amount) || 0)) * 100) / 100;
    const sourceTx = payment.transactionId ? txById.get(Number(payment.transactionId)) : null;
    const bankAmount = sourceTx ? Math.abs(Number(sourceTx.amount) || 0) : null;
    return {
      date: payment.date,
      amount: Number(payment.amount) || 0,
      bankAmount,
      balance:
        payment.balanceAfter != null
          ? payment.balanceAfter
          : principalOutstandingAfterCollectedClient(lot, cumulative),
      description: payment.description || "",
      transactionId: payment.transactionId,
      type: sourceTx?.type || "loan_repayment",
      transaction_date: sourceTx?.transaction_date || payment.date,
    };
  });
  return [...rows].reverse();
}

function principalOutstandingAfterCollectedClient(lot, collected) {
  const principal = Number(lot?.principal) || 0;
  const paid = Number(collected) || 0;
  if (
    lot?.scheduledTotalPayable != null &&
    paid >= lot.scheduledTotalPayable - 0.005
  ) {
    return 0;
  }
  if (paid >= principal - 0.005) return 0;
  if (lot.schedule?.length) {
    const { principalRepaid } = computeInterestFromScheduleClient(paid, lot.schedule);
    return Math.max(0, Math.round((principal - principalRepaid) * 100) / 100);
  }
  return Math.max(0, Math.round((principal - paid) * 100) / 100);
}

function computeInterestFromScheduleClient(collected, installments) {
  if (!installments?.length || collected <= 0.005) {
    return { principalRepaid: 0 };
  }
  let remaining = collected;
  let principalRepaid = 0;
  for (const period of installments) {
    const totalDue =
      period.totalDue ||
      Math.round(((period.interest || 0) + (period.principal || 0)) * 100) / 100;
    if (totalDue <= 0.005) continue;
    if (remaining >= totalDue - 0.005) {
      principalRepaid += period.principal || 0;
      remaining = Math.round((remaining - totalDue) * 100) / 100;
      continue;
    }
    if (remaining > 0.005) {
      const ratio = remaining / totalDue;
      principalRepaid += (period.principal || 0) * ratio;
      remaining = 0;
    }
    break;
  }
  return { principalRepaid: Math.round(principalRepaid * 100) / 100 };
}

function loanRepaymentTableHtml(lot, memberId, loanTransactions) {
  const rows = loanRepaymentRowsWithBalance(lot, loanTransactions);
  const adminCols = adminCanEditLedgerRows();
  const colCount = 4 + (adminCols ? 1 : 0);
  if (!rows.length) {
    return `
    <div class="table-wrap compact">
      <table>
        <thead><tr><th>Date</th><th>Amount</th><th>Balance</th><th>Description</th>${adminCols ? "<th>Category</th>" : ""}</tr></thead>
        <tbody><tr><td colspan="${colCount}" class="subtle">No Repayments</td></tr></tbody>
      </table>
    </div>`;
  }
  const body = rows
    .map((row) => {
      const bankAmount =
        row.bankAmount != null && row.bankAmount > 0.005 ? row.bankAmount : row.amount;
      const tx = {
        type: row.type,
        transaction_date: row.transaction_date,
        amount: bankAmount,
        description: row.description,
      };
      return `
        <tr>
          <td>${formatDate(row.date)}</td>
          <td class="money">${fmt.format(bankAmount)}</td>
          <td class="money">${fmt.format(row.balance)}</td>
          <td>${escapeHtml(row.description)}</td>
          ${ledgerTxControlCellHtml(tx, memberId)}
        </tr>`;
    })
    .join("");
  return `
    <h5 class="loan-repayments-title">Actual Repayments</h5>
    <p class="subtle loan-repayments-hint">Most recent payment first. Amounts are full bank deposits. Use <strong>Split</strong> or <strong>Reclassify</strong> when a deposit covers more than one category (Coop Admin only).</p>
    <div class="table-wrap compact">
      <table>
        <thead><tr><th>Date</th><th>Amount</th><th>Balance</th><th>Description</th>${adminCols ? "<th>Category</th>" : ""}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function loanTxTableRows(transactions, memberId) {
  const adminCols = adminCanEditLedgerRows();
  const colSpan = adminCols ? 5 : 4;
  if (!transactions?.length) {
    return `<tr><td colspan="${colSpan}" class="subtle">No Transactions</td></tr>`;
  }
  return transactions
    .map(
      (t) => `
    <tr>
      <td>${formatDate(t.transaction_date)}</td>
      <td class="money">${fmt.format(t.amount)}</td>
      <td>${escapeHtml(t.description || "")}</td>
      ${ledgerTxControlCellHtml(t, memberId)}
    </tr>`
    )
    .join("");
}

function loanBankLedgerPanelHtml(loanTransactions, memberId) {
  if (!adminCanEditLedgerRows()) return "";
  const adjustable = (loanTransactions || []).filter((tx) =>
    ledgerAdjustableTypes().has(tx.type)
  );
  if (!adjustable.length) return "";
  const rows = adjustable
    .map(
      (t) => `
    <tr>
      <td>${formatDate(t.transaction_date)}</td>
      <td>${escapeHtml(formatTxType(t.type))}</td>
      <td class="money">${fmt.format(t.amount)}</td>
      <td>${escapeHtml(t.description || "")}</td>
      ${ledgerTxControlCellHtml(t, memberId)}
    </tr>`
    )
    .join("");
  return `
    <details class="profile-disclosure loan-bank-repayments-disclosure" open>
      <summary>Bank Ledger Rows (Split or Reclassify)</summary>
      <div class="profile-disclosure-body">
        <p class="subtle profile-disclosure-note">Full bank rows for this member's loan account. Change <strong>Category</strong> or <strong>Split</strong> any row on demand. Same controls as Contributions Account.</p>
        <div class="table-wrap compact">
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Description</th><th>Category</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </details>`;
}

function buildLoanActivityRows(lot, newestFirst = true) {
  const principal = Number(lot.principal) || 0;
  const rows = [
    {
      date: lot.disbursementDate,
      type: "Loan Disbursement",
      amount: -principal,
      balance: principal,
      description: lot.disbursementDescription || "Loan disbursement",
    },
  ];
  for (const payment of sortRepaymentsChronological(lot.repayments)) {
    let cumulative = rows
      .filter((row) => row.type === "Repayment")
      .reduce((sum, row) => sum + row.amount, 0);
    cumulative = Math.round((cumulative + (Number(payment.amount) || 0)) * 100) / 100;
    const balance =
      payment.balanceAfter != null
        ? payment.balanceAfter
        : principalOutstandingAfterCollectedClient(lot, cumulative);
    rows.push({
      date: payment.date,
      type: "Repayment",
      amount: Number(payment.amount) || 0,
      balance,
      description: payment.description || "",
    });
  }
  return newestFirst ? [...rows].reverse() : rows;
}

function accountActivityTableRows(rows, { memberPortal = false, formatDates = false } = {}) {
  if (!rows.length) {
    return '<tr><td colspan="5" class="subtle">No Activity</td></tr>';
  }
  const descClass = memberPortal ? ' class="col-description"' : "";
  return rows
    .map(
      (row) => `
    <tr>
      <td class="col-date">${formatDates ? escapeHtml(formatDate(row.date)) : escapeHtml(row.date)}</td>
      <td class="col-type">${escapeHtml(row.type)}</td>
      <td class="money">${fmt.format(row.amount)}</td>
      <td class="money">${fmt.format(row.balance ?? 0)}</td>
      <td${descClass}>${escapeHtml(row.description || "")}</td>
    </tr>`
    )
    .join("");
}

function isFeeDepositPair(a, b) {
  if (!a || !b || a.transaction_date !== b.transaction_date) return null;
  const fee = a.type === "membership_fee" ? a : b.type === "membership_fee" ? b : null;
  const dep = a.type === "deposit" ? a : b.type === "deposit" ? b : null;
  if (!fee || !dep) return null;
  if (dep.amount <= 0 || fee.amount >= 0) return null;
  if (Math.abs(dep.amount + fee.amount) >= 0.005) return null;
  return { fee, dep };
}

function mergeFeeDepositPairs(transactions) {
  const rows = [];
  for (let i = 0; i < transactions.length; i++) {
    const pair = isFeeDepositPair(transactions[i], transactions[i + 1]);
    if (pair) {
      const later = pair.fee.id > pair.dep.id ? pair.fee : pair.dep;
      rows.push({
        ...pair.fee,
        amount: pair.dep.amount,
        balance_after: later.balance_after,
        description: pair.dep.description || pair.fee.description,
        // The merged line is one bank row classified as a fee: the select
        // must show the bank classification, not the deposit leg's type.
        controlsTx: { ...pair.dep, type: "membership_fee" },
      });
      i++;
    } else {
      rows.push(transactions[i]);
    }
  }
  return rows;
}

function depositTxTableRows(transactions, memberId) {
  const adminCols = adminCanEditLedgerRows();
  const colSpan = adminCols ? 6 : 5;
  if (!transactions?.length) {
    return `<tr><td colspan="${colSpan}" class="subtle">No Transactions</td></tr>`;
  }
  return mergeFeeDepositPairs(transactions)
    .map(
      (t) => `
    <tr>
      <td>${formatDate(t.transaction_date)}</td>
      <td>${escapeHtml(formatTxType(t.type))}</td>
      <td class="money">${fmt.format(t.amount)}</td>
      <td class="money">${fmt.format(t.balance_after ?? 0)}</td>
      <td>${escapeHtml(t.description || "")}</td>
      ${ledgerTxControlCellHtml(t.controlsTx || t, memberId)}
    </tr>`
    )
    .join("");
}

function depositActivityPanelHtml(p, memberId) {
  const txCount = mergeFeeDepositPairs(p.deposit_transactions || []).length;
  const adminCols = adminCanEditLedgerRows();
  const stmtMonths = statementMonthsFromDates(
    (p.deposit_transactions || []).map((t) => t.transaction_date)
  );
  const stmtOptions =
    '<option value="">Full History</option>' +
    stmtMonths
      .map((m) => `<option value="${m.year}-${m.month}">${escapeHtml(m.label)}</option>`)
      .join("");
  const encumbered = Number(p.encumbered_deposit_balance || 0);
  const pledges = (p.guarantee_pledges || []).filter(
    (pl) => Number(pl.encumbered || 0) > 0.005
  );
  return `
    <h4 class="section-title">Contributions Account Activity</h4>
    <p class="subtle">Balance ${fmt.format(p.deposit_account_balance || 0)}${
      encumbered > 0.005
        ? `<span class="loans-col"> · Available to Withdraw or Pledge ${fmt.format(p.available_deposit_balance ?? 0)} · ${fmt.format(encumbered)} pledged to active loans</span>`
        : ""
    } · ${txCount} transaction${txCount === 1 ? "" : "s"} on record</p>
    ${
      pledges.length
        ? `<div class="table-wrap compact loans-col">
      <h5 class="section-title">Loan Pledges on This Balance</h5>
      <table>
        <thead><tr><th>Backing Loan For</th><th>Role</th><th>Pledged</th><th>Still Encumbered</th><th>Released</th></tr></thead>
        <tbody>${pledges
          .map(
            (pl) => `
        <tr>
          <td>${escapeHtml(pl.borrowerName || `Loan #${pl.loanId}`)}</td>
          <td>${escapeHtml(pl.role === "borrower" ? "Own Loan" : "Guarantor")}</td>
          <td class="money">${fmt.format(pl.pledgedAmount || 0)}</td>
          <td class="money">${fmt.format(pl.encumbered || 0)}</td>
          <td class="money">${fmt.format(pl.released || 0)}</td>
        </tr>`
          )
          .join("")}</tbody>
      </table>
      <p class="subtle">Pledged amounts release as the borrower repays: guarantor portions release first, your own loan pledge releases last.</p>
    </div>`
        : ""
    }
    <div class="field-row">
      <select class="statement-select" id="memberDepositStatementMonth" aria-label="Statement month">${stmtOptions}</select>
      <button type="button" class="btn small" id="downloadMemberDepositStatement" data-member-id="${memberId}">Download Statement (PDF)</button>
    </div>
    <div class="table-wrap compact">
      <table>
        <thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Balance</th><th>Description</th>${adminCols ? "<th>Category</th>" : ""}</tr></thead>
        <tbody>${depositTxTableRows(p.deposit_transactions, memberId)}</tbody>
      </table>
    </div>`;
}

function txTableRows(transactions) {
  if (!transactions?.length) {
    return '<tr><td colspan="4" class="subtle">No Transactions</td></tr>';
  }
  return transactions
    .map(
      (t) => `
    <tr>
      <td>${formatDate(t.transaction_date)}</td>
      <td>${escapeHtml(formatTxType(t.type))}</td>
      <td class="money">${fmt.format(t.amount)}</td>
      <td>${escapeHtml(t.description || "")}</td>
    </tr>`
    )
    .join("");
}

function shareCapitalActivityPanelHtml(p, memberId) {
  const txCount = p.share_capital_transactions?.length || 0;
  const adminCols = adminCanEditLedgerRows();
  return `
    <h4 class="section-title">Share Capital Account Activity</h4>
    <p class="subtle">Share Capital Balance ${fmt.format(p.share_capital_balance || 0)} · ${txCount} ${txCount === 1 ? "Entry" : "Entries"}</p>
    <div class="table-wrap compact">
      <table>
        <thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Balance</th><th>Description</th>${adminCols ? "<th>Category</th>" : ""}</tr></thead>
        <tbody>${depositTxTableRows(p.share_capital_transactions, memberId)}</tbody>
      </table>
    </div>`;
}

function loanActivityPanelHtml(p, memberId) {
  const hasLots = p.loan_lots?.length > 0;
  return `
    <h4 class="section-title">Loan Account Activity</h4>
    <p class="subtle">Outstanding ${fmt.format(p.loan_account_balance || 0)} · ${loanAccountSubtitle(p)}</p>
    ${
      hasLots
        ? loanLotsSectionHtml(p.loan_lots, p.member_id || memberId, p.loan_transactions) +
          loanBankLedgerPanelHtml(p.loan_transactions, memberId)
        : `<div class="table-wrap compact">
      <table>
        <thead><tr><th>Date</th><th>Amount</th><th>Description</th>${adminCanEditLedgerRows() ? "<th>Category</th>" : ""}</tr></thead>
        <tbody>${loanTxTableRows(p.loan_transactions, memberId)}</tbody>
      </table>
    </div>`
    }`;
}

function selectMemberAccountPanel(root, panel) {
  if (!root) return;
  root.querySelectorAll(".account-card[data-account-panel]").forEach((card) => {
    card.classList.toggle("selected", card.dataset.accountPanel === panel);
    card.setAttribute("aria-expanded", card.dataset.accountPanel === panel ? "true" : "false");
  });
  root.querySelectorAll("[data-account-panel-body]").forEach((body) => {
    body.classList.toggle("hidden", body.dataset.accountPanelBody !== panel);
  });
  const detail = root.querySelector("#memberAccountDetail");
  if (detail) detail.classList.remove("hidden");
}

function bindMemberAccountCards(root, memberId, initialPanel = "deposit") {
  root.querySelectorAll(".account-card[data-account-panel]").forEach((card) => {
    card.addEventListener("click", () => {
      selectMemberAccountPanel(root, card.dataset.accountPanel);
      root.querySelector("#memberAccountDetail")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  });
  selectMemberAccountPanel(root, initialPanel);
  bindLoanStatementButtons(root);
  bindRepaymentPlanButtons(root);
  const stmtBtn = root.querySelector("#downloadMemberDepositStatement");
  stmtBtn?.addEventListener("click", () => {
    const sel = root.querySelector("#memberDepositStatementMonth");
    const [year, month] = (sel?.value || "").split("-").map(Number);
    downloadMemberDepositStatement(stmtBtn.dataset.memberId, stmtBtn, { year, month }).catch(
      (err) => void appAlert(err.message, { title: "Error", variant: "danger" })
    );
  });
}

async function downloadMemberDepositStatement(memberId, button, { year, month } = {}) {
  const params = new URLSearchParams();
  if (year && month) {
    params.set("year", String(year));
    params.set("month", String(month));
  }
  const query = params.toString();
  const url = `/api/members/${memberId}/deposit-statement${query ? `?${query}` : ""}`;
  if (button) {
    button.disabled = true;
    button.textContent = "Generating…";
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      let message = "Failed to generate statement";
      try {
        const data = await res.json();
        message = data.error || message;
      } catch (_) {}
      throw new Error(message);
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match?.[1] || `Member ${memberId} Statement.pdf`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    const message =
      err.name === "AbortError"
        ? "Statement generation timed out. Please try again."
        : err.message || "Failed to generate statement";
    throw new Error(message);
  } finally {
    clearTimeout(timeout);
    if (button) {
      button.disabled = false;
      button.textContent = "Download Statement (PDF)";
    }
  }
}

async function downloadLoanStatement(memberId, loanNumber, button, options = {}) {
  const params = new URLSearchParams();
  if (options.year && options.month) {
    params.set("year", String(options.year));
    params.set("month", String(options.month));
  }
  const query = params.toString();
  const url = `/api/loans/ledger/${memberId}/${loanNumber}/statement${query ? `?${query}` : ""}`;
  if (button) {
    button.disabled = true;
    button.textContent = "Generating…";
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      let message = "Failed to generate statement";
      try {
        const data = await res.json();
        message = data.error || message;
      } catch (_) {}
      throw new Error(message);
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match?.[1] || `Loan ${loanNumber} Statement.pdf`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    const message =
      err.name === "AbortError"
        ? "Statement generation timed out. Please try again."
        : err.message || "Failed to generate statement";
    throw new Error(message);
  } finally {
    clearTimeout(timeout);
    if (button) {
      button.disabled = false;
      button.textContent = "Statement";
    }
  }
}

function bindLoanStatementButtons(root) {
  root?.querySelectorAll(".loan-statement-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      downloadLoanStatement(btn.dataset.memberId, btn.dataset.loanNumber, btn).catch((err) => {
        void appAlert(err.message, { title: "Error", variant: "danger" });
      });
    });
  });
}

function repaymentPlanDownloadButtons({ memberId, loanNumber, applicationId, memberOwned = false } = {}) {
  const attrs = [];
  if (memberId) attrs.push(`data-member-id="${escapeHtml(String(memberId))}"`);
  if (loanNumber) attrs.push(`data-loan-number="${escapeHtml(String(loanNumber))}"`);
  if (applicationId) attrs.push(`data-application-id="${escapeHtml(String(applicationId))}"`);
  if (memberOwned) attrs.push(`data-member-owned="1"`);
  const extra = attrs.join(" ");
  return `<div class="loan-plan-download-actions">
    <a class="btn primary small js-download-repayment-plan" data-format="pdf" ${extra} role="button" tabindex="0">Download Repayment Plan (PDF)</a>
    <a class="btn small js-download-repayment-plan" data-format="xlsx" ${extra} role="button" tabindex="0">Download Repayment Plan (Excel)</a>
  </div>`;
}

async function downloadRepaymentPlan(button) {
  const format = button.dataset.format || "pdf";
  const memberId = button.dataset.memberId;
  const loanNumber = button.dataset.loanNumber;
  const applicationId = button.dataset.applicationId;
  const memberOwned = button.dataset.memberOwned === "1";
  let url = "";
  if (applicationId) {
    url = memberOwned
      ? `/api/me/loan-applications/${applicationId}/repayment-plan?format=${encodeURIComponent(format)}`
      : `/api/flexxforms/loan-applications/${applicationId}/repayment-plan?format=${encodeURIComponent(format)}`;
  } else if (memberId && loanNumber) {
    url = `/api/loans/ledger/${memberId}/${loanNumber}/repayment-plan?format=${encodeURIComponent(format)}`;
  } else {
    throw new Error("No repayment plan is available yet.");
  }
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "Generating…";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      let message = "Failed to download repayment plan";
      try {
        const data = await res.json();
        message = data.error || message;
      } catch (_) {}
      throw new Error(message);
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match?.[1] || `Repayment Plan.${format === "xlsx" ? "xlsx" : "pdf"}`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    const message =
      err.name === "AbortError"
        ? "Repayment plan download timed out. Please try again."
        : err.message || "Failed to download repayment plan";
    throw new Error(message);
  } finally {
    clearTimeout(timeout);
    button.disabled = false;
    button.textContent = original;
  }
}

function bindRepaymentPlanButtons(root) {
  root?.querySelectorAll(".js-download-repayment-plan").forEach((el) => {
    // Downloads go through fetch (Authorization header) — never a token in the URL.
    el.removeAttribute("href");
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      downloadRepaymentPlan(el).catch((err) => {
        void appAlert(err.message, { title: "Error", variant: "danger" });
      });
    });
  });
}

function loanAccountSubtitle(p) {
  const parts = [];
  if (p.active_loans) {
    parts.push(`${p.active_loans} Active Loan(s)`);
  } else {
    parts.push("No Active Loan");
  }
  if (p.paid_loans) {
    parts.push(`${p.paid_loans} Paid`);
  }
  if ((p.loan_overpayment_credit || 0) > 0) {
    parts.push(`${fmt.format(p.loan_overpayment_credit)} Surplus Pending Split`);
  }
  return parts.join(" · ");
}

function loanScheduleHtml(lot) {
  if (!lot.schedule?.length) return "";
  let balance = loanTotalDue(lot);
  const showDue = lot.schedule.some((row) => row.dueDate);
  const rows = lot.schedule
    .map((row) => {
      const periodTotal = schedulePeriodAmount(row);
      balance = Math.max(0, Math.round((balance - periodTotal) * 100) / 100);
      return `
      <tr>
        <td>${row.period}</td>
        ${showDue ? `<td>${row.dueDate ? formatDate(row.dueDate) : ":"}</td>` : ""}
        <td class="money">${fmt.format(row.interest || 0)}</td>
        <td class="money">${fmt.format(row.principal || 0)}</td>
        <td class="money">${fmt.format(balance)}</td>
      </tr>`;
    })
    .join("");
  const scheduleMeta = [];
  if (lot.scheduledMonthlyPayment != null) {
    scheduleMeta.push(`Agreed payment ${fmt.format(lot.scheduledMonthlyPayment)}`);
  }
  if (lot.scheduledTotalInterest != null) {
    scheduleMeta.push(`Total scheduled interest ${fmt.format(lot.scheduledTotalInterest)}`);
  }
  scheduleMeta.push(`Total payable ${fmt.format(loanTotalDue(lot))}`);
  if (lot.repaymentPolicy === "strict") {
    scheduleMeta.push(`Strict timelines · late fee ${fmt.format(lot.lateFeeAmount || 25)}`);
  }
  if ((lot.lateFeesAssessed || 0) > 0.005) {
    scheduleMeta.push(`Late fees assessed ${fmt.format(lot.lateFeesAssessed)}`);
  }
  return `
    <details class="profile-disclosure loan-schedule-disclosure">
      <summary>Agreed Loan Repayment Schedule</summary>
      <div class="profile-disclosure-body">
        <p class="subtle profile-disclosure-note">Informational Only: Actual Repayments Come From Bank Records. Balance drops by interest plus principal each period.</p>
        ${scheduleMeta.length ? `<p class="subtle">${scheduleMeta.join(" · ")}</p>` : ""}
        <div class="table-wrap compact">
          <table>
            <thead>
              <tr><th>#</th>${showDue ? "<th>Due Date</th>" : ""}<th>Interest</th><th>Principal</th><th>Balance</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </details>`;
}

function loanLotSummaryLine(lot) {
  const isPaid = lot.status === "paid";
  const policyNote =
    lot.repaymentPolicy === "strict"
      ? ` · Strict timelines (late fee ${fmt.format(lot.lateFeeAmount || 25)})`
      : "";
  const lateNote =
    (lot.lateFeesAssessed || 0) > 0.005
      ? ` · Late fees ${fmt.format(lot.lateFeesAssessed)}`
      : "";
  const firstDue = lot.schedule?.[0]?.dueDate || lot.schedule?.[0]?.due_date;
  const firstDueNote = firstDue ? ` · First repayment due ${formatDate(firstDue)}` : "";
  return `Disbursed ${formatDate(lot.disbursementDate)} · Principal ${fmt.format(lot.principal)} · Repaid ${fmt.format(lot.collected)} · Interest earned ${fmt.format(lot.interestIncome || 0)}${lot.scheduledTotalInterest != null ? ` of ${fmt.format(lot.scheduledTotalInterest)} scheduled` : ""} · Outstanding ${fmt.format(lot.outstanding)}${firstDueNote}${policyNote}${lateNote}`;
}

function loanLotCardHtml(lot, memberId, loanTransactions) {
  const isPaid = lot.status === "paid";
  const noteLine = lot.principalNote
    ? `<p class="subtle">${escapeHtml(lot.principalNote)}</p>`
    : "";
  return `
      <details class="loan-lot-card loan-lot-disclosure profile-disclosure"${isPaid ? "" : " open"}>
        <summary class="loan-lot-summary">
          <strong>Loan ${lot.loanNumber}</strong>
          <span class="badge ${isPaid ? "ok" : ""}">${isPaid ? "Paid" : "Active"}</span>
          <span class="loan-lot-summary-meta subtle">${isPaid ? "Paid in Full" : `Outstanding ${fmt.format(lot.outstanding)}`}</span>
        </summary>
        <div class="loan-lot-body">
          <div class="loan-lot-actions">
            <button type="button" class="btn small loan-statement-btn" data-member-id="${lot.memberId || memberId}" data-loan-number="${lot.loanNumber}">Generate Statement</button>
            ${repaymentPlanDownloadButtons({ memberId: lot.memberId || memberId, loanNumber: lot.loanNumber })}
          </div>
          <p class="subtle">${loanLotSummaryLine(lot)}</p>
          ${noteLine}
          ${lot.disbursementDescription ? `<p class="subtle">Disbursement: ${escapeHtml(lot.disbursementDescription)}</p>` : ""}
          ${loanScheduleHtml(lot)}
          ${loanRepaymentTableHtml(lot, memberId, loanTransactions)}
        </div>
      </details>`;
}

function loanLotsSectionHtml(lots, memberId, loanTransactions) {
  if (!lots?.length) {
    return '<p class="subtle">No Loan Activity Recorded.</p>';
  }
  return lots.map((lot) => loanLotCardHtml(lot, memberId, loanTransactions)).join("");
}

function isMemberDetailOpen() {
  return Boolean($("#panel-members")?.classList.contains("member-detail-open"));
}

function openMemberDetailView() {
  $("#panel-members")?.classList.add("member-detail-open");
}

function closeMemberDetailView() {
  $("#panel-members")?.classList.remove("member-detail-open");
}

async function refreshProfileIfOpen(memberId) {
  if (memberId === selectedMemberId && isMemberDetailOpen()) {
    await showProfile(memberId);
  }
}

async function showProfile(memberId) {
  const requestId = ++profileRequestId;
  const el = $("#memberDetail");
  openMemberDetailView();
  if (el) el.innerHTML = '<p class="subtle">Loading profile…</p>';

  const res = await fetch(`/api/members/${memberId}/profile`);
  if (requestId !== profileRequestId) return;
  const data = await res.json();
  if (!res.ok) {
    el.innerHTML = `<p class="status err">${escapeHtml(data.error)}</p>`;
    return;
  }

  const p = data.profile;
  const nokName = emergencyContactName(p);
  const hasBiodata = Boolean(p.id);

  el.innerHTML = `
    <div class="member-detail-bar">
      <button type="button" class="btn" id="memberBackBtn">&larr; Back to Member List</button>
    </div>
    <div class="profile-card">
      <div class="profile-header">
        <div class="profile-photo-wrap">
          <img class="profile-photo" src="${PLACEHOLDER_PHOTO}" alt="" />
          <p class="photo-caption">${p.photo_path ? "Member Photo" : "No Photo on File"}</p>
          ${
            currentUser?.role === "admin"
              ? `
          <form id="adminProfilePhotoForm" class="profile-photo-upload">
            <label class="subtle profile-photo-file-label">Choose Photo
              <input type="file" name="photo" accept="image/jpeg,image/png,image/webp,image/gif" />
            </label>
            <button type="submit" class="btn primary profile-photo-submit-btn">Upload Photo</button>
          </form>
          <p id="adminProfilePhotoStatus" class="status"></p>`
              : ""
          }
        </div>
        <div class="profile-summary">
          <h3>${escapeHtml(p.display_name || p.ledger_account_name)}</h3>
          <p class="subtle">Member #: <strong>${escapeHtml(p.member_number || ":")}</strong></p>
          <p class="subtle">Account Name: <strong>${escapeHtml(p.ledger_account_name)}</strong></p>
          ${currentUser?.role === "admin" ? `<button type="button" class="btn" data-edit-profile="${memberId}">Edit Profile</button>` : ""}
          ${
            currentUser?.role === "admin" &&
            String(p.cooperative_account_status || "active").toLowerCase() === "active"
              ? `<button type="button" class="btn" data-reset-profile-password="${memberId}">Reset Portal Password</button>`
              : ""
          }
          ${hasBiodata ? "" : '<p class="status err">Membership Biodata Not on File: Use the Record Tab to Add or Update Profile.</p>'}
          <p><span class="badge ${
            String(p.cooperative_account_status || "active").toLowerCase() === "active"
              ? "ok"
              : "former"
          }">${escapeHtml(formatAccountStatus(p.cooperative_account_status))}</span></p>
          <div id="profilePasswordResetResult" class="member-password-reset-result hidden"></div>
        </div>
      </div>

      <div id="ledgerAdjustmentPrompt" class="ledger-adjustment-prompt-wrap hidden"></div>

      <div class="account-cards">
        <button type="button" class="account-card deposit" data-account-panel="deposit" aria-expanded="false">
          <h4>Contributions Account</h4>
          <p class="account-balance money">${fmt.format(p.deposit_account_balance || 0)}</p>
          <p class="subtle">Contributions, Withdrawals, Distributions, ${membershipFeeLabel()}</p>
          ${
            Number(p.encumbered_deposit_balance || 0) > 0.005
              ? `<p class="subtle loans-col">Available ${fmt.format(p.available_deposit_balance ?? 0)} · Pledged ${fmt.format(p.encumbered_deposit_balance)}</p>`
              : ""
          }
          <p class="account-card-hint">Click for Full History</p>
        </button>
        ${p.share_capital_enabled ? `
        <button type="button" class="account-card share" data-account-panel="share" aria-expanded="false">
          <h4>Share Capital</h4>
          <p class="account-balance money">${fmt.format(p.share_capital_balance || 0)}</p>
          <p class="subtle">Shares Purchased Minus Redemptions</p>
          <p class="account-card-hint">Click for Full History</p>
        </button>` : ""}
        <button type="button" class="account-card loan loans-col" data-account-panel="loan" aria-expanded="false">
          <h4>Loan Account</h4>
          <p class="account-balance money">${fmt.format(p.loan_account_balance || 0)}</p>
          <p class="subtle">Outstanding Balance</p>
          <p class="subtle">${loanAccountSubtitle(p)}</p>
          <p class="account-card-hint">Click for Loans and Repayments</p>
        </button>
      </div>

      ${
        currentUser?.role === "admin"
          ? profileDisclosureHtml(
              "Membership Status",
              membershipStatusFormHtml(p, memberId),
              { extraClass: "membership-status-disclosure" }
            )
          : ""
      }

      <div id="memberAccountDetail" class="account-detail-wrap hidden">
        <div data-account-panel-body="deposit">${depositActivityPanelHtml(p, memberId)}</div>
        <div data-account-panel-body="loan" class="loans-col hidden">${loanActivityPanelHtml(p, memberId)}</div>
        ${p.share_capital_enabled ? `<div data-account-panel-body="share" class="hidden">${shareCapitalActivityPanelHtml(p, memberId)}</div>` : ""}
      </div>

      ${hasBiodata ? `
      <div class="profile-grid">
        <section>
          <h4>Contact</h4>
          <dl>
            <dt>Email</dt><dd>${escapeHtml(p.email) || ":"}</dd>
            <dt>Phone</dt><dd>${escapeHtml(p.phone) || ":"}</dd>
            <dt>Gender</dt><dd>${escapeHtml(p.gender) || ":"}</dd>
            <dt>Date of Birth</dt><dd>${formatDate(p.date_of_birth)}</dd>
          </dl>
        </section>
        <section>
          <h4>Address</h4>
          <p>${addressBlock(p)}</p>
        </section>
        <section>
          <h4>${paymentRailHeading()}</h4>
          <dl>
            <dt>Method</dt><dd>${escapeHtml(p.preferred_payment_method) || ":"}</dd>
            <dt>${escapeHtml(paymentRailNameLabel())}</dt><dd>${escapeHtml(p.zelle_bank_name) || ":"}</dd>
            <dt>Fee Paid</dt><dd>${p.membership_fee_paid ? "Yes" : "No"}</dd>
            <dt>Joined</dt><dd>${p.joined_at || ":"}</dd>
          </dl>
        </section>
        <section>
          <h4>Emergency Contact</h4>
          <dl>
            <dt>Name</dt><dd>${escapeHtml(nokName) || ":"}</dd>
            <dt>Email</dt><dd>${escapeHtml(p.next_of_kin_email) || ":"}</dd>
            <dt>Phone</dt><dd>${escapeHtml(p.next_of_kin_phone) || ":"}</dd>
            <dt>Relationship</dt><dd>${escapeHtml(p.next_of_kin_relationship) || ":"}</dd>
          </dl>
        </section>
        <section>
          <h4>Application</h4>
          <dl>
            <dt>Signed</dt><dd>${formatDate(p.application_signed_at)}</dd>
            <dt>Signature</dt><dd>${escapeHtml(p.signature_name) || ":"}</dd>
          </dl>
        </section>
      </div>` : ""}
    </div>`;
  const initialPanel = pendingAccountPanel || "deposit";
  pendingAccountPanel = null;
  bindMemberAccountCards(el, memberId, initialPanel);
  bindProfilePhotoImage(el.querySelector(".profile-photo"), memberId);
  bindAdminProfilePhotoUpload(el, memberId);
  bindMembershipStatusForm(el, memberId);
  el.querySelector("[data-edit-profile]")?.addEventListener("click", () => {
    openMemberProfileEditor(memberId);
  });
  el.querySelector("[data-reset-profile-password]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const name = p.display_name || p.ledger_account_name || "this member";
    const ok = await appConfirm(
      `Reset portal password for ${name}? A new temporary password will be created and emailed when possible.`
    );
    if (!ok) return;
    setButtonBusy(btn, true);
    try {
      const res = await fetch("/api/users/reset-member-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId, sendEmail: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Password reset failed");
      showMemberPasswordResetResult(data, el.querySelector("#profilePasswordResetResult"));
    } catch (err) {
      const box = el.querySelector("#profilePasswordResetResult");
      if (box) {
        box.classList.remove("hidden");
        box.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
      }
    } finally {
      setButtonBusy(btn, false);
    }
  });
  loadedProfileMemberId = memberId;
}

async function loadLoans() {
  const requestId = ++loansRequestId;
  const body = $("#loansBody");
  if (body) body.innerHTML = '<tr><td colspan="11" class="subtle">Loading loans…</td></tr>';
  try {
    const res = await fetch("/api/loans");
    if (requestId !== loansRequestId) return;
    const { loans } = await res.json();
  if (!loans.length) {
    body.innerHTML =
      '<tr><td colspan="11">No Loans Yet. Add Active Loans When Data Is Ready.</td></tr>';
    await loadLoanApplicationsDashboardBanner();
    return;
  }
  body.innerHTML = loans
    .map((l) => {
      const isLedger = l.source === "bank_ledger";
      const loanLabel = isLedger ? `Loan\u00A0${l.loan_number}` : `#${l.id}`;
      const rowId = escapeHtml(String(l.id));
      const agreementsBtn =
        !isLedger && currentUser?.role === "admin"
          ? `<button type="button" class="btn small loan-agreements-btn" data-loan-id="${rowId}" data-borrower="${escapeHtml(l.borrower_name || "")}">Agreements</button>`
          : ":";
      return `
    <tr class="loan-row" data-loan-key="${rowId}" data-member-id="${l.borrower_id || ""}" data-loan-number="${l.loan_number || ""}" data-ledger="${isLedger ? "1" : "0"}">
      <td class="loan-id-cell">${loanLabel}</td>
      <td>${escapeHtml(l.borrower_name)}</td>
      <td>${isLedger ? formatDate(l.start_date) : l.start_date || ":"}</td>
      <td class="money">${fmt.format(l.principal)}</td>
      <td class="money">${fmt.format(l.collected ?? 0)}</td>
      <td class="money">${fmt.format(l.interest_income ?? 0)}</td>
      <td class="money">${fmt.format(l.outstanding ?? 0)}</td>
      <td>${escapeHtml(l.status)}</td>
      <td>${isLedger ? l.repayment_count ?? 0 : l.schedule_imported ? "Scheduled" : ":"}</td>
      <td>${
        isLedger
          ? `<button type="button" class="btn small loan-statement-btn" data-member-id="${l.borrower_id}" data-loan-number="${l.loan_number}">Statement</button>`
          : ":"
      }</td>
      <td>${agreementsBtn}</td>
    </tr>
    <tr class="loan-detail-row hidden" data-detail-for="${rowId}">
      <td colspan="11" class="loan-detail-cell">Click the loan row to load disbursement and repayment details.</td>
    </tr>`;
    })
    .join("");

  body.querySelectorAll(".loan-row").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest(".loan-agreements-btn") || e.target.closest(".loan-statement-btn")) return;
      toggleLoanDetail(row);
    });
  });
  bindLoanStatementButtons(body);
  await loadLoanApplicationsDashboardBanner();
  body.querySelectorAll(".loan-agreements-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openLoanAgreementsPanel(btn.dataset.loanId, btn.dataset.borrower);
    });
  });
  } catch (err) {
    if (requestId !== loansRequestId) return;
    if (body) body.innerHTML = `<tr><td colspan="11" class="status err">${escapeHtml(err.message)}</td></tr>`;
  }
}

let membershipPolicy = { feeModel: "one_time", membershipFee: 100, initialContribution: 100, annualDuesAmount: 0, annualDuesSchedule: [], shareCapitalEnabled: false, loansEnabled: true };

function currentAnnualDuesAmount() {
  const y = new Date().getUTCFullYear();
  const schedule = Array.isArray(membershipPolicy.annualDuesSchedule)
    ? membershipPolicy.annualDuesSchedule
    : [];
  const exact = schedule.find((e) => Number(e.year) === y);
  if (exact) return Number(exact.amount) || membershipPolicy.annualDuesAmount;
  const prior = [...schedule]
    .sort((a, b) => Number(b.year) - Number(a.year))
    .find((e) => Number(e.year) <= y);
  if (prior) return Number(prior.amount) || membershipPolicy.annualDuesAmount;
  return membershipPolicy.annualDuesAmount;
}
let shareCapitalEnabledFromMembers = false;
let feeModelFromMembers = null;
let loansEnabledFromMembers = null;

function shareCapitalUiEnabled() {
  return Boolean(membershipPolicy.shareCapitalEnabled || shareCapitalEnabledFromMembers);
}

function applyShareCapitalUi() {
  const enabled = shareCapitalUiEnabled();
  document.body.classList.toggle("share-capital-enabled", enabled);
}

function isAnnualFeeModel() {
  return membershipPolicy.feeModel === "annual" || feeModelFromMembers === "annual";
}

function loansUiEnabled() {
  return membershipPolicy.loansEnabled !== false && loansEnabledFromMembers !== false;
}

function applyLoansUi() {
  document.body.classList.toggle("loans-disabled", !loansUiEnabled());
}

function membershipFeeLabel() {
  return isAnnualFeeModel() ? "Annual Membership Fee" : "Registration Fee";
}

function depositInstrumentLabel() {
  return countryProfile.code === "NG" ? "Fixed Deposit" : "CD";
}

function groupAmountDigits(raw) {
  const text = String(raw ?? "");
  const dot = text.indexOf(".");
  const int = dot === -1 ? text : text.slice(0, dot);
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return dot === -1 ? grouped : `${grouped}.${text.slice(dot + 1)}`;
}

function parseGroupedAmount(value) {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function attachGroupedAmountInput(input) {
  if (!input) return;
  input.addEventListener("input", () => {
    const caret = input.selectionStart ?? input.value.length;
    const digitsBefore = (input.value.slice(0, caret).match(/[0-9]/g) || []).length;
    const cleaned = input.value.replace(/[^0-9.]/g, "");
    const firstDot = cleaned.indexOf(".");
    const normalized =
      firstDot === -1 ? cleaned : cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
    const formatted = groupAmountDigits(normalized);
    if (formatted === input.value) return;
    input.value = formatted;
    if (digitsBefore === 0) {
      input.setSelectionRange(0, 0);
      return;
    }
    let seen = 0;
    let pos = formatted.length;
    for (let i = 0; i < formatted.length; i++) {
      if (/\d/.test(formatted[i])) {
        seen++;
        if (seen === digitsBefore) {
          pos = i + 1;
          break;
        }
      }
    }
    input.setSelectionRange(pos, pos);
  });
}

function refreshAmountPreviews() {
  const pairs = [
    ["membershipPolicyFeeAmount", "membershipPolicyFeePreview"],
    ["membershipPolicyDuesAmount", "membershipPolicyDuesPreview"],
    ["membershipPolicyContributionAmount", "membershipPolicyContributionPreview"],
  ];
  for (const [inputId, previewId] of pairs) {
    const input = document.getElementById(inputId);
    const preview = document.getElementById(previewId);
    if (!input || !preview) continue;
    const value = parseGroupedAmount(input.value);
    preview.textContent = value != null ? `= ${fmt.format(value)}` : "";
  }
  document.querySelectorAll("#duesYearRows .dues-year-amount").forEach((input) => {
    const preview = input.parentElement?.querySelector(".amount-preview");
    if (!preview) return;
    const value = parseGroupedAmount(input.value);
    preview.textContent = value != null ? `= ${fmt.format(value)}` : "";
  });
}

for (const id of ["membershipPolicyFeeAmount", "membershipPolicyDuesAmount", "membershipPolicyContributionAmount"]) {
  const input = document.getElementById(id);
  attachGroupedAmountInput(input);
  input?.addEventListener("input", refreshAmountPreviews);
}

// The auto-added current-year dues row mirrors the base annual amount while
// the admin types; editing that row directly turns it into a pinned override.
document.getElementById("membershipPolicyDuesAmount")?.addEventListener("input", (e) => {
  const value = e.target.value;
  document.querySelectorAll("#duesYearRows .dues-year-row[data-auto-year]").forEach((row) => {
    const amountInput = row.querySelector(".dues-year-amount");
    if (amountInput) amountInput.value = value;
  });
  refreshAmountPreviews();
});
function addDuesYearRow(year, entry, auto = false) {
  const wrap = document.getElementById("duesYearRows");
  if (!wrap) return;
  const row = document.createElement("div");
  row.className = "field-row dues-year-row";
  if (auto) row.dataset.autoYear = "1";
  const yearInput = document.createElement("input");
  yearInput.type = "number";
  yearInput.className = "dues-year-input";
  yearInput.min = "2000";
  yearInput.step = "1";
  yearInput.value = year ?? "";
  const amountInput = document.createElement("input");
  amountInput.type = "text";
  amountInput.inputMode = "decimal";
  amountInput.autocomplete = "off";
  amountInput.className = "dues-year-amount";
  amountInput.value = entry?.amount != null ? groupAmountDigits(String(entry.amount)) : "";
  attachGroupedAmountInput(amountInput);
  amountInput.addEventListener("input", () => {
    delete row.dataset.autoYear;
    refreshAmountPreviews();
  });
  const preview = document.createElement("span");
  preview.className = "amount-preview";
  const stamp = document.createElement("span");
  stamp.className = "dues-year-stamp subtle";
  stamp.textContent = entry?.setAt
    ? `Set ${new Date(entry.setAt).toLocaleDateString()} by ${entry.setBy || "Administrator"}`
    : "";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "btn small";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => {
    row.remove();
    refreshAmountPreviews();
  });
  row.append(yearInput, amountInput, preview, stamp, remove);
  wrap.append(row);
}

function renderDuesYearRows(schedule, { currentYear, currentRequirement } = {}) {
  const wrap = document.getElementById("duesYearRows");
  if (!wrap) return;
  wrap.innerHTML = "";
  const entries = Array.isArray(schedule) ? schedule : [];
  for (const entry of entries) addDuesYearRow(entry.year, entry);
  const thisYear = currentYear || new Date().getFullYear();
  if (!entries.some((e) => e.year === thisYear)) {
    addDuesYearRow(thisYear, currentRequirement != null ? { amount: currentRequirement } : null, true);
    const row = wrap.lastElementChild;
    const stamp = row?.querySelector(".dues-year-stamp");
    if (stamp) stamp.textContent = "Mirrors the annual amount; saving pins it for this year.";
  }
}

function renderDuesHistory(history) {
  const wrap = document.getElementById("duesHistoryWrap");
  const list = document.getElementById("duesHistoryList");
  if (!wrap || !list) return;
  const entries = Array.isArray(history) ? history : [];
  wrap.classList.toggle("hidden", entries.length === 0);
  list.innerHTML = entries
    .map((h) => {
      const when = h.at ? new Date(h.at).toLocaleString() : "";
      const scope = h.scope === "default" ? "Annual amount" : `${h.scope} dues`;
      const from = h.from == null ? "not set" : fmt.format(h.from);
      const to = h.to == null ? "removed" : fmt.format(h.to);
      return `<p class="hint subtle dues-history-line">${escapeHtml(when)} · ${escapeHtml(scope)}: ${escapeHtml(from)} &rarr; ${escapeHtml(to)} · ${escapeHtml(h.by || "Administrator")}</p>`;
    })
    .join("");
}

document.getElementById("addDuesYearRow")?.addEventListener("click", () => {
  const rows = [...document.querySelectorAll("#duesYearRows .dues-year-input")];
  const years = rows.map((r) => Number(r.value)).filter((y) => Number.isInteger(y) && y > 0);
  addDuesYearRow(years.length ? Math.max(...years) + 1 : new Date().getFullYear(), null);
});

function applyMembershipPolicyToUi() {
  const annual = isAnnualFeeModel();
  const feeCardSummary = document.querySelector("#recordSectionMembershipFee > summary");
  if (feeCardSummary) feeCardSummary.textContent = membershipFeeLabel();
  const feeNavLink = document.querySelector('a[href="#recordSectionMembershipFee"]');
  if (feeNavLink) feeNavLink.textContent = membershipFeeLabel();
  const feeCardHint = document.querySelector("#recordSectionMembershipFee .profile-disclosure-body > .subtle");
  if (feeCardHint) {
    feeCardHint.textContent = annual
      ? "Record an Annual Membership Fee Payment for an Existing Member."
      : "Record the One-Time Membership Fee for an Existing Member.";
  }
  const feeLabel = $("#recordMembershipFeeLabel");
  if (feeLabel) {
    feeLabel.textContent = annual
      ? `Record Annual Membership Fee Payment (${fmt.format(currentAnnualDuesAmount())})`
      : `Record Registration Fee (${fmt.format(membershipPolicy.membershipFee)})`;
  }
  const feeAmountInput = document.querySelector("#membershipFeeForm [name='amount']");
  if (feeAmountInput) {
    feeAmountInput.value = annual ? currentAnnualDuesAmount() : membershipPolicy.membershipFee;
    feeAmountInput.dataset.autoFee = "1";
  }
  refreshAmountPreviews();
  const feeRow = $("#membershipPolicyFeeRow");
  const duesRow = $("#membershipPolicyDuesRow");
  const duesHint = $("#membershipPolicyDuesHint");
  const duesScheduleRow = $("#membershipPolicyDuesScheduleRow");
  const duesSection = $("#annualDuesSection");
  feeRow?.classList.toggle("hidden", annual);
  duesRow?.classList.toggle("hidden", !annual);
  duesHint?.classList.toggle("hidden", !annual);
  duesScheduleRow?.classList.toggle("hidden", !annual);
  duesSection?.classList.toggle("hidden", !annual);
}

async function loadMembershipPolicyPanel() {
  const panel = $("#membershipPolicyPanel");
  if (!panel || currentUser?.role !== "admin") return;
  panel.classList.remove("hidden");
  const status = $("#membershipPolicyStatus");
  try {
    const res = await fetch("/api/cooperative/membership-policy");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load membership policy");
    membershipPolicy = {
      feeModel: data.feeModel === "annual" ? "annual" : "one_time",
      membershipFee: Number(data.membershipFee) || membershipPolicy.membershipFee,
      initialContribution: data.initialContribution != null ? Number(data.initialContribution) : membershipPolicy.initialContribution,
      annualDuesAmount: Number(data.annualDuesAmount) || membershipPolicy.annualDuesAmount,
      annualDuesSchedule: Array.isArray(data.annualDuesSchedule) ? data.annualDuesSchedule : [],
      shareCapitalEnabled: Boolean(data.shareCapitalEnabled),
      loansEnabled: data.loansEnabled !== false,
    };
    const fee = $("#membershipPolicyFeeAmount");
    const contrib = $("#membershipPolicyContributionAmount");
    const shareToggle = $("#membershipPolicyShareCapital");
    const loansToggle = $("#membershipPolicyLoansEnabled");
    const model = $("#membershipPolicyFeeModel");
    const duesAmount = $("#membershipPolicyDuesAmount");
    const reminderEnabled = $("#annualDuesReminderEnabled");
    const reminderFrequency = $("#annualDuesReminderFrequency");
    const duesYear = $("#annualDuesYear");
    if (fee) fee.value = groupAmountDigits(String(membershipPolicy.membershipFee));
    if (contrib) contrib.value = groupAmountDigits(String(membershipPolicy.initialContribution));
    if (shareToggle) shareToggle.checked = membershipPolicy.shareCapitalEnabled;
    if (loansToggle) loansToggle.checked = membershipPolicy.loansEnabled;
    if (model) model.value = membershipPolicy.feeModel;
    if (duesAmount) duesAmount.value = membershipPolicy.annualDuesAmount ? groupAmountDigits(String(membershipPolicy.annualDuesAmount)) : "";
    renderDuesYearRows(data.annualDuesSchedule, {
      currentYear: data.currentDuesYear,
      currentRequirement: data.currentDuesYearRequirement,
    });
    renderDuesHistory(data.annualDuesHistory);
    if (reminderEnabled) reminderEnabled.checked = Boolean(data.annualDuesReminderEnabled);
    if (reminderFrequency) reminderFrequency.value = data.annualDuesReminderFrequency || "monthly";
    if (duesYear && !duesYear.value) duesYear.value = new Date().getFullYear();
    refreshAmountPreviews();
    applyMembershipPolicyToUi();
    applyShareCapitalUi();
    applyLoansUi();
    if (membershipPolicy.feeModel === "annual") loadAnnualDuesStatus();
    if (status) status.textContent = "";
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

async function saveMembershipPolicy() {
  const status = $("#membershipPolicyStatus");
  const feeModel = $("#membershipPolicyFeeModel")?.value === "annual" ? "annual" : "one_time";
  const membershipFee = parseGroupedAmount($("#membershipPolicyFeeAmount")?.value) ?? "";
  const initialContribution = parseGroupedAmount($("#membershipPolicyContributionAmount")?.value) ?? 0;
  const annualDuesAmount = parseGroupedAmount($("#membershipPolicyDuesAmount")?.value) ?? "";
  const annualDuesSchedule = [...document.querySelectorAll("#duesYearRows .dues-year-row")]
    .map((row) => ({
      year: Math.trunc(Number(row.querySelector(".dues-year-input")?.value)),
      amount: parseGroupedAmount(row.querySelector(".dues-year-amount")?.value),
    }))
    .filter((e) => Number.isInteger(e.year) && e.year > 2000 && e.amount != null && e.amount > 0);
  const shareCapitalEnabled = Boolean($("#membershipPolicyShareCapital")?.checked);
  const loansEnabled = Boolean($("#membershipPolicyLoansEnabled")?.checked);
  try {
    const res = await fetch("/api/cooperative/membership-policy", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feeModel, membershipFee, initialContribution, annualDuesAmount, annualDuesSchedule, shareCapitalEnabled, loansEnabled }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    membershipPolicy = {
      feeModel,
      membershipFee: data.membershipFee != null ? Number(data.membershipFee) : membershipPolicy.membershipFee,
      initialContribution: data.initialContribution != null ? Number(data.initialContribution) : membershipPolicy.initialContribution,
      annualDuesAmount: data.annualDuesAmount != null ? Number(data.annualDuesAmount) : membershipPolicy.annualDuesAmount,
      annualDuesSchedule,
      shareCapitalEnabled: Boolean(data.shareCapitalEnabled),
      loansEnabled: data.loansEnabled !== false,
    };
    applyMembershipPolicyToUi();
    applyShareCapitalUi();
    applyLoansUi();
    renderMembersList();
    loadBooks();
    if (feeModel === "annual") loadAnnualDuesStatus();
    if (status) {
      const loanBit = `, loan accounts ${membershipPolicy.loansEnabled ? "on" : "off"}`;
      status.textContent = feeModel === "annual"
        ? `Saved: Annual membership fee model, annual fee ${fmt.format(membershipPolicy.annualDuesAmount)}, initial contribution ${fmt.format(membershipPolicy.initialContribution)}, share capital ${membershipPolicy.shareCapitalEnabled ? "on" : "off"}${loanBit}. New amounts apply to fees recorded from now on; existing ledger entries are unchanged.`
        : `Saved: Registration fee ${fmt.format(membershipPolicy.membershipFee)}, initial contribution ${fmt.format(membershipPolicy.initialContribution)}, share capital ${membershipPolicy.shareCapitalEnabled ? "on" : "off"}${loanBit}. New amounts apply to fees recorded from now on; existing ledger entries are unchanged.`;
      status.className = "status ok";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
    void appAlert(`The Membership Policy was NOT saved: ${err.message}`, {
      title: "Save Failed",
      variant: "danger",
    });
  }
}

$("#saveMembershipPolicy")?.addEventListener("click", () => saveMembershipPolicy());
$("#membershipPolicyFeeModel")?.addEventListener("change", (e) => {
  membershipPolicy.feeModel = e.target.value === "annual" ? "annual" : "one_time";
  applyMembershipPolicyToUi();
});

async function loadAnnualDuesStatus() {
  const wrap = $("#annualDuesTableWrap");
  const status = $("#annualDuesStatus");
  const year = Number($("#annualDuesYear")?.value) || new Date().getFullYear();
  if (!wrap) return;
  try {
    const res = await fetch(`/api/cooperative/annual-dues?year=${year}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load dues status");
    const rows = data.rows || [];
    if (!rows.length) {
      wrap.innerHTML = `<p class="hint subtle">No Active Members.</p>`;
      return;
    }
    const body = rows
      .map((r) => {
        const badge =
          r.status === "paid"
            ? `<span class="badge ok">Paid</span>`
            : r.status === "partial"
              ? `<span class="badge warn">Partial</span>`
              : `<span class="badge former">Unpaid</span>`;
        return `<tr><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.memberNo)}</td><td class="num">${fmt.format(r.paid)}</td><td class="num">${fmt.format(r.required)}</td><td class="num">${fmt.format(r.outstanding)}</td><td>${badge}</td></tr>`;
      })
      .join("");
    wrap.innerHTML = `<p class="hint subtle">${data.totals.paid} of ${data.totals.members} members fully paid for ${data.year}. Outstanding total: ${fmt.format(data.totals.outstandingTotal)}.</p>
      <table class="data-table"><thead><tr><th>Member</th><th>Member No</th><th class="num">Paid</th><th class="num">Required</th><th class="num">Outstanding</th><th>Status</th></tr></thead><tbody>${body}</tbody></table>`;
    if (status) { status.textContent = ""; status.className = "status"; }
  } catch (err) {
    wrap.innerHTML = "";
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

$("#refreshAnnualDues")?.addEventListener("click", () => loadAnnualDuesStatus());

$("#saveDuesReminderSettings")?.addEventListener("click", async () => {
  const status = $("#annualDuesStatus");
  try {
    const res = await fetch("/api/cooperative/membership-policy", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        annualDuesReminderEnabled: Boolean($("#annualDuesReminderEnabled")?.checked),
        annualDuesReminderFrequency: $("#annualDuesReminderFrequency")?.value || "monthly",
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    if (status) {
      status.textContent = `Reminder settings saved: ${data.annualDuesReminderEnabled ? "automatic reminders on" : "automatic reminders off"}, ${data.annualDuesReminderFrequency}.`;
      status.className = "status ok";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
});

$("#sendDuesRemindersNow")?.addEventListener("click", async () => {
  const status = $("#annualDuesStatus");
  const year = Number($("#annualDuesYear")?.value) || new Date().getFullYear();
  try {
    const res = await fetch("/api/cooperative/annual-dues/send-reminders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Send failed");
    if (status) {
      status.textContent = data.outstanding
        ? `Reminders sent: ${data.sent}, skipped (no email or email not configured): ${data.skipped + data.failed}.`
        : "No members with outstanding dues for this year.";
      status.className = "status ok";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
});

async function loadLoanPaymentPolicyPanel() {
  const panel = $("#loanPaymentPolicyPanel");
  if (!panel || currentUser?.role !== "admin") return;
  panel.classList.remove("hidden");
  const status = $("#loanPaymentPolicyStatus");
  try {
    const res = await fetch("/api/cooperative/loan-policy");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load loan payment policy");
    const flexible = $("#loanPolicyFlexible");
    const strict = $("#loanPolicyStrict");
    if (flexible) flexible.checked = data.mode !== "strict";
    if (strict) strict.checked = data.mode === "strict";
    const fee = $("#loanLateFeeAmount");
    if (fee) fee.value = data.lateFeeAmount != null ? data.lateFeeAmount : 25;
    const rate = $("#loanAnnualRatePercent");
    if (rate) rate.value = data.annualRatePercent != null ? data.annualRatePercent : 8;
    const hint = $("#newLoanPolicyHint");
    if (hint) {
      hint.textContent =
        data.mode === "strict"
          ? `This loan will use Strict Timelines (late fee ${fmt.format(
              data.lateFeeAmount || 25
            )} when a payment is after its due date). Saved under Loans → Loan Payment Policy.`
          : "This loan will use Flexible repayment (no late fee). Change under Loans → Loan Payment Policy.";
    }
    if (status) status.textContent = "";
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

async function saveLoanPaymentPolicy() {
  const status = $("#loanPaymentPolicyStatus");
  const mode = $("#loanPolicyStrict")?.checked ? "strict" : "flexible";
  const lateFeeAmount = Number($("#loanLateFeeAmount")?.value);
  const annualRatePercent = Number($("#loanAnnualRatePercent")?.value);
  try {
    const res = await fetch("/api/cooperative/loan-policy", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, lateFeeAmount, annualRatePercent }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    if (status) {
      const rateLabel =
        data.annualRatePercent != null ? ` Annual rate ${data.annualRatePercent}%.` : "";
      status.textContent =
        data.mode === "strict"
          ? `Saved: Strict Timelines. Late fee ${fmt.format(
              data.lateFeeAmount
            )} applies only to new loans from now on.${rateLabel}`
          : `Saved: Flexible (no late fee). Applies only to new loans from now on.${rateLabel}`;
      status.className = "status ok";
    }
    await loadLoanPaymentPolicyPanel();
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

$("#saveLoanPaymentPolicy")?.addEventListener("click", () => saveLoanPaymentPolicy());

async function toggleLoanDetail(row) {
  const key = row.dataset.loanKey;
  const detailRow = document.querySelector(`tr[data-detail-for="${key}"]`);
  if (!detailRow) return;

  if (!detailRow.classList.contains("hidden")) {
    detailRow.classList.add("hidden");
    return;
  }

  cancelLoanDetailLoads();
  const requestId = ++loanDetailRequestId;
  hideLoanDetailRows();

  if (row.dataset.ledger !== "1") {
    detailRow.querySelector(".loan-detail-cell").innerHTML =
      '<p class="subtle">Use the Member Profile for Transaction History on Manually Entered Loans.</p>';
    detailRow.classList.remove("hidden");
    return;
  }

  const cell = detailRow.querySelector(".loan-detail-cell");
  cell.textContent = "Loading…";
  detailRow.classList.remove("hidden");

  try {
    const res = await fetch(
      `/api/loans/ledger/${row.dataset.memberId}/${row.dataset.loanNumber}`
    );
    if (requestId !== loanDetailRequestId) return;
    const { loan } = await res.json();
    if (requestId !== loanDetailRequestId) return;
    if (!res.ok) throw new Error(loan?.error || "Failed to load loan details");
    cell.innerHTML = loanLotCardHtml(loan, row.dataset.memberId).replace(
      'class="loan-lot-card loan-lot-disclosure profile-disclosure"',
      'class="loan-lot-card loan-lot-disclosure profile-disclosure inline"'
    );
    bindLoanStatementButtons(detailRow);
    bindRepaymentPlanButtons(detailRow);
  } catch (err) {
    if (requestId !== loanDetailRequestId) return;
    cell.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
  }
}

$("#refreshMembers").addEventListener("click", loadMembers);
$("#goRegisterMemberBtn")?.addEventListener("click", () => {
  switchTab("record");
  openRecordSection("recordSectionRegisterMember");
});
$("#refreshBooks")?.addEventListener("click", loadBooks);
$("#openBankLedgerBtn")?.addEventListener("click", () => {
  void openBookDetail("bank-ledger");
});

function collapseMonthlyStatusReportSettings() {
  const panel = $("#monthlyStatusReportSettingsPanel");
  if (panel?.tagName === "DETAILS") panel.removeAttribute("open");
}

function collapseMonthlyStatusReportPanel() {
  const panel = $("#monthlyStatusReportPanel");
  if (panel?.tagName === "DETAILS") panel.removeAttribute("open");
}

function isMonthEndAutoPublishEnabled(settings) {
  return Boolean(settings?.autoGenerate && settings?.autoPublish);
}

function applyMonthlyStatusReportSettingsToForm(settings) {
  const autoGen = $("#monthlyStatusAutoGenerate");
  const autoPub = $("#monthlyStatusAutoPublish");
  const website = $("#monthlyStatusOrgWebsite");
  const timezone = $("#cooperativeTimezone");
  if (autoGen) autoGen.checked = Boolean(settings.autoGenerate);
  if (autoPub) autoPub.checked = Boolean(settings.autoPublish);
  if (website) website.value = settings.organizationWebsite || "";
  const keywordsInput = $("#monthlyStatusInterestKeywords");
  if (keywordsInput) keywordsInput.value = settings.interestIncomeKeywords || "";
  const keywordsHint = $("#monthlyStatusInterestKeywordsHint");
  if (keywordsHint && settings.interestIncomeKeywordsEffective) {
    keywordsHint.textContent = `Investment credits whose bank narration contains any of these words count as realized interest income. Currently matching: ${settings.interestIncomeKeywordsEffective}.`;
  }
  if (settings.cooperativeTimezone) {
    applyCooperativeTimezone(settings.cooperativeTimezone);
    populateTimezoneSelect(timezone, [], settings.cooperativeTimezone);
  }
  if (settings.countryProfile) {
    applyCountryProfile(settings.countryProfile);
  }
  populateCountrySelect($("#cooperativeCountry"), settings.countryProfile?.code || "US");
  updateMonthEndAutoPublishButton(settings);
}

function updateMonthEndAutoPublishButton(settings) {
  const btn = $("#toggleMonthEndAutoPublish");
  if (!btn || !settings) return;
  const enabled = isMonthEndAutoPublishEnabled(settings);
  btn.textContent = enabled ? "Month-end auto-publish: ON" : "Month-end auto-publish: OFF";
  btn.classList.toggle("is-on", enabled);
  btn.classList.toggle("is-off", !enabled);
  btn.setAttribute("aria-pressed", enabled ? "true" : "false");
}

let expenseReportLabelCatalog = [];
let expenseReportLabelLinesCache = [];

function renderOperationalExpensesSummaryHtml(summary) {
  if (!summary?.groups?.length) {
    return '<p class="subtle">No operational expenses recorded.</p>';
  }
  const groupsHtml = summary.groups
    .map((group) => {
      const lineRows = group.lines
        .map(
          (line) => `
        <tr>
          <td>${escapeHtml(line.expenseDate)}</td>
          <td>${escapeHtml(line.description)}</td>
          <td class="money">${fmt.format(line.amount)}</td>
        </tr>`
        )
        .join("");
      const table = `<div class="table-wrap compact"><table class="operational-expense-detail-table">
        <thead><tr><th>Date</th><th>Description</th><th class="money">Amount</th></tr></thead>
        <tbody>${lineRows}</tbody>
      </table></div>`;

      if (!group.consolidated || group.lines.length <= 1) {
        const line = group.lines[0];
        const label = group.consolidated
          ? group.label
          : line?.description || group.label;
        return `<div class="operational-expense-row flat">
          <div class="operational-expense-row-head">
            <span>${escapeHtml(label)}</span>
            <span class="money">${fmt.format(group.amount)}</span>
          </div>
        </div>`;
      }

      return `<details class="profile-disclosure operational-expense-group">
        <summary class="operational-expense-group-summary">
          <span>${escapeHtml(group.label)}</span>
          <span class="money">${fmt.format(group.amount)}</span>
        </summary>
        <div class="profile-disclosure-body">${table}</div>
      </details>`;
    })
    .join("");

  return `${groupsHtml}
    <p class="operational-expense-total"><strong>Total Operational Expenses</strong> <span class="money">${fmt.format(summary.total)}</span></p>`;
}

async function loadOperationalExpensesPreview({ apiPath, bodyEl, totalEl, sectionEl, overviewEl }) {
  if (!bodyEl) return;
  try {
    const res = await fetch(apiPath);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load operational expenses");
    const summary = data.summary;
    if (!summary) {
      sectionEl?.classList.add("hidden");
      return;
    }
    sectionEl?.classList.remove("hidden");
    if (totalEl) totalEl.textContent = fmt.format(summary.total);
    bodyEl.innerHTML = renderOperationalExpensesSummaryHtml(summary);
    if (overviewEl) {
      if (data.performanceOverview) {
        overviewEl.textContent = data.performanceOverview;
        overviewEl.classList.remove("hidden");
      } else {
        overviewEl.textContent = "";
        overviewEl.classList.add("hidden");
      }
    }
  } catch (err) {
    if (sectionEl) sectionEl.classList.remove("hidden");
    bodyEl.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
  }
}

function expenseReportLabelOptionsHtml(selectedId) {
  const options = ['<option value="">Select Label…</option>'];
  for (const entry of expenseReportLabelCatalog) {
    const selected = Number(selectedId) === Number(entry.id) ? " selected" : "";
    const display = entry.parentLabel ? `${entry.parentLabel}: ${entry.label}` : entry.label;
    options.push(`<option value="${entry.id}"${selected}>${escapeHtml(display)}</option>`);
  }
  options.push('<option value="__other__">Add New Label…</option>');
  return options.join("");
}

// Abbreviations banks use interchangeably with the full narration kind, so
// "VAT 1182945 ..." and "VALUE ADDED TAX ..." group as one signature.
const EXPENSE_SIGNATURE_TOKEN_EXPANSIONS = {
  VAT: "VALUE ADDED TAX",
  COMM: "COMMISSION",
  CHG: "CHARGE",
  MAINT: "MAINTENANCE",
  TRF: "TRANSFER",
};

// Leading narration signature for an expense line: the alphabetic words at
// the start of the bank description, before the first token containing a
// digit. "STAMP DUTY 1628492 FROM STANBIC/..." -> "STAMP DUTY". Groups bank
// charges, transfers, and levies that share one narration kind.
function expenseNarrationSignature(description) {
  const text = String(description || "").trim().toUpperCase();
  if (!text) return "";
  const parts = [];
  for (const token of text.split(/\s+/)) {
    if (/\d/.test(token) || parts.length >= 4) break;
    const word = token.replace(/[^A-Z]/g, "");
    if (!word) continue;
    if (EXPENSE_SUBCATEGORY_STOP_WORDS.has(word)) break;
    const expanded = EXPENSE_SIGNATURE_TOKEN_EXPANSIONS[word];
    if (expanded) {
      parts.push(...expanded.split(" "));
    } else {
      parts.push(word);
    }
    if (parts.join(" ").length >= 24) break;
  }
  return parts.slice(0, 4).join(" ");
}

// Subcategory name from a narration signature: "STAMP DUTY" -> "Stamp Duty",
// "WITHHOLDING TAX FROM CORPORATE" -> "Withholding Tax". Connector words and
// single letters end the name; short acronyms (VAT, SMS, WHT) stay uppercase.
const EXPENSE_SUBCATEGORY_STOP_WORDS = new Set([
  "FROM", "TO", "FOR", "OF", "AND", "THE", "AT", "IN", "ON", "BY", "A", "AN",
]);
const EXPENSE_SUBCATEGORY_ACRONYMS = new Set([
  "VAT", "SMS", "WHT", "PAYE", "NIP", "USSD", "FSDH", "NIBSS", "ATM", "POS",
]);
function expenseSubcategoryNameFromSignature(signature) {
  const words = [];
  for (const token of String(signature || "").trim().split(/\s+/)) {
    if (!token || EXPENSE_SUBCATEGORY_STOP_WORDS.has(token) || token.length === 1 || words.length >= 4) break;
    words.push(EXPENSE_SUBCATEGORY_ACRONYMS.has(token) ? token : token[0] + token.slice(1).toLowerCase());
  }
  return words.join(" ");
}

// When the administrator relabels one expense, offer to apply the same label
// to every other row whose bank description shares its narration signature.
async function maybeAutoClassifySimilarExpenses(changedSelect) {
  const changedId = Number(changedSelect.dataset.expenseId);
  const changedLine = (expenseReportLabelLinesCache || []).find(
    (line) => Number(line.id) === changedId
  );
  const signature = expenseNarrationSignature(changedLine?.description);

  const body = $("#expenseReportLabelsBody");
  const labelText =
    changedSelect.options[changedSelect.selectedIndex]?.text || "the selected label";
  const matchText = await appPrompt(
    `Apply "${labelText}" to other expenses whose description contains the text below. Narrow the text to match fewer rows, or choose "Only This Row" to change just this expense.`,
    {
      title: "Apply Label to Similar Expenses",
      label: "Description Must Contain",
      defaultValue: signature,
      confirmLabel: "Apply to Matching Rows",
      cancelLabel: "Only This Row",
    }
  );
  if (matchText == null) return;
  const needle = String(matchText).trim().toUpperCase();
  if (!needle) return;

  // Match on the administrator's chosen must-contain text rather than the
  // fixed signature, so e.g. outward transfers mentioning SALARY can sweep
  // without touching other outward transfers.
  const candidates = [];
  for (const row of body?.querySelectorAll("tr[data-expense-id]") || []) {
    const expenseId = Number(row.dataset.expenseId);
    if (expenseId === changedId) continue;
    const line = (expenseReportLabelLinesCache || []).find(
      (entry) => Number(entry.id) === expenseId
    );
    if (!String(line?.description || "").toUpperCase().includes(needle)) continue;
    const select = row.querySelector(".expense-report-label-select");
    if (select && select.value !== "__other__" && select.value !== changedSelect.value) {
      candidates.push(select);
    }
  }
  if (!candidates.length) {
    const statusEl = $("#expenseReportLabelsStatus");
    if (statusEl) {
      statusEl.textContent = `No other expenses contain "${matchText.trim()}". Only this row was changed.`;
      statusEl.className = "status ok";
    }
    return;
  }

  // Offer a subcategory named after the match text (e.g. "Stamp Duty"
  // under "Bank Fees") so the group keeps one consolidated parent total.
  const selectedEntry = (expenseReportLabelCatalog || []).find(
    (entry) => String(entry.id) === String(changedSelect.value)
  );
  let targetLabelId = changedSelect.value;
  let subcategoryNote = "";
  if (selectedEntry && !selectedEntry.parentId) {
    const subName = expenseSubcategoryNameFromSignature(needle);
    if (subName && subName.toLowerCase() !== selectedEntry.label.toLowerCase()) {
      const useSub = await appConfirm(
        `Tag ${candidates.length + 1} expense${candidates.length === 0 ? "" : "s"} containing "${needle}" as "${subName}" under "${selectedEntry.label}"? Subcategories still roll up to the ${selectedEntry.label} total on the report.`,
        {
          title: "Add Subcategory",
          confirmLabel: `Use ${subName}`,
          cancelLabel: `Keep ${selectedEntry.label}`,
        }
      );
      if (useSub) {
        try {
          const created = await createExpenseReportLabel(subName, selectedEntry.id);
          if (created?.id) {
            targetLabelId = String(created.id);
            subcategoryNote = ` Subcategory "${subName}" applied under ${selectedEntry.label}.`;
          }
        } catch (_) {
          /* subcategory creation is best-effort; main label still applies */
        }
      }
    }
  }

  // Re-render preserving selections: keeps rows grouped with "Other" and
  // unlabeled rows on top, and materializes any new subcategory option.
  const selections = collectExpenseReportLabelSelections();
  selections.set(changedId, targetLabelId);
  for (const select of candidates) {
    selections.set(Number(select.dataset.expenseId), targetLabelId);
  }
  const nextLines = (expenseReportLabelLinesCache || []).map((line) => ({
    ...line,
    reportLabelId: selections.has(Number(line.id))
      ? selections.get(Number(line.id)) || null
      : line.reportLabelId,
  }));
  renderExpenseReportLabelsTable(nextLines, selections);
  const statusEl = $("#expenseReportLabelsStatus");
  if (statusEl) {
    statusEl.textContent = `Applied "${labelText}" to ${candidates.length} similar row${candidates.length === 1 ? "" : "s"}.${subcategoryNote} Save Expense Labels to keep the change.`;
    statusEl.className = "status ok";
  }
}

function collectExpenseReportLabelSelections() {
  const map = new Map();
  const rows = $("#expenseReportLabelsBody")?.querySelectorAll("tr[data-expense-id]");
  if (!rows) return map;
  for (const row of rows) {
    const expenseId = Number(row.dataset.expenseId);
    const select = row.querySelector(".expense-report-label-select");
    if (!select || select.value === "__other__") continue;
    map.set(expenseId, select.value || "");
  }
  return map;
}

// Rows still needing attention (unlabeled or "Other") always sort to the
// top so the administrator can keep reclassifying without scrolling;
// labeled rows group alphabetically by their rolled-up label.
function expenseReportLineSortLabel(line) {
  const entry = (expenseReportLabelCatalog || []).find(
    (e) => Number(e.id) === Number(line.reportLabelId)
  );
  return entry?.parentLabel || entry?.label || String(line.category || "").trim();
}

function sortExpenseReportLabelLines(lines) {
  const sortKey = (line) => {
    const label = expenseReportLineSortLabel(line);
    const needsLabel = !label || label.toLowerCase() === "other" ? 0 : 1;
    return [needsLabel, label.toLowerCase(), String(line.expenseDate || ""), Number(line.id)];
  };
  return [...(lines || [])].sort((a, b) => {
    const ka = sortKey(a);
    const kb = sortKey(b);
    for (let i = 0; i < ka.length; i += 1) {
      if (ka[i] < kb[i]) return -1;
      if (ka[i] > kb[i]) return 1;
    }
    return 0;
  });
}

function renderExpenseReportLabelsTable(lines, preferredSelections = null) {
  const body = $("#expenseReportLabelsBody");
  if (!body) return;
  expenseReportLabelLinesCache = Array.isArray(lines) ? lines : [];
  if (!lines?.length) {
    body.innerHTML = "<tr><td colspan=\"4\">No expenses recorded.</td></tr>";
    return;
  }
  const orderedLines = sortExpenseReportLabelLines(lines);
  body.innerHTML = orderedLines
    .map((line) => {
      const preferred = preferredSelections?.get(Number(line.id));
      const selectedId =
        preferred !== undefined && preferred !== ""
          ? preferred
          : preferred === ""
            ? ""
            : line.reportLabelId;
      return `
    <tr data-expense-id="${line.id}">
      <td>${escapeHtml(line.expenseDate)}</td>
      <td>${escapeHtml(line.description)}</td>
      <td class="money">${fmt.format(line.amount)}</td>
      <td>
        <select class="expense-report-label-select" data-expense-id="${line.id}">
          ${expenseReportLabelOptionsHtml(selectedId)}
        </select>
        <input type="text" class="other-label-input hidden" placeholder="New Report Label" maxlength="80" />
      </td>
    </tr>`;
    })
    .join("");

  body.querySelectorAll(".expense-report-label-select").forEach((select) => {
    select.addEventListener("change", async () => {
      const otherInput = select.parentElement?.querySelector(".other-label-input");
      if (otherInput) {
        if (select.value === "__other__") {
          otherInput.classList.remove("hidden");
          otherInput.focus();
        } else {
          otherInput.classList.add("hidden");
          otherInput.value = "";
        }
      }
      if (select.value && select.value !== "__other__") {
        await maybeAutoClassifySimilarExpenses(select);
      }
    });
  });

  body.querySelectorAll(".other-label-input").forEach((input) => {
    const commit = async () => {
      const label = input.value.trim();
      if (!label || input.dataset.committing === "1") return;
      input.dataset.committing = "1";
      const select = input.parentElement?.querySelector(".expense-report-label-select");
      const expenseId = Number(select?.dataset.expenseId);
      try {
        const created = await createExpenseReportLabel(label);
        if (!created?.id) return;
        const selections = collectExpenseReportLabelSelections();
        if (Number.isFinite(expenseId)) selections.set(expenseId, String(created.id));
        const nextLines = expenseReportLabelLinesCache.map((line) => ({
          ...line,
          reportLabelId: selections.has(Number(line.id))
            ? selections.get(Number(line.id)) || null
            : line.reportLabelId,
        }));
        renderExpenseReportLabelsTable(nextLines, selections);
        const statusEl = $("#expenseReportLabelsStatus");
        if (statusEl) {
          statusEl.textContent = `Label "${created.label}" added and selected.`;
          statusEl.className = "status ok";
        }
      } catch (err) {
        const statusEl = $("#expenseReportLabelsStatus");
        if (statusEl) {
          statusEl.textContent = err.message;
          statusEl.className = "status err";
        }
      } finally {
        input.dataset.committing = "";
      }
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
      }
    });
    input.addEventListener("blur", () => {
      if (input.value.trim()) commit();
    });
  });
}

async function createExpenseReportLabel(labelText, parentId = null) {
  const res = await fetch("/api/books/expense-report-labels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: labelText, parentId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to add report label");
  expenseReportLabelCatalog = data.labels || [];
  renderExpenseReportLabelParentOptions();
  return data.label;
}

function renderExpenseReportLabelParentOptions() {
  const select = $("#newExpenseReportLabelParent");
  const topLevel = (expenseReportLabelCatalog || []).filter((entry) => !entry.parentId);
  if (select) {
    const previous = select.value;
    select.innerHTML =
      '<option value="">None: Top-Level Label</option>' +
      topLevel
        .map((entry) => `<option value="${entry.id}">${escapeHtml(entry.label)}</option>`)
        .join("");
    if (previous && topLevel.some((entry) => String(entry.id) === previous)) {
      select.value = previous;
    }
  }
  const bulkSelect = $("#bulkExpenseLabelSelect");
  if (bulkSelect) {
    const previous = bulkSelect.value;
    bulkSelect.innerHTML =
      '<option value="">Choose Label…</option>' +
      (expenseReportLabelCatalog || [])
        .map((entry) => {
          const display = entry.parentLabel ? `${entry.parentLabel}: ${entry.label}` : entry.label;
          return `<option value="${entry.id}">${escapeHtml(display)}</option>`;
        })
        .join("");
    if (previous && (expenseReportLabelCatalog || []).some((entry) => String(entry.id) === previous)) {
      bulkSelect.value = previous;
    }
  }
}

async function addExpenseReportLabelFromPanel() {
  const input = $("#newExpenseReportLabelInput");
  const parentSelect = $("#newExpenseReportLabelParent");
  const statusEl = $("#expenseReportLabelsStatus");
  const label = input?.value?.trim();
  if (!label) {
    if (statusEl) {
      statusEl.textContent = "Enter a new report label name.";
      statusEl.className = "status err";
    }
    return;
  }
  const parentId = parentSelect?.value || null;
  const parentEntry = parentId
    ? (expenseReportLabelCatalog || []).find((entry) => String(entry.id) === parentId)
    : null;
  try {
    const selections = collectExpenseReportLabelSelections();
    await createExpenseReportLabel(label, parentId);
    if (input) input.value = "";
    if (parentSelect) parentSelect.value = "";
    await loadExpenseReportLabelsPanel(selections);
    if (statusEl) {
      statusEl.textContent = parentEntry
        ? `Subcategory "${label}" created under ${parentEntry.label}.`
        : `Label "${label}" is ready to use in the dropdowns.`;
      statusEl.className = "status ok";
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  }
}

// Bulk-assign a label to every row whose bank description contains the
// administrator-typed text (case-insensitive substring match).
async function applyBulkExpenseLabel() {
  const textEl = $("#bulkExpenseLabelText");
  const labelEl = $("#bulkExpenseLabelSelect");
  const statusEl = $("#expenseReportLabelsStatus");
  const needle = String(textEl?.value || "").trim().toUpperCase();
  const labelId = labelEl?.value;
  const labelEntry = (expenseReportLabelCatalog || []).find(
    (entry) => String(entry.id) === String(labelId)
  );
  if (!needle) {
    if (statusEl) {
      statusEl.textContent = "Enter the description text to match.";
      statusEl.className = "status err";
    }
    return;
  }
  if (!labelEntry) {
    if (statusEl) {
      statusEl.textContent = "Choose a label to apply.";
      statusEl.className = "status err";
    }
    return;
  }
  const display = labelEntry.parentLabel
    ? `${labelEntry.parentLabel}: ${labelEntry.label}`
    : labelEntry.label;
  const matches = [];
  for (const row of $("#expenseReportLabelsBody")?.querySelectorAll("tr[data-expense-id]") || []) {
    const expenseId = Number(row.dataset.expenseId);
    const line = (expenseReportLabelLinesCache || []).find(
      (entry) => Number(entry.id) === expenseId
    );
    if (!String(line?.description || "").toUpperCase().includes(needle)) continue;
    const select = row.querySelector(".expense-report-label-select");
    if (select && select.value !== "__other__" && String(select.value) !== String(labelId)) {
      matches.push({ expenseId });
    }
  }
  if (!matches.length) {
    if (statusEl) {
      statusEl.textContent = `No rows containing "${needle}" need a different label.`;
      statusEl.className = "status ok";
    }
    return;
  }
  const ok = await appConfirm(
    `Apply "${display}" to ${matches.length} expense${matches.length === 1 ? "" : "s"} containing "${needle}"?`,
    {
      title: "Bulk Apply Label",
      confirmLabel: `Apply to ${matches.length} Row${matches.length === 1 ? "" : "s"}`,
    }
  );
  if (!ok) return;
  const selections = collectExpenseReportLabelSelections();
  for (const match of matches) {
    selections.set(match.expenseId, String(labelId));
  }
  const nextLines = (expenseReportLabelLinesCache || []).map((line) => ({
    ...line,
    reportLabelId: selections.has(Number(line.id))
      ? selections.get(Number(line.id)) || null
      : line.reportLabelId,
  }));
  renderExpenseReportLabelsTable(nextLines, selections);
  if (statusEl) {
    statusEl.textContent = `Applied "${display}" to ${matches.length} matching row${matches.length === 1 ? "" : "s"}. Save Expense Labels to keep the change.`;
    statusEl.className = "status ok";
  }
}

async function loadExpenseReportLabelsPanel(preferredSelections = null) {
  const body = $("#expenseReportLabelsBody");
  if (!body || currentUser?.role !== "admin") return;
  try {
    const res = await fetch("/api/books/expense-report-labels");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load expense labels");
    expenseReportLabelCatalog = data.labels || [];
    renderExpenseReportLabelParentOptions();
    expenseReportLabelLinesCache = data.lines || [];
    renderExpenseReportLabelsTable(data.lines || [], preferredSelections);
  } catch (err) {
    body.innerHTML = `<tr><td colspan="4" class="status err">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function saveExpenseReportLabels() {
  const statusEl = $("#expenseReportLabelsStatus");
  const saveBtn = $("#saveExpenseReportLabels");
  const rows = $("#expenseReportLabelsBody")?.querySelectorAll("tr[data-expense-id]");
  if (!rows?.length) return;

  const assignments = [];
  for (const row of rows) {
    const expenseId = Number(row.dataset.expenseId);
    const select = row.querySelector(".expense-report-label-select");
    const otherInput = row.querySelector(".other-label-input");
    if (!select) continue;
    if (select.value === "__other__") {
      const label = otherInput?.value?.trim();
      if (!label) {
        if (statusEl) {
          statusEl.textContent = "Enter a new label for each expense set to Add New Label.";
          statusEl.className = "status err";
        }
        return;
      }
      assignments.push({ expenseId, label });
    } else if (select.value) {
      assignments.push({ expenseId, reportLabelId: Number(select.value) });
    } else {
      assignments.push({ expenseId, reportLabelId: null });
    }
  }

  setButtonBusy(saveBtn, true, "Saving…");
  try {
    const res = await fetch("/api/books/expense-report-labels", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assignments }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to save expense labels");
    expenseReportLabelCatalog = data.labels || [];
    renderExpenseReportLabelsTable(data.lines || []);
    if (statusEl) {
      statusEl.textContent = "Expense labels saved. Regenerate the report to refresh the PDF.";
      statusEl.className = "status ok";
    }
    loadOperationalExpensesPreview({
      apiPath: "/api/books/operational-expenses-summary",
      bodyEl: $("#operationalExpensesPreviewBody"),
      totalEl: $("#operationalExpensesPreviewTotal"),
      sectionEl: $("#operationalExpensesPreview"),
    });
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  } finally {
    setButtonBusy(saveBtn, false);
  }
}

async function loadMonthlyStatusReportPanel() {
  const panel = $("#monthlyStatusReportPanel");
  if (!panel) return;
  const badge = $("#monthlyStatusReportBadge");
  const periodEl = $("#monthlyStatusReportPeriod");
  const statusEl = $("#monthlyStatusReportStatus");
  const downloadBtn = $("#downloadMonthlyStatusReport");
  const publishBtn = $("#publishMonthlyStatusReport");
  const testSendBtn = $("#testSendMonthlyStatusReport");
  const previewBtn = $("#previewMonthlyStatusReport");
  const unpublishBtn = $("#unpublishMonthlyStatusReport");
  const generateBtn = $("#generateMonthlyStatusReport");
  try {
    const [statusRes, settingsRes] = await Promise.all([
      fetch("/api/books/monthly-status-report/status"),
      currentUser?.role === "admin"
        ? fetch("/api/books/monthly-status-report/settings")
        : Promise.resolve(null),
    ]);
    const statusData = await statusRes.json();
    if (!statusRes.ok) throw new Error(statusData.error || "Failed to load report status");

    const { status } = statusData;
    if (periodEl) {
      periodEl.textContent = `${status.period.periodLabel} (as at ${status.period.labelUs})`;
    }

    if (badge) {
      if (status.published) {
        badge.textContent = "Published";
        badge.className = "badge ok";
      } else if (status.generated) {
        badge.textContent = "Draft";
        badge.className = "badge warn";
      } else {
        badge.textContent = "Not Generated";
        badge.className = "badge";
      }
    }

    if (downloadBtn) downloadBtn.disabled = !status.generated;
    if (previewBtn) previewBtn.disabled = !status.generated;
    if (testSendBtn) testSendBtn.disabled = !status.generated;
    if (publishBtn) publishBtn.disabled = !status.generated || status.published;
    if (unpublishBtn) unpublishBtn.disabled = !status.published;

    if (settingsRes?.ok) {
      const { settings } = await settingsRes.json();
      await ensureTimezoneOptions(settings.cooperativeTimezone);
      const settingsPanel = $("#monthlyStatusReportSettingsPanel");
      applyMonthlyStatusReportSettingsToForm(settings);
      if (settingsPanel && settings.organizationWebsite) {
        settingsPanel.removeAttribute("open");
      }
    }

    const overviewEl = $("#monthlyStatusPerformanceOverview");
    if (overviewEl) {
      if (status.performanceOverview) {
        overviewEl.textContent = status.performanceOverview;
        overviewEl.classList.remove("hidden");
      } else {
        overviewEl.textContent = "";
        overviewEl.classList.add("hidden");
      }
    }

    if (statusEl && status.generated) {
      const generatedLabel =
        status.generatedAtLabel ||
        formatInstantDate(status.generatedAt) ||
        "recently";
      const parts = [`Generated ${generatedLabel}`];
      if (status.published) {
        const publishedLabel =
          status.publishedAtLabel ||
          formatInstantDate(status.publishedAt) ||
          "to members";
        parts.push(`published ${publishedLabel}`);
      } else if (currentUser?.role === "admin") {
        parts.push("not yet published to members");
        if (status.previewSentTo) {
          parts.push(`preview sent to ${status.previewSentTo}`);
        } else {
          parts.push("preview not sent");
        }
      }
      statusEl.textContent = parts.join(" · ");
      statusEl.className = "status ok";
    } else if (statusEl) {
      statusEl.textContent =
        currentUser?.role === "admin"
          ? "Generate the report manually or enable automatic generation at month end."
          : "The administrator has not generated this month's report yet.";
      statusEl.className = "status";
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
    if (downloadBtn) downloadBtn.disabled = true;
    if (publishBtn) publishBtn.disabled = true;
    if (unpublishBtn) unpublishBtn.disabled = true;
  }
  if (currentUser?.role === "admin") {
    loadExpenseReportLabelsPanel();
  }
  if (currentUser?.role === "admin" || currentUser?.role === "staff") {
    loadOperationalExpensesPreview({
      apiPath: "/api/books/operational-expenses-summary",
      bodyEl: $("#operationalExpensesPreviewBody"),
      totalEl: $("#operationalExpensesPreviewTotal"),
      sectionEl: $("#operationalExpensesPreview"),
    });
  }
}

async function downloadMonthlyStatusReportFile(button) {
  setButtonBusy(button, true, "Downloading…");
  try {
    const res = await fetch("/api/books/monthly-status-report/download");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Failed to download report");
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match?.[1] || "Cooperative Status Report.pdf";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

async function generateMonthlyStatusReportNow(button) {
  setButtonBusy(button, true, "Generating…");
  const statusEl = $("#monthlyStatusReportStatus");
  try {
    const res = await fetch("/api/books/monthly-status-report/generate", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to generate report");
    if (statusEl) {
      const asAt = data.result?.period?.labelUs || data.result?.status?.period?.labelUs;
      statusEl.textContent = data.result?.published
        ? `Report generated and published as at ${asAt || "today"}.`
        : `Report generated as at ${asAt || "today"}. Publish when ready for members to view.`;
      statusEl.className = "status ok";
    }
    await loadMonthlyStatusReportPanel();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    } else {
      void appAlert(err.message, { title: "Error", variant: "danger" });
    }
  } finally {
    setButtonBusy(button, false);
  }
}

async function publishMonthlyStatusReportNow(button) {
  setButtonBusy(button, true, "Publishing…");
  const statusEl = $("#monthlyStatusReportStatus");
  try {
    const body = {};
    const res = await fetch("/api/books/monthly-status-report/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok && data.code === "preview_not_sent") {
      const proceed = await appConfirm(
        "No preview has been sent for this report yet. It is recommended to send the preview to your administrator account and check it first. Publish to all members anyway?",
        { title: "Publish Without Preview", variant: "warning", confirmLabel: "Publish to Members" }
      );
      if (!proceed) {
        if (statusEl) {
          statusEl.textContent =
            "Publish cancelled. Use Send Preview to Admin Only to check the report first.";
          statusEl.className = "status";
        }
        return;
      }
      body.confirmedNoPreview = true;
      const retry = await fetch("/api/books/monthly-status-report/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const retryData = await retry.json();
      if (!retry.ok) throw new Error(retryData.error || "Failed to publish report");
      Object.assign(data, retryData);
    } else if (!res.ok) {
      throw new Error(data.error || "Failed to publish report");
    }
    if (statusEl) {
      const asAt = data.status?.period?.labelUs;
      statusEl.textContent = asAt
        ? `Report published as at ${asAt}. Members can download it from My Account.`
        : "Report published. Members can download it from My Account.";
      statusEl.className = "status ok";
    }
    await loadMonthlyStatusReportPanel();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    } else {
      void appAlert(err.message, { title: "Error", variant: "danger" });
    }
  } finally {
    setButtonBusy(button, false);
  }
}

async function testSendMonthlyStatusReportNow(button) {
  setButtonBusy(button, true, "Sending…");
  const statusEl = $("#monthlyStatusReportStatus");
  try {
    const res = await fetch("/api/books/monthly-status-report/test-send", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to send preview");
    if (statusEl) {
      statusEl.textContent = `Preview sent to ${data.to}. Check the email, then Publish to Members when ready.`;
      statusEl.className = "status ok";
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    } else {
      void appAlert(err.message, { title: "Error", variant: "danger" });
    }
  } finally {
    setButtonBusy(button, false);
  }
}

async function unpublishMonthlyStatusReportNow(button) {
  if (
    !(await appConfirm(
      "Remove this report from the member portal? Members will not see it until you publish again.",
      { title: "Unpublish Report", variant: "warning", confirmLabel: "Unpublish" }
    ))
  ) {
    return;
  }
  setButtonBusy(button, true, "Unpublishing…");
  const statusEl = $("#monthlyStatusReportStatus");
  try {
    const res = await fetch("/api/books/monthly-status-report/unpublish", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to unpublish report");
    if (statusEl) {
      statusEl.textContent =
        "Report unpublished. Fix any issues, generate again if needed, then publish when ready.";
      statusEl.className = "status ok";
    }
    await loadMonthlyStatusReportPanel();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    } else {
      void appAlert(err.message, { title: "Error", variant: "danger" });
    }
  } finally {
    setButtonBusy(button, false);
  }
}

async function toggleMonthEndAutoPublish(button) {
  const statusEl = $("#monthlyStatusReportStatus");
  const autoGen = $("#monthlyStatusAutoGenerate");
  const autoPub = $("#monthlyStatusAutoPublish");
  const currentlyOn = Boolean(autoGen?.checked && autoPub?.checked);
  const nextEnabled = !currentlyOn;
  setButtonBusy(button, true, "Saving…");
  try {
    const res = await fetch("/api/books/monthly-status-report/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        autoGenerate: nextEnabled,
        autoPublish: nextEnabled,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to update month-end auto-publish");
    applyMonthlyStatusReportSettingsToForm(data.settings);
    if (statusEl) {
      statusEl.textContent = nextEnabled
        ? "Month-end auto-publish is on. The report will be generated and published on the last day of each month."
        : "Month-end auto-publish is off. Publish reports manually when ready.";
      statusEl.className = "status ok";
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  } finally {
    setButtonBusy(button, false);
  }
}

async function saveMonthlyStatusReportSettings() {
  const statusEl = $("#monthlyStatusReportStatus");
  const saveBtn = $("#saveMonthlyStatusSettings");
  setButtonBusy(saveBtn, true, "Saving…");
  try {
    const res = await fetch("/api/books/monthly-status-report/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        autoGenerate: $("#monthlyStatusAutoGenerate")?.checked || false,
        autoPublish: $("#monthlyStatusAutoPublish")?.checked || false,
        organizationWebsite: $("#monthlyStatusOrgWebsite")?.value?.trim() || "",
        interestIncomeKeywords: $("#monthlyStatusInterestKeywords")?.value || "",
        cooperativeTimezone: $("#cooperativeTimezone")?.value || cooperativeTimezone,
        countryCode: $("#cooperativeCountry")?.value || countryProfile.code,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to save settings");
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.className = "status";
    }
    collapseMonthlyStatusReportSettings();
    applyMonthlyStatusReportSettingsToForm(data.settings);
    applyCooperativeTimezone(data.settings?.cooperativeTimezone);
    applyCountryProfile(data.settings?.countryProfile);
    await loadMonthlyStatusReportPanel();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  } finally {
    setButtonBusy(saveBtn, false);
  }
}

async function loadMyCooperativeReports() {
  const card = $("#myCooperativeReportsCard");
  const list = $("#myCooperativeReportsList");
  const badge = $("#myCooperativeReportsBadge");
  const overviewEl = $("#myPerformanceOverview");
  const overviewMetaEl = $("#myPerformanceOverviewMeta");
  if (!card || !list) return;
  try {
    const res = await fetch("/api/me/cooperative-status-reports");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const reports = data.reports || [];
    if (!reports.length) {
      card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");
    const latest = reports[0];
    if (badge) {
      badge.textContent =
        reports.length === 1
          ? latest.periodSlug
          : `${latest.periodSlug} · ${reports.length} reports`;
      badge.className = "badge ok";
    }
    if (overviewMetaEl) {
      overviewMetaEl.textContent = `Summary for latest published report (${latest.periodSlug}): as at ${formatDate(latest.asOfDate)}.`;
      overviewMetaEl.classList.remove("hidden");
    }
    if (overviewEl) {
      if (data.performanceOverview) {
        overviewEl.textContent = data.performanceOverview;
        overviewEl.classList.remove("hidden");
      } else {
        overviewEl.textContent = "";
        overviewEl.classList.add("hidden");
      }
    }
    list.innerHTML = reports
      .map(
        (report) => `
      <li class="cooperative-report-row">
        <button type="button" class="cooperative-report-open" data-period-slug="${escapeHtml(report.periodSlug)}">
          <span class="cooperative-report-open-eyebrow">View PDF Report</span>
          <span class="cooperative-report-open-title">Cooperative Performance · ${escapeHtml(report.periodSlug)}</span>
          <span class="cooperative-report-open-hint">As at ${escapeHtml(formatDate(report.asOfDate))} · Tap to open full report</span>
        </button>
      </li>`
      )
      .join("");
    list.querySelectorAll(".cooperative-report-open").forEach((btn) => {
      btn.addEventListener("click", () => {
        const report = reports.find((row) => row.periodSlug === btn.dataset.periodSlug);
        if (report) openCooperativeReportViewer(report);
      });
    });
  } catch {
    card.classList.add("hidden");
  }
}

let activeCooperativeReportView = null;
let activeCooperativeReportBlobUrl = null;

const PDF_JS_CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174";

function prefersMobilePdfCanvas() {
  return window.matchMedia("(max-width: 900px), (pointer: coarse)").matches;
}

function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-pdfjs="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(window.pdfjsLib));
      existing.addEventListener("error", reject);
      return;
    }
    const script = document.createElement("script");
    script.src = `${PDF_JS_CDN}/pdf.min.js`;
    script.dataset.pdfjs = "true";
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDF_JS_CDN}/pdf.worker.min.js`;
      resolve(window.pdfjsLib);
    };
    script.onerror = () => reject(new Error("Could not load PDF viewer"));
    document.head.appendChild(script);
  });
}

async function renderCooperativeReportPdfCanvas(blob, container) {
  const pdfjsLib = await loadPdfJs();
  const pdf = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
  container.innerHTML = "";
  const width = Math.max(container.clientWidth || window.innerWidth, 280) - 16;
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = width / baseViewport.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvasContext: context, viewport }).promise;
    container.appendChild(canvas);
  }
}

function setCooperativeReportViewerMode(mode) {
  const frame = $("#cooperativeReportViewerFrame");
  const canvas = $("#cooperativeReportViewerCanvas");
  if (mode === "canvas") {
    frame?.classList.add("hidden");
    canvas?.classList.remove("hidden");
  } else {
    canvas?.classList.add("hidden");
    if (canvas) canvas.innerHTML = "";
    frame?.classList.remove("hidden");
  }
}

function initCooperativeReportViewer() {
  $("#cooperativeReportViewerBack")?.addEventListener("click", closeCooperativeReportViewer);
  $("#cooperativeReportViewerDownload")?.addEventListener("click", () => {
    downloadCooperativeReport(
      activeCooperativeReportView,
      $("#cooperativeReportViewerDownload")
    );
  });
}

async function openCooperativeReportViewer(report) {
  const viewer = $("#cooperativeReportViewer");
  const frame = $("#cooperativeReportViewerFrame");
  const canvasHost = $("#cooperativeReportViewerCanvas");
  const title = $("#cooperativeReportViewerTitle");
  if (!viewer || !frame || !report?.periodSlug) return;
  activeCooperativeReportView = report;
  if (title) {
    title.textContent = `Loading report · ${report.periodSlug}…`;
  }
  if (activeCooperativeReportBlobUrl) {
    URL.revokeObjectURL(activeCooperativeReportBlobUrl);
    activeCooperativeReportBlobUrl = null;
  }
  frame.src = "about:blank";
  if (canvasHost) canvasHost.innerHTML = "";
  viewer.classList.remove("hidden");
  document.body.classList.add("cooperative-report-viewer-open");
  const reportsCard = document.getElementById("myCooperativeReportsCard");
  if (reportsCard?.open) reportsCard.open = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
  try {
    const res = await fetch(
      `/api/me/cooperative-status-reports/${encodeURIComponent(report.periodSlug)}/view`
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "Could not load report");
    }
    const blob = await res.blob();
    activeCooperativeReportBlobUrl = URL.createObjectURL(blob);
    if (prefersMobilePdfCanvas() && canvasHost) {
      setCooperativeReportViewerMode("canvas");
      await renderCooperativeReportPdfCanvas(blob, canvasHost);
    } else {
      setCooperativeReportViewerMode("iframe");
      frame.src = `${activeCooperativeReportBlobUrl}#view=FitH`;
    }
    if (title) {
      title.textContent = `Cooperative Performance · ${report.periodSlug} · as at ${formatDate(report.asOfDate)}`;
    }
  } catch (err) {
    closeCooperativeReportViewer();
    void appAlert(err.message, { title: "Error", variant: "danger" });
  }
}

function closeCooperativeReportViewer() {
  const viewer = $("#cooperativeReportViewer");
  const frame = $("#cooperativeReportViewerFrame");
  const canvasHost = $("#cooperativeReportViewerCanvas");
  if (activeCooperativeReportBlobUrl) {
    URL.revokeObjectURL(activeCooperativeReportBlobUrl);
    activeCooperativeReportBlobUrl = null;
  }
  if (frame) frame.src = "about:blank";
  if (canvasHost) canvasHost.innerHTML = "";
  setCooperativeReportViewerMode("iframe");
  viewer?.classList.add("hidden");
  document.body.classList.remove("cooperative-report-viewer-open");
  activeCooperativeReportView = null;
}

async function downloadCooperativeReport(report, triggerBtn) {
  if (!report?.periodSlug) return;
  try {
    if (triggerBtn) setButtonBusy(triggerBtn, true, "Downloading…");
    const res = await fetch(
      `/api/me/cooperative-status-reports/${encodeURIComponent(report.periodSlug)}/file`
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "Download failed");
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match?.[1] || report.fileName || "Cooperative Performance Report.pdf";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    if (triggerBtn) setButtonBusy(triggerBtn, false);
  }
}

function meetingStatusLabel(status) {
  if (status === "announced") return "Announced";
  if (status === "cancelled") return "Cancelled";
  return "Draft";
}

function meetingStatusBadgeClass(meeting) {
  if (meeting.status === "cancelled") return "err";
  if (meeting.status === "announced") return "ok";
  return "warn";
}

function resetCooperativeMeetingForm() {
  $("#cooperativeMeetingId").value = "";
  $("#cooperativeMeetingTitle").value = "";
  $("#cooperativeMeetingDate").value = "";
  $("#cooperativeMeetingTime").value = "";
  $("#cooperativeMeetingLocation").value = "";
  $("#cooperativeMeetingVirtualLink").value = "";
  $("#cooperativeMeetingAgenda").value = "";
  $("#cooperativeMeetingAdminNotes").value = "";
  $("#resetCooperativeMeetingForm")?.classList.add("hidden");
}

function fillCooperativeMeetingForm(meeting) {
  $("#cooperativeMeetingId").value = meeting.id;
  $("#cooperativeMeetingTitle").value = meeting.title || "";
  $("#cooperativeMeetingDate").value = meeting.meetingDate || "";
  $("#cooperativeMeetingTime").value = meeting.meetingTime || "";
  $("#cooperativeMeetingLocation").value = meeting.location || "";
  $("#cooperativeMeetingVirtualLink").value = meeting.virtualLink || "";
  $("#cooperativeMeetingAgenda").value = meeting.agenda || "";
  $("#cooperativeMeetingAdminNotes").value = meeting.adminNotes || "";
  $("#resetCooperativeMeetingForm")?.classList.remove("hidden");
  const schedulePanel = $("#cooperativeMeetingSchedulePanel");
  if (schedulePanel) {
    schedulePanel.open = true;
    schedulePanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function readCooperativeMeetingFormPayload() {
  return {
    title: $("#cooperativeMeetingTitle")?.value?.trim(),
    meetingDate: $("#cooperativeMeetingDate")?.value,
    meetingTime: $("#cooperativeMeetingTime")?.value?.slice(0, 5),
    location: $("#cooperativeMeetingLocation")?.value?.trim(),
    virtualLink: $("#cooperativeMeetingVirtualLink")?.value?.trim(),
    agenda: $("#cooperativeMeetingAgenda")?.value?.trim(),
    adminNotes: $("#cooperativeMeetingAdminNotes")?.value?.trim(),
  };
}

function applyMeetingSettingsToForm(settings) {
  if ($("#meetingsAutoReminder")) {
    $("#meetingsAutoReminder").checked = settings?.autoReminder !== false;
  }
  if ($("#meetingsReminderHours") && settings?.reminderHours != null) {
    $("#meetingsReminderHours").value = settings.reminderHours;
  }
}

async function loadCooperativeMeetingsPanel() {
  const badge = $("#cooperativeMeetingsBadge");
  const list = $("#cooperativeMeetingsList");
  const statusEl = $("#cooperativeMeetingsStatus");
  if (!list) return;
  try {
    const res = await fetch("/api/books/meetings");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load meetings");
    const meetings = data.meetings || [];
    applyMeetingSettingsToForm(data.settings);
    if (badge) {
      const upcoming = meetings.filter((m) => m.status === "announced" && m.upcoming).length;
      if (!meetings.length) {
        badge.textContent = "None scheduled";
        badge.className = "badge";
      } else if (upcoming) {
        badge.textContent = `${upcoming} upcoming`;
        badge.className = "badge ok";
      } else {
        badge.textContent = `${meetings.length} total`;
        badge.className = "badge";
      }
    }
    if (!meetings.length) {
      list.innerHTML = `<li class="hint">No meetings yet. Save a draft below, then announce it to members.</li>`;
      return;
    }
    list.innerHTML = meetings
      .map((meeting) => {
        const isAdmin = currentUser?.role === "admin";
        const actions = [];
        if (isAdmin && meeting.status === "draft") {
          actions.push(
            `<button type="button" class="btn btn-ghost meeting-edit" data-id="${meeting.id}">Edit</button>`,
            `<button type="button" class="btn btn-ghost meeting-announce" data-id="${meeting.id}">Announce to Members</button>`,
            `<button type="button" class="btn btn-ghost meeting-delete" data-id="${meeting.id}">Delete</button>`
          );
        }
        if (isAdmin && meeting.status === "announced") {
          actions.push(
            `<button type="button" class="btn btn-ghost meeting-edit" data-id="${meeting.id}">Edit Details</button>`,
            `<button type="button" class="btn btn-ghost meeting-resend" data-id="${meeting.id}">Resend Email</button>`,
            `<button type="button" class="btn btn-ghost meeting-cancel" data-id="${meeting.id}">Cancel Meeting</button>`
          );
        }
        const loc = meeting.location
          ? ` · ${escapeHtml(meeting.location)}`
          : meeting.virtualLink
            ? " · Online"
            : "";
        return `<li class="cooperative-meeting-item">
          <div class="meeting-zone-title">
            <strong>${escapeHtml(meeting.title)}</strong>
            <span class="badge ${meetingStatusBadgeClass(meeting)}">${escapeHtml(meetingStatusLabel(meeting.status))}</span>
          </div>
          <div class="meeting-zone-meta">
            <div class="subtle">${escapeHtml(meeting.meetingDateLabel)} at ${escapeHtml(meeting.meetingTimeLabel)} (${escapeHtml(meeting.timezoneLabel)})${loc}</div>
            ${meeting.agenda ? `<div class="cooperative-meeting-agenda">${escapeHtml(meeting.agenda)}</div>` : ""}
          </div>
          ${actions.length ? `<div class="cooperative-meeting-actions">${actions.join('<span class="sep" aria-hidden="true"> · </span>')}</div>` : ""}
        </li>`;
      })
      .join("");

    list.querySelectorAll(".meeting-edit").forEach((btn) => {
      btn.addEventListener("click", () => {
        const meeting = meetings.find((m) => String(m.id) === btn.dataset.id);
        if (meeting) fillCooperativeMeetingForm(meeting);
      });
    });
    list.querySelectorAll(".meeting-announce").forEach((btn) => {
      btn.addEventListener("click", () => announceCooperativeMeeting(btn));
    });
    list.querySelectorAll(".meeting-cancel").forEach((btn) => {
      btn.addEventListener("click", () => cancelCooperativeMeeting(btn));
    });
    list.querySelectorAll(".meeting-delete").forEach((btn) => {
      btn.addEventListener("click", () => deleteCooperativeMeeting(btn));
    });
    list.querySelectorAll(".meeting-resend").forEach((btn) => {
      btn.addEventListener("click", () => resendCooperativeMeetingEmail(btn));
    });
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.className = "status";
    }
  } catch (err) {
    if (list) list.innerHTML = `<li class="status err">${escapeHtml(err.message)}</li>`;
    if (badge) {
      badge.textContent = "Error";
      badge.className = "badge err";
    }
  }
}

async function saveCooperativeMeetingDraft(e) {
  e?.preventDefault();
  const statusEl = $("#cooperativeMeetingsStatus");
  const submitBtn = $("#saveCooperativeMeeting");
  const id = $("#cooperativeMeetingId")?.value;
  const payload = readCooperativeMeetingFormPayload();
  setButtonBusy(submitBtn, true, "Saving…");
  try {
    const res = await fetch(id ? `/api/books/meetings/${id}` : "/api/books/meetings", {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    if (statusEl) {
      statusEl.textContent = id ? "Meeting updated." : "Draft saved.";
      statusEl.className = "status ok";
    }
    resetCooperativeMeetingForm();
    await loadCooperativeMeetingsPanel();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  } finally {
    setButtonBusy(submitBtn, false);
  }
}

async function announceCooperativeMeeting(button) {
  if (
    !(await appConfirm(
      "Announce this meeting to all members on the portal and by email (if configured)?",
      { title: "Announce Meeting", variant: "info", confirmLabel: "Announce" }
    ))
  )
    return;
  setButtonBusy(button, true, "Announcing…");
  try {
    const res = await fetch(`/api/books/meetings/${button.dataset.id}/announce`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Announce failed");
    resetCooperativeMeetingForm();
    await loadCooperativeMeetingsPanel();
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

async function cancelCooperativeMeeting(button) {
  if (
    !(await appConfirm(
      "Cancel this meeting and notify members by email (if configured)?",
      { title: "Cancel Meeting", variant: "warning", confirmLabel: "Cancel Meeting" }
    ))
  )
    return;
  setButtonBusy(button, true, "Cancelling…");
  try {
    const res = await fetch(`/api/books/meetings/${button.dataset.id}/cancel`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Cancel failed");
    await loadCooperativeMeetingsPanel();
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

async function deleteCooperativeMeeting(button) {
  if (
    !(await appConfirm("Delete this draft meeting?", {
      title: "Delete Draft",
      variant: "danger",
      confirmLabel: "Delete",
    }))
  )
    return;
  setButtonBusy(button, true, "Deleting…");
  try {
    const res = await fetch(`/api/books/meetings/${button.dataset.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Delete failed");
    await loadCooperativeMeetingsPanel();
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

async function resendCooperativeMeetingEmail(button) {
  setButtonBusy(button, true, "Sending…");
  try {
    const res = await fetch(`/api/books/meetings/${button.dataset.id}/resend-announcement`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Email failed");
    const sent = data.emailResult?.recipientCount ?? 0;
    const failed = data.emailResult?.failedCount ?? 0;
    void appAlert(
      failed
        ? `Announcement email sent to ${sent} member(s). ${failed} failed. Open Email Send Audit for details.`
        : `Announcement email sent to ${sent} member(s).`,
      { title: failed ? "Email Partially Sent" : "Email Sent", variant: failed ? "warning" : "success" }
    );
    await loadEmailSendAudit();
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

function formatEmailAuditWhen(iso) {
  if (!iso) return ":";
  try {
    const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch (_) {
    return iso;
  }
}

function statusLabelForDelivery(status) {
  if (status === "sent") return "Sent";
  if (status === "failed") return "Failed";
  if (status === "skipped") return "Skipped";
  return status || ":";
}

async function openEmailNoticeStandalone({ inApp = false } = {}) {
  const batchId = getEmailNoticeIdFromUrl();
  if (!batchId || currentUser?.role !== "admin") return false;
  document.body.classList.add("email-notice-standalone");
  document.querySelectorAll("#appShell .panel").forEach((panel) => {
    panel.classList.remove("active");
  });
  $("#panel-email-notice")?.classList.add("active");
  const appTitle = $("#appTitle");
  if (appTitle) appTitle.textContent = "Email Notice";
  const hintEl = $("#emailNoticeHint");
  if (hintEl) {
    hintEl.textContent = inApp
      ? "Back to Messages Returns to the Send Audit."
      : "You Can Close This Tab When You Are Done Reading.";
  }
  await loadEmailNoticeStandalone(batchId);
  return true;
}

async function loadEmailNoticeStandalone(batchId) {
  const titleEl = $("#emailNoticeStandaloneTitle");
  const metaEl = $("#emailNoticeStandaloneMeta");
  const statusEl = $("#emailNoticeStandaloneStatus");
  const copyEl = $("#emailNoticeStandaloneCopy");
  const body = $("#emailNoticeStandaloneRecipients");
  if (statusEl) {
    statusEl.textContent = "Loading Notice…";
    statusEl.className = "status";
  }
  if (body) {
    body.innerHTML = `<tr><td colspan="4" class="hint">Loading…</td></tr>`;
  }
  try {
    const res = await fetch(`/api/books/email-audit/batches/${encodeURIComponent(batchId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load notice");
    const batch = data.batch || {};
    const deliveries = data.deliveries || [];
    const subject = batch.subject || batch.triggerLabel || "Email Notice";
    if (titleEl) titleEl.textContent = subject;
    document.title = `${subject}: Email Notice`;
    if (metaEl) {
      const when = formatEmailAuditWhen(batch.sentAt);
      const count = `${deliveries.length} Recipient${deliveries.length === 1 ? "" : "s"}`;
      metaEl.textContent = `${batch.triggerLabel || batch.triggerType || "Email"} · ${when} · ${count}`;
    }
    renderEmailNoticeCopies(copyEl, deliveries);
    if (body) {
      body.innerHTML = deliveries.length
        ? deliveries
            .map((row) => {
              const note = emailDeliveryNoteLabel(row) || ":";
              return `<tr>
                <td>${escapeHtml(row.memberName || ":")}</td>
                <td>${escapeHtml(row.email || ":")}</td>
                <td>${escapeHtml(statusLabelForDelivery(row.status))}</td>
                <td>${escapeHtml(note)}</td>
              </tr>`;
            })
            .join("")
        : `<tr><td colspan="4" class="hint">No Recipient Rows for This Send.</td></tr>`;
    }
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.className = "status";
    }
  } catch (err) {
    if (titleEl) titleEl.textContent = "Email Notice";
    if (metaEl) metaEl.textContent = "";
    if (copyEl) copyEl.innerHTML = "";
    if (body) {
      body.innerHTML = `<tr><td colspan="4" class="status err">${escapeHtml(err.message)}</td></tr>`;
    }
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  }
}

function renderEmailNoticeCopies(container, deliveries) {
  if (!container) return;
  const rows = Array.isArray(deliveries) ? deliveries : [];
  const withCopy = rows.filter((row) => String(row.bodyText || "").trim());
  if (!withCopy.length) {
    container.innerHTML =
      `<p class="subtle">Copy Was Not Stored for This Send. New Notices Keep the Exact Wording Here.</p>`;
    return;
  }
  container.innerHTML = withCopy
    .map((row) => {
      const note = emailDeliveryNoteLabel(row);
      return `<article class="email-notice-copy-card">
        <p class="subtle">${escapeHtml(row.memberName || "Member")} · ${escapeHtml(
          row.email || ":"
        )} · ${escapeHtml(statusLabelForDelivery(row.status))}${
          note ? ` · ${escapeHtml(note)}` : ""
        }</p>
        <pre class="email-notice-body">${escapeHtml(row.bodyText)}</pre>
      </article>`;
    })
    .join("");
}

function emailDeliveryNoteLabel(row) {
  const raw = String(row?.errorMessage || "").trim();
  if (!raw) return "";
  if (raw === "portal_only" || raw.startsWith("portal_only:")) {
    return "Posted to Portal; Email Not Sent";
  }
  if (raw === "not_configured") return "Email Not Configured";
  if (raw === "no_email") return "No Email on File";
  if (raw === "no_portal_login") return "No Portal Login";
  if (row.status === "sent") return "";
  return raw;
}

async function loadEmailSendAudit() {
  const summaryEl = $("#emailSendAuditSummary");
  const statusEl = $("#emailSendAuditStatus");
  const body = $("#emailSendAuditBody");
  const recipientsBody = $("#emailSendAuditRecipientsBody");
  if (!body || currentUser?.role !== "admin") return;
  try {
    if (statusEl) {
      statusEl.textContent = "Loading audit…";
      statusEl.className = "status";
    }
    const res = await fetch("/api/books/email-audit?limit=50");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load email audit");
    const summary = data.summary || {};
    const batches = data.batches || [];
    if (summaryEl) {
      const configured = summary.emailConfigured ? "Configured" : "Not configured";
      const last = summary.lastBatchAt
        ? formatEmailAuditWhen(summary.lastBatchAt)
        : "None yet";
      summaryEl.textContent =
        `Email: ${configured}. Eligible recipients: ${summary.recipientCount ?? 0}. ` +
        `Send batches logged: ${summary.batchCount ?? 0}. Last batch: ${last}.`;
    }
    if (!batches.length) {
      body.innerHTML =
        `<tr><td colspan="6" class="hint">No email sends logged yet. After you announce a meeting, resend email, or publish a report, batches appear here.</td></tr>`;
    } else {
      body.innerHTML = batches
        .map((batch) => {
          const failed = Number(batch.detailFailedCount) || 0;
          const sent = batch.hasRecipientDetails
            ? Number(batch.detailSentCount) || 0
            : Number(batch.recipientCount) || 0;
          const subject = batch.subject || batch.triggerLabel || ":";
          const detailHint = batch.hasRecipientDetails
            ? ""
            : " (count only: sent before detailed audit)";
          return `<tr>
            <td>${escapeHtml(formatEmailAuditWhen(batch.sentAt))}</td>
            <td>${escapeHtml(batch.triggerLabel || batch.triggerType || ":")}</td>
            <td>${escapeHtml(subject)}${detailHint ? `<div class="subtle">${detailHint}</div>` : ""}</td>
            <td>${sent}</td>
            <td>${failed}</td>
            <td><a class="btn btn-ghost" href="${emailNoticeHref(batch.id)}" target="_blank" rel="noopener noreferrer">View Message</a></td>
          </tr>`;
        })
        .join("");
    }
    if (recipientsBody) {
      const recipients = summary.recipients || [];
      recipientsBody.innerHTML = recipients.length
        ? recipients
            .map(
              (r) =>
                `<tr><td>${escapeHtml(r.memberName || ":")}</td><td>${escapeHtml(r.email || ":")}</td></tr>`
            )
            .join("")
        : `<tr><td colspan="2" class="hint">No members currently have an email on file.</td></tr>`;
    }
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.className = "status";
    }
  } catch (err) {
    if (body) {
      body.innerHTML = `<tr><td colspan="6" class="status err">${escapeHtml(err.message)}</td></tr>`;
    }
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  }
}

// Plain left-click on "View Message" opens the notice in place (no new
// tab, no app reboot, no login probe). Ctrl/middle-click still opens the
// standalone URL in a new tab for sharing or printing. Delegated at the
// document level: covers both the Email Notices folder (#messagesEmailAuditBody)
// and the send audit panel (#emailSendAuditBody).
document.addEventListener("click", (e) => {
  const link = e.target.closest("a[href*='emailNotice=']");
  if (!link) return;
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (currentUser?.role !== "admin") return;
  e.preventDefault();
  try {
    window.history.pushState({}, "", link.href);
  } catch (_) {}
  openEmailNoticeStandalone({ inApp: true });
});

$("#emailNoticeBack")?.addEventListener("click", () => {
  document.body.classList.remove("email-notice-standalone");
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete("emailNotice");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  } catch (_) {}
  const appTitle = $("#appTitle");
  if (appTitle) appTitle.textContent = "Cooperative Manager";
  switchTab("messages");
});

/* ---------------- Executive Committee ---------------- */

let excoPositionsCache = [];
let excoRolesCache = [];

function renderExcoTitleSuggestions(roles) {
  const list = $("#excoTitleSuggestions");
  if (!list) return;
  list.innerHTML = roles
    .map((r) => `<option value="${escapeHtml(r.title)}"></option>`)
    .join("");
}

function renderExcoRoles(roles) {
  const host = $("#excoRolesList");
  if (!host) return;
  if (!roles.length) {
    host.innerHTML = `<p class="hint">No Role Titles Yet. Add One Below or Assign a Position With a New Title.</p>`;
    return;
  }
  host.innerHTML = roles
    .map(
      (r) => `<span class="exco-role-chip">${escapeHtml(r.title)}<button type="button" class="exco-role-remove" data-id="${r.id}" aria-label="Remove ${escapeHtml(r.title)}">&times;</button></span>`
    )
    .join("");
}

function applyExcoRoles(roles) {
  excoRolesCache = roles || [];
  renderExcoTitleSuggestions(excoRolesCache);
  renderExcoRoles(excoRolesCache);
}

function excoTenureLabel(position) {
  if (!position.tenureYears) return "Unlimited";
  return `${position.tenureYears} Year${position.tenureYears > 1 ? "s" : ""}`;
}

function excoEndsLabel(position) {
  if (!position.endsOn) return "No End Date";
  return `${position.active ? "Ends" : "Ended"} ${formatDate(position.endsOn)}`;
}

function renderExcoOrganogram(positions) {
  const host = $("#excoOrganogram");
  if (!host) return;
  if (!positions.length) {
    host.innerHTML = `<div class="exco-empty"><p class="hint">No Committee Positions Yet. Assign a Role Below and the Organogram Builds Here.</p></div>`;
    return;
  }
  const card = (p, isTop) => `
    <div class="exco-node${isTop ? " exco-node-top" : ""}${p.active ? "" : " exco-node-ended"}">
      <p class="exco-node-title">${escapeHtml(p.title)}</p>
      <p class="exco-node-name">${escapeHtml(p.memberName || "Unassigned")}</p>
      <p class="exco-node-meta">${escapeHtml(excoEndsLabel(p))}</p>
      ${p.dashboardAccess ? '<span class="exco-access-badge">Dashboard</span>' : ""}
    </div>`;
  const [head, ...rest] = positions;
  host.innerHTML = `
    <div class="exco-tree">
      <div class="exco-tree-top">${card(head, true)}</div>
      ${
        rest.length
          ? `<div class="exco-tree-connector" aria-hidden="true"></div>
             <div class="exco-tree-row">${rest.map((p) => card(p, false)).join("")}</div>`
          : ""
      }
    </div>`;
}

function renderExcoPositionsTable(positions) {
  const body = $("#excoPositionsBody");
  if (!body) return;
  if (currentUser?.role !== "admin") {
    body.innerHTML = "";
    return;
  }
  if (!positions.length) {
    body.innerHTML = `<tr><td colspan="8" class="hint">No Positions Assigned Yet.</td></tr>`;
    return;
  }
  body.innerHTML = positions
    .map(
      (p, i) => `<tr${p.active ? "" : ' class="exco-ended"'}>
      <td class="exco-order-col">
        <button type="button" class="btn btn-ghost exco-move" data-dir="up" data-id="${p.id}" ${i === 0 ? "disabled" : ""} aria-label="Move Up">&#8593;</button>
        <button type="button" class="btn btn-ghost exco-move" data-dir="down" data-id="${p.id}" ${i === positions.length - 1 ? "disabled" : ""} aria-label="Move Down">&#8595;</button>
      </td>
      <td>${escapeHtml(p.title)}</td>
      <td>${escapeHtml(p.memberName)}</td>
      <td>${escapeHtml(formatDate(p.appointedOn))}</td>
      <td>${escapeHtml(excoTenureLabel(p))}</td>
      <td>${escapeHtml(excoEndsLabel(p))}</td>
      <td>${p.dashboardAccess ? "Books View" : "None"}</td>
      <td class="exco-actions">
        <button type="button" class="btn btn-ghost exco-edit" data-id="${p.id}">Edit</button>
        <button type="button" class="btn btn-ghost exco-remove" data-id="${p.id}">Remove</button>
      </td>
    </tr>`
    )
    .join("");
}

function excoFormPicker() {
  const form = $("#excoAssignForm");
  let found = null;
  memberPickerInstances.forEach((picker) => {
    if (form?.contains(picker.root)) found = picker;
  });
  return found;
}

function resetExcoForm() {
  const form = $("#excoAssignForm");
  if (!form) return;
  const picker = excoFormPicker();
  picker?.clearSelection();
  form.reset();
  if (picker) picker.input.value = "";
  $("#excoEditingId").value = "";
  $("#excoAppointedOn").value = new Date().toISOString().slice(0, 10);
  $("#excoSubmitBtn").textContent = "Add to Committee";
  $("#excoCancelEdit")?.classList.add("hidden");
}

function startExcoEdit(position) {
  const form = $("#excoAssignForm");
  if (!form) return;
  $("#excoEditingId").value = String(position.id);
  const picker = excoFormPicker();
  picker?.selectMember({ id: position.memberId, display_name: position.memberName });
  $("#excoTitle").value = position.title;
  form.appointedOn.value = position.appointedOn;
  form.tenureYears.value = position.tenureYears ?? "";
  form.dashboardAccess.checked = Boolean(position.dashboardAccess);
  $("#excoSubmitBtn").textContent = "Update Position";
  $("#excoCancelEdit")?.classList.remove("hidden");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadExcoPanel() {
  const organogram = $("#excoOrganogram");
  const statusEl = $("#excoStatus");
  const manage = $("#excoManageSection");
  if (manage) manage.classList.toggle("hidden", currentUser?.role !== "admin");
  if (!organogram) return;
  try {
    if (statusEl) {
      statusEl.textContent = "Loading Committee…";
      statusEl.className = "status";
    }
    const res = await fetch("/api/exco");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load committee");
    excoPositionsCache = data.positions || [];
    applyExcoRoles(data.roles);
    renderExcoOrganogram(excoPositionsCache);
    renderExcoPositionsTable(excoPositionsCache);
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.className = "status";
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
    organogram.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
  }
}

$("#excoAssignForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const editingId = $("#excoEditingId")?.value || "";
  const statusEl = $("#excoStatus");
  const payload = {
    memberId: Number(form.memberId?.value),
    title: $("#excoTitle")?.value.trim(),
    appointedOn: form.appointedOn?.value,
    tenureYears: form.tenureYears?.value === "" ? null : Number(form.tenureYears.value),
    dashboardAccess: Boolean(form.dashboardAccess?.checked),
  };
  try {
    const res = await fetch(editingId ? `/api/exco/${editingId}` : "/api/exco", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    if (statusEl) {
      statusEl.textContent = editingId ? "Position Updated." : "Position Added.";
      statusEl.className = "status ok";
    }
    resetExcoForm();
    await loadExcoPanel();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  }
});

$("#excoCancelEdit")?.addEventListener("click", resetExcoForm);
$("#refreshExco")?.addEventListener("click", loadExcoPanel);

$("#excoRoleAddForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#excoNewRoleTitle");
  const statusEl = $("#excoStatus");
  try {
    const res = await fetch("/api/exco/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: input?.value }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Add failed");
    applyExcoRoles(data.roles);
    if (input) input.value = "";
    if (statusEl) {
      statusEl.textContent = "Role Title Saved.";
      statusEl.className = "status ok";
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  }
});

$("#excoRolesList")?.addEventListener("click", async (e) => {
  const btn = e.target.closest(".exco-role-remove");
  if (!btn) return;
  const role = excoRolesCache.find((r) => String(r.id) === btn.dataset.id);
  if (!role) return;
  const statusEl = $("#excoStatus");
  if (!window.confirm(`Remove Role Title "${role.title}"? Positions Already Using It Keep Their Title.`)) return;
  try {
    const res = await fetch(`/api/exco/roles/${role.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Remove failed");
    applyExcoRoles(data.roles);
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  }
});

$("#excoPositionsBody")?.addEventListener("click", async (e) => {
  const statusEl = $("#excoStatus");
  const editBtn = e.target.closest(".exco-edit");
  if (editBtn) {
    const position = excoPositionsCache.find((p) => String(p.id) === editBtn.dataset.id);
    if (position) startExcoEdit(position);
    return;
  }
  const removeBtn = e.target.closest(".exco-remove");
  if (removeBtn) {
    const position = excoPositionsCache.find((p) => String(p.id) === removeBtn.dataset.id);
    if (!position) return;
    if (!window.confirm(`Remove ${position.memberName} From ${position.title}?`)) return;
    try {
      const res = await fetch(`/api/exco/${position.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Remove failed");
      await loadExcoPanel();
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err.message;
        statusEl.className = "status err";
      }
    }
    return;
  }
  const moveBtn = e.target.closest(".exco-move");
  if (moveBtn) {
    const index = excoPositionsCache.findIndex((p) => String(p.id) === moveBtn.dataset.id);
    const dir = moveBtn.dataset.dir === "up" ? -1 : 1;
    const swap = index + dir;
    if (index < 0 || swap < 0 || swap >= excoPositionsCache.length) return;
    const ids = excoPositionsCache.map((p) => p.id);
    [ids[index], ids[swap]] = [ids[swap], ids[index]];
    try {
      const res = await fetch("/api/exco/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reorder failed");
      excoPositionsCache = data.positions || excoPositionsCache;
      renderExcoOrganogram(excoPositionsCache);
      renderExcoPositionsTable(excoPositionsCache);
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err.message;
        statusEl.className = "status err";
      }
    }
  }
});

async function loadEmailSendAuditBatch(batchId) {
  const detail = $("#emailSendAuditDetail");
  const meta = $("#emailSendAuditDetailMeta");
  const body = $("#emailSendAuditDetailBody");
  if (!detail || !body) return;
  try {
    detail.classList.remove("hidden");
    if (meta) meta.textContent = "Loading recipients…";
    body.innerHTML = `<tr><td colspan="4" class="hint">Loading…</td></tr>`;
    const res = await fetch(`/api/books/email-audit/batches/${encodeURIComponent(batchId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load recipients");
    const batch = data.batch || {};
    const deliveries = data.deliveries || [];
    renderEmailNoticeCopies($("#emailSendAuditCopy"), deliveries);
    if (meta) {
      meta.textContent = deliveries.length
        ? `${batch.triggerLabel || "Send"}: ${formatEmailAuditWhen(batch.sentAt)} · ${deliveries.length} recipient row(s)`
        : `${batch.triggerLabel || "Send"}: ${formatEmailAuditWhen(batch.sentAt)} · No per-recipient rows (this send was logged before detailed audit). Count only: ${batch.recipientCount ?? 0}.`;
    }
    body.innerHTML = deliveries.length
      ? deliveries
          .map((row) => {
            const note =
              row.status === "failed"
                ? row.errorMessage || "Failed"
                : row.status === "skipped"
                  ? row.errorMessage || "Skipped"
                  : ":";
            return `<tr>
              <td>${escapeHtml(row.memberName || ":")}</td>
              <td>${escapeHtml(row.email || ":")}</td>
              <td>${escapeHtml(statusLabelForDelivery(row.status))}</td>
              <td>${escapeHtml(note)}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="4" class="hint">No per-recipient details for this batch.</td></tr>`;
  } catch (err) {
    if (meta) meta.textContent = err.message;
    body.innerHTML = `<tr><td colspan="4" class="status err">${escapeHtml(err.message)}</td></tr>`;
  }
}

$("#refreshEmailSendAudit")?.addEventListener("click", loadEmailSendAudit);

async function saveMeetingSettings() {
  const statusEl = $("#cooperativeMeetingsStatus");
  const btn = $("#saveMeetingSettings");
  setButtonBusy(btn, true, "Saving…");
  try {
    const res = await fetch("/api/books/meetings/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        autoReminder: $("#meetingsAutoReminder")?.checked || false,
        reminderHours: Number($("#meetingsReminderHours")?.value || 24),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    applyMeetingSettingsToForm(data.settings);
    if (statusEl) {
      statusEl.textContent = "Reminder settings saved.";
      statusEl.className = "status ok";
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  } finally {
    setButtonBusy(btn, false);
  }
}

async function loadMyMeetings() {
  const card = $("#myMeetingsCard");
  const list = $("#myMeetingsList");
  const badge = $("#myMeetingsBadge");
  if (!card || !list) return;
  try {
    const res = await fetch("/api/me/meetings");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const meetings = (data.meetings || []).filter((m) => m.upcoming);
    if (!meetings.length) {
      card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");
    if (badge) {
      badge.textContent = meetings.length === 1 ? "1 upcoming" : `${meetings.length} upcoming`;
      badge.className = "badge ok";
    }
    list.innerHTML = meetings
      .map(
        (meeting) => `
      <li class="my-meeting-item">
        <strong>${escapeHtml(meeting.title)}</strong>
        <div class="subtle">${escapeHtml(meeting.meetingDateLabel)} at ${escapeHtml(meeting.meetingTimeLabel)} (${escapeHtml(meeting.timezoneLabel)})</div>
        ${meeting.location ? `<div>${escapeHtml(meeting.location)}</div>` : ""}
        ${meeting.virtualLink ? `<div><a href="${escapeHtml(meeting.virtualLink)}" target="_blank" rel="noopener noreferrer">Join online</a></div>` : ""}
        ${meeting.agenda ? `<div class="my-meeting-agenda">${escapeHtml(meeting.agenda)}</div>` : ""}
      </li>`
      )
      .join("");
  } catch {
    card.classList.add("hidden");
  }
}

function fillAutomatedMessagePreview(template, values) {
  return String(template || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (!Object.prototype.hasOwnProperty.call(values || {}, key)) return `{{${key}}}`;
    const value = values[key];
    return value == null ? "" : String(value);
  });
}

function updateAutomatedMessagePreview(card) {
  const preview = card.querySelector(".automated-message-preview");
  if (!preview) return;
  let values = {};
  try {
    values = JSON.parse(card.dataset.sampleValues || "{}");
  } catch {
    values = {};
  }
  const subject = card.querySelector("[name='subject']")?.value || "";
  const body = card.querySelector("[name='body']")?.value || "";
  preview.textContent =
    `${fillAutomatedMessagePreview(subject, values)}\n\n${fillAutomatedMessagePreview(body, values)}`.trim();
}

function renderAutomatedMessageCard(tpl) {
  const card = document.createElement("details");
  card.className = "card profile-disclosure automated-message-card";
  card.dataset.messageId = tpl.id;
  card.dataset.sampleValues = JSON.stringify(tpl.sampleValues || {});
  const customized = tpl.customized
    ? `<span class="badge">Customized</span>`
    : "";
  const placeholders = (tpl.placeholders || [])
    .map(
      (item) =>
        `<code title="${escapeHtml(item.meaning)}">{{${escapeHtml(item.token)}}}</code>`
    )
    .join("");
  card.innerHTML = `
    <summary>${escapeHtml(tpl.title)} ${customized}</summary>
    <div class="profile-disclosure-body">
      <p class="subtle">${escapeHtml(tpl.description)}</p>
      <p class="hint">Placeholders</p>
      <div class="automated-message-placeholders">${placeholders}</div>
      <form class="entry-form automated-message-form">
        <label>Subject
          <input type="text" name="subject" maxlength="200" required />
        </label>
        <label>Message
          <textarea name="body" rows="12" maxlength="8000" required></textarea>
        </label>
        <p class="hint">Preview with Sample Values</p>
        <pre class="automated-message-preview"></pre>
        <div class="panel-head-actions">
          <button type="submit" class="btn primary">Save Message</button>
          <button type="button" class="btn automated-message-reset">Restore Default</button>
        </div>
        <p class="status automated-message-status"></p>
      </form>
    </div>
  `;
  const subjectInput = card.querySelector("[name='subject']");
  const bodyInput = card.querySelector("[name='body']");
  if (subjectInput) subjectInput.value = tpl.subject || "";
  if (bodyInput) bodyInput.value = tpl.body || "";
  updateAutomatedMessagePreview(card);
  card.querySelector("[name='subject']")?.addEventListener("input", () => updateAutomatedMessagePreview(card));
  card.querySelector("[name='body']")?.addEventListener("input", () => updateAutomatedMessagePreview(card));
  card.querySelector(".automated-message-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    saveAutomatedMessageCard(card);
  });
  card.querySelector(".automated-message-reset")?.addEventListener("click", () => {
    resetAutomatedMessageCard(card);
  });
  return card;
}

async function loadMemberEmailNotificationsToggle() {
  const toggle = $("#memberEmailNotificationsToggle");
  const status = $("#memberEmailNotificationsStatus");
  if (!toggle || currentUser?.role !== "admin") return;
  toggle.disabled = true;
  try {
    const res = await fetch("/api/cooperative/member-email-notifications");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load setting");
    toggle.checked = data.enabled === true;
    if (status) {
      status.textContent = toggle.checked
        ? "On: members receive automated email and portal notifications."
        : "Off: automated member emails and portal notices are held for later resend.";
      status.className = toggle.checked ? "status ok" : "status";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  } finally {
    toggle.disabled = false;
  }
}

$("#memberEmailNotificationsToggle")?.addEventListener("change", async (e) => {
  const toggle = e.target;
  const status = $("#memberEmailNotificationsStatus");
  toggle.disabled = true;
  try {
    const res = await fetch("/api/cooperative/member-email-notifications", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: toggle.checked }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    toggle.checked = data.enabled === true;
    if (status) {
      status.textContent = toggle.checked
        ? "On: members receive automated email and portal notifications."
        : "Off: automated member emails and portal notices are held for later resend.";
      status.className = toggle.checked ? "status ok" : "status";
    }
  } catch (err) {
    toggle.checked = !toggle.checked;
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  } finally {
    toggle.disabled = false;
  }
});

$("#resendMissedNotificationsBtn")?.addEventListener("click", async (e) => {
  const btn = e.target;
  const status = $("#resendMissedNotificationsStatus");
  btn.disabled = true;
  if (status) {
    status.textContent = "Resending…";
    status.className = "status";
  }
  try {
    const res = await fetch("/api/notifications/resend-missed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resendImport: true,
        resendLoanDues: true,
        includePortal: $("#resendIncludePortal")?.checked === true,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Resend failed");
    const parts = [];
    const da = data.result?.depositAlerts;
    if (da) {
      if (da.error) parts.push(`Import alerts: ${da.error}`);
      else parts.push(`Import alerts: ${da.sent} emailed, ${da.skipped} skipped (no email on file), ${da.failed} failed`);
    }
    for (const ln of data.result?.loanDueNotices || []) {
      parts.push(`Loan dues ${ln.dueDate}: ${ln.sent} emailed, ${ln.skipped} skipped, ${ln.failed} failed`);
    }
    if (status) {
      status.textContent = parts.join(" | ") || "Nothing to resend.";
      status.className = "status ok";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  } finally {
    btn.disabled = false;
  }
});

async function loadAutomatedMessagesPanel() {
  const list = $("#automatedMessagesList");
  const status = $("#automatedMessagesStatus");
  if (!list || currentUser?.role !== "admin") return;
  if (status) {
    status.textContent = "";
    status.className = "status";
  }
  loadMemberEmailNotificationsToggle();
  try {
    const res = await fetch("/api/cooperative/automated-messages");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load automated messages");
    list.innerHTML = "";
    for (const tpl of data.messages || []) {
      list.appendChild(renderAutomatedMessageCard(tpl));
    }
    if (!data.messages?.length) {
      list.innerHTML = `<p class="subtle">No automated messages found.</p>`;
    }
  } catch (err) {
    list.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
  }
}

async function saveAutomatedMessageCard(card) {
  const id = card.dataset.messageId;
  const status = card.querySelector(".automated-message-status");
  try {
    const res = await fetch(`/api/cooperative/automated-messages/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: card.querySelector("[name='subject']")?.value || "",
        body: card.querySelector("[name='body']")?.value || "",
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    if (status) {
      status.textContent = "Saved. The next send uses this wording.";
      status.className = "status ok";
    }
    await loadAutomatedMessagesPanel();
    const next = document.querySelector(`[data-message-id="${id}"]`);
    if (next) next.open = true;
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

async function resetAutomatedMessageCard(card) {
  const id = card.dataset.messageId;
  const status = card.querySelector(".automated-message-status");
  try {
    const res = await fetch(
      `/api/cooperative/automated-messages/${encodeURIComponent(id)}/reset`,
      { method: "POST" }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Restore failed");
    if (status) {
      status.textContent = "Restored the default wording.";
      status.className = "status ok";
    }
    await loadAutomatedMessagesPanel();
    const next = document.querySelector(`[data-message-id="${id}"]`);
    if (next) next.open = true;
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

$("#refreshAutomatedMessages")?.addEventListener("click", loadAutomatedMessagesPanel);

$("#cooperativeMeetingForm")?.addEventListener("submit", saveCooperativeMeetingDraft);
$("#resetCooperativeMeetingForm")?.addEventListener("click", resetCooperativeMeetingForm);
$("#refreshCooperativeMeetings")?.addEventListener("click", loadCooperativeMeetingsPanel);
$("#saveMeetingSettings")?.addEventListener("click", saveMeetingSettings);

$("#previewMonthlyStatusReport")?.addEventListener("click", async (e) => {
  const button = e.currentTarget;
  setButtonBusy(button, true, "Opening…");
  try {
    const res = await fetch("/api/books/monthly-status-report/download?inline=1");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Failed to open report preview");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
    window.open(url, "_blank", "noopener");
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
});
$("#downloadMonthlyStatusReport")?.addEventListener("click", (e) => {
  downloadMonthlyStatusReportFile(e.currentTarget);
});
$("#generateMonthlyStatusReport")?.addEventListener("click", (e) => {
  generateMonthlyStatusReportNow(e.currentTarget);
});
$("#testSendMonthlyStatusReport")?.addEventListener("click", (e) => {
  testSendMonthlyStatusReportNow(e.currentTarget);
});
$("#publishMonthlyStatusReport")?.addEventListener("click", (e) => {
  publishMonthlyStatusReportNow(e.currentTarget);
});
$("#unpublishMonthlyStatusReport")?.addEventListener("click", (e) => {
  unpublishMonthlyStatusReportNow(e.currentTarget);
});
$("#toggleMonthEndAutoPublish")?.addEventListener("click", (e) => {
  toggleMonthEndAutoPublish(e.currentTarget);
});
$("#saveExpenseReportLabels")?.addEventListener("click", saveExpenseReportLabels);
$("#addExpenseReportLabelBtn")?.addEventListener("click", addExpenseReportLabelFromPanel);
$("#bulkExpenseLabelApply")?.addEventListener("click", applyBulkExpenseLabel);
$("#newExpenseReportLabelInput")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    addExpenseReportLabelFromPanel();
  }
});
$("#saveMonthlyStatusSettings")?.addEventListener("click", saveMonthlyStatusReportSettings);

$("#spreadsheetForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#spreadsheetStatus");
  status.textContent = "Importing…";
  status.className = "status";
  const fd = new FormData(e.target);
  if (e.target.replace.checked) fd.set("replace", "true");
  try {
    const res = await fetch("/api/import/spreadsheet", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    status.textContent = `✓ Imported ${data.memberCount} members, ${data.transactionCount} transactions.`;
    status.className = "status ok";
    loadMembers();
    loadBooks();
  } catch (err) {
    status.textContent = err.message;
    status.className = "status err";
  }
});

$("#wpformsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#wpformsStatus");
  status.textContent = "Importing profiles…";
  status.className = "status";
  const fd = new FormData(e.target);
  try {
    const res = await fetch("/api/import/wpforms-profiles", {
      method: "POST",
      body: fd,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    status.textContent = `✓ Linked ${data.matchedCount} profiles (${data.unmatchedApplications?.length || 0} unmatched applications, ${data.membersWithoutApplication?.length || 0} accounts without applications).`;
    status.className = "status ok";
    loadMembers();
    loadBooks();
  } catch (err) {
    status.textContent = err.message;
    status.className = "status err";
  }
});

$("#scheduleForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#scheduleStatus");
  const loanId = e.target.loanId.value;
  const fd = new FormData();
  fd.append("file", e.target.file.files[0]);
  try {
    const res = await fetch(`/api/loans/${loanId}/import-schedule`, {
      method: "POST",
      body: fd,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    status.textContent = `✓ Imported ${data.installmentsImported} installments.`;
    status.className = "status ok";
    loadLoans();
  } catch (err) {
    status.textContent = err.message;
    status.className = "status err";
  }
});

let bankAppendPreviewData = null;
const BANK_APPEND_LEDGER_TYPES = [
  { value: "deposit", label: "Member Deposit", memberRequired: true },
  { value: "withdrawal", label: "Member Withdrawal", memberRequired: true },
  { value: "loan_repayment", label: "Loan Repayment", memberRequired: true },
  { value: "loan_disbursement", label: "Loan Disbursement", memberRequired: true },
  { value: "distribution", label: "Distribution", memberRequired: true },
  { value: "expense", label: "Expenses", memberRequired: false },
  { value: "cd_purchase", label: "Purchase of Certificate of Deposit", memberRequired: false },
  { value: "cd_liquidation", label: "Liquidation of Certificate of Deposit", memberRequired: false },
  { value: "investment", label: "Investment", memberRequired: false },
];

const BANK_APPEND_SHARE_TYPES = [
  { value: "share_capital", label: "Share Capital", memberRequired: true },
  { value: "share_capital_redemption", label: "Share Capital Redemption", memberRequired: true },
];

function bankAppendLedgerTypes() {
  return shareCapitalUiEnabled()
    ? [...BANK_APPEND_LEDGER_TYPES, ...BANK_APPEND_SHARE_TYPES]
    : BANK_APPEND_LEDGER_TYPES;
}
let bankAccountsCache = [];
let importMemberNamesCache = [];
let statementFormatLabels = {
  auto: "Auto-detect",
  csv_date_description_amount: "Date, Description, Amount",
  csv_date_description_credit_debit: "Date, Description, Credit, Debit",
  csv_summary_then_transactions: "Summary Block Then Transactions",
  template_explicit: "PFM Import Template",
  ofx: "OFX/QFX",
  custom_map: "Custom Column Mapping",
};

function statementFormatLabel(code) {
  return statementFormatLabels[code] || code || "Auto-detect";
}

function toggleColumnMappingPanel(formatValue) {
  const panel = $("#bankColumnMappingPanel");
  const fmt = formatValue ?? $("#bankAccountFormat")?.value;
  if (panel) panel.classList.toggle("hidden", fmt !== "custom_map");
}

function readColumnMappingFromForm() {
  return {
    date: $("#mapColDate")?.value?.trim() || "Date",
    description: $("#mapColDescription")?.value?.trim() || "Description",
    amount: $("#mapColAmount")?.value?.trim() || "Amount",
    credit: $("#mapColCredit")?.value?.trim() || "",
    debit: $("#mapColDebit")?.value?.trim() || "",
    type: $("#mapColType")?.value?.trim() || "",
    member: $("#mapColMember")?.value?.trim() || "",
    reference: $("#mapColReference")?.value?.trim() || "",
  };
}

function fillColumnMappingForm(mapping) {
  const m = mapping || {};
  const set = (id, val) => {
    const el = $(id);
    if (el) el.value = val || "";
  };
  set("#mapColDate", m.date || "Date");
  set("#mapColDescription", m.description || "Description");
  set("#mapColAmount", m.amount || "Amount");
  set("#mapColCredit", m.credit);
  set("#mapColDebit", m.debit);
  set("#mapColType", m.type);
  set("#mapColMember", m.member);
  set("#mapColReference", m.reference);
}

function fillImportRulesForm(rules) {
  if (!rules) return;
  const contrib = $("#importRuleContributions");
  const loans = $("#importRuleLoans");
  if (contrib) contrib.value = (rules.contributionKeywords || []).join(", ");
  if (loans) loans.value = (rules.loanKeywords || []).join(", ");
}

function parseImportRulesFromForm() {
  const splitCsv = (raw) =>
    String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    contributionKeywords: splitCsv($("#importRuleContributions")?.value),
    loanKeywords: splitCsv($("#importRuleLoans")?.value),
  };
}

function paymentAliasRowHtml(alias = {}) {
  const memberName = alias.memberName || "";
  const bankPaymentNames = alias.bankPaymentNames || "";
  const defaultLedgerType = alias.defaultLedgerType || "";
  const memberOptions = importMemberNamesCache
    .map(
      (name) =>
        `<option value="${escapeHtml(name)}"${name === memberName ? " selected" : ""}>${escapeHtml(name)}</option>`
    )
    .join("");
  const typeOptions = [
    `<option value="">Auto-detect</option>`,
    ...bankAppendLedgerTypes().map(
      (t) =>
        `<option value="${t.value}"${t.value === defaultLedgerType ? " selected" : ""}>${escapeHtml(t.label)}</option>`
    ),
  ].join("");
  return `<tr>
    <td>
      <select class="payment-alias-member">
        <option value="">Select member</option>
        ${memberOptions}
      </select>
    </td>
    <td>
      <input type="text" class="payment-alias-bank-name" value="${escapeHtml(bankPaymentNames)}" placeholder="e.g. SAHEED SALAMI" />
    </td>
    <td>
      <select class="payment-alias-default-type">${typeOptions}</select>
    </td>
    <td><button type="button" class="btn remove-payment-alias-row">Remove</button></td>
  </tr>`;
}

function renderPaymentAliasesTable(aliases) {
  const body = $("#paymentAliasesTableBody");
  if (!body) return;
  const rows = aliases?.length ? aliases : [{ memberName: "", bankPaymentNames: "", defaultLedgerType: "" }];
  body.innerHTML = rows.map((alias) => paymentAliasRowHtml(alias)).join("");
}

function parsePaymentAliasesFromForm() {
  const body = $("#paymentAliasesTableBody");
  if (!body) return [];
  return [...body.querySelectorAll("tr")]
    .map((row) => ({
      memberName: row.querySelector(".payment-alias-member")?.value?.trim() || "",
      bankPaymentNames: row.querySelector(".payment-alias-bank-name")?.value?.trim() || "",
      defaultLedgerType: row.querySelector(".payment-alias-default-type")?.value?.trim() || "",
    }))
    .filter((entry) => entry.memberName && entry.bankPaymentNames);
}

function accountIsActive(account) {
  const today = new Date().toISOString().slice(0, 10);
  if (account.activeTo && account.activeTo < today) return false;
  if (account.activeFrom && account.activeFrom > today) return false;
  return true;
}

function accountOptionLabel(account) {
  const inst = account.institutionName ? ` (${account.institutionName})` : "";
  const status = accountIsActive(account) ? "" : ": Inactive";
  return `${account.accountLabel}${inst}${status}`;
}

function fillBankAccountEditForm(account) {
  const inst = $("#bankAccountInstitution");
  const label = $("#bankAccountLabel");
  const currency = $("#bankAccountCurrency");
  const activeFrom = $("#bankAccountActiveFrom");
  const activeTo = $("#bankAccountActiveTo");
  const primary = $("#bankAccountPrimary");
  const format = $("#bankAccountFormat");
  if (!account) return;
  if (inst) {
    inst.value = account.institutionName || "";
    inst.dataset.accountId = String(account.id);
  }
  if (label) label.value = account.accountLabel || "";
  const codeEl = $("#bankAccountCode");
  if (codeEl) codeEl.value = account.accountCode || "";
  const numEl = $("#bankAccountNumber");
  if (numEl) numEl.value = account.accountNumber || "";
  if (currency) currency.value = account.currency || countryProfile.currency || "USD";
  if (format) format.value = account.statementFormat || "auto";
  fillColumnMappingForm(account.columnMapping);
  toggleColumnMappingPanel(account.statementFormat || "auto");
  if (activeFrom) activeFrom.value = account.activeFrom || "";
  if (activeTo) activeTo.value = account.activeTo || "";
  if (primary) primary.checked = !!account.isPrimary;
}

function renderBankAccountsTable(accounts) {
  const body = $("#bankAccountsTableBody");
  if (!body) return;
  if (!accounts.length) {
    body.innerHTML = `<tr><td colspan="7">No bank accounts yet. Use Add Bank Account below.</td></tr>`;
    return;
  }
  body.innerHTML = accounts
    .map((a) => {
      const active = accountIsActive(a);
      return `<tr>
        <td>${escapeHtml(a.accountLabel)}</td>
        <td>${escapeHtml(a.accountNumber || "")}</td>
        <td>${escapeHtml(a.institutionName || ":")}</td>
        <td>${escapeHtml(a.currency || "")}</td>
        <td>${escapeHtml(statementFormatLabel(a.statementFormat))}</td>
        <td>${a.isPrimary ? "Yes" : ""}</td>
        <td>${active ? "Active" : "Inactive"}</td>
      </tr>`;
    })
    .join("");
}

function populateBankAccountSelects(accounts) {
  const appendSelect = $("#bankAppendAccountSelect");
  const editSelect = $("#bankAccountEditSelect");
  const activeAccounts = accounts.filter(accountIsActive);
  const appendOptions = (activeAccounts.length ? activeAccounts : accounts)
    .map((a) => `<option value="${a.id}">${escapeHtml(accountOptionLabel(a))}</option>`)
    .join("");
  if (appendSelect) {
    appendSelect.innerHTML = appendOptions || `<option value="">No accounts</option>`;
    const primary = activeAccounts.find((a) => a.isPrimary) || activeAccounts[0] || accounts[0];
    if (primary) appendSelect.value = String(primary.id);
  }
  if (editSelect) {
    editSelect.innerHTML = accounts
      .map((a) => `<option value="${a.id}">${escapeHtml(accountOptionLabel(a))}</option>`)
      .join("");
    const selectedId = $("#bankAccountInstitution")?.dataset?.accountId;
    const selected =
      accounts.find((a) => String(a.id) === String(selectedId)) ||
      accounts.find((a) => a.isPrimary) ||
      accounts[0];
    if (selected) {
      editSelect.value = String(selected.id);
      fillBankAccountEditForm(selected);
    }
  }
}

async function loadBankAccountsData() {
  const res = await fetch("/api/bank-accounts");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not load bank accounts");
  bankAccountsCache = data.accounts || [];
  populateBankAccountSelects(bankAccountsCache);
  renderBankAccountsTable(bankAccountsCache);
  return bankAccountsCache;
}

async function loadBankImportPanel() {
  try {
    await Promise.all([loadBankAppendAccounts(), loadBankImportSettings()]);
  } catch (err) {
    const select = $("#bankAppendAccountSelect");
    if (select && [...select.options].every((opt) => !opt.value)) {
      select.innerHTML = `<option value="">Could not load accounts</option>`;
    }
  }
}

async function loadBankAppendAccounts() {
  try {
    await loadBankAccountsData();
  } catch (err) {
    const select = $("#bankAppendAccountSelect");
    if (select) select.innerHTML = `<option value="">Could not load accounts</option>`;
  }
}

async function loadBankImportSettings() {
  try {
    const [settingsRes, membersRes] = await Promise.all([
      fetch("/api/cooperative/import-settings"),
      fetch("/api/members"),
    ]);
    const data = await settingsRes.json();
    if (!settingsRes.ok) return;
    const membersData = membersRes.ok ? await membersRes.json() : { members: [] };
    importMemberNamesCache = (membersData.members || []).map((m) => m.name).filter(Boolean).sort();
    const df = $("#cooperativeDateFormat");
    if (df && data.dateFormat) df.value = data.dateFormat;
    if (data.countryProfile) applyCountryProfile(data.countryProfile);
    if (data.statementFormats) {
      statementFormatLabels = Object.fromEntries(
        Object.entries(data.statementFormats).map(([k, v]) => [k, v.label || k])
      );
    }
    fillImportRulesForm(data.importRules);
    renderPaymentAliasesTable(data.paymentAliases);
    if (!bankAccountsCache.length) await loadBankAccountsData();
  } catch (_) {}
}

function computeAppendBalanceCheckClient({
  ledgerBefore,
  statementBeginning,
  statementEnding,
  projectedLedger,
  readyCount,
  skippedCount,
  skippedDelta,
}) {
  const openingAnchor =
    statementBeginning != null && skippedDelta != null
      ? Math.round((statementBeginning + skippedDelta) * 100) / 100
      : statementBeginning;
  const openingAligned =
    openingAnchor == null ||
    ledgerBefore == null ||
    Math.abs(ledgerBefore - openingAnchor) <= 0.02;
  const periodOpenGap =
    openingAnchor != null && ledgerBefore != null
      ? Math.round((ledgerBefore - openingAnchor) * 100) / 100
      : null;
  const ledgerShort =
    openingAnchor != null &&
    ledgerBefore != null &&
    ledgerBefore < openingAnchor - 0.02;
  const periodCloseMismatch =
    statementEnding != null &&
    projectedLedger != null &&
    Math.abs(projectedLedger - statementEnding) > 0.02;
  const hasNewRows = readyCount > 0;
  return {
    statementBeginning,
    statementEnding,
    ledgerBefore,
    projectedLedger,
    openingAnchor,
    periodOpenGap,
    openingAligned,
    ledgerShort,
    periodCloseMismatch,
    openingBlock: ledgerShort,
    mismatch: hasNewRows && periodCloseMismatch,
    idempotentReplay: !hasNewRows && skippedCount > 0,
    ledgerMatchesStatementEnding:
      statementEnding != null &&
      ledgerBefore != null &&
      Math.abs(ledgerBefore - statementEnding) <= 0.02,
  };
}

function updateApplyBankAppendButton() {
  const btn = $("#applyBankAppend");
  if (!btn) return;
  const summary = bankAppendPreviewData?.summary || {};
  const bc = summary.balanceCheck || {};
  const ready = summary.ready || 0;
  const blockedOpening = bc.openingBlock || bc.ledgerShort;
  const blockedEnding = bc.mismatch;
  const blocked = blockedOpening || blockedEnding || (summary.needsReview || 0) > 0;
  if (ready > 0 && !blocked) {
    btn.textContent = `Add New Transactions (${ready})`;
    btn.title = `Add ${ready} new transaction(s)`;
    btn.disabled = false;
  } else {
    btn.textContent = "Add New Transactions";
    btn.disabled = blocked || ready === 0;
    if (blockedOpening) {
      btn.title =
        "Blocked: ledger balance is below the expected balance for this statement. Run Full Ledger Refresh first.";
    } else if (blockedEnding) {
      btn.title = "Blocked: projected ledger does not match statement ending.";
    } else if ((summary.needsReview || 0) > 0) {
      btn.title =
        "Set Type and Member on Review rows, or click Approve as Is when the suggestion is already correct.";
    } else if (bc.idempotentReplay) {
      btn.title = "All statement rows are already in the ledger. Upload again anytime; only New rows apply.";
    } else {
      btn.title = "Preview the file first. PFM will preview automatically when you click if needed.";
    }
  }
}

function bankAppendMemberRequired(ledgerType) {
  return bankAppendLedgerTypes().find((t) => t.value === ledgerType)?.memberRequired ?? false;
}

function validateBankAppendRowClient(row) {
  const issues = [];
  if (!row.ledgerType) issues.push("Type is required.");
  if (bankAppendMemberRequired(row.ledgerType) && !row.member) {
    issues.push("Member is required for this transaction type.");
  }
  return issues;
}

function bankAppendRowCanApproveAsIs(row) {
  if (!row || row.bucket !== "needsReview") return false;
  return validateBankAppendRowClient(row).length === 0;
}

function approveBankAppendRowAsIs(row) {
  if (!row || !bankAppendRowCanApproveAsIs(row)) return false;
  row.userOverride = true;
  row.approvedAsIs = true;
  row.auditKind = null;
  row.issues = [];
  row.bucket = "ready";
  return true;
}

function rebucketBankAppendPreviewClient() {
  if (!bankAppendPreviewData?.rows) return;
  let ready = 0;
  let needsReview = 0;
  let skipped = 0;
  for (const row of bankAppendPreviewData.rows) {
    if (row.bucket === "skipped") {
      row.issues = [];
      skipped += 1;
      continue;
    }
    const hardIssues = validateBankAppendRowClient(row);
    if (row.userOverride || row.approvedAsIs) {
      row.issues = hardIssues;
      row.bucket = hardIssues.length ? "needsReview" : "ready";
      if (row.bucket === "ready") row.auditKind = null;
    } else if (row.auditKind) {
      // Keep soft audit Review until Approve as Is or an explicit Type/Member change.
      row.bucket = "needsReview";
      if (hardIssues.length) {
        row.issues = hardIssues;
      } else if (!row.issues?.length) {
        row.issues = ["Confirm Type and Member, or click Approve as Is."];
      }
    } else {
      row.issues = hardIssues;
      row.bucket = hardIssues.length ? "needsReview" : "ready";
    }
    if (row.bucket === "ready") ready += 1;
    else needsReview += 1;
  }
  const summary = bankAppendPreviewData.summary || {};
  const readyDelta = bankAppendPreviewData.rows
    .filter((r) => r.bucket === "ready")
    .reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const ledgerBefore = summary.balanceCheck?.ledgerBefore ?? null;
  const projectedLedger =
    ledgerBefore != null ? Math.round((ledgerBefore + readyDelta) * 100) / 100 : null;
  const skippedDelta = bankAppendPreviewData.rows
    .filter((r) => r.bucket === "skipped")
    .reduce((sum, r) => sum + Number(r.amount || 0), 0);
  bankAppendPreviewData.summary = {
    ...summary,
    ready,
    needsReview,
    skipped,
    balanceCheck: computeAppendBalanceCheckClient({
      ledgerBefore,
      statementBeginning: summary.balanceCheck?.statementBeginning ?? null,
      statementEnding: summary.balanceCheck?.statementEnding ?? null,
      projectedLedger,
      readyCount: ready,
      skippedCount: skipped,
      skippedDelta,
    }),
  };
  updateApplyBankAppendButton();
}

function bankAppendTypeSelectHtml(row) {
  const options = bankAppendLedgerTypes().map(
    (t) =>
      `<option value="${escapeHtml(t.value)}"${t.value === row.ledgerType ? " selected" : ""}>${escapeHtml(t.label)}</option>`
  ).join("");
  return `<select class="bank-append-type" aria-label="Transaction type">${options}</select>`;
}

function bankAppendMemberSelectHtml(row) {
  const memberRequired = bankAppendMemberRequired(row.ledgerType);
  const memberOptions = importMemberNamesCache
    .map(
      (name) =>
        `<option value="${escapeHtml(name)}"${name === row.member ? " selected" : ""}>${escapeHtml(name)}</option>`
    )
    .join("");
  const placeholder = memberRequired ? "Select member" : "None";
  return `<select class="bank-append-member" aria-label="Member"${memberRequired ? " required" : ""}>
    <option value="">${placeholder}</option>
    ${memberOptions}
  </select>`;
}

function collectBankAppendRowOverrides() {
  const overrides = {};
  for (const row of bankAppendPreviewData?.rows || []) {
    if (row.bucket === "skipped") continue;
    overrides[row.index] = {
      ledgerType: row.ledgerType,
      member: row.member || "",
    };
  }
  return overrides;
}

function resetBankAppendPreview() {
  bankAppendPreviewData = null;
  renderBankAppendPreview(null);
  updateApplyBankAppendButton();
}

function clearChosenFileInput(inputId, nameId) {
  const input = $(`#${inputId}`);
  if (input) input.value = "";
  const nameEl = $(`#${nameId}`);
  if (nameEl) nameEl.textContent = "";
}

function resetBankAppendImportSession() {
  const applyBtn = $("#applyBankAppend");
  if (applyBtn) delete applyBtn.dataset.busyLabel;
  resetBankAppendPreview();
  clearChosenFileInput("bankAppendFile", "bankAppendFileName");
  const status = $("#bankAppendStatus");
  if (status) {
    status.textContent = "";
    status.className = "status";
  }
  const summary = $("#bankAppendSummary");
  if (summary) summary.textContent = "";
}

function resetBankImportRefreshSession() {
  clearChosenFileInput("bankImportFile", "bankImportFileName");
  clearBankImportPreview();
  clearBankImportConflicts();
  const status = $("#bankImportStatus");
  if (status) {
    status.textContent = "";
    status.className = "status";
  }
  const summary = $("#bankImportSummary");
  if (summary) summary.textContent = "";
}

function resetImportTabSession() {
  resetBankAppendImportSession();
  resetBankImportRefreshSession();
}

function renderBankAppendPreview(preview) {
  const panel = $("#bankAppendPreview");
  if (!panel) return;
  bankAppendPreviewData = preview;
  const rows = preview?.rows || [];
  if (!rows.length) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    updateApplyBankAppendButton();
    return;
  }
  panel.classList.remove("hidden");
  const summary = preview.summary || {};
  const formatNote = summary.resolvedFormat
    ? `<p class="subtle">Detected format: ${escapeHtml(statementFormatLabel(summary.resolvedFormat))}</p>`
    : "";
  const bc = summary.balanceCheck;
  let balanceNote = "";
  if (bc?.statementEnding != null || bc?.statementBeginning != null) {
    const parts = [];
    if (bc.statementBeginning != null) {
      parts.push(`Statement beginning ${fmt.format(bc.statementBeginning)}`);
    }
    if (
      bc.openingAnchor != null &&
      bc.statementBeginning != null &&
      Math.abs(bc.openingAnchor - bc.statementBeginning) > 0.02
    ) {
      parts.push(`Expected ledger position ${fmt.format(bc.openingAnchor)}`);
    }
    if (bc.ledgerBefore != null) {
      parts.push(`Ledger before import ${fmt.format(bc.ledgerBefore)}`);
    }
    if (bc.statementEnding != null) {
      parts.push(`Statement ending ${fmt.format(bc.statementEnding)}`);
    }
    if (bc.projectedLedger != null) {
      parts.push(`Projected after import ${fmt.format(bc.projectedLedger)}`);
    }
    let suffix = "";
    let tone = "subtle";
    if (bc.openingBlock || bc.ledgerShort) {
      tone = "status err";
      suffix = ` · Blocked: ledger ${fmt.format(bc.ledgerBefore)} is below the expected balance ${fmt.format(bc.openingAnchor != null ? bc.openingAnchor : bc.statementBeginning)} for this statement. Run Full Ledger Refresh with your master ledger file first.`;
    } else if (bc.mismatch) {
      tone = "status err";
      suffix =
        " · Blocked: new rows do not tie to statement ending. Fix Type/Member on preview rows or run Full Ledger Refresh if the base ledger is wrong.";
    } else if (bc.idempotentReplay && bc.ledgerMatchesStatementEnding) {
      tone = "status ok";
      suffix =
        " · All statement rows are already in the ledger. Re-upload the same cumulative statement anytime; only New rows will be added.";
    } else if (!bc.openingAligned && bc.periodOpenGap != null && bc.periodOpenGap > 0) {
      tone = "status ok";
      suffix = ` · Ledger already includes activity through ${fmt.format(bc.ledgerBefore)} (ahead of the statement rows). Duplicate rows will be Skipped; only New rows apply.`;
    } else if (bc.periodCloseMismatch === false && bc.statementEnding != null && bc.projectedLedger != null) {
      suffix = " · Statement ending matches projected ledger";
    } else if (bc.idempotentReplay) {
      tone = "status ok";
      suffix = " · No new rows to add.";
    }
    balanceNote = `<p class="${tone}">${parts.join(" · ")}${suffix}</p>`;
  }
  const approvableCount = rows.filter((row) => bankAppendRowCanApproveAsIs(row)).length;
  const approveAllBar =
    approvableCount > 0
      ? `<p class="bank-append-approve-bar">
          <button type="button" class="btn small" id="bankAppendApproveAllSuggested">Approve Suggested Rows (${approvableCount})</button>
          <span class="subtle">Use when Type and Member already look correct.</span>
        </p>`
      : "";
  panel.innerHTML = `
    <strong>Preview</strong>
    <p class="subtle">Change <strong>Type</strong> or <strong>Member</strong> when a suggestion is wrong. If a <strong>Review</strong> row already looks correct, click <strong>Approve as Is</strong> (or <strong>Approve Suggested Rows</strong>). Rows already in the ledger (Skipped) cannot be changed here. Upload a cumulative statement from period start through today anytime: duplicates are Skipped for every Cooperative.</p>
    <p id="bankAppendPreviewCounts">${summary.ready || 0} ready to add · ${summary.skipped || 0} already in ledger · ${summary.needsReview || 0} need review</p>
    ${formatNote}
    ${balanceNote}
    ${approveAllBar}
    <div class="table-wrap">
      <table class="data-table compact bank-append-preview-table">
        <thead>
          <tr><th>Status</th><th>Date</th><th>Description</th><th>Amount</th><th>Type</th><th>Member</th><th>Notes</th></tr>
        </thead>
        <tbody>
          ${rows
            .map((row) => {
              const status =
                row.bucket === "ready"
                  ? "New"
                  : row.bucket === "skipped"
                    ? "Skipped"
                    : "Review";
              const issues = (row.issues || []).join("; ");
              const editable = row.bucket !== "skipped";
              const typeCell = editable
                ? bankAppendTypeSelectHtml(row)
                : escapeHtml(row.typeLabel || "");
              const memberCell = editable
                ? bankAppendMemberSelectHtml(row)
                : escapeHtml(row.member || "");
              const approveBtn = bankAppendRowCanApproveAsIs(row)
                ? `<button type="button" class="btn small bank-append-approve-as-is">Approve as Is</button>`
                : "";
              const notesHtml = [issues ? escapeHtml(issues) : "", approveBtn]
                .filter(Boolean)
                .join("<br>");
              return `<tr data-row-index="${row.index}">
                <td>${escapeHtml(status)}</td>
                <td>${escapeHtml(row.date || "")}</td>
                <td>${escapeHtml(String(row.description || "").slice(0, 80))}</td>
                <td>${escapeHtml(fmt.format(row.amount))}</td>
                <td>${typeCell}</td>
                <td>${memberCell}</td>
                <td class="muted bank-append-notes-cell">${notesHtml || ":"}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
  updateApplyBankAppendButton();
}

function refreshBankAppendPreviewAfterApproval() {
  rebucketBankAppendPreviewClient();
  renderBankAppendPreview(bankAppendPreviewData);
  const s = bankAppendPreviewData?.summary || {};
  const status = $("#bankAppendStatus");
  if (status) {
    status.textContent = `Preview ready: ${s.ready || 0} new, ${s.skipped || 0} skipped, ${s.needsReview || 0} need review.`;
    status.className = s.needsReview ? "status warn" : "status ok";
  }
  updateApplyBankAppendButton();
}

async function downloadImportTemplate(kind, button) {
  setButtonBusy(button, true, "Preparing…");
  try {
    const ext = kind === "xlsx" ? "xlsx" : "csv";
    const res = await fetch(`/api/bank-import/template.${ext}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `pfm-transaction-import-template.${ext}`;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

async function previewBankAppendImport() {
  const form = $("#bankAppendForm");
  const status = $("#bankAppendStatus");
  const summary = $("#bankAppendSummary");
  const file = form?.statement?.files?.[0];
  if (!form || !file) {
    if (status) {
      status.textContent = "Choose a statement or template file first.";
      status.className = "status err";
    }
    return;
  }
  const btn = $("#previewBankAppend");
  setButtonBusy(btn, true, "Previewing…");
  if (status) {
    status.textContent = "Analyzing file…";
    status.className = "status";
  }
  if (summary) summary.textContent = "";
  try {
    await loadBankImportSettings();
    const fd = new FormData(form);
    const res = await fetch("/api/bank-import/append/preview", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Preview failed");
    renderBankAppendPreview(data.preview);
    const s = data.preview?.summary || {};
    if (status) {
      status.textContent = `Preview ready: ${s.ready || 0} new, ${s.skipped || 0} skipped, ${s.needsReview || 0} need review.`;
      status.className = s.needsReview ? "status warn" : "status ok";
    }
  } catch (err) {
    renderBankAppendPreview(null);
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  } finally {
    setButtonBusy(btn, false);
  }
}

async function handleApplyBankAppendClick() {
  const form = $("#bankAppendForm");
  const status = $("#bankAppendStatus");
  const file = form?.statement?.files?.[0];
  if (!form || !file) {
    if (status) {
      status.textContent = "Choose a statement or template file first.";
      status.className = "status err";
    }
    return;
  }
  if (!bankAppendPreviewData) {
    if (status) {
      status.textContent = "Running preview first…";
      status.className = "status";
    }
    await previewBankAppendImport();
  }
  const summary = bankAppendPreviewData?.summary || {};
  const bc = summary.balanceCheck || {};
  if (bc.openingBlock || bc.ledgerShort) {
    if (status) {
      status.textContent = `Blocked: ledger ${fmt.format(bc.ledgerBefore)} is below the expected balance ${fmt.format(bc.openingAnchor != null ? bc.openingAnchor : bc.statementBeginning)} for this statement. Run Full Ledger Refresh with your master ledger file first.`;
      status.className = "status err";
    }
    return;
  }
  if (bc.mismatch) {
    if (status) {
      status.textContent = `Blocked: projected ledger ${fmt.format(bc.projectedLedger)} does not match statement ending ${fmt.format(bc.statementEnding)}. Fix Type/Member in preview or run Full Ledger Refresh if the base is wrong.`;
      status.className = "status err";
    }
    return;
  }
  const ready = summary.ready || 0;
  const skipped = summary.skipped || 0;
  const needsReview = summary.needsReview || 0;
  if (ready <= 0) {
    if (status) {
      if (needsReview > 0) {
        status.textContent = `${needsReview} row(s) need review. Fix Type/Member, or click Approve as Is when the suggestion is already correct.`;
        status.className = "status warn";
      } else if (skipped > 0) {
        status.textContent = `No new transactions to add. ${skipped} row(s) already in the ledger.`;
        status.className = "status ok";
      } else {
        status.textContent = "No transactions found in this file.";
        status.className = "status warn";
      }
    }
    return;
  }
  await applyBankAppendImport(form);
}

async function applyBankAppendImport(form) {
  const status = $("#bankAppendStatus");
  const summary = $("#bankAppendSummary");
  const file = form?.statement?.files?.[0];
  if (!file) {
    if (status) {
      status.textContent = "Choose a statement or template file first.";
      status.className = "status err";
    }
    return;
  }
  const applyBtn = $("#applyBankAppend");
  setButtonBusy(applyBtn, true, "Importing…");
  if (status) {
    status.textContent = "Adding new transactions…";
    status.className = "status";
  }
  try {
    const fd = new FormData(form);
    const overrides = collectBankAppendRowOverrides();
    if (Object.keys(overrides).length) {
      fd.append("rowOverrides", JSON.stringify(overrides));
    }
    const res = await fetch("/api/bank-import/append/apply", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) {
      if (data.preview) renderBankAppendPreview(data.preview);
      throw new Error(data.error || "Import failed");
    }
    const result = data.result || {};
    bankAppendPreviewData = null;
    renderBankAppendPreview(null);
    clearChosenFileInput("bankAppendFile", "bankAppendFileName");
    updateApplyBankAppendButton();
    if (status) {
      status.textContent = `✓ ${result.message || "Import complete."}`;
      status.className = "status ok";
    }
    if (summary && result.ledgerEndingBalance != null) {
      summary.textContent = `Ledger checking balance after import: ${fmt.format(result.ledgerEndingBalance)}`;
    }
    loadBooks();
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  } finally {
    if (applyBtn) delete applyBtn.dataset.busyLabel;
    setButtonBusy(applyBtn, false);
    updateApplyBankAppendButton();
  }
}

async function saveBankAccountSettings(e) {
  e.preventDefault();
  const status = $("#bankAccountSettingsStatus");
  const inst = $("#bankAccountInstitution");
  const label = $("#bankAccountLabel");
  const currency = $("#bankAccountCurrency");
  const activeFrom = $("#bankAccountActiveFrom");
  const activeTo = $("#bankAccountActiveTo");
  const primary = $("#bankAccountPrimary");
  const dateFormat = $("#cooperativeDateFormat");
  const editSelect = $("#bankAccountEditSelect");
  const accountFormat = $("#bankAccountFormat");
  const accountId = editSelect?.value || inst?.dataset?.accountId;
  if (status) {
    status.textContent = "Saving…";
    status.className = "status";
  }
  try {
    if (accountId) {
      const patch = {
        institutionName: inst?.value,
        accountLabel: label?.value,
        accountCode: $("#bankAccountCode")?.value?.trim() || null,
        accountNumber: $("#bankAccountNumber")?.value?.trim() || null,
        currency: currency?.value,
        statementFormat: accountFormat?.value || "auto",
        activeFrom: activeFrom?.value || null,
        activeTo: activeTo?.value || null,
        isPrimary: !!primary?.checked,
      };
      if (accountFormat?.value === "custom_map") {
        patch.columnMapping = readColumnMappingFromForm();
      }
      const res = await fetch(`/api/bank-accounts/${accountId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save bank account");
    }
    const settingsRes = await fetch("/api/cooperative/import-settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dateFormat: dateFormat?.value,
        importRules: parseImportRulesFromForm(),
        paymentAliases: parsePaymentAliasesFromForm(),
      }),
    });
    const settingsData = await settingsRes.json();
    if (!settingsRes.ok) throw new Error(settingsData.error || "Could not save date format");
    fillImportRulesForm(settingsData.importRules);
    renderPaymentAliasesTable(settingsData.paymentAliases);
    await loadBankAccountsData();
    if (status) {
      status.textContent = "Account and settings saved.";
      status.className = "status ok";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

async function addBankAccount(e) {
  e.preventDefault();
  const status = $("#addBankAccountStatus");
  const label = $("#newBankAccountLabel")?.value?.trim();
  if (!label) {
    if (status) {
      status.textContent = "Account label is required.";
      status.className = "status err";
    }
    return;
  }
  if (status) {
    status.textContent = "Adding account…";
    status.className = "status";
  }
  try {
    const res = await fetch("/api/bank-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountLabel: label,
        accountCode: $("#newBankAccountCode")?.value?.trim() || null,
        accountNumber: $("#newBankAccountNumber")?.value?.trim() || null,
        institutionName: $("#newBankAccountInstitution")?.value?.trim() || "",
        currency: $("#newBankAccountCurrency")?.value?.trim() || countryProfile.currency || "USD",
        statementFormat: $("#newBankAccountFormat")?.value || "auto",
        activeFrom: $("#newBankAccountActiveFrom")?.value || null,
        isPrimary: !!$("#newBankAccountPrimary")?.checked,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not add bank account");
    $("#addBankAccountForm")?.reset();
    const currency = $("#newBankAccountCurrency");
    if (currency) currency.value = countryProfile.currency || "USD";
    await loadBankAccountsData();
    if (data.account) fillBankAccountEditForm(data.account);
    if (status) {
      status.textContent = `Added ${data.account?.accountLabel || "bank account"}.`;
      status.className = "status ok";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  }
}

$("#bankAccountEditSelect")?.addEventListener("change", (e) => {
  const account = bankAccountsCache.find((a) => String(a.id) === String(e.target.value));
  fillBankAccountEditForm(account);
});
$("#bankAccountFormat")?.addEventListener("change", (e) => {
  toggleColumnMappingPanel(e.target.value);
});
$("#addPaymentAliasRow")?.addEventListener("click", () => {
  const body = $("#paymentAliasesTableBody");
  if (!body) return;
  body.insertAdjacentHTML("beforeend", paymentAliasRowHtml());
});
$("#paymentAliasesTableBody")?.addEventListener("click", (e) => {
  if (!e.target.classList.contains("remove-payment-alias-row")) return;
  const row = e.target.closest("tr");
  const body = $("#paymentAliasesTableBody");
  if (!row || !body) return;
  if (body.querySelectorAll("tr").length <= 1) {
    row.querySelector(".payment-alias-member").value = "";
    row.querySelector(".payment-alias-bank-name").value = "";
    return;
  }
  row.remove();
});
$("#addBankAccountForm")?.addEventListener("submit", addBankAccount);

$("#previewBankAppend")?.addEventListener("click", previewBankAppendImport);

$("#bankAppendPreview")?.addEventListener("change", (e) => {
  if (!bankAppendPreviewData) return;
  const tr = e.target.closest("tr[data-row-index]");
  if (!tr) return;
  const index = Number(tr.dataset.rowIndex);
  const row = bankAppendPreviewData.rows.find((r) => r.index === index);
  if (!row || row.bucket === "skipped") return;

  if (e.target.classList.contains("bank-append-type")) {
    row.ledgerType = e.target.value;
    row.typeLabel =
      bankAppendLedgerTypes().find((t) => t.value === row.ledgerType)?.label || row.ledgerType;
    row.userOverride = true;
    row.approvedAsIs = false;
  }
  if (e.target.classList.contains("bank-append-member")) {
    row.member = e.target.value || null;
    row.userOverride = true;
    row.approvedAsIs = false;
  }

  refreshBankAppendPreviewAfterApproval();
});
$("#bankAppendPreview")?.addEventListener("click", (e) => {
  if (!bankAppendPreviewData) return;
  if (e.target.id === "bankAppendApproveAllSuggested") {
    e.preventDefault();
    let approved = 0;
    for (const row of bankAppendPreviewData.rows) {
      if (approveBankAppendRowAsIs(row)) approved += 1;
    }
    if (approved) refreshBankAppendPreviewAfterApproval();
    return;
  }
  const btn = e.target.closest(".bank-append-approve-as-is");
  if (!btn) return;
  e.preventDefault();
  const tr = btn.closest("tr[data-row-index]");
  if (!tr) return;
  const index = Number(tr.dataset.rowIndex);
  const row = bankAppendPreviewData.rows.find((r) => r.index === index);
  if (!approveBankAppendRowAsIs(row)) return;
  refreshBankAppendPreviewAfterApproval();
});
$("#downloadImportTemplateCsv")?.addEventListener("click", (e) => {
  downloadImportTemplate("csv", e.currentTarget);
});
$("#downloadImportTemplateXlsx")?.addEventListener("click", (e) => {
  downloadImportTemplate("xlsx", e.currentTarget);
});

async function downloadMemberTemplate(kind, button) {
  setButtonBusy(button, true, "Preparing…");
  try {
    const ext = kind === "xlsx" ? "xlsx" : "csv";
    const res = await fetch(`/api/member-import/template.${ext}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `pfm-member-import-template.${ext}`;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

$("#downloadMemberTemplateCsv")?.addEventListener("click", (e) => {
  downloadMemberTemplate("csv", e.currentTarget);
});
$("#downloadMemberTemplateXlsx")?.addEventListener("click", (e) => {
  downloadMemberTemplate("xlsx", e.currentTarget);
});

async function downloadBankAccountTemplate(kind, button) {
  setButtonBusy(button, true, "Preparing…");
  try {
    const ext = kind === "xlsx" ? "xlsx" : "csv";
    const res = await fetch(`/api/bank-account-import/template.${ext}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `pfm-bank-account-import-template.${ext}`;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

$("#downloadBankAccountTemplateCsv")?.addEventListener("click", (e) => {
  downloadBankAccountTemplate("csv", e.currentTarget);
});
$("#downloadBankAccountTemplateXlsx")?.addEventListener("click", (e) => {
  downloadBankAccountTemplate("xlsx", e.currentTarget);
});

$("#bankAccountImportForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#bankAccountImportStatus");
  const resultsEl = $("#bankAccountImportResults");
  status.textContent = "Importing bank accounts…";
  status.className = "status";
  if (resultsEl) resultsEl.innerHTML = "";
  const fd = new FormData(e.target);
  try {
    const res = await fetch("/api/bank-account-import", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    status.textContent = `✓ Registered ${data.created} account${data.created === 1 ? "" : "s"}. Skipped ${data.skipped}; failed ${data.failed}.`;
    status.className = "status ok";
    if (resultsEl) {
      const lines = [];
      if (data.skippedRows?.length) {
        lines.push("<p>Skipped:</p><ul>" + data.skippedRows.map((r) => `<li>Row ${r.row}: ${escapeHtml(r.name)} (${escapeHtml(r.reason)})</li>`).join("") + "</ul>");
      }
      if (data.errors?.length) {
        lines.push("<p>Errors:</p><ul>" + data.errors.map((r) => `<li>Row ${r.row}: ${escapeHtml(r.name)}: ${escapeHtml((r.errors || []).join("; "))}</li>`).join("") + "</ul>");
      }
      resultsEl.innerHTML = lines.join("");
    }
    loadBankAccountsData();
  } catch (err) {
    status.textContent = err.message;
    status.className = "status err";
  }
});

$("#memberImportForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#memberImportStatus");
  const resultsEl = $("#memberImportResults");
  status.textContent = "Importing members…";
  status.className = "status";
  if (resultsEl) resultsEl.innerHTML = "";
  const fd = new FormData(e.target);
  try {
    const res = await fetch("/api/member-import", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    status.textContent = `✓ Created ${data.created} member account${data.created === 1 ? "" : "s"}. Updated ${data.updated || 0}; skipped ${data.skipped}; failed ${data.failed}.`;
    status.className = "status ok";
    if (resultsEl) {
      const lines = [];
      if (data.updatedRows?.length) {
        lines.push("<p>Updated:</p><ul>" + data.updatedRows.map((r) => `<li>Row ${r.row}: ${escapeHtml(r.name)}${r.filled?.length ? ` (${escapeHtml(r.filled.length + " field" + (r.filled.length === 1 ? "" : "s"))})` : ""}</li>`).join("") + "</ul>");
      }
      if (data.skippedRows?.length) {
        lines.push("<p>Skipped:</p><ul>" + data.skippedRows.map((r) => `<li>Row ${r.row}: ${escapeHtml(r.name)} (${escapeHtml(r.reason)})</li>`).join("") + "</ul>");
      }
      if (data.errors?.length) {
        lines.push("<p>Errors:</p><ul>" + data.errors.map((r) => `<li>Row ${r.row}: ${escapeHtml(r.name)}: ${escapeHtml((r.errors || []).join("; "))}</li>`).join("") + "</ul>");
      }
      resultsEl.innerHTML = lines.join("");
    }
    loadMembers();
    loadBooks();
  } catch (err) {
    status.textContent = err.message;
    status.className = "status err";
  }
});
$("#bankAppendForm")?.addEventListener("submit", (e) => e.preventDefault());
$("#bankAppendForm")?.addEventListener("change", (e) => {
  if (e.target?.name !== "statement") return;
  resetBankAppendPreview();
});
$("#applyBankAppend")?.addEventListener("click", handleApplyBankAppendClick);
$("#bankAccountSettingsForm")?.addEventListener("submit", saveBankAccountSettings);
$("#deleteBankAccountBtn")?.addEventListener("click", async () => {
  const editSelect = $("#bankAccountEditSelect");
  const status = $("#bankAccountSettingsStatus");
  const accountId = editSelect?.value;
  const account = bankAccountsCache.find((a) => String(a.id) === String(accountId));
  if (!account) {
    status.textContent = "Choose an account to delete.";
    status.className = "status err";
    return;
  }
  const ok = await appConfirm(
    `Delete ${account.accountLabel}? Only accounts with no ledger transactions can be deleted.`,
    { title: "Delete Bank Account", variant: "danger", confirmLabel: "Delete" }
  );
  if (!ok) return;
  try {
    const res = await fetch(`/api/bank-accounts/${accountId}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not delete account");
    status.textContent = `Deleted ${data.accountLabel}.`;
    status.className = "status ok";
    await loadBankAccountsData();
  } catch (err) {
    status.textContent = err.message;
    status.className = "status err";
  }
});


document.querySelectorAll("#panel-import > details.import-panel-section").forEach((section) => {
  section.addEventListener("toggle", () => {
    if (section.open && currentUser?.role === "admin") loadBankAppendAccounts();
  });
});

const REFERENCE_LEDGER_FILENAMES = {
  csv: "cooperative-bank-ledger-reference.csv",
  xlsx: "cooperative-bank-ledger-reference.xlsx",
};

function parseAttachmentFilename(res, fallback) {
  const disposition = res.headers.get("Content-Disposition") || "";
  const match =
    disposition.match(/filename\*=UTF-8''([^;]+)/i) ||
    disposition.match(/filename="([^"]+)"/i) ||
    disposition.match(/filename=([^;]+)/i);
  if (!match?.[1]) return fallback;
  try {
    return decodeURIComponent(match[1].trim().replace(/"/g, ""));
  } catch {
    return match[1].trim().replace(/"/g, "");
  }
}

async function saveDownloadBlob(blob, filename) {
  if (typeof window.showSaveFilePicker === "function") {
    try {
      const ext = filename.split(".").pop()?.toLowerCase() || "csv";
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [
          {
            description: ext === "xlsx" ? "Excel workbook" : "CSV ledger",
            accept:
              ext === "xlsx"
                ? {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
                      [".xlsx"],
                  }
                : { "text/csv": [".csv"] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function downloadBankLedgerReference(button, format = "csv") {
  setButtonBusy(button, true, "Preparing…");
  const fallback =
    format === "xlsx" ? REFERENCE_LEDGER_FILENAMES.xlsx : REFERENCE_LEDGER_FILENAMES.csv;
  try {
    const url =
      format === "xlsx"
        ? "/api/bank-ledger/reference/download.xlsx"
        : "/api/bank-ledger/reference/download";
    const res = await fetch(url);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const filename = parseAttachmentFilename(res, fallback);
    await saveDownloadBlob(blob, filename);
  } catch (err) {
    if (err?.name !== "AbortError") void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

async function sortBankLedgerUpload(button) {
  const form = $("#bankImportForm");
  if (!form) return;
  const statement = form.statement?.files?.[0];
  if (!statement) {
    void appAlert("Choose your master ledger file first.", {
      title: "File Required",
      variant: "warning",
    });
    return;
  }
  setButtonBusy(button, true, "Sorting…");
  try {
    const fd = new FormData();
    fd.append("statement", statement);
    const res = await fetch("/api/bank-ledger/reference/sort-upload", {
      method: "POST",
      body: fd,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Sort failed");
    }
    const blob = await res.blob();
    const filename = parseAttachmentFilename(res, REFERENCE_LEDGER_FILENAMES.csv);
    await saveDownloadBlob(blob, filename);
    const status = $("#bankImportStatus");
    if (status) {
      status.textContent = `Saved ${filename}. Replace data\\${filename} on your PC, then run Full Ledger Refresh.`;
      status.className = "status ok";
    }
  } catch (err) {
    if (err?.name !== "AbortError") void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

$("#downloadBankLedgerReference")?.addEventListener("click", (e) => {
  downloadBankLedgerReference(e.currentTarget, "csv");
});

$("#downloadBankLedgerReferenceXlsx")?.addEventListener("click", (e) => {
  downloadBankLedgerReference(e.currentTarget, "xlsx");
});

$("#sortBankLedgerUpload")?.addEventListener("click", (e) => {
  sortBankLedgerUpload(e.currentTarget);
});

function clearBankImportPreview() {
  const panel = $("#bankImportPreview");
  if (panel) {
    panel.innerHTML = "";
    panel.classList.add("hidden");
  }
}

function renderBankImportPreview(conflicts) {
  const panel = $("#bankImportPreview");
  if (!panel) return;
  if (!conflicts) {
    clearBankImportPreview();
    return;
  }
  panel.classList.remove("hidden");
  const warningCount = conflicts.importAudit?.warningCount || 0;
  const missingCount = conflicts.missingFromImport?.length || 0;
  const balanceText =
    conflicts.endingBalance != null ? fmt.format(conflicts.endingBalance) : ":";
  const dateText = conflicts.lastDate ? ` through ${escapeHtml(conflicts.lastDate)}` : "";
  const warningLine = warningCount
    ? `<p class="status warn">${warningCount} ledger warning(s). See Ledger warnings below.</p>`
    : `<p class="status ok">No ledger warnings flagged.</p>`;
  const missingLine = missingCount
    ? `<p class="status warn">${missingCount} manual entr${missingCount === 1 ? "y" : "ies"} in Peer Finance Manager ${missingCount === 1 ? "is" : "are"} not in this file and would be removed on import.</p>`
    : "";
  panel.innerHTML = `
    <strong>Ledger File Preview</strong>
    <p>${conflicts.importCount || 0} rows · Ending balance ${escapeHtml(balanceText)}${dateText}</p>
    ${warningLine}
    ${missingLine}
    <p class="subtle">Fix issues in your file if needed, then click <strong>Import Bank Ledger</strong>.</p>`;
}

function clearBankImportConflicts() {
  const panel = $("#bankImportConflicts");
  if (panel) {
    panel.innerHTML = "";
    panel.classList.add("hidden");
  }
}

function renderBankImportConflicts(conflicts) {
  const panel = $("#bankImportConflicts");
  if (!panel) return;
  const missing = conflicts?.missingFromImport || [];
  const warnings = conflicts?.importAudit?.warnings || [];
  if (!missing.length && !warnings.length) {
    clearBankImportConflicts();
    return;
  }
  panel.classList.remove("hidden");
  const warningHtml = warnings.length
    ? `
    <strong>Ledger warnings (${warnings.length})</strong>
    <p>Review these before importing. Proxy payments must credit the member named after <em>for …</em> in the Zelle text, not the payer.</p>
    <ul>
      ${warnings
        .map(
          (row) =>
            `<li>${escapeHtml(row.date || ":")} · ${escapeHtml(fmt.format(row.amount))}${row.assignedMember ? ` · ${escapeHtml(row.assignedMember)}` : ""} · ${escapeHtml(row.message)}${row.description ? ` <span class="muted">(${escapeHtml(String(row.description).slice(0, 72))})</span>` : ""}</li>`
        )
        .join("")}
    </ul>`
    : "";
  const missingHtml = missing.length
    ? `
    <strong>Manual entries not in this file (${missing.length})</strong>
    <p>These were entered in Peer Finance Manager but are missing from the file you selected. Importing without them will remove them from Cooperative Books.</p>
    <ul>
      ${missing
        .map(
          (row) =>
            `<li>${escapeHtml(row.dateLabel || row.date)} · ${escapeHtml(row.narrative || row.type)} · ${escapeHtml(fmt.format(row.amount))}${row.memberName ? ` · ${escapeHtml(row.memberName)}` : ""}${row.description ? ` · ${escapeHtml(row.description)}` : ""}</li>`
        )
        .join("")}
    </ul>
    <div class="panel-head-actions">
      <button type="button" class="btn primary" id="downloadMissingManualRows">Download missing rows CSV</button>
    </div>
    <p>Open the missing-rows file, copy its transaction rows into <strong>cooperative-bank-ledger-reference.csv</strong> or <strong>cooperative-bank-ledger-reference.xlsx</strong> (same names as <strong>data\</strong> on your PC), then import that file or click <strong>Sort &amp; Download Csv Ledger</strong>. After import, use <strong>Download Csv Ledger</strong> or <strong>Download Xlsx Ledger</strong> to replace your local copy from live Cooperative Books.</p>`
    : "";
  panel.innerHTML = warningHtml + missingHtml;
}

async function downloadMissingManualRows(button) {
  const form = $("#bankImportForm");
  if (!form) return;
  const statement = form.statement?.files?.[0];
  if (!statement) {
    void appAlert("Choose your master ledger file first.", {
      title: "File Required",
      variant: "warning",
    });
    return;
  }
  setButtonBusy(button, true, "Preparing…");
  try {
    const fd = new FormData();
    fd.append("statement", statement);
    const res = await fetch("/api/bank-import/missing-rows/download", {
      method: "POST",
      body: fd,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "cooperative-bank-ledger-missing-manual-rows.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(button, false);
  }
}

$("#bankImportConflicts")?.addEventListener("click", (e) => {
  if (e.target?.id === "downloadMissingManualRows") {
    downloadMissingManualRows(e.currentTarget);
  }
});

async function previewBankImport() {
  const form = $("#bankImportForm");
  const status = $("#bankImportStatus");
  const summary = $("#bankImportSummary");
  const file = form?.statement?.files?.[0];
  if (!form || !file) {
    if (status) {
      status.textContent = "Choose your master ledger file first.";
      status.className = "status err";
    }
    return;
  }
  const btn = $("#previewBankImport");
  setButtonBusy(btn, true, "Previewing…");
  if (status) {
    status.textContent = "Analyzing ledger file…";
    status.className = "status";
  }
  if (summary) summary.textContent = "";
  try {
    const conflicts = await checkBankImportConflicts(form);
    renderBankImportPreview(conflicts);
    const warningCount = conflicts?.importAudit?.warningCount || 0;
    const missingCount = conflicts?.missingFromImport?.length || 0;
    if (status) {
      status.textContent = `Preview ready: ${conflicts?.importCount || 0} rows${warningCount ? `, ${warningCount} warning(s)` : ""}${missingCount ? `, ${missingCount} manual row(s) would be dropped` : ""}.`;
      status.className = warningCount || missingCount ? "status warn" : "status ok";
    }
  } catch (err) {
    clearBankImportPreview();
    clearBankImportConflicts();
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  } finally {
    setButtonBusy(btn, false);
  }
}

async function checkBankImportConflicts(form) {
  const statement = form.statement?.files?.[0];
  if (!statement) {
    clearBankImportConflicts();
    clearBankImportPreview();
    return null;
  }
  const fd = new FormData();
  fd.append("statement", statement);
  const res = await fetch("/api/bank-import/check-conflicts", { method: "POST", body: fd });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not check import conflicts");
  renderBankImportConflicts(data.conflicts);
  return data.conflicts;
}

async function runBankImport(form, { acknowledgeManualLoss = false } = {}) {
  const status = $("#bankImportStatus");
  const summary = $("#bankImportSummary");
  const fd = new FormData(form);
  const statement = form.statement?.files?.[0];
  if (!statement) {
    status.textContent = "Choose your master ledger file.";
    status.className = "status err";
    return;
  }
  if (acknowledgeManualLoss) {
    fd.set("acknowledgeManualLoss", "true");
  }
  if (status) {
    status.textContent = "Importing bank ledger…";
    status.className = "status";
  }
  if (summary) summary.textContent = "";
  const submitBtn = form.querySelector('button[type="submit"]');
  setButtonBusy(submitBtn, true, "Importing…");
  try {
    const res = await fetch("/api/bank-import/run", { method: "POST", body: fd });
    const data = await res.json();
    if (res.status === 409 && data.conflicts?.hasConflicts) {
      renderBankImportConflicts(data.conflicts);
      renderBankImportPreview(data.conflicts);
      const count = data.conflicts.missingFromImport.length;
      const proceed = await appConfirm(
        `${count} manual transaction${count === 1 ? "" : "s"} in Peer Finance Manager ${count === 1 ? "is" : "are"} not in this file and will be removed.\n\nImport anyway?`,
        { title: "Manual Rows Will Be Removed", variant: "danger", confirmLabel: "Import Anyway" }
      );
      if (proceed) {
        await runBankImport(form, { acknowledgeManualLoss: true });
      } else if (status) {
        status.textContent =
          "Import cancelled. Download Csv Ledger or add the missing manual rows first.";
        status.className = "status err";
      }
      return;
    }
    if (!res.ok) throw new Error(data.error || "Bank import failed");
    const warningCount = data.conflicts?.importAudit?.warningCount || 0;
    const missingCount = data.conflicts?.missingFromImport?.length || 0;
    if (warningCount || missingCount) {
      renderBankImportConflicts(data.conflicts);
      renderBankImportPreview(data.conflicts);
    } else {
      clearBankImportConflicts();
      clearBankImportPreview();
    }
    const r = data.result || {};
    if (status) {
      status.textContent = warningCount
        ? `Bank ledger updated with ${warningCount} ledger warning(s). See Ledger warnings below.`
        : "✓ Bank ledger updated.";
      status.className = warningCount ? "status warn" : "status ok";
    }
    if (summary) {
      summary.textContent = [
        `${r.totalBankRows || 0} bank rows processed`,
        r.ledgerEndingBalance != null
          ? `Ledger ending balance ${Number(r.ledgerEndingBalance).toFixed(2)} through ${r.ledgerEndingAsOf || ":"}`
          : null,
        `${r.deposits || 0} deposits`,
        `${r.loanRepayments || 0} loan repayments`,
        `${r.expenses || 0} expenses`,
        r.skippedNoMember ? `${r.skippedNoMember} skipped (member not matched)` : null,
        r.cdBalance != null ? `${depositInstrumentLabel()} balance set to ${Number(r.cdBalance).toFixed(2)}` : null,
        warningCount
          ? `${warningCount} ledger warning(s) listed below: fix the file and run Full Ledger Refresh again before relying on member balances.`
          : null,
        "Use Download Csv Ledger or Download Xlsx Ledger to pull a date-ordered copy matching live books.",
      ]
        .filter(Boolean)
        .join(" · ");
    }
    form.reset();
    loadBankImportPanel();
    loadBooks();
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.className = "status err";
    }
  } finally {
    setButtonBusy(submitBtn, false);
  }
}

$("#previewBankImport")?.addEventListener("click", previewBankImport);

$("#bankImportForm")?.addEventListener("change", (e) => {
  if (e.target?.name !== "statement") return;
  clearBankImportPreview();
  clearBankImportConflicts();
  const status = $("#bankImportStatus");
  const summary = $("#bankImportSummary");
  if (status) {
    status.textContent = "";
    status.className = "status";
  }
  if (summary) summary.textContent = "";
});

$("#bankImportForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  await runBankImport(e.target);
});

function todayIso() {
  return new Date().toLocaleDateString("en-CA", { timeZone: cooperativeTimezone });
}

let cachedMembers = [];
const memberPickerInstances = new Set();

function memberDisplayName(m) {
  return m.display_name || m.name;
}

function memberDobLabel(m) {
  if (!m.date_of_birth) return "DOB not on file";
  return formatDate(m.date_of_birth);
}

function memberSearchHaystack(m) {
  const dob = m.date_of_birth || "";
  const dobFormatted = dob ? formatDate(dob) : "";
  return [m.name, m.display_name, dob, dobFormatted]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function filterMembersForPicker(query) {
  const q = query.trim().toLowerCase();
  if (!q) return cachedMembers.slice(0, 40);
  return cachedMembers
    .filter((m) => memberSearchHaystack(m).includes(q))
    .slice(0, 40);
}

function closeAllMemberPickers(except) {
  memberPickerInstances.forEach((picker) => {
    if (picker !== except) picker.closeList();
  });
}

function setupMemberPicker(root) {
  const hidden = root.querySelector('input[type="hidden"]');
  const input = root.querySelector(".member-picker-input");
  const list = root.querySelector(".member-picker-list");
  if (!hidden || !input || !list) return;

  const picker = {
    root,
    hidden,
    input,
    list,
    selectedMember: null,
    closeList() {
      list.classList.add("hidden");
      list.innerHTML = "";
    },
    renderList(matches) {
      list.innerHTML = "";
      if (!matches.length) {
        list.innerHTML = '<li class="member-picker-empty">No matching members</li>';
        list.classList.remove("hidden");
        return;
      }
      matches.forEach((m) => {
        const li = document.createElement("li");
        li.role = "option";
        li.dataset.memberId = String(m.id);
        li.innerHTML = `${escapeHtml(memberDisplayName(m))}<span class="member-picker-meta">${escapeHtml(memberDobLabel(m))}</span>`;
        li.addEventListener("mousedown", (e) => {
          e.preventDefault();
          picker.selectMember(m);
        });
        list.appendChild(li);
      });
      list.classList.remove("hidden");
    },
    selectMember(member) {
      picker.selectedMember = member;
      hidden.value = String(member.id);
      input.value = memberDisplayName(member);
      picker.closeList();
      const form = root.closest("form");
      if (form?.id === "updateProfileForm") {
        loadProfileIntoUpdateForm(member.id);
      }
    },
    clearSelection() {
      picker.selectedMember = null;
      hidden.value = "";
    },
  };

  input.addEventListener("focus", () => {
    closeAllMemberPickers(picker);
    picker.renderList(filterMembersForPicker(input.value));
  });

  input.addEventListener("input", () => {
    if (
      picker.selectedMember &&
      input.value !== memberDisplayName(picker.selectedMember)
    ) {
      picker.clearSelection();
    }
    picker.renderList(filterMembersForPicker(input.value));
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") picker.closeList();
  });

  memberPickerInstances.add(picker);
}

function initMemberPickers() {
  document.querySelectorAll(".member-picker").forEach((root) => {
    if (root.dataset.pickerReady === "1") return;
    setupMemberPicker(root);
    root.dataset.pickerReady = "1";
  });
}

const suggestPickerInstances = new Set();

function normalizeSuggestItem(item) {
  if (item == null) return null;
  if (typeof item === "string") return { name: item, aliases: [] };
  const name = String(item.name || "").trim();
  if (!name) return null;
  return { name, aliases: Array.isArray(item.aliases) ? item.aliases : [] };
}

function suggestSource(kind) {
  if (kind === "banks") return countryProfile.bankInstitutions || [];
  if (kind === "states") return countryProfile.states || [];
  return [];
}

function filterSuggestItems(kind, query) {
  const items = (suggestSource(kind) || []).map(normalizeSuggestItem).filter(Boolean);
  const q = String(query || "").trim().toLowerCase();
  if (!q) return items;
  return items.filter((item) => {
    if (item.name.toLowerCase().includes(q)) return true;
    return item.aliases.some((alias) => String(alias).toLowerCase().includes(q));
  });
}

function closeAllSuggestPickers(except) {
  suggestPickerInstances.forEach((picker) => {
    if (picker !== except) picker.closeList();
  });
}

function setupSuggestPicker(root) {
  const input = root.querySelector(".suggest-picker-input");
  const list = root.querySelector(".suggest-picker-list");
  if (!input || !list) return;
  const kind = input.getAttribute("data-suggest") || "states";

  const picker = {
    root,
    input,
    list,
    kind,
    closeList() {
      list.classList.add("hidden");
      list.innerHTML = "";
    },
    renderList(matches) {
      list.innerHTML = "";
      if (!matches.length) {
        const empty = document.createElement("li");
        empty.className = "suggest-picker-empty";
        empty.textContent = input.value.trim()
          ? "No Match: Keep Typing or Enter a Custom Name"
          : "Type to Search";
        list.appendChild(empty);
        list.classList.remove("hidden");
        return;
      }
      matches.forEach((item) => {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.textContent = item.name;
        li.addEventListener("mousedown", (e) => {
          e.preventDefault();
          picker.selectItem(item.name);
        });
        list.appendChild(li);
      });
      list.classList.remove("hidden");
    },
    selectItem(name) {
      input.value = name;
      picker.closeList();
    },
  };

  input.addEventListener("focus", () => {
    closeAllSuggestPickers(picker);
    closeAllMemberPickers();
    picker.renderList(filterSuggestItems(kind, input.value));
  });
  input.addEventListener("input", () => {
    picker.renderList(filterSuggestItems(kind, input.value));
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") picker.closeList();
    if (e.key === "Enter") {
      const first = list.querySelector("li[role='option']");
      if (first && !list.classList.contains("hidden")) {
        e.preventDefault();
        picker.selectItem(first.textContent);
      }
    }
  });

  suggestPickerInstances.add(picker);
}

function initSuggestPickers() {
  document.querySelectorAll(".suggest-picker").forEach((root) => {
    if (root.dataset.pickerReady === "1") return;
    setupSuggestPicker(root);
    root.dataset.pickerReady = "1";
  });
}

document.addEventListener("click", (e) => {
  if (!e.target.closest(".member-picker")) {
    closeAllMemberPickers();
  }
  if (!e.target.closest(".suggest-picker")) {
    closeAllSuggestPickers();
  }
});

const MEMBER_GENDER_VALUES = ["Male", "Female", "Decline to Specify"];

function setGenderSelectValue(form, value) {
  const sel = form?.querySelector?.('[name="gender"]');
  if (!sel || sel.tagName !== "SELECT") return;
  const v = value ?? "";
  if (v && !MEMBER_GENDER_VALUES.includes(v) && ![...sel.options].some((o) => o.value === v)) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    sel.appendChild(opt);
  }
  sel.value = v;
}

async function loadProfileIntoUpdateForm(memberId) {
  const requestId = ++profileFormRequestId;
  const form = $("#updateProfileForm");
  if (!form) return;
  const status = $("#updateProfileStatus");
  if (status) {
    status.textContent = "Loading profile…";
    status.className = "status";
  }
  try {
    const res = await fetch(`/api/members/${memberId}/profile`);
    if (requestId !== profileFormRequestId) return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load profile");
    const p = data.profile;
    const set = (name, value) => {
      const el = form.querySelector(`[name="${name}"]`);
      if (el) el.value = value ?? "";
    };
    set("memberId", memberId);
    set("name", p.ledger_account_name);
    set("firstName", p.first_name);
    set("middleName", p.middle_name);
    set("lastName", p.last_name);
    setGenderSelectValue(form, p.gender);
    set("dateOfBirth", p.date_of_birth);
    set("email", p.email);
    set("phone", p.phone);
    set("addressLine1", p.address_line1);
    set("addressLine2", p.address_line2);
    set("city", p.city);
    set("district", p.district);
    set("state", p.state);
    set("postalCode", p.postal_code);
    set("country", p.country);
    set("zelleBankName", p.zelle_bank_name);
    set("nextOfKinFirstName", p.next_of_kin_first_name);
    set("nextOfKinLastName", p.next_of_kin_last_name);
    set("nextOfKinEmail", p.next_of_kin_email);
    set("nextOfKinPhone", p.next_of_kin_phone);
    set("nextOfKinRelationship", p.next_of_kin_relationship);
    set("joinedAt", p.joined_at);
    const picker = form.querySelector(".member-picker");
    const pickerInput = picker?.querySelector(".member-picker-input");
    if (pickerInput) {
      pickerInput.value = p.display_name || p.ledger_account_name || "";
    }
    if (status) {
      status.textContent = "";
      status.className = "status";
    }
  } catch (err) {
    if (requestId !== profileFormRequestId) return;
    setFormStatus(status, err.message, false);
  }
}

function openRecordSection(sectionId) {
  const section = document.getElementById(sectionId);
  if (section?.tagName === "DETAILS") section.open = true;
}

function initRecordSectionCollapseButtons() {
  document.querySelectorAll("details.record-section").forEach((section) => {
    const body = section.querySelector(":scope > .profile-disclosure-body");
    if (!body || body.querySelector(".record-section-collapse")) return;
    const summary = section.querySelector("summary.record-section-summary");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn record-section-collapse";
    btn.textContent = "Collapse Section";
    btn.addEventListener("click", () => {
      section.open = false;
      summary?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    body.appendChild(btn);
  });
}

function openMemberProfileEditor(memberId) {
  switchTab("record", { skipRecordLoad: true });
  loadRecordTabData().then(() => {
    loadProfileIntoUpdateForm(memberId);
    openRecordSection("recordSectionUpdateProfile");
    document.getElementById("updateProfileForm")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

async function loadCheckingBalanceForm() {
  const summaryEl = $("#checkingBalanceCurrent");
  const form = $("#checkingBalanceForm");
  if (!form) return;
  try {
    const res = await fetch("/api/settings/checking-balance");
    const { checkingBalance } = await res.json();
    if (!res.ok) throw new Error(checkingBalance?.error || "Failed to load bank balance");

    const balanceInput = form.querySelector('[name="balance"]');
    const asOfInput = form.querySelector('[name="asOfDate"]');
    if (balanceInput && checkingBalance.balance != null) {
      balanceInput.value = Number(checkingBalance.balance).toFixed(2);
    }
    if (asOfInput) {
      asOfInput.value = checkingBalance.asOf || todayIso();
    }

    if (summaryEl) {
      const parts = [];
      if (checkingBalance.balance != null) {
        parts.push(
          `Statement ${fmt.format(checkingBalance.balance)} as of ${checkingBalance.asOf ? formatDate(checkingBalance.asOf) : ":"}`
        );
      } else {
        parts.push("No bank statement balance on file yet.");
      }
      if (checkingBalance.ledgerBalance != null) {
        parts.push(
          `Ledger ${fmt.format(checkingBalance.ledgerBalance)} through ${checkingBalance.ledgerAsOf ? formatDate(checkingBalance.ledgerAsOf) : ":"}`
        );
        if (checkingBalance.balance != null) {
          const diff = checkingBalance.balance - checkingBalance.ledgerBalance;
          if (Math.abs(diff) >= 0.01) {
            parts.push(`Difference ${fmt.format(diff)}`);
          }
        }
      }
      summaryEl.textContent = parts.join(" · ");
      summaryEl.className = "subtle";
    }
  } catch (err) {
    if (summaryEl) {
      summaryEl.textContent = err.message;
      summaryEl.className = "subtle status err";
    }
  }
}

function decimalRateToPercentInput(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const pct = n * 100;
  if (Number.isInteger(pct)) return String(pct);
  return String(Number(pct.toFixed(4)));
}

function fillCdTermDaysFromDates(form) {
  const renewal = form.querySelector('[name="renewalDate"]')?.value;
  const maturity = form.querySelector('[name="maturityDate"]')?.value;
  const termDaysInput = form.querySelector('[name="termDays"]');
  if (!renewal || !maturity || !termDaysInput) return;
  const start = new Date(`${renewal}T12:00:00`);
  const end = new Date(`${maturity}T12:00:00`);
  const days = Math.round((end - start) / 86400000);
  if (days > 0) termDaysInput.value = String(days);
}

async function loadCdBalanceForm() {
  const summaryEl = $("#cdBalanceCurrent");
  const form = $("#cdBalanceForm");
  if (!form) return;
  try {
    const res = await fetch("/api/settings/cd-balance");
    const { cdBalance } = await res.json();
    if (!res.ok) throw new Error(cdBalance?.error || `Failed to load ${depositInstrumentLabel()} balance`);

    const settings = cdBalance.termSettings || {};
    const setNamed = (name, value) => {
      const input = form.querySelector(`[name="${name}"]`);
      if (input && value != null && value !== "") input.value = value;
    };
    if (cdBalance.balance != null) {
      setNamed("balance", Number(cdBalance.balance).toFixed(2));
    }
    setNamed("asOfDate", cdBalance.asOf || todayIso());
    if (settings.cd_term_start_balance != null && settings.cd_term_start_balance !== "") {
      setNamed("termStartBalance", Number(settings.cd_term_start_balance).toFixed(2));
    }
    setNamed("annualRatePercent", decimalRateToPercentInput(settings.cd_annual_rate));
    setNamed("apyPercent", decimalRateToPercentInput(settings.cd_apy));
    setNamed("termDays", settings.cd_term_days || "");
    setNamed("renewalDate", settings.cd_renewal_date || "");
    setNamed("maturityDate", settings.cd_maturity_date || "");
    setNamed("openedDate", settings.cd_opened_date || "");

    if (summaryEl) {
      if (cdBalance.balance == null) {
        summaryEl.textContent =
          `No ${depositInstrumentLabel()} balance on file yet. Enter the balance from your bank statement and the term details.`;
      } else {
        const maturity = cdBalance.termMetrics?.maturityDate || settings.cd_maturity_date;
        summaryEl.textContent = [
          `Last updated ${cdBalance.asOf ? formatDate(cdBalance.asOf) : ":"}`,
          `Balance ${fmt.format(cdBalance.balance)}`,
          `Term start ${fmt.format(cdBalance.termMetrics?.termStartBalance || 0)}`,
          `Earned this term ${fmt.format(cdBalance.termMetrics?.termInterestEarned ?? cdBalance.accruedInterest ?? 0)}`,
          `Expected to maturity ${fmt.format(cdBalance.termMetrics?.futureInterest ?? 0)}`,
          maturity ? `Matures ${formatDate(maturity)}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
      }
    }
  } catch (err) {
    if (summaryEl) {
      summaryEl.textContent = err.message;
      summaryEl.className = "subtle status err";
    }
  }
}

async function loadRecordTabData() {
  const requestId = ++recordTabRequestId;
  const summaryEl = $("#cdBalanceCurrent");
  if (summaryEl) summaryEl.textContent = `Loading current ${depositInstrumentLabel()} balance…`;
  try {
    const [membersRes, categoriesRes, loansRes] = await Promise.all([
      fetch("/api/members?profiles=true"),
      fetch("/api/expense-categories"),
      fetch("/api/loans?status=active"),
    ]);
    if (requestId !== recordTabRequestId) return;
    const { members, shareCapitalEnabled, feeModel, loansEnabled } = await membersRes.json();
    if (shareCapitalEnabled != null) {
      shareCapitalEnabledFromMembers = Boolean(shareCapitalEnabled);
      applyShareCapitalUi();
    }
    if (feeModel != null) feeModelFromMembers = feeModel;
    if (loansEnabled != null) {
      loansEnabledFromMembers = Boolean(loansEnabled);
      applyLoansUi();
    }
    const { categories } = await categoriesRes.json();
    const { loans } = await loansRes.json();
    cachedMembers = members || [];
    initMemberPickers();

    const loanSelect = $("#repaymentLoanSelect");
    if (loanSelect) {
      loanSelect.innerHTML = '<option value="">Select Loan</option>';
      (loans || []).forEach((l) => {
        const opt = document.createElement("option");
        opt.value = l.id;
        opt.textContent = `#${l.id}: ${l.borrower_name} (${fmt.format(l.principal)})`;
        loanSelect.appendChild(opt);
      });
    }

    const catSelect = $("#expenseCategorySelect");
    if (catSelect) {
      catSelect.innerHTML = "";
      (categories || []).forEach((c) => {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        catSelect.appendChild(opt);
      });
    }

    document.querySelectorAll('input[type="date"][name="transactionDate"], input[type="date"][name="startDate"], input[type="date"][name="paymentDate"], input[type="date"][name="expenseDate"], input[type="date"][name="asOfDate"], input[type="date"][name="creditedDate"]').forEach((input) => {
      if (!input.value) input.value = todayIso();
    });

    await Promise.all([loadExpenses(), loadDistributions(), loadCheckingBalanceForm(), loadCdBalanceForm()]);
    if (requestId !== recordTabRequestId) return;
  } catch (err) {
    if (requestId !== recordTabRequestId) return;
    $("#expensesBody").innerHTML = `<tr><td colspan="4" class="status err">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function loadExpenses() {
  const body = $("#expensesBody");
  if (!body) return;
  try {
    const res = await fetch("/api/expenses?limit=25");
    const { expenses } = await res.json();
    if (!expenses?.length) {
      body.innerHTML = '<tr><td colspan="4" class="subtle">No Expenses Recorded Yet</td></tr>';
      return;
    }
    body.innerHTML = expenses
      .map(
        (e) => `
      <tr>
        <td>${escapeHtml(e.expense_date)}</td>
        <td>${escapeHtml(e.category)}</td>
        <td>${escapeHtml(e.description)}</td>
        <td class="money">${fmt.format(e.amount)}</td>
      </tr>`
      )
      .join("");
  } catch (err) {
    body.innerHTML = `<tr><td colspan="4" class="status err">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function loadDistributions() {
  const body = $("#distributionsBody");
  if (!body) return;
  try {
    const res = await fetch("/api/distributions/recent?limit=25");
    const { distributions } = await res.json();
    if (!distributions?.length) {
      body.innerHTML = '<tr><td colspan="4" class="subtle">No Distributions Recorded Yet</td></tr>';
      return;
    }
    body.innerHTML = distributions
      .map(
        (d) => `
      <tr>
        <td>${escapeHtml(d.transaction_date)}</td>
        <td>${escapeHtml(d.display_name || d.member_name)}</td>
        <td>${escapeHtml(d.description || ":")}</td>
        <td class="money">${fmt.format(d.amount)}</td>
      </tr>`
      )
      .join("");
  } catch (err) {
    body.innerHTML = `<tr><td colspan="4" class="status err">${escapeHtml(err.message)}</td></tr>`;
  }
}

function setFormStatus(el, message, ok) {
  if (!el) return;
  el.textContent = coopCopy(message);
  el.className = ok ? "status ok" : "status err";
}

function formJson(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  for (const key of Object.keys(data)) {
    if (["memberId", "borrowerId", "guarantor1Id", "guarantor2Id", "loanId", "termMonths"].includes(key)) {
      data[key] = Number(data[key]);
    }
    if (
      ["amount", "principal", "annualRate", "balance", "membershipFeeAmount", "termStartBalance", "annualRatePercent", "apyPercent", "termDays"].includes(
        key
      ) &&
      data[key] !== ""
    ) {
      data[key] = Number(data[key]);
    }
  }
  return data;
}

$("#registerMemberForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#registerMemberStatus");
  status.textContent = "Registering…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    payload.recordMembershipFee = Boolean(e.target.recordMembershipFee?.checked);
    if (!payload.recordMembershipFee) {
      delete payload.membershipFeeDate;
    }
    const res = await fetch("/api/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, `Registered ${payload.name}.`, true);
    e.target.reset();
    if (e.target.recordMembershipFee) e.target.recordMembershipFee.checked = true;
    loadMembers();
    loadRecordTabData();
    loadBooks();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#updateProfileForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#updateProfileStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const memberId = payload.memberId;
    delete payload.memberId;
    const res = await fetch(`/api/members/${memberId}/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, "Profile saved.", true);
    loadMembers();
    loadUsers();
    refreshProfileIfOpen(memberId);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#membershipFeeForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#membershipFeeStatus");
  status.textContent = "Recording…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/transactions/membership-fee", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(
      status,
      `Registration fee of ${fmt.format(Math.abs(data.amount))} recorded.`,
      true
    );
    e.target.amount.value = membershipPolicy.membershipFee;
    loadMembers();
    loadBooks();
    refreshProfileIfOpen(payload.memberId);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#depositForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#depositStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/transactions/member", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, `Recorded ${payload.type} of ${fmt.format(Math.abs(data.amount))}.`, true);
    e.target.amount.value = "";
    e.target.description.value = "";
    e.target.reference.value = "";
    loadMembers();
    loadBooks();
    refreshProfileIfOpen(payload.memberId);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#shareCapitalForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#shareCapitalStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/transactions/member-share-capital", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const verb = payload.direction === "redemption" ? "share redemption" : "share purchase";
    setFormStatus(status, `Recorded ${verb} of ${fmt.format(Math.abs(data.amount))}.`, true);
    e.target.amount.value = "";
    e.target.description.value = "";
    e.target.reference.value = "";
    loadMembers();
    loadBooks();
    refreshProfileIfOpen(payload.memberId);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

let investmentAccountsCache = [];

function toggleInvestmentNewAccountFields() {
  const select = $("#investmentAccountSelect");
  const wrap = $("#investmentNewAccountFields");
  if (!select || !wrap) return;
  const isNew = select.value === "__new__";
  wrap.classList.toggle("hidden", !isNew);
  const nameInput = wrap.querySelector('input[name="newAccountName"]');
  if (nameInput) nameInput.required = isNew;
}

function renderInvestmentAccountSelect(accounts) {
  const select = $("#investmentAccountSelect");
  if (!select) return;
  select.innerHTML =
    accounts
      .map((a) => `<option value="${a.id}">${escapeHtml(a.name)}</option>`)
      .join("") + `<option value="__new__">+ New Investment Account</option>`;
  toggleInvestmentNewAccountFields();
}

function renderInvestmentAccountsTable(accounts) {
  const tbody = $("#investmentAccountsTableBody");
  if (!tbody) return;
  if (!accounts.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="subtle">No Investment Accounts Yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = accounts
    .map(
      (a) => `<tr data-account-id="${a.id}">
        <td><input type="text" class="invest-acct-name" value="${escapeHtml(a.name)}" /></td>
        <td><input type="text" class="invest-acct-inst" value="${escapeHtml(a.institutionName)}" /></td>
        <td>${a.entryCount}</td>
        <td>${fmt.format(a.totalAmount)}</td>
        <td>
          <button type="button" class="btn invest-acct-save">Save</button>
          <button type="button" class="btn btn-danger invest-acct-delete">Delete</button>
        </td>
      </tr>`
    )
    .join("");
}

function renderInvestmentEntriesTable(entries, accounts) {
  const tbody = $("#investmentEntriesTableBody");
  if (!tbody) return;
  if (!entries.length) {
    tbody.innerHTML = `<tr><td colspan="4" class="subtle">No Investment Entries Recorded.</td></tr>`;
    return;
  }
  tbody.innerHTML = entries
    .map((e) => {
      const options = accounts
        .map(
          (a) =>
            `<option value="${a.id}"${a.id === e.accountId ? " selected" : ""}>${escapeHtml(a.name)}</option>`
        )
        .join("");
      return `<tr>
        <td>${escapeHtml(formatDate(e.transactionDate))}</td>
        <td>${escapeHtml(e.description || "")}</td>
        <td>${fmt.format(Math.abs(e.amount))}</td>
        <td><select class="invest-entry-account" data-tx-id="${e.id}">${options}</select></td>
      </tr>`;
    })
    .join("");
}

async function loadInvestmentAccounts() {
  const tbody = $("#investmentAccountsTableBody");
  try {
    const res = await fetch("/api/investment-accounts");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load investment accounts");
    investmentAccountsCache = data.accounts || [];
    renderInvestmentAccountSelect(investmentAccountsCache);
    renderInvestmentAccountsTable(investmentAccountsCache);
    renderInvestmentEntriesTable(data.entries || [], investmentAccountsCache);
  } catch (err) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="5" class="status err">${escapeHtml(err.message)}</td></tr>`;
    }
  }
}

$("#investmentAccountSelect")?.addEventListener("change", toggleInvestmentNewAccountFields);

$("#investmentAccountCreateForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#investmentAccountsStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/investment-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, `Added investment account "${data.account.name}".`, true);
    e.target.reset();
    loadInvestmentAccounts();
    loadBooks();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#investmentAccountsTableBody")?.addEventListener("click", async (e) => {
  const row = e.target.closest("tr[data-account-id]");
  if (!row) return;
  const accountId = Number(row.dataset.accountId);
  const account = investmentAccountsCache.find((a) => a.id === accountId);
  const status = $("#investmentAccountsStatus");

  if (e.target.closest(".invest-acct-save")) {
    const name = row.querySelector(".invest-acct-name")?.value?.trim();
    const institutionName = row.querySelector(".invest-acct-inst")?.value?.trim();
    try {
      const res = await fetch(`/api/investment-accounts/${accountId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, institutionName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setFormStatus(status, `Saved "${data.account.name}".`, true);
      loadInvestmentAccounts();
      loadBooks();
    } catch (err) {
      setFormStatus(status, err.message, false);
    }
    return;
  }

  if (e.target.closest(".invest-acct-delete")) {
    const ok = await appConfirm(
      `Delete investment account "${account?.name || ""}"? Only empty accounts can be deleted.`
    );
    if (!ok) return;
    try {
      const res = await fetch(`/api/investment-accounts/${accountId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setFormStatus(status, `Deleted "${data.name}".`, true);
      loadInvestmentAccounts();
      loadBooks();
    } catch (err) {
      setFormStatus(status, err.message, false);
    }
  }
});

$("#investmentEntriesTableBody")?.addEventListener("change", async (e) => {
  const select = e.target.closest(".invest-entry-account");
  if (!select) return;
  const status = $("#investmentAccountsStatus");
  try {
    const res = await fetch("/api/investment-accounts/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId: Number(select.value),
        transactionIds: [Number(select.dataset.txId)],
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, "Entry reassigned.", true);
    loadInvestmentAccounts();
    loadBooks();
  } catch (err) {
    setFormStatus(status, err.message, false);
    loadInvestmentAccounts();
  }
});

$("#investmentForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#investmentStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    if (payload.accountId === "__new__") payload.accountId = null;
    const res = await fetch("/api/investments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const verb = payload.direction === "return" ? "investment return" : "investment placement";
    setFormStatus(status, `Recorded ${verb} of ${fmt.format(Math.abs(data.amount))}.`, true);
    e.target.amount.value = "";
    e.target.description.value = "";
    e.target.reference.value = "";
    loadInvestmentAccounts();
    loadBooks();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#distributionForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#distributionStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/distributions/member", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(
      status,
      `Distribution of ${fmt.format(Math.abs(data.amount))} credited.`,
      true
    );
    e.target.amount.value = "";
    e.target.reference.value = "";
    loadMembers();
    loadBooks();
    loadDistributions();
    refreshProfileIfOpen(payload.memberId);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#distributionBulkForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#distributionBulkStatus");
  status.textContent = "Importing…";
  status.className = "status";
  try {
    const fd = new FormData(e.target);
    const res = await fetch("/api/distributions/import", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    let message = `Credited ${data.credited} member${data.credited === 1 ? "" : "s"}.`;
    if (data.unmatched?.length) {
      message += ` Unmatched: ${data.unmatched.join(", ")}.`;
    }
    setFormStatus(status, message, true);
    e.target.reset();
    document.querySelectorAll('#distributionBulkForm input[type="date"]').forEach((input) => {
      if (!input.value) input.value = todayIso();
    });
    loadMembers();
    loadBooks();
    loadDistributions();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#newLoanForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#newLoanStatus");
  status.textContent = "Creating Loan…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/loans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, `Loan #${data.loanId} created.`, true);
    e.target.principal.value = "";
    e.target.notes.value = "";
    loadLoans();
    loadBooks();
    loadRecordTabData();
    loadMembers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#repaymentForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#repaymentStatus");
  status.textContent = "Recording…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const loanId = payload.loanId;
    delete payload.loanId;
    const res = await fetch(`/api/loans/${loanId}/repayments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, `Repayment of ${fmt.format(payload.amount)} recorded.`, true);
    e.target.amount.value = "";
    e.target.description.value = "";
    loadLoans();
    loadBooks();
    loadMembers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#checkingBalanceForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#checkingBalanceStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/settings/checking-balance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const saved = data.checkingBalance;
    setFormStatus(
      status,
      `Bank balance updated to ${fmt.format(saved.balance)} as of ${formatDate(saved.asOf)}.`,
      true
    );
    await loadCheckingBalanceForm();
    loadBooks();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#cdBalanceForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#cdBalanceStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/settings/cd-balance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const saved = data.cdBalance;
    const maturity = saved.termMetrics?.maturityDate;
    setFormStatus(
      status,
      `${depositInstrumentLabel()} balance and term saved: ${fmt.format(saved.balance)} as of ${formatDate(saved.asOf)}${
        maturity ? ` · matures ${formatDate(maturity)}` : ""
      } · accrued interest ${fmt.format(saved.accruedInterest)}.`,
      true
    );
    await loadCdBalanceForm();
    loadBooks();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#cdBalanceForm")?.querySelectorAll('[name="renewalDate"], [name="maturityDate"]').forEach((input) => {
  input.addEventListener("change", () => fillCdTermDaysFromDates(input.form));
});

$("#expenseForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#expenseStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    const res = await fetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, `Expense recorded (${payload.category}).`, true);
    e.target.description.value = "";
    e.target.amount.value = "";
    loadExpenses();
    loadBooks();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

async function handleLoginSubmit(e) {
  e.preventDefault();
  const portal = e.target.dataset.portal || getPortalFromPath();
  const status = document.querySelector(`[data-login-status="${portal}"]`);
  if (status) {
    status.textContent = "Signing in…";
    status.className = "status";
  }
  if (portal === "platform") {
    try {
      const formData = Object.fromEntries(new FormData(e.target).entries());
      const res = await nativeFetch("/api/platform/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: formData.identifier, password: formData.password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Login failed");
      platformToken = data.token;
      platformUser = data.user;
      showPlatformApp();
      await loadPlatformOrganizations();
      if (status) setFormStatus(status, "", true);
    } catch (err) {
      if (status) setFormStatus(status, err.message, false);
    }
    return;
  }
  try {
    const formData = Object.fromEntries(new FormData(e.target).entries());
    rememberOrgSlug(formData.organizationSlug);
    const res = await nativeFetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...formData, portal }),
    });
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch (_) {
      throw new Error(
        res.status >= 500
          ? "Server is waking up or unavailable. Wait 30 seconds and try again."
          : "Login failed: server returned an unexpected response."
      );
    }
    if (!res.ok) throw new Error(data.error || "Login failed");
    if (data.mfaRequired) {
      let verified = false;
      for (let attempt = 0; attempt < 3 && !verified; attempt++) {
        const code = await appPrompt("", {
          title: "Two-Factor Authentication",
          label: "Enter the 6-Digit Code from Your Authenticator App",
          confirmLabel: "Verify",
          variant: "info",
        });
        if (code == null) throw new Error("Sign-in canceled");
        const vres = await nativeFetch("/api/auth/mfa-verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticket: data.mfaTicket, code: String(code).trim() }),
        });
        const vdata = await vres.json().catch(() => ({}));
        if (vres.ok) {
          data = vdata;
          verified = true;
        } else if (/expired/i.test(String(vdata.error || "")) || attempt === 2) {
          throw new Error(vdata.error || "Verification failed");
        }
      }
      if (!verified) throw new Error("Verification failed");
    }
    sessionToken = data.token;
    currentUser = data.user;
    applyCooperativeTimezone(data.cooperativeTimezone);
    applyCountryProfile(data.countryProfile);
    if (data.mustChangePassword || currentUser.mustChangePassword) {
      showChangePassword();
      if (status) status.textContent = "";
      return;
    }
    showApp();
    applyRoleUi();
    bootstrapApp();
    if (status) setFormStatus(status, "", true);
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  }
}

document.querySelectorAll(".login-form").forEach((form) => {
  form.addEventListener("submit", handleLoginSubmit);
});

function setPlatformForgotMode(on) {
  const loginForm = $("#loginFormPlatform");
  const forgotForm = $("#forgotPasswordFormPlatform");
  if (!loginForm || !forgotForm) return;
  if (on) {
    const typed = loginForm.querySelector("input[name='identifier']")?.value || "";
    const emailField = forgotForm.querySelector("input[name='identifier']");
    if (emailField && !emailField.value) emailField.value = typed;
  }
  loginForm.classList.toggle("hidden", on);
  forgotForm.classList.toggle("hidden", !on);
  $("#platformForgotLink")?.classList.toggle("hidden", on);
  $("#platformForgotBackLink")?.classList.toggle("hidden", !on);
}

$("#platformForgotLink")?.addEventListener("click", (e) => {
  e.preventDefault();
  setPlatformForgotMode(true);
});

$("#platformForgotBackLink")?.addEventListener("click", (e) => {
  e.preventDefault();
  setPlatformForgotMode(false);
});

$("#forgotPasswordFormPlatform")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = document.querySelector(`[data-login-status="platform"]`);
  const { identifier } = Object.fromEntries(new FormData(e.target).entries());
  if (status) {
    status.textContent = "Sending…";
    status.className = "status";
  }
  try {
    const res = await nativeFetch("/api/platform/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: identifier }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not send reset email");
    setFormStatus(
      status,
      "If that email is registered, a reset link is on its way. It expires in 1 hour.",
      true
    );
    e.target.reset();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

document.querySelectorAll(".org-slug-input").forEach((input) => {
  input.addEventListener("change", () => refreshOrganizationPreview(input.value));
  input.addEventListener("blur", () => refreshOrganizationPreview(input.value));
});

function generateOrganizationCodeFromName(name, suffix) {
  const base = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) return "";
  const digits = String(suffix || "").replace(/\D/g, "") || String(100 + Math.floor(Math.random() * 900));
  let candidate = /[0-9]/.test(base) ? base : `${base}-${digits}`;
  if (!/[a-z]/.test(candidate)) candidate = `coop-${candidate}`;
  if (candidate.length < 8) candidate = `${candidate}-${digits}`.replace(/-+/g, "-");
  if (candidate.length > 64) {
    const keep = Math.max(4, 64 - digits.length - 1);
    candidate = `${base.slice(0, keep)}-${digits}`.replace(/-+$/g, "");
  }
  return candidate;
}

function resetRegisterOrganizationForm() {
  const form = $("#registerOrganizationForm");
  if (!form) return;
  form.reset();
  const nameInput = $("#registerCoopName");
  if (nameInput) nameInput.readOnly = false;
  $("#registerNameContinueBtn")?.classList.remove("hidden");
  $("#registerEditNameAfterConfirm")?.classList.add("hidden");
  $("#registerNameConfirm")?.classList.add("hidden");
  $("#registerDetailsAfterName")?.classList.add("hidden");
  const codeStatus = $("#registerCodeActionStatus");
  if (codeStatus) {
    codeStatus.textContent = "";
    codeStatus.className = "status";
  }
  const status = $("#registerStatus");
  if (status) {
    status.textContent = "";
    status.className = "status";
  }
}

function promptRegisterNameConfirm() {
  const name = String($("#registerCoopName")?.value || "").trim();
  const status = $("#registerStatus");
  if (!name) {
    if (status) setFormStatus(status, "Enter the Cooperative name first.", false);
    $("#registerCoopName")?.focus();
    return;
  }
  if (status) {
    status.textContent = "";
    status.className = "status";
  }
  const valueEl = $("#registerNameConfirmValue");
  if (valueEl) valueEl.textContent = name;
  $("#registerNameContinueBtn")?.classList.add("hidden");
  $("#registerEditNameAfterConfirm")?.classList.add("hidden");
  $("#registerDetailsAfterName")?.classList.add("hidden");
  $("#registerNameConfirm")?.classList.remove("hidden");
}

function confirmRegisterCooperativeName() {
  const nameInput = $("#registerCoopName");
  const slugInput = $("#registerOrgSlug");
  const name = String(nameInput?.value || "").trim();
  if (!name || !slugInput) {
    promptRegisterNameConfirm();
    return;
  }
  nameInput.value = name;
  nameInput.readOnly = true;
  slugInput.value = generateOrganizationCodeFromName(name);
  $("#registerNameConfirm")?.classList.add("hidden");
  $("#registerNameContinueBtn")?.classList.add("hidden");
  $("#registerEditNameAfterConfirm")?.classList.remove("hidden");
  $("#registerDetailsAfterName")?.classList.remove("hidden");
  const codeStatus = $("#registerCodeActionStatus");
  if (codeStatus) {
    codeStatus.textContent = "";
    codeStatus.className = "status";
  }
}

function editRegisterCooperativeName() {
  const nameInput = $("#registerCoopName");
  if (nameInput) {
    nameInput.readOnly = false;
    nameInput.focus();
    nameInput.select();
  }
  $("#registerNameConfirm")?.classList.add("hidden");
  $("#registerDetailsAfterName")?.classList.add("hidden");
  $("#registerNameContinueBtn")?.classList.remove("hidden");
  $("#registerEditNameAfterConfirm")?.classList.add("hidden");
  const slugInput = $("#registerOrgSlug");
  if (slugInput) slugInput.value = "";
}

function registerOrgCodeSaveText(name, slug) {
  const origin = window.location.origin;
  return [
    `Cooperative: ${name}`,
    `Organization Code: ${slug}`,
    `Administrator Sign In: ${origin}/admin?org=${encodeURIComponent(slug)}`,
    `Member Sign In: ${origin}/member?org=${encodeURIComponent(slug)}`,
  ].join("\n");
}

async function copyRegisterOrganizationCode() {
  const slug = String($("#registerOrgSlug")?.value || "").trim();
  const status = $("#registerCodeActionStatus");
  if (!slug) {
    setFormStatus(status, "Confirm the Cooperative name to create a code.", false);
    return;
  }
  try {
    await navigator.clipboard.writeText(slug);
    setFormStatus(status, "Organization Code Copied.", true);
  } catch {
    setFormStatus(status, "Could not copy. Select the code and copy it manually.", false);
  }
}

function saveRegisterOrganizationCode() {
  const name = String($("#registerCoopName")?.value || "").trim();
  const slug = String($("#registerOrgSlug")?.value || "").trim();
  const status = $("#registerCodeActionStatus");
  if (!slug) {
    setFormStatus(status, "Confirm the Cooperative name to create a code.", false);
    return;
  }
  const blob = new Blob([registerOrgCodeSaveText(name, slug)], { type: "text/plain" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `${slug}-organization-code.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
  setFormStatus(status, "Organization Code Saved to Your Device.", true);
}

function goToAdminSignInAfterRegister(slug, message) {
  rememberOrgSlug(slug);
  window.history.pushState({}, "", `/admin?org=${encodeURIComponent(slug)}`);
  showLoginForPortal("admin");
  fillOrgSlugInputs(slug, { force: true });
  initLoginFromUrlParams();
  const status = document.querySelector('[data-login-status="admin"]');
  if (status && message) setFormStatus(status, message, true);
}

async function submitRegisterOrganization(form, { retryOnTaken = true } = {}) {
  const status = $("#registerStatus");
  status.textContent = "Creating Cooperative…";
  status.className = "status";
  const payload = Object.fromEntries(new FormData(form).entries());
  const res = await nativeFetch("/api/auth/register-organization", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    if (retryOnTaken && /already registered/i.test(data.error || "")) {
      const slugInput = $("#registerOrgSlug");
      if (slugInput) slugInput.value = generateOrganizationCodeFromName(payload.name);
      return submitRegisterOrganization(form, { retryOnTaken: false });
    }
    throw new Error(data.error);
  }
  return data;
}

$("#registerNameContinueBtn")?.addEventListener("click", promptRegisterNameConfirm);
$("#registerNameConfirmYes")?.addEventListener("click", confirmRegisterCooperativeName);
$("#registerNameConfirmEdit")?.addEventListener("click", editRegisterCooperativeName);
$("#registerEditNameAfterConfirm")?.addEventListener("click", editRegisterCooperativeName);
$("#copyRegisterOrgCode")?.addEventListener("click", copyRegisterOrganizationCode);
$("#saveRegisterOrgCode")?.addEventListener("click", saveRegisterOrganizationCode);

$("#registerCoopName")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  if ($("#registerDetailsAfterName")?.classList.contains("hidden")) {
    promptRegisterNameConfirm();
  }
});

$("#registerOrganizationForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("#registerDetailsAfterName")?.classList.contains("hidden")) {
    promptRegisterNameConfirm();
    return;
  }
  const status = $("#registerStatus");
  try {
    const data = await submitRegisterOrganization(e.target);
    rememberOrgSlug(data.organization.slug);
    let msg = "Cooperative Created. Your Organization Code Is Filled In.";
    if (data.welcomeEmail?.sent) {
      msg += " A welcome email was sent to your administrator email.";
    } else if (data.welcomeEmail && !data.welcomeEmail.skipped) {
      msg += " The welcome email could not be sent; contact support if it does not arrive.";
    }
    if (data.flexxforms?.provisioned) {
      msg += " FlexxForms workspace is ready under Manage Forms & Documents.";
    } else if (data.flexxforms?.provisionError || data.flexxforms?.message) {
      msg += ` ${data.flexxforms.message || "FlexxForms setup failed: use Retry FlexxForms Setup in Manage Forms & Documents."}`;
    }
    goToAdminSignInAfterRegister(data.organization.slug, msg);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#changePasswordBtn")?.addEventListener("click", () => showChangePassword(true));
$("#changePasswordCancel")?.addEventListener("click", (e) => {
  e.preventDefault();
  showApp();
});

$("#changePasswordForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#changePasswordStatus");
  status.textContent = "Saving…";
  status.className = "status";
  try {
    const payload = Object.fromEntries(new FormData(e.target).entries());
    if (payload.newPassword !== payload.confirmPassword) {
      throw new Error("New passwords do not match");
    }
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currentPassword: payload.currentPassword,
        newPassword: payload.newPassword,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    currentUser = data.user;
    showApp();
    applyRoleUi();
    bootstrapApp();
    setFormStatus(status, "Password Updated.", true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#setPasswordForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#setPasswordStatus");
  const payload = Object.fromEntries(new FormData(e.target).entries());
  if (payload.password !== payload.confirmPassword) {
    setFormStatus(status, "Passwords do not match.", false);
    return;
  }
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";
  const org = params.get("org") || "";
  const isPlatform = params.get("scope") === "platform";
  setFormStatus(status, "Saving…", true);
  try {
    const res = await fetch(isPlatform ? "/api/platform/auth/reset-password" : "/api/auth/set-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        isPlatform
          ? { token, password: payload.password }
          : { token, password: payload.password, organizationSlug: org }
      ),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not set password");
    setFormStatus(status, "Password saved. You can now sign in.", true);
    const link = $("#setPasswordSignInLink");
    if (link) {
      if (isPlatform) {
        link.href = "/platform";
        link.textContent = "Go to Platform Sign In";
      } else {
        link.href = `/member${data.organizationSlug ? `?org=${encodeURIComponent(data.organizationSlug)}` : ""}`;
      }
      link.classList.remove("hidden");
    }
    e.target.reset();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#logoutBtn")?.addEventListener("click", async () => {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch (_) {}
  sessionToken = "";
  currentUser = null;
  localStorage.removeItem(SESSION_KEY);
  showLoginForPortal(getPortalFromPath());
});

$("#provisionMembersBtn")?.addEventListener("click", async () => {
  const status = $("#provisionMembersStatus");
  if (
    !(await appConfirm(
      "Create member portal logins for all members without accounts? Temporary passwords will be generated.",
      { title: "Generate Member Credentials", variant: "warning", confirmLabel: "Generate" }
    ))
  ) {
    return;
  }
  status.textContent = "Generating credentials…";
  status.className = "status";
  try {
    const res = await fetch("/api/users/provision-members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const created = data.created?.length || 0;
    const skipped = data.skipped?.length || 0;
    let message = `Created ${created} account(s)`;
    if (skipped) message += `, skipped ${skipped}`;
    if (data.exportFileName) {
      message += `. Saved to data/exports/${data.exportFileName}`;
    }
    if (created && data.created) {
      const preview = data.created
        .slice(0, 5)
        .map((row) => `${row.memberName}: ${row.username}/${row.tempPassword}`)
        .join("; ");
      message += `. ${preview}${created > 5 ? "…" : ""}`;
    }
    setFormStatus(status, message, true);
    loadUsers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#downloadCredentialsBtn")?.addEventListener("click", async () => {
  const status = $("#provisionMembersStatus");
  try {
    const res = await fetch("/api/users/member-credentials-export");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match?.[1] || "member-credentials.csv";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
    if (status) setFormStatus(status, `Downloaded ${fileName}`, true);
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
    else void appAlert(err.message, { title: "Error", variant: "danger" });
  }
});

$("#createUserForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#createUserStatus");
  status.textContent = "Creating account…";
  status.className = "status";
  try {
    const payload = formJson(e.target);
    if (payload.role !== "member") {
      delete payload.memberId;
      delete payload.username;
    } else if (!payload.username) {
      throw new Error("Member accounts require a username");
    }
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setFormStatus(status, `Account created for ${payload.email}.`, true);
    e.target.reset();
    loadUsers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#refreshUsers")?.addEventListener("click", () => loadUsers());

async function resetUserMfa(btn) {
  const userId = btn.dataset.resetMfa;
  const email = btn.dataset.userEmail || "this account";
  const ok = await appConfirm(
    `Turn Off Two-Factor Authentication for ${email}? Use This If They Lost Their Authenticator.`,
    { title: "Reset Two-Factor", confirmLabel: "Reset", variant: "warning" }
  );
  if (!ok) return;
  btn.disabled = true;
  try {
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}/reset-mfa`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Reset failed");
    appToast("Two-Factor Reset for That Account.", { variant: "success" });
    loadUsers();
  } catch (err) {
    btn.disabled = false;
    void appAlert(err.message, { title: "Error", variant: "danger" });
  }
}

let mfaSetupSecret = null;

function renderMfaState(mfa) {
  const status = $("#mfaStatusLine");
  const enabledView = $("#mfaEnabledView");
  const disabledView = $("#mfaDisabledView");
  const setupView = $("#mfaSetupView");
  if (!status || !enabledView || !disabledView || !setupView) return;
  setupView.classList.add("hidden");
  if (mfa?.enabled) {
    enabledView.classList.remove("hidden");
    disabledView.classList.add("hidden");
    status.textContent = "";
  } else {
    enabledView.classList.add("hidden");
    disabledView.classList.remove("hidden");
    status.textContent = mfa?.eligible === false
      ? "Two-Factor Is Available for Admin and Staff Accounts."
      : "";
  }
}

async function loadSecurityPanel() {
  const status = $("#mfaStatusLine");
  try {
    const res = await fetch("/api/mfa/status");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load security settings");
    renderMfaState(data);
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  }
}

$("#refreshSecurity")?.addEventListener("click", () => loadSecurityPanel());

$("#mfaEnableBtn")?.addEventListener("click", async () => {
  const status = $("#mfaSetupStatus");
  try {
    const res = await fetch("/api/mfa/start", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not start setup");
    mfaSetupSecret = data.secret;
    $("#mfaSecretCode").textContent = data.secret;
    $("#mfaOtpauthLink").href = data.otpauthUri;
    $("#mfaDisabledView").classList.add("hidden");
    $("#mfaEnabledView").classList.add("hidden");
    $("#mfaSetupView").classList.remove("hidden");
    if (status) status.textContent = "";
  } catch (err) {
    const line = $("#mfaStatusLine");
    if (line) setFormStatus(line, err.message, false);
  }
});

$("#mfaCancelSetupBtn")?.addEventListener("click", () => {
  mfaSetupSecret = null;
  loadSecurityPanel();
});

$("#mfaConfirmForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#mfaSetupStatus");
  const code = String(new FormData(e.target).get("code") || "").trim();
  try {
    const res = await fetch("/api/mfa/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Confirmation failed");
    mfaSetupSecret = null;
    appToast("Two-Factor Authentication Is On. Keep Your Authenticator Safe.", {
      variant: "success",
    });
    loadSecurityPanel();
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  }
});

$("#mfaDisableBtn")?.addEventListener("click", async () => {
  const password = await appPrompt("", {
    title: "Turn Off Two-Factor",
    label: "Enter Your Current Password to Confirm",
    confirmLabel: "Turn Off",
    variant: "warning",
  });
  if (password == null) return;
  const status = $("#mfaStatusLine");
  try {
    const res = await fetch("/api/mfa/disable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not turn off");
    appToast("Two-Factor Authentication Is Off.", { variant: "success" });
    loadSecurityPanel();
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  }
});

async function downloadDataBackup(encrypted) {
  const status = $("#dataBackupStatus");
  const passphrase = $("#dataBackupPassphrase")?.value || "";
  const btn = encrypted ? $("#downloadDataBackupBtn") : $("#downloadDataBackupPlainBtn");
  if (encrypted && passphrase.length < 8) {
    if (status) setFormStatus(status, "Enter a passphrase of at least 8 characters for the encrypted backup.", false);
    return;
  }
  setButtonBusy(btn, true, "Preparing…");
  if (status) setFormStatus(status, "Preparing backup…", true);
  try {
    const res = encrypted
      ? await fetch("/api/admin/data-backup/encrypted", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passphrase }),
        })
      : await fetch("/api/admin/data-backup");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Backup failed");
    }
    const blob = await res.blob();
    const filename = parseAttachmentFilename(
      res,
      encrypted ? "peerfinance-backup.db.enc" : "peerfinance-backup.db"
    );
    await saveDownloadBlob(blob, filename);
    if (status) {
      setFormStatus(
        status,
        encrypted
          ? `Downloaded ${filename} — keep the passphrase safe, it is required to restore.`
          : `Downloaded ${filename}`,
        true
      );
    }
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
    else void appAlert(err.message, { title: "Error", variant: "danger" });
  } finally {
    setButtonBusy(btn, false);
  }
}

$("#downloadDataBackupBtn")?.addEventListener("click", () => downloadDataBackup(true));
$("#downloadDataBackupPlainBtn")?.addEventListener("click", () => downloadDataBackup(false));

async function previewDataRestore() {
  const form = $("#dataRestoreForm");
  const status = $("#dataRestoreStatus");
  const preview = $("#dataRestorePreview");
  const file = form?.database?.files?.[0];
  if (!file) {
    if (status) setFormStatus(status, "Choose a .db backup file first.", false);
    return;
  }
  const btn = $("#previewDataRestoreBtn");
  setButtonBusy(btn, true, "Previewing…");
  if (status) setFormStatus(status, "Checking upload…", true);
  try {
    const fd = new FormData();
    fd.append("database", file);
    const passphrase = form?.passphrase?.value || "";
    if (passphrase) fd.append("passphrase", passphrase);
    const res = await fetch("/api/admin/data-restore/preview", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Preview failed");
    if (preview) {
      preview.textContent = JSON.stringify(data, null, 2);
      preview.classList.remove("hidden");
    }
    const up = data.upload || {};
    const live = data.live || {};
    if (status) {
      setFormStatus(
        status,
        `Upload: ${up.bankImport ?? ":"} bank rows, integrity ${up.integrityOk ? "ok" : "failed"}. Live: ${live.bankImport ?? ":"} bank rows.`,
        true
      );
    }
  } catch (err) {
    if (preview) preview.classList.add("hidden");
    if (status) setFormStatus(status, err.message, false);
  } finally {
    setButtonBusy(btn, false);
  }
}

function bindChosenFileName(inputId, nameId) {
  $(`#${inputId}`)?.addEventListener("change", () => {
    const nameEl = $(`#${nameId}`);
    if (nameEl) nameEl.textContent = $(`#${inputId}`)?.files?.[0]?.name || "";
  });
}
bindChosenFileName("dataRestoreFile", "dataRestoreFileName");
bindChosenFileName("bankAppendFile", "bankAppendFileName");
bindChosenFileName("bankImportFile", "bankImportFileName");
bindChosenFileName("bankAccountImportFile", "bankAccountImportFileName");
bindChosenFileName("memberImportFile", "memberImportFileName");
bindChosenFileName("spreadsheetFile", "spreadsheetFileName");
bindChosenFileName("wpformsFile", "wpformsFileName");
bindChosenFileName("scheduleFile", "scheduleFileName");
bindChosenFileName("distributionBulkFile", "distributionBulkFileName");

$("#previewDataRestoreBtn")?.addEventListener("click", previewDataRestore);

async function loadEmailSenderIdentity() {
  const el = $("#emailSenderIdentity");
  if (!el || currentUser?.role !== "admin") return;
  try {
    const res = await fetch("/api/cooperative/email-sender");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load sender");
    if (!data.configured) {
      el.textContent = "not configured on this server";
      return;
    }
    const s = data.sender || {};
    el.textContent = `${s.fromName || "?"} <${s.from || "?"}>${
      s.replyTo ? ` · replies to ${s.replyTo}` : ""
    }`;
  } catch (err) {
    el.textContent = err.message;
  }
}

$("#sendTestEmailBtn")?.addEventListener("click", async () => {
  const status = $("#testEmailStatus");
  const to = String($("#testEmailAddress")?.value || "").trim();
  if (!to.includes("@")) {
    setFormStatus(status, "Enter a valid email address.", false);
    return;
  }
  try {
    const res = await fetch("/api/cooperative/test-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Send failed");
    setFormStatus(
      status,
      `Test email sent to ${to} as "${data.sender?.fromName} <${data.sender?.from}>". Check that inbox.`,
      true
    );
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#dataRestoreForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const status = $("#dataRestoreStatus");
  const file = form.database?.files?.[0];
  if (!file) {
    if (status) setFormStatus(status, "Choose a .db backup file first.", false);
    return;
  }
  if (!form.confirmRestore?.checked) {
    if (status) setFormStatus(status, "Check the confirmation box before restoring.", false);
    return;
  }
  const proceed = await appConfirm(
    "Restore will replace the live Cooperative database with your upload. Continue?",
    { title: "Restore Database", variant: "danger", confirmLabel: "Restore" }
  );
  if (!proceed) return;

  const submitBtn = form.querySelector('button[type="submit"]');
  setButtonBusy(submitBtn, true, "Restoring…");
  if (status) setFormStatus(status, "Restoring database…", true);
  try {
    const fd = new FormData(form);
    fd.set("confirmRestore", "true");
    const res = await fetch("/api/admin/data-restore", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Restore failed");
    if (status)
      setFormStatus(
        status,
        (data.message || "Database restored.") + " Reloading…",
        true
      );
    form.reset();
    $("#dataRestorePreview")?.classList.add("hidden");
    setTimeout(() => window.location.reload(), 1500);
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  } finally {
    setButtonBusy(submitBtn, false);
  }
});

async function runNormalizeProfilesPreview() {
  const status = $("#normalizeProfilesStatus");
  const preview = $("#normalizeProfilesPreview");
  const btn = $("#previewNormalizeProfilesBtn");
  setButtonBusy(btn, true, "Previewing…");
  if (status) setFormStatus(status, "Scanning profiles…", true);
  try {
    const res = await fetch("/api/admin/maintenance/normalize-profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apply: false }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Preview failed");
    if (preview) {
      preview.textContent = JSON.stringify(data.preview || [], null, 2);
      preview.classList.toggle("hidden", !(data.preview || []).length);
    }
    if (status) setFormStatus(status, data.message || "Preview complete.", true);
  } catch (err) {
    if (preview) preview.classList.add("hidden");
    if (status) setFormStatus(status, err.message, false);
  } finally {
    setButtonBusy(btn, false);
  }
}

$("#previewNormalizeProfilesBtn")?.addEventListener("click", runNormalizeProfilesPreview);

$("#applyNormalizeProfilesBtn")?.addEventListener("click", async () => {
  const status = $("#normalizeProfilesStatus");
  const proceed = await appConfirm(
    "Apply Title Case formatting to member profiles on the live database?",
    { title: "Normalize Profiles", variant: "warning", confirmLabel: "Apply" }
  );
  if (!proceed) return;
  const btn = $("#applyNormalizeProfilesBtn");
  setButtonBusy(btn, true, "Applying…");
  if (status) setFormStatus(status, "Applying…", true);
  try {
    const res = await fetch("/api/admin/maintenance/normalize-profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apply: true }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Apply failed");
    if (status) setFormStatus(status, data.message || "Profiles updated.", true);
    $("#normalizeProfilesPreview")?.classList.add("hidden");
    loadMembers();
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  } finally {
    setButtonBusy(btn, false);
  }
});

$("#loanReferenceFile")?.addEventListener("change", (e) => {
  const name = e.target.files?.[0]?.name || "";
  const el = $("#loanReferenceFileName");
  if (el) el.textContent = name;
});

$("#uploadLoanReferenceBtn")?.addEventListener("click", async () => {
  const status = $("#loanReferenceStatus");
  const input = $("#loanReferenceFile");
  const btn = $("#uploadLoanReferenceBtn");
  if (!input?.files?.length) {
    if (status) setFormStatus(status, "Choose a workbook file first.", false);
    return;
  }
  setButtonBusy(btn, true, "Uploading…");
  if (status) setFormStatus(status, "Uploading…", true);
  try {
    const fd = new FormData();
    fd.append("file", input.files[0]);
    const res = await fetch("/api/loan-reference/workbook", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Upload failed");
    if (status) setFormStatus(status, "Reference workbook saved for this Cooperative.", true);
    input.value = "";
    const nameEl = $("#loanReferenceFileName");
    if (nameEl) nameEl.textContent = "";
  } catch (err) {
    if (status) setFormStatus(status, err.message, false);
  } finally {
    setButtonBusy(btn, false);
  }
});
$("#refreshMyAccount")?.addEventListener("click", () => loadMyAccount());

$("#toggleMyAccountDescriptions")?.addEventListener("click", (e) => {
  const panel = $("#panel-my-account");
  const btn = e.currentTarget;
  if (!panel || !btn) return;
  const expanded = panel.classList.toggle("show-descriptions");
  btn.setAttribute("aria-pressed", expanded ? "true" : "false");
  btn.textContent = expanded ? "Hide Descriptions" : "Show Descriptions";
});
$("#downloadMyDepositStatement")?.addEventListener("click", async () => {
  try {
    const monthSelect = $("#myDepositStatementMonth");
    const value = monthSelect?.value || "";
    const [year, month] = value.split("-").map(Number);
    if (!year || !month) {
      void appAlert("Select a statement month first.", {
        title: "Month Required",
        variant: "warning",
      });
      return;
    }
    const res = await fetch(`/api/me/deposit-statement?year=${year}&month=${month}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `contributions-statement-${year}-${String(month).padStart(2, "0")}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    void appAlert(err.message, { title: "Error", variant: "danger" });
  }
});

$("#platformLogoutBtn")?.addEventListener("click", async () => {
  try {
    await fetch("/api/platform/auth/logout", { method: "POST" });
  } catch (_) {}
  platformToken = "";
  platformUser = null;
  localStorage.removeItem(PLATFORM_SESSION_KEY);
  showLoginForPortal("platform");
});

$("#refreshPlatformOrgs")?.addEventListener("click", loadPlatformOrganizations);

$("#platformOrgsBody")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-platform-action]");
  if (!btn) return;
  platformOrgAction(btn.dataset.platformAction, btn.dataset.slug);
});

$("#platformCheckPaymentForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const statusEl = $("#platformCheckPaymentStatus");
  if (statusEl) {
    statusEl.textContent = "Recording check payment…";
    statusEl.className = "status";
  }
  try {
    const payload = Object.fromEntries(new FormData(e.target).entries());
    const slug = payload.slug;
    const res = await fetch(`/api/platform/organizations/${encodeURIComponent(slug)}/check-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to record payment");
    if (statusEl) setFormStatus(statusEl, `Check recorded for ${slug}. Subscription is active.`, true);
    e.target.reset();
    await loadPlatformOrganizations();
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
});

$("#platformNgBankDetailsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const statusEl = $("#platformNgBankDetailsStatus");
  const details = $("#platformNgBankDetails")?.value?.trim() || "";
  if (statusEl) statusEl.textContent = "";
  try {
    const res = await fetch("/api/platform/ng-bank-transfer-details", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ details }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to save");
    if (statusEl) setFormStatus(statusEl, "Bank transfer details saved.", true);
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
});

$("#platformChangePasswordForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const statusEl = $("#platformChangePasswordStatus");
  const payload = Object.fromEntries(new FormData(e.target).entries());
  if (statusEl) statusEl.textContent = "";
  if (payload.newPassword !== payload.confirmPassword) {
    if (statusEl) setFormStatus(statusEl, "New passwords do not match.", false);
    return;
  }
  try {
    const res = await fetch("/api/platform/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currentPassword: payload.currentPassword,
        newPassword: payload.newPassword,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Failed to change password");
    platformToken = "";
    platformUser = null;
    localStorage.removeItem(PLATFORM_SESSION_KEY);
    hideAllScreens();
    $("#loginScreenPlatform")?.classList.remove("hidden");
    const status = document.querySelector('[data-login-status="platform"]');
    if (status) setFormStatus(status, "Password updated. Sign in with your new password.", true);
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
});

$("#payMonthlyStripe")?.addEventListener("click", () => startStripeCheckout("monthly"));
$("#payQuarterlyStripe")?.addEventListener("click", () => startStripeCheckout("quarterly"));
$("#payAnnualStripe")?.addEventListener("click", () => startStripeCheckout("annual"));
$("#openStripePortal")?.addEventListener("click", openStripeBillingPortal);
$("#requestCheckPayment")?.addEventListener("click", () => {
  if (billingPaymentRail === "bank_transfer") {
    showBankTransferInstructions(null);
    return;
  }
  requestTenantCheckPayment();
});
$("#refreshPlatformSubscription")?.addEventListener("click", loadPlatformSubscriptionPanel);

function syncPublicPagesExternalFields() {
  const aboutUrl = $("#publicAboutExternalUrl")?.value?.trim() || "";
  const bylawsUrl = $("#publicBylawsExternalUrl")?.value?.trim() || "";
  $("#publicAboutContentFields")?.classList.toggle("is-disabled", Boolean(aboutUrl));
  $("#publicBylawsContentFields")?.classList.toggle("is-disabled", Boolean(bylawsUrl));
}

function renderPublicPagesAdmin(data) {
  const linksEl = $("#publicPagesLinks");
  const aboutPlainText = $("#publicAboutPlainText");
  const aboutExternalUrl = $("#publicAboutExternalUrl");
  const aboutPublished = $("#publicAboutPublished");
  const bylawsPlainText = $("#publicBylawsPlainText");
  const bylawsExternalUrl = $("#publicBylawsExternalUrl");
  const bylawsPublished = $("#publicBylawsPublished");
  const bylawsStatus = $("#publicBylawsFileStatus");
  const imagesList = $("#publicAboutImagesList");
  if (!data) return;
  if (linksEl) {
    const pageLink = (url, label) =>
      `<a class="btn public-page-link" href="${escapeHtml(url)}" target="_blank" rel="noopener"><span>${label}</span><span class="public-page-link-icon" aria-hidden="true">&#8599;</span></a>`;
    const applyLink = data.publicApplyUrl ? pageLink(data.publicApplyUrl, "Apply for Membership") : "";
    linksEl.innerHTML = `<span class="public-pages-links-label">Public Links:</span>${pageLink(data.publicAboutUrl, "About Us")}${pageLink(data.publicBylawsUrl, "Bylaws")}${applyLink}`;
  }
  if (aboutExternalUrl && document.activeElement !== aboutExternalUrl) {
    aboutExternalUrl.value = data.aboutExternalUrl || "";
  }
  if (bylawsExternalUrl && document.activeElement !== bylawsExternalUrl) {
    bylawsExternalUrl.value = data.bylawsExternalUrl || "";
  }
  if (aboutPlainText && document.activeElement !== aboutPlainText) {
    aboutPlainText.value = data.aboutPlainText || "";
  }
  if (bylawsPlainText && document.activeElement !== bylawsPlainText) {
    bylawsPlainText.value = data.bylawsPlainText || "";
  }
  if (aboutPublished) aboutPublished.checked = !!data.aboutPublished;
  if (bylawsPublished) bylawsPublished.checked = !!data.bylawsPublished;
  if (bylawsStatus) {
    if (data.bylawsOnDisk) {
      bylawsStatus.textContent = `Optional PDF on file: ${data.bylawsFilename}. Plain text above is used for the public page when saved.`;
    } else {
      bylawsStatus.textContent = "Optional PDF: not uploaded yet.";
    }
  }
  if (imagesList) renderAboutImagesList(data, imagesList);
  syncPublicPagesExternalFields();
}

function renderAboutImagesList(data, imagesList) {
  if (!imagesList) imagesList = $("#publicAboutImagesList");
  if (!imagesList) return;
  if (!data.images?.length) {
    imagesList.innerHTML = '<li class="subtle">No images uploaded yet.</li>';
    return;
  }
  imagesList.innerHTML = data.images
    .map(
      (img) => `<li>
        <img src="${escapeHtml(img.url)}" alt="" class="public-admin-thumb" />
        <span>${escapeHtml(img.filename)}</span>
        <button type="button" class="btn btn-small" data-delete-public-image="${escapeHtml(img.filename)}">Remove</button>
      </li>`
    )
    .join("");
}

async function loadPublicPagesPanel() {
  if (currentUser?.role !== "admin") return;
  const statusEl = $("#publicPagesStatus");
  try {
    const res = await fetch("/api/books/public-pages");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load public pages");
    renderPublicPagesAdmin(data);
    if (statusEl) statusEl.textContent = "";
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function savePublicAboutPage() {
  const statusEl = $("#publicPagesStatus");
  try {
    const res = await fetch("/api/books/public-pages/about", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plainText: $("#publicAboutPlainText")?.value || "",
        externalUrl: $("#publicAboutExternalUrl")?.value?.trim() || "",
        published: $("#publicAboutPublished")?.checked,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to save About page");
    renderPublicPagesAdmin(data);
    if (statusEl) setFormStatus(statusEl, "About page saved.", true);
    if (currentUser?.organizationSlug) refreshPublicOrgLinks(currentUser.organizationSlug);
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function savePublicBylawsSettings() {
  const statusEl = $("#publicPagesStatus");
  try {
    const res = await fetch("/api/books/public-pages/bylaws", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plainText: $("#publicBylawsPlainText")?.value || "",
        externalUrl: $("#publicBylawsExternalUrl")?.value?.trim() || "",
        published: $("#publicBylawsPublished")?.checked,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to save bylaws page");
    renderPublicPagesAdmin(data);
    if (statusEl) setFormStatus(statusEl, "Bylaws page saved.", true);
    if (currentUser?.organizationSlug) refreshPublicOrgLinks(currentUser.organizationSlug);
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function uploadPublicBylaws(file) {
  const statusEl = $("#publicPagesStatus");
  if (!file) return;
  const form = new FormData();
  form.append("file", file);
  try {
    const res = await fetch("/api/books/public-pages/bylaws", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Upload failed");
    renderPublicPagesAdmin(data);
    if (statusEl) setFormStatus(statusEl, "Bylaws PDF uploaded.", true);
    if (currentUser?.organizationSlug) refreshPublicOrgLinks(currentUser.organizationSlug);
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function uploadPublicAboutImage(file) {
  const statusEl = $("#publicPagesStatus");
  if (!file) return;
  const form = new FormData();
  form.append("file", file);
  try {
    const res = await fetch("/api/books/public-pages/about/images", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Upload failed");
    renderAboutImagesList(data);
    if (statusEl) setFormStatus(statusEl, "Image uploaded.", true);
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

async function deletePublicAboutImage(filename) {
  const statusEl = $("#publicPagesStatus");
  try {
    const res = await fetch(
      `/api/books/public-pages/about/images/${encodeURIComponent(filename)}`,
      { method: "DELETE" }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Delete failed");
    renderAboutImagesList(data);
    if (statusEl) setFormStatus(statusEl, "Image removed.", true);
  } catch (err) {
    if (statusEl) setFormStatus(statusEl, err.message, false);
  }
}

function setPublicPageStatus(message, ok = false) {
  const statusEl = $("#publicPageStatus");
  if (!statusEl) return;
  statusEl.classList.remove("hidden");
  setFormStatus(statusEl, message, ok);
}

function setPublicPageBranding(organizationName, pageLabel) {
  const orgName = String(organizationName || "").trim();
  const orgEl = $("#publicOrgName");
  if (orgEl) orgName ? (orgEl.textContent = orgName) : (orgEl.textContent = "");
  const pageTitle = $("#publicPageTitle");
  if (pageTitle && pageLabel) pageTitle.textContent = pageLabel;
  document.title = orgName ? `${orgName}: ${pageLabel}` : pageLabel;
}

async function loadPublicAboutPage(slug) {
  const article = $("#publicAboutArticle");
  const bylawsSection = $("#publicBylawsSection");
  article?.classList.remove("hidden");
  bylawsSection?.classList.add("hidden");
  try {
    const res = await nativeFetch(`/api/public/organizations/${encodeURIComponent(slug)}/about`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "About page not available");
    if (data.externalUrl) {
      window.location.replace(data.externalUrl);
      return;
    }
    setPublicPageBranding(data.organization?.name || slug, "About Us");
    if (article) article.innerHTML = data.html || "";
    $("#publicPageStatus")?.classList.add("hidden");
  } catch (err) {
    if (article) article.innerHTML = "";
    setPublicPageStatus(err.message, false);
  }
}

async function loadPublicBylawsPage(slug) {
  const article = $("#publicAboutArticle");
  const bylawsSection = $("#publicBylawsSection");
  const frame = $("#publicBylawsFrame");
  const download = $("#publicBylawsDownload");
  const aboutLink = $("#publicBylawsAboutLink");
  article?.classList.add("hidden");
  bylawsSection?.classList.remove("hidden");
  try {
    const res = await nativeFetch(`/api/public/organizations/${encodeURIComponent(slug)}/bylaws`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Bylaws not available");
    if (data.externalUrl) {
      window.location.replace(data.externalUrl);
      return;
    }
    setPublicPageBranding(data.organization?.name || slug, "Bylaws");
    if (data.mode === "html") {
      article?.classList.remove("hidden");
      bylawsSection?.classList.add("hidden");
      if (article) article.innerHTML = data.html || "";
      if (frame) frame.removeAttribute("src");
    } else {
      article?.classList.add("hidden");
      bylawsSection?.classList.remove("hidden");
      const docUrl = data.downloadUrl;
      if (frame && docUrl) frame.src = docUrl;
      if (download && docUrl) download.href = docUrl;
    }
    if (aboutLink) aboutLink.href = `/c/${encodeURIComponent(slug)}/about`;
    $("#publicPageStatus")?.classList.add("hidden");
  } catch (err) {
    if (frame) frame.removeAttribute("src");
    setPublicPageStatus(err.message, false);
  }
}

function wirePublicHeaderNav(slug, activePage) {
  const aboutHref = `/c/${encodeURIComponent(slug)}/about`;
  const bylawsHref = `/c/${encodeURIComponent(slug)}/bylaws`;
  const aboutNav = $("#publicNavAbout");
  const bylawsNav = $("#publicNavBylaws");
  if (aboutNav) {
    aboutNav.href = aboutHref;
    aboutNav.classList.toggle("active", activePage === "about");
  }
  if (bylawsNav) {
    bylawsNav.href = bylawsHref;
    bylawsNav.classList.toggle("active", activePage === "bylaws");
  }
}

async function bootstrapPublicApp() {
  const info = getPublicPageInfo();
  if (!info) return;
  showPublicShell();
  wirePublicHeaderNav(info.slug, info.page);
  if (info.page === "bylaws") await loadPublicBylawsPage(info.slug);
  else await loadPublicAboutPage(info.slug);
}

$("#savePublicAbout")?.addEventListener("click", savePublicAboutPage);
$("#savePublicBylawsSettings")?.addEventListener("click", savePublicBylawsSettings);
$("#publicAboutExternalUrl")?.addEventListener("input", syncPublicPagesExternalFields);
$("#publicBylawsExternalUrl")?.addEventListener("input", syncPublicPagesExternalFields);
$("#publicBylawsUpload")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  uploadPublicBylaws(file);
  e.target.value = "";
});
$("#publicAboutImageUpload")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  uploadPublicAboutImage(file);
  e.target.value = "";
});
$("#publicAboutImagesList")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-delete-public-image]");
  if (!btn) return;
  deletePublicAboutImage(btn.dataset.deletePublicImage);
});

document.querySelectorAll(".org-slug-input").forEach((input) => {
  input.addEventListener("input", () => refreshPublicOrgLinks(input.value));
});

let activeLoanAgreementsId = null;

let flexxFormsProvisioned = false;

const FLEXXFORMS_FORM_ASSIGN_TARGETS = [
  { inputId: "ffMembershipFormId", label: "Membership Application", kind: "membership" },
  { inputId: "ffLoanFormId", label: "Loan Application", kind: "loan" },
];

const FLEXXFORMS_DOCUMENT_ASSIGN_TARGETS = [
  { inputId: "ffGuarantorMasterDocId", label: "Guarantor Master Document", kind: "guarantor" },
  { inputId: "ffBorrowerMasterDocId", label: "Borrower Master Document", kind: "borrower" },
];

const FLEXXFORMS_ASSIGN_TARGETS = [
  ...FLEXXFORMS_FORM_ASSIGN_TARGETS,
  ...FLEXXFORMS_DOCUMENT_ASSIGN_TARGETS,
];

function inferPublishedFormKind(name) {
  const n = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const hasLoan = /\bloan\b/.test(n) || n.includes("e loan") || n.includes("eloan");
  const hasJoin =
    /\bjoin\b/.test(n) ||
    /\bmembership\b/.test(n) ||
    /\bmember\b/.test(n) ||
    /\bcooperative\b/.test(n);
  if (hasLoan && !hasJoin) return "loan";
  if (hasJoin && !hasLoan) return "membership";
  if (hasLoan) return "loan";
  return "unknown";
}

function inferPublishedDocumentKind(name) {
  const n = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (/\bguarantor\b|\bguarantee\b|\bguaranty\b/.test(n)) return "guarantor";
  if (/\bborrower\b/.test(n)) return "borrower";
  if (/\bagreement\b|\bloan\b/.test(n)) return "borrower";
  return "unknown";
}

function siblingAssignInputIds(inputId) {
  const formIds = FLEXXFORMS_FORM_ASSIGN_TARGETS.map((t) => t.inputId);
  const docIds = FLEXXFORMS_DOCUMENT_ASSIGN_TARGETS.map((t) => t.inputId);
  if (formIds.includes(inputId)) return formIds.filter((id) => id !== inputId);
  if (docIds.includes(inputId)) return docIds.filter((id) => id !== inputId);
  return [];
}

function getFlexxFormsFieldValues() {
  return Object.fromEntries(
    FLEXXFORMS_ASSIGN_TARGETS.map(({ inputId }) => [inputId, String($("#" + inputId)?.value || "").trim()])
  );
}

function refreshFlexxFormsAssignButtons() {
  const values = getFlexxFormsFieldValues();
  document.querySelectorAll(".flexxforms-assign-btn").forEach((btn) => {
    const inputId = btn.dataset.inputId;
    const formId = btn.dataset.formId;
    const linked = Boolean(formId && values[inputId] === formId);
    btn.classList.toggle("is-linked", linked);
    btn.textContent = linked ? `${btn.dataset.label}: Linked` : `Use as ${btn.dataset.label}`;
  });
}

function assignFlexxFormToField(inputId, formId, label, statusEl) {
  const input = $("#" + inputId);
  if (!input) return;
  input.value = formId;
  for (const otherId of siblingAssignInputIds(inputId)) {
    const other = $("#" + otherId);
    if (other && String(other.value || "").trim() === formId) {
      other.value = "";
    }
  }
  input.classList.add("is-assigned");
  window.setTimeout(() => input.classList.remove("is-assigned"), 1600);
  refreshFlexxFormsAssignButtons();
  if (statusEl) {
    setFormStatus(
      statusEl,
      `This form is set as ${label}. Click Save Form & Document Ids when you are done.`,
      true
    );
  }
}

function renderFlexxFormsCatalogItem(item, typeLabel, assignTarget) {
  const id = item.id || item.formId || item.form_id || item.templateId || "";
  const name = item.name || item.title || item.slug || "Untitled";
  const assignButton = assignTarget
    ? `<button type="button" class="btn small flexxforms-assign-btn" data-input-id="${escapeHtml(assignTarget.inputId)}" data-form-id="${escapeHtml(id)}" data-label="${escapeHtml(assignTarget.label)}">Use as ${escapeHtml(assignTarget.label)}</button>`
    : "";
  return `<article class="flexxforms-catalog-item">
    <div class="flexxforms-catalog-item-main">
      <strong class="flexxforms-catalog-item-title">${escapeHtml(name)}</strong>
      <span class="badge">${escapeHtml(typeLabel)}</span>
    </div>
    <div class="flexxforms-catalog-item-actions">
      ${assignButton}
    </div>
  </article>`;
}

function renderFlexxFormsCatalogGroup(title, items, typeLabel, kind, targets) {
  if (!items.length) return "";
  const target = targets.find((t) => t.kind === kind) || null;
  return `<p class="subtle flexxforms-catalog-group-title">${escapeHtml(title)}</p>${items
    .map((item) => renderFlexxFormsCatalogItem(item, typeLabel, target))
    .join("")}`;
}

function renderFlexxFormsCatalog(forms, templates, statusEl) {
  const section = $("#flexxformsCatalogSection");
  const picker = $("#flexxformsFormsPicker");
  if (!section || !picker) return;

  const formItems = Array.isArray(forms) ? forms : [];
  const templateItems = Array.isArray(templates) ? templates : [];
  section.classList.remove("hidden");

  if (!formItems.length && !templateItems.length) {
    picker.innerHTML =
      '<p class="flexxforms-catalog-empty hint">Nothing published in FlexxForms yet. Publish a form or master document in FlexxForms, then load again.</p>';
    return;
  }

  const membershipForms = formItems.filter((f) => inferPublishedFormKind(f.name || f.title) === "membership");
  const loanForms = formItems.filter((f) => inferPublishedFormKind(f.name || f.title) === "loan");
  const otherForms = formItems.filter((f) => inferPublishedFormKind(f.name || f.title) === "unknown");
  const guarantorDocs = templateItems.filter(
    (t) => inferPublishedDocumentKind(t.name || t.title) === "guarantor"
  );
  const borrowerDocs = templateItems.filter(
    (t) => inferPublishedDocumentKind(t.name || t.title) === "borrower"
  );
  const otherDocs = templateItems.filter((t) => inferPublishedDocumentKind(t.name || t.title) === "unknown");

  const chunks = [];
  chunks.push(renderFlexxFormsCatalogGroup("Membership Form", membershipForms, "Membership", "membership", FLEXXFORMS_FORM_ASSIGN_TARGETS));
  chunks.push(renderFlexxFormsCatalogGroup("Loan Form", loanForms, "Loan", "loan", FLEXXFORMS_FORM_ASSIGN_TARGETS));
  if (otherForms.length) {
    chunks.push('<p class="subtle flexxforms-catalog-group-title">Other Published Forms</p>');
    chunks.push(
      otherForms
        .map((f) => {
          const id = f.id || f.formId || f.form_id || "";
          const name = f.name || f.title || "Untitled";
          const options = FLEXXFORMS_FORM_ASSIGN_TARGETS.map(
            (t) => `<option value="${escapeHtml(t.inputId)}">${escapeHtml(t.label)}</option>`
          ).join("");
          return `<article class="flexxforms-catalog-item">
            <div class="flexxforms-catalog-item-main">
              <strong class="flexxforms-catalog-item-title">${escapeHtml(name)}</strong>
              <span class="badge">Form</span>
            </div>
            <div class="flexxforms-catalog-item-actions">
              <label class="flexxforms-use-as">Use as
                <select class="flexxforms-use-as-select" data-form-id="${escapeHtml(id)}">${options}</select>
              </label>
              <button type="button" class="btn small flexxforms-use-as-btn" data-form-id="${escapeHtml(id)}">Use This Form</button>
            </div>
          </article>`;
        })
        .join("")
    );
  }
  chunks.push(
    renderFlexxFormsCatalogGroup(
      "Guarantor Agreement",
      guarantorDocs,
      "Guarantor",
      "guarantor",
      FLEXXFORMS_DOCUMENT_ASSIGN_TARGETS
    )
  );
  chunks.push(
    renderFlexxFormsCatalogGroup(
      "Borrower Agreement",
      borrowerDocs,
      "Borrower",
      "borrower",
      FLEXXFORMS_DOCUMENT_ASSIGN_TARGETS
    )
  );
  if (otherDocs.length) {
    chunks.push('<p class="subtle flexxforms-catalog-group-title">Other Master Documents</p>');
    chunks.push(
      otherDocs
        .map((t) => {
          const id = t.id || t.templateId || t.template_id || "";
          const name = t.name || t.title || "Untitled";
          const options = FLEXXFORMS_DOCUMENT_ASSIGN_TARGETS.map(
            (t) => `<option value="${escapeHtml(t.inputId)}">${escapeHtml(t.label)}</option>`
          ).join("");
          return `<article class="flexxforms-catalog-item">
            <div class="flexxforms-catalog-item-main">
              <strong class="flexxforms-catalog-item-title">${escapeHtml(name)}</strong>
              <span class="badge">Master Document</span>
            </div>
            <div class="flexxforms-catalog-item-actions">
              <label class="flexxforms-use-as">Use as
                <select class="flexxforms-use-as-select" data-form-id="${escapeHtml(id)}">${options}</select>
              </label>
              <button type="button" class="btn small flexxforms-use-as-btn" data-form-id="${escapeHtml(id)}">Use This Document</button>
            </div>
          </article>`;
        })
        .join("")
    );
  } else if (formItems.length && !templateItems.length) {
    chunks.push(
      '<p class="flexxforms-catalog-empty hint">No master documents yet. In FlexxForms, create guarantor and borrower templates, mark them Master document, publish, then load again.</p>'
    );
  }

  picker.innerHTML = chunks.filter(Boolean).join("");
  picker.querySelectorAll(".flexxforms-assign-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      assignFlexxFormToField(btn.dataset.inputId, btn.dataset.formId, btn.dataset.label, statusEl);
    });
  });
  picker.querySelectorAll(".flexxforms-use-as-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const select = picker.querySelector(`.flexxforms-use-as-select[data-form-id="${btn.dataset.formId}"]`);
      const inputId = select?.value;
      const target = FLEXXFORMS_ASSIGN_TARGETS.find((t) => t.inputId === inputId);
      if (!target) return;
      assignFlexxFormToField(target.inputId, btn.dataset.formId, target.label, statusEl);
    });
  });
  refreshFlexxFormsAssignButtons();
}

async function renderDocSignatoryPicker(selectedIds) {
  const select = $("#ffDocSignatoryId");
  const othersBox = $("#ffDocSignatoryOthers");
  if (!select || !othersBox) return;
  if (!membersListCache.length) {
    try {
      const res = await fetch("/api/members");
      const data = await res.json();
      membersListCache = data.members || [];
    } catch (_) {}
  }
  const members = membersListCache.filter((m) => m && m.id != null);
  const memberName = (m) => m.name || m.displayName || `Member ${m.id}`;
  const selected = new Set((Array.isArray(selectedIds) ? selectedIds : []).map(Number));
  select.innerHTML =
    '<option value="">Select Member</option>' +
    members.map((m) => `<option value="${m.id}">${escapeHtml(memberName(m))}</option>`).join("");
  select.value = selectedIds[0] ? String(selectedIds[0]) : "";
  const renderOthers = () => {
    const defaultId = Number(select.value || 0);
    const alternates = members.filter((m) => Number(m.id) !== defaultId);
    othersBox.innerHTML = alternates.length
      ? `<p class="hint" style="margin:0 0 4px;">Other Authorized Signatories (Executive Committee)</p>` +
        alternates.map(
          (m) => `<label class="checkbox-label ff-signatory-alt"><input type="checkbox" class="ff-signatory-alt-check" value="${m.id}"${selected.has(Number(m.id)) && Number(m.id) !== defaultId ? " checked" : ""} /><span>${escapeHtml(memberName(m))}</span></label>`
        ).join("")
      : "";
  };
  select.onchange = renderOthers;
  renderOthers();
}

function collectDocSignatoryIds() {
  const ids = [];
  const defaultId = Number($("#ffDocSignatoryId")?.value || 0);
  if (defaultId > 0) ids.push(defaultId);
  document.querySelectorAll(".ff-signatory-alt-check:checked").forEach((cb) => {
    const id = Number(cb.value);
    if (id > 0 && !ids.includes(id)) ids.push(id);
  });
  return ids;
}

async function loadEncumbrancePanel() {
  const body = $("#encumbranceReportBody");
  if (!body || currentUser?.role !== "admin") return;
  try {
    const [rowsRes, optsRes] = await Promise.all([
      fetch("/api/admin/collateral-pledges"),
      fetch("/api/admin/collateral-pledges/options"),
    ]);
    if (!membersListCache.length) {
      try {
        const res = await fetch("/api/members");
        membersListCache = (await res.json()).members || [];
      } catch (_) {}
    }
    const data = await rowsRes.json();
    const opts = await optsRes.json();
    renderEncumbranceReport(data.loans || [], data.totalEncumbered || 0);
    renderEncumbrancePledgeForm(opts.loans || []);
  } catch (err) {
    body.innerHTML = `<p class="hint">${escapeHtml(err.message || "Unable to load the encumbrance report.")}</p>`;
  }
}

function renderEncumbranceReport(loans, total) {
  const body = $("#encumbranceReportBody");
  const badge = $("#encumbranceTotalBadge");
  if (badge) badge.textContent = total > 0.005 ? `${fmt.format(total)} Encumbered` : "";
  if (!loans.length) {
    body.innerHTML =
      '<p class="hint">No loans on record. Import or record loans first, then capture their pledges below.</p>';
    return;
  }
  const money = (v) => (v == null ? ":" : fmt.format(v));
  const group = loans
    .map((loan) => {
      const missing = loan.parties.filter((p) => !p.recorded).length;
      const head =
        `<p class="subtle"><strong>${escapeHtml(loan.label)}</strong>` +
        `${loan.disbursementDate ? ` · Disbursed ${escapeHtml(loan.disbursementDate)}` : ""}` +
        ` · Principal ${fmt.format(loan.principal || 0)}` +
        ` · Outstanding ${fmt.format(loan.outstanding || 0)}` +
        (missing ? ` · <strong>${missing} pledge${missing === 1 ? "" : "s"} not recorded</strong>` : ` · All pledges recorded`) +
        `</p>`;
      const rows = loan.parties
        .map((p) => {
          const role = p.role === "borrower" ? "Borrower" : "Guarantor";
          const name = p.memberName || (p.role === "guarantor" ? "(not recorded)" : "-");
          const net = p.memberNetAvailable;
          const netCell =
            net == null
              ? ":"
              : `<span${net < -0.005 ? ' class="money-neg"' : ""}>${fmt.format(net)}</span>`;
          const action = p.recorded
            ? `<button type="button" class="btn btn-small enc-pledge-del" data-id="${p.pledgeId}">Remove</button>`
            : `<button type="button" class="btn btn-small enc-pledge-fill" data-loan="${loan.loanKey}" data-member="${p.memberId ?? ""}" data-role="${p.role}">Fill In</button>`;
          return `<tr${p.recorded ? "" : ' class="enc-missing"'}>` +
            `<td>${escapeHtml(name)}</td>` +
            `<td>${role}</td>` +
            `<td class="money">${money(p.pledgedAmount)}</td>` +
            `<td class="money">${money(p.encumbered)}</td>` +
            `<td class="money">${money(p.released)}</td>` +
            `<td class="money">${money(p.memberDepositBalance)}</td>` +
            `<td class="money">${netCell}</td>` +
            `<td>${action}</td>` +
            `</tr>`;
        })
        .join("");
      return `<div class="enc-loan-group">${head}` +
        `<div class="table-wrap"><table class="data-table compact"><thead><tr>` +
        `<th>Member</th><th>Role</th>` +
        `<th class="money">Pledged</th><th class="money">Still Encumbered</th><th class="money">Released</th>` +
        `<th class="money">Contributions Balance</th><th class="money">Net Available</th><th></th>` +
        `</tr></thead><tbody>${rows}</tbody></table></div></div>`;
    })
    .join("");
  body.innerHTML = group;
  body.querySelectorAll(".enc-pledge-del").forEach((btn) => {
    btn.addEventListener("click", () => deleteEncumbrancePledge(btn.dataset.id));
  });
  body.querySelectorAll(".enc-pledge-fill").forEach((btn) => {
    btn.addEventListener("click", () =>
      prefillEncumbrancePledge(btn.dataset.loan, btn.dataset.member, btn.dataset.role)
    );
  });
}

function prefillEncumbrancePledge(loanKey, memberId, role) {
  const loanSel = $("#encPledgeLoan");
  const memberSel = $("#encPledgeMember");
  const roleSel = $("#encPledgeRole");
  const panel = $("#encumbranceRecordPanel");
  if (panel) panel.open = true;
  if (loanSel) loanSel.value = loanKey || "";
  if (memberSel && memberId) memberSel.value = String(memberId);
  if (roleSel) roleSel.value = role || "guarantor";
  $("#encPledgeAmount")?.focus();
  panel?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderEncumbrancePledgeForm(loans) {
  const loanSel = $("#encPledgeLoan");
  const memberSel = $("#encPledgeMember");
  if (!loanSel || !memberSel) return;
  const memberName = (m) => m.name || m.displayName || `Member ${m.id}`;
  loanSel.innerHTML =
    '<option value="">Select Loan</option>' +
    loans
      .map((o) => {
        const key = o.loanId ? `loan:${o.loanId}` : `tx:${o.disbursementTxId}`;
        const bits = [
          o.label,
          o.disbursementDate ? `Disbursed ${o.disbursementDate}` : null,
          o.status === "active"
            ? `Outstanding ${fmt.format(o.outstanding)}`
            : "Paid",
        ]
          .filter(Boolean)
          .join(" - ");
        return `<option value="${key}">${escapeHtml(bits)}</option>`;
      })
      .join("");
  memberSel.innerHTML =
    '<option value="">Select Member</option>' +
    membersListCache
      .filter((m) => m && m.id != null)
      .map((m) => `<option value="${m.id}">${escapeHtml(memberName(m))}</option>`)
      .join("");
  const saveBtn = $("#encPledgeSave");
  if (saveBtn) saveBtn.onclick = recordEncumbrancePledge;
}

async function recordEncumbrancePledge() {
  const status = $("#encPledgeStatus");
  const setStatus = (msg, ok) => { if (status) { status.textContent = msg; status.className = `status${ok ? " ok" : " err"}`; } };
  const loanVal = $("#encPledgeLoan")?.value || "";
  const [kind, rawId] = loanVal.split(":");
  const payload = {
    loanId: kind === "loan" ? Number(rawId) : null,
    disbursementTxId: kind === "tx" ? Number(rawId) : null,
    memberId: Number($("#encPledgeMember")?.value || 0),
    role: $("#encPledgeRole")?.value || "guarantor",
    pledgedAmount: Number($("#encPledgeAmount")?.value || 0),
  };
  if (!rawId) return setStatus("Select the loan this pledge backs.", false);
  if (!payload.memberId) return setStatus("Select the member whose contributions were pledged.", false);
  if (!(payload.pledgedAmount > 0)) return setStatus("Enter a pledged amount greater than zero.", false);
  try {
    const res = await fetch("/api/admin/collateral-pledges", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Unable to save the pledge.");
    setStatus("Pledge recorded.", true);
    const amountInput = $("#encPledgeAmount");
    if (amountInput) amountInput.value = "";
    loadEncumbrancePanel();
  } catch (err) {
    setStatus(err.message, false);
  }
}

async function deleteEncumbrancePledge(id) {
  if (!id) return;
  if (!(await appConfirm("Remove this pledge? The member's encumbered balance updates immediately."))) return;
  try {
    const res = await fetch(`/api/admin/collateral-pledges/${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Unable to remove the pledge.");
    loadEncumbrancePanel();
  } catch (err) {
    const status = $("#encPledgeStatus");
    if (status) { status.textContent = err.message; status.className = "status err"; }
  }
}

async function loadFlexxFormsSettings() {
  const panel = $("#flexxformsFormsPanel");
  if (!panel || currentUser?.role !== "admin") return;
  const badge = $("#flexxformsFormsBadge");
  const status = $("#flexxformsFormsStatus");
  try {
    const res = await fetch("/api/flexxforms/settings");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load FlexxForms settings");
    const s = data.settings || {};
    flexxFormsProvisioned = Boolean(s.provisioned);
    const loadFormsBtn = $("#refreshFlexxFormsForms");
    if (loadFormsBtn) {
      loadFormsBtn.disabled = !flexxFormsProvisioned;
      loadFormsBtn.title = flexxFormsProvisioned
        ? ""
        : "Run Retry FlexxForms Setup first and wait for the Ready badge.";
    }
    if (badge) {
      badge.textContent = s.provisioned ? "Ready" : "Setup needed";
      badge.className = s.provisioned ? "badge ok" : "badge";
    }
    const emailLine = $("#flexxformsAdminEmailLine");
    if (emailLine) {
      emailLine.textContent = s.adminEmail
        ? `FlexxForms admin email: ${s.adminEmail}`
        : "FlexxForms admin email: not set yet";
    }
    const applyLine = $("#flexxformsPublicApplyLine");
    if (applyLine) {
      if (s.publicApplyUrl) {
        applyLine.innerHTML = `Public membership application link: <a href="${escapeHtml(s.publicApplyUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.publicApplyUrl)}</a>`;
        applyLine.classList.remove("hidden");
      } else {
        applyLine.classList.add("hidden");
        applyLine.textContent = "";
      }
    }
    const tempLine = $("#flexxformsTempPasswordLine");
    if (tempLine) {
      if (s.tempPassword) {
        tempLine.textContent = `Temporary FlexxForms password (shown once): ${s.tempPassword}`;
        tempLine.classList.remove("hidden");
      } else {
        tempLine.classList.add("hidden");
        tempLine.textContent = s.provisioned
          ? "Sign in with the temporary password shown once when setup ran. Lost it? Click Retry FlexxForms Setup: it issues a fresh one-time sign-in link."
          : "";
        if (s.provisioned) tempLine.classList.remove("hidden");
      }
    }
    const errEl = $("#flexxformsProvisionError");
    if (errEl) {
      if (s.provisionError) {
        errEl.textContent = `FlexxForms setup failed: ${s.provisionError}. Use Retry FlexxForms Setup.`;
        errEl.classList.remove("hidden");
      } else {
        errEl.classList.add("hidden");
        errEl.textContent = "";
      }
    }
    $("#ffMembershipFormId").value = s.membershipFormId || "";
    $("#ffLoanFormId").value = s.loanFormId || "";
    $("#ffGuarantorMasterDocId").value = s.guarantorMasterDocId || "";
    $("#ffBorrowerMasterDocId").value = s.borrowerMasterDocId || "";
    const venueCounty = $("#ffDocVenueCounty");
    if (venueCounty) venueCounty.value = s.docVenueCounty || "";
    const venueState = $("#ffDocVenueState");
    if (venueState) venueState.value = s.docVenueState || "";
    for (const [id, key] of [
      ["ffDocLenderAddress1", "docLenderAddress1"],
      ["ffDocLenderAddress2", "docLenderAddress2"],
      ["ffDocLenderCity", "docLenderCity"],
      ["ffDocLenderState", "docLenderState"],
      ["ffDocLenderZip", "docLenderZip"],
      ["ffDocLenderPhone", "docLenderPhone"],
    ]) {
      const el = $(`#${id}`);
      if (el) el.value = s[key] || "";
    }
    renderDocSignatoryPicker(Array.isArray(s.docSignatoryMemberIds) ? s.docSignatoryMemberIds : []);
    const autoIssue = $("#ffAutoIssueLoanDocs");
    if (autoIssue) autoIssue.checked = s.autoIssueLoanDocs === true;
    refreshFlexxFormsAssignButtons();
    await loadFlexxFormsApplications();
    await loadFlexxFormsLoanApplications();
  } catch (err) {
    if (badge) badge.textContent = "Error";
    if (status) setFormStatus(status, err.message, false);
  }
}

async function loadFlexxFormsApplications() {
  const list = $("#flexxformsApplicationsList");
  if (!list) return;
  try {
    const res = await fetch("/api/flexxforms/applications");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load applications");
    const apps = data.applications || [];
    if (!apps.length) {
      list.innerHTML = '<p class="hint">None yet. Share the public membership link and submissions will appear here automatically.</p>';
      await refreshAdminAttentionBadges();
      return;
    }
    const renderMembershipApplicationCard = (a) => {
        const readiness = a.readiness || {};
        const feeLabel = readiness.membershipFeePaid ? "Paid" : "Not recorded";
        const extraAfterFee = Number(readiness.extraAfterFee ?? 0);
        const depositLabel = readiness.membershipFeePaid
          ? `${fmt.format(extraAfterFee)} After Fee`
          : Number(readiness.depositTotal)
            ? `${fmt.format(Number(readiness.depositTotal))} On File (Fee Not Yet Deducted)`
            : "Not Recorded";
        const canAccept =
          Boolean(a.memberId) &&
          !["accepted", "deposits_verified", "approved", "duplicate", "rejected"].includes(a.status);
        const canVerifyDeposits = a.status === "accepted";
        const approveBtn = canAccept
          ? `<button type="button" class="btn primary small ff-approve-application" data-id="${a.id}">Accept Member</button>`
          : "";
        const verifyBtn = canVerifyDeposits
          ? `<button type="button" class="btn small ff-verify-deposits" data-id="${a.id}">Verify Deposits</button>`
          : "";
        const reprocessBtn =
          !["accepted", "deposits_verified", "approved", "rejected"].includes(a.status)
            ? `<button type="button" class="btn small ff-reprocess-application" data-id="${a.id}">Reprocess Data</button>`
            : "";
        const disregardBtn =
          !["accepted", "deposits_verified", "approved", "rejected"].includes(a.status)
            ? `<button type="button" class="btn small ff-reject-application" data-id="${a.id}">Disregard Application</button>`
            : "";
        const deleteBtn =
          !["accepted", "deposits_verified", "approved"].includes(a.status)
            ? `<button type="button" class="btn linkish small ff-delete-application" data-id="${a.id}">Delete</button>`
            : "";
        const viewBtn = a.memberId
          ? `<button type="button" class="btn small ff-view-application-member" data-member-id="${a.memberId}">View Profile</button>`
          : "";
        return `<article class="flexxforms-application-card">
          <div class="flexxforms-application-head">
            <strong>${escapeHtml(a.applicantName || "Applicant")}</strong>
            <span class="badge">${escapeHtml(formatFlexxFormsApplicationStatus(a.status))}</span>
          </div>
          <p class="hint">${escapeHtml(a.applicantEmail || "No email on submission")}${a.createdAt ? ` · ${escapeHtml(a.createdAt)}` : ""}</p>
          ${
            a.memberId
              ? `<ul class="flexxforms-application-checklist">
                  <li>Membership fee (${fmt.format(Number(readiness.membershipFeeRequired || 0))}): <strong>${feeLabel}</strong></li>
                  <li>Contributions Account: <strong>${depositLabel}</strong></li>
                </ul>`
              : `<p class="status err">${escapeHtml(a.processingError || "Profile not created yet")}</p>`
          }
          ${
            a.status === "rejected" && a.processingError
              ? `<p class="hint">${escapeHtml(a.processingError)}</p>`
              : ""
          }
          <div class="flexxforms-application-actions">${approveBtn}${verifyBtn}${reprocessBtn}${disregardBtn}${viewBtn}${deleteBtn}</div>
        </article>`;
    };
    const concludedMembershipStatuses = new Set(["deposits_verified", "approved", "rejected", "duplicate"]);
    const activeApps = apps.filter((a) => !concludedMembershipStatuses.has(a.status));
    const concludedApps = apps.filter((a) => concludedMembershipStatuses.has(a.status));
    list.innerHTML = activeApps.length
      ? activeApps.map(renderMembershipApplicationCard).join("")
      : '<p class="hint">No Membership Applications Waiting for Review.</p>';
    const membershipConcluded = $("#flexxformsMembershipConcluded");
    if (membershipConcluded) {
      membershipConcluded.innerHTML = concludedApps.length
        ? `<details class="ff-concluded-toggle"><summary>Concluded Applications (${concludedApps.length})</summary><div class="flexxforms-applications-list">${concludedApps
            .map(renderMembershipApplicationCard)
            .join("")}</div></details>`
        : "";
    }
    const bindScope = list.parentElement || list;
    bindScope.querySelectorAll(".ff-approve-application").forEach((btn) => {
      btn.addEventListener("click", () => approveFlexxFormsApplication(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-verify-deposits").forEach((btn) => {
      btn.addEventListener("click", () => verifyFlexxFormsDeposits(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-reprocess-application").forEach((btn) => {
      btn.addEventListener("click", () => reprocessFlexxFormsApplication(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-reject-application").forEach((btn) => {
      btn.addEventListener("click", () => rejectFlexxFormsApplication(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-delete-application").forEach((btn) => {
      btn.addEventListener("click", () => deleteFlexxFormsApplication(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-view-application-member").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.memberId) openMemberProfileEditor(Number(btn.dataset.memberId));
      });
    });
    await refreshAdminAttentionBadges();
  } catch {
    list.innerHTML = '<p class="hint">Unable to load applications</p>';
  }
}

async function rejectFlexxFormsApplication(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm(
      "Disregard this membership application?\n\nUse this for a mistaken or duplicate submission, such as a wrong date of birth. The application is closed and no longer needs attention. If a pending profile exists only for this application and has no ledger activity, that profile is removed. A later correct application can still be accepted.",
      { title: "Disregard Application", variant: "warning", confirmLabel: "Disregard Application" }
    ))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/applications/${applicationId}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not disregard application");
    const message = data.memberRemoved
      ? "Application disregarded. The unused pending profile was removed."
      : "Application disregarded. A later correct application can still be accepted.";
    setFormStatus(status, message, true);
    await loadFlexxFormsApplications();
    if (typeof loadMembers === "function") await loadMembers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function deleteFlexxFormsApplication(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm(
      "Delete this membership application?\n\nThis removes the FlexxForms submission from Membership Applications. If the linked profile is still pending approval with no ledger activity, the prospective member profile is deleted too.",
      { title: "Delete Application", variant: "danger", confirmLabel: "Delete" }
    ))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/applications/${applicationId}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Delete failed");
    const message = data.memberRemoved
      ? "Application and prospective member profile deleted."
      : data.applicationOnly
        ? "Application deleted. Linked member profile was kept."
        : "Application deleted.";
    setFormStatus(status, message, true);
    await loadFlexxFormsApplications();
    if (typeof loadMembers === "function") await loadMembers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function reprocessFlexxFormsApplication(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm(
      "Re-read the stored FlexxForms submission and refresh this applicant profile? Use this if fields were imported incorrectly.",
      { title: "Reprocess Application", variant: "warning", confirmLabel: "Reprocess" }
    ))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/applications/${applicationId}/reprocess`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Reprocess failed");
    let message = "Application data refreshed from submission.";
    if (data.fetchedFromApi) {
      message += " Full answers loaded from FlexxForms API.";
    } else if (data.diagnosis?.hasFlexxFormsAnswers) {
      message += ` Parsed from FlexxForms answers[] (${data.diagnosis.answerLabels?.length || 0} fields).`;
    } else if (data.diagnosis?.labelKeys?.length) {
      message += ` Parsed ${data.diagnosis.populatedFieldCount || 0} core fields from ${data.diagnosis.labelKeys.length} labels.`;
    } else {
      message +=
        " Warning: stored webhook has no field labels. Ask FlexxForms to include full answers in form.submitted webhooks.";
    }
    if (data.diagnosis?.applicantName) {
      message += ` Applicant: ${data.diagnosis.applicantName}.`;
    }
    setFormStatus(status, message, true);
    await loadFlexxFormsApplications();
    if (typeof loadMembers === "function") await loadMembers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

function formatLoanApplicationStatus(status) {
  const map = {
    pending: "Pending",
    pending_review: "Pending Review",
    terms_offered: "Terms Offered",
    terms_accepted: "Terms Accepted",
    terms_rejected: "Terms Rejected",
    approved: "Approved",
    rejected: "Rejected",
    error: "Error",
  };
  return map[status] || String(status || "Pending").replace(/_/g, " ");
}

function formatLoanRatePercent(rate) {
  const pct = Math.round(Number(rate || 0) * 10000) / 100;
  return String(pct).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

function renderLoanTermsScheduleHtml(terms, { simple = false } = {}) {
  const schedule = terms?.schedule || [];
  if (!schedule.length) return "";
  if (simple) {
    const rows = schedule
      .map(
        (row) => `<li class="loan-terms-installment">
        <span class="loan-terms-installment-date">${escapeHtml(
          formatDate(row.dueDate) || row.dueDate || ""
        )}</span>
        <span class="loan-terms-installment-payment">${fmt.format(row.totalDue || 0)}</span>
        <span class="loan-terms-installment-split">Principal ${fmt.format(
          row.principalDue || 0
        )}  Interest ${fmt.format(row.interestDue || 0)}</span>
      </li>`
      )
      .join("");
    return `<ul class="loan-terms-installments">${rows}</ul>`;
  }
  const rows = schedule
    .map(
      (row) => `<tr>
        <td>${escapeHtml(String(row.installmentNumber || ""))}</td>
        <td>${escapeHtml(formatDate(row.dueDate) || row.dueDate || "")}</td>
        <td class="money">${fmt.format(row.principalDue || 0)}</td>
        <td class="money">${fmt.format(row.interestDue || 0)}</td>
        <td class="money">${fmt.format(row.totalDue || 0)}</td>
      </tr>`
    )
    .join("");
  return `<div class="loan-terms-schedule-wrap table-wrap">
    <table class="loan-terms-schedule">
      <thead>
        <tr>
          <th>#</th>
          <th>Due Date</th>
          <th>Principal</th>
          <th>Interest</th>
          <th>Payment</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function renderLoanTermsCoverageHtml(terms) {
  const check = terms?.coverageCheck;
  if (!check) return "";
  const rows = [];
  rows.push(
    `<div><dt>Borrower${check.borrowerName ? ` (${escapeHtml(check.borrowerName)})` : ""}</dt><dd>${fmt.format(check.borrowerDeposits || 0)}</dd></div>`
  );
  if (check.guarantor1Name || check.guarantor1Deposits != null) {
    rows.push(
      `<div><dt>Guarantor 1${check.guarantor1Name ? ` (${escapeHtml(check.guarantor1Name)})` : ""}</dt><dd>${fmt.format(check.guarantor1Deposits || 0)}</dd></div>`
    );
  }
  if (check.guarantor2Name || check.guarantor2Deposits != null) {
    rows.push(
      `<div><dt>Guarantor 2${check.guarantor2Name ? ` (${escapeHtml(check.guarantor2Name)})` : ""}</dt><dd>${fmt.format(check.guarantor2Deposits || 0)}</dd></div>`
    );
  }
  rows.push(
    `<div><dt>Combined Deposits</dt><dd>${fmt.format(check.totalDeposits || 0)}</dd></div>`,
    `<div><dt>Loan Amount</dt><dd>${fmt.format(check.principal || 0)}</dd></div>`
  );
  return `<p class="loan-terms-schedule-heading">Deposit Coverage Verified</p>
    <dl class="loan-terms-summary">${rows.join("")}</dl>
    <p class="hint">${check.coveredByDeposits ? "Borrower Contributions Alone Cover This Loan." : "Combined Borrower and Guarantor Contributions Cover This Loan."}${
      check.verifiedAt ? ` Computed ${escapeHtml(formatDate(check.verifiedAt))}.` : ""
    }</p>`;
}

function renderLoanTermsSummaryHtml(terms, { simple = false } = {}) {
  if (!terms) return "";
  const rate = formatLoanRatePercent(terms.annualRate);
  const covered = terms.coveredByDeposits
    ? `<p class="hint">No Guarantor Needed: Amount Covered by Contributions${
        terms.depositBalance != null ? ` (${fmt.format(terms.depositBalance)})` : ""
      }.</p>`
    : terms.guarantor1Name || terms.guarantor2Name
      ? `<p class="hint">Amount Exceeds Borrower Contributions: Secured by Guarantors ${escapeHtml(
          [terms.guarantor1Name, terms.guarantor2Name].filter(Boolean).join(", ")
        )}.</p>`
      : "";
  const disbursed = terms.disbursedAt
    ? `<p class="hint">Disbursed ${formatDate(terms.disbursedAt)}${
        terms.firstDueDate ? ` · First Repayment Due ${formatDate(terms.firstDueDate)}` : ""
      }.</p>`
    : terms.firstDueDate
      ? `<p class="hint">First Repayment Due ${formatDate(terms.firstDueDate)} (30 Days after Disbursement).</p>`
      : "";
  if (simple) {
    return `<dl class="loan-terms-summary">
      <div><dt>Principal</dt><dd>${fmt.format(terms.principal || 0)}</dd></div>
      <div><dt>Annual Rate</dt><dd>${escapeHtml(rate)}%</dd></div>
      <div><dt>Term</dt><dd>${escapeHtml(String(terms.termMonths || 12))} Months</dd></div>
      <div><dt>Monthly Payment</dt><dd>${fmt.format(terms.monthlyPayment || 0)}</dd></div>
      <div><dt>Total Interest</dt><dd>${fmt.format(terms.totalInterest || 0)}</dd></div>
      ${
        terms.disbursedAt
          ? `<div><dt>Disbursement Date</dt><dd>${escapeHtml(formatDate(terms.disbursedAt))}</dd></div>`
          : ""
      }
      ${
        terms.firstDueDate
          ? `<div><dt>First Repayment Due</dt><dd>${escapeHtml(formatDate(terms.firstDueDate))}</dd></div>`
          : ""
      }
    </dl>
    ${covered}
    ${renderLoanTermsCoverageHtml(terms)}
    ${disbursed}
    <p class="loan-terms-schedule-heading">Repayment Schedule</p>
    ${renderLoanTermsScheduleHtml(terms, { simple: true })}`;
  }
  return `<p class="hint">Principal ${fmt.format(terms.principal || 0)} · ${
    terms.termMonths || 12
  } Months · ${rate}% Annual Rate · Monthly Payment ${fmt.format(terms.monthlyPayment || 0)}</p>
  ${covered}
  ${renderLoanTermsCoverageHtml(terms)}
  ${disbursed}
  ${renderLoanTermsScheduleHtml(terms)}`;
}

function isLoanApprovedNoticeSubject(subject) {
  return /loan application is approved|loan approved/i.test(String(subject || ""));
}

function isLoanDisbursedNoticeSubject(subject) {
  return /loan was disbursed|loan disbursed|disbursed your loan/i.test(String(subject || ""));
}

function isLoanTermsNoticeSubject(subject) {
  if (isLoanApprovedNoticeSubject(subject) || isLoanDisbursedNoticeSubject(subject)) return false;
  return /repayment terms|accept terms/i.test(String(subject || ""));
}

function isLoanPortalNoticeSubject(subject) {
  return (
    isLoanDisbursedNoticeSubject(subject) ||
    isLoanApprovedNoticeSubject(subject) ||
    isLoanTermsNoticeSubject(subject)
  );
}

function renderMemberLoanTermsActionCard(application) {
  const terms = application?.terms || {};
  const canDecide = application.status === "terms_offered";
  const statusLine =
    application.status === "approved"
      ? application.disbursementTxId
        ? `<p class="status ok">Loan Disbursed${
            terms.disbursedAt ? ` on ${escapeHtml(formatDate(terms.disbursedAt))}` : ""
          }. Your Loan Account Is Open and Repayments Are Being Tracked.</p>`
        : `<p class="status ok">Loan Approved. Your Loan Account Opens When the Cooperative Sends These Funds (Recorded from the Next Bank Statement).</p>`
      : application.status === "terms_accepted"
        ? `<p class="status ok">You Accepted These Terms. Waiting for Administrator Approval.</p>`
        : application.status === "terms_rejected"
          ? `<p class="status err">You Rejected These Terms.</p>`
          : `<p class="hint">Review This Schedule, Then Accept or Reject.</p>`;
  const signing = application.signing;
  const signingLine =
    signing && signing.documentsRequired && !application.disbursementTxId
      ? `<p class="hint">Signing Progress: ${escapeHtml(
          loanSigningStageLabel(signing.stage)
        )} (${signing.required.filter((r) => r.done).length}/${signing.required.length} Documents Signed). Disbursement Is Blocked Until All Are Signed.</p>`
      : "";
  const mySignLink = (() => {
    if (!signing?.documents?.length) return "";
    const mid = Number(application.memberId);
    for (const doc of signing.documents) {
      if (doc.status === "completed") continue;
      const mine = (doc.signers || []).find(
        (s) => (s.memberId != null && Number(s.memberId) === mid) && s.signingUrl
      );
      if (mine) {
        const label = doc.kind === "guarantor" ? "Guaranty" : "Loan Agreement";
        return `<a class="btn primary" href="${escapeHtml(mine.signingUrl)}" target="_blank" rel="noopener noreferrer">Sign ${escapeHtml(label)} ↗</a>`;
      }
    }
    return "";
  })();
  const actions = canDecide
    ? `<div class="loan-terms-inbox-actions">
        <button type="button" class="btn primary js-accept-loan-terms" data-id="${application.id}">Accept Terms</button>
        <button type="button" class="btn js-reject-loan-terms" data-id="${application.id}">Reject Terms</button>
      </div>`
    : mySignLink
      ? `<div class="loan-terms-inbox-actions">${mySignLink}</div>`
      : "";
  const downloads =
    terms.schedule?.length
      ? repaymentPlanDownloadButtons({
          applicationId: application.id,
          memberOwned: currentUser?.role === "member",
        })
      : "";
  return `<h3>Repayment Plan</h3>
    ${statusLine}
    ${signingLine}
    ${renderLoanTermsSummaryHtml(terms, { simple: true })}
    ${downloads}
    ${actions}
    <p class="status" id="inboxLoanTermsStatus"></p>`;
}

function renderInboxLoanDownloadCard({ application, lots, memberId } = {}) {
  const lot =
    (lots || []).find((row) => (row.schedule || []).length) || (lots || [])[0] || null;
  const lotButtons = lot
    ? repaymentPlanDownloadButtons({
        memberId: lot.memberId || memberId,
        loanNumber: lot.loanNumber,
        memberOwned: true,
      })
    : "";
  if (application) {
    const html = renderMemberLoanTermsActionCard(application);
    if (application.terms?.schedule?.length || !lotButtons) return html;
    return `${html}${lotButtons}`;
  }
  if (!lot) {
    return `<h3>Repayment Plan</h3>
      <p class="hint">The Repayment Plan Download Appears Here After Your Loan Is Open. You Can Also Find It on My Account under Loan Accounts.</p>`;
  }
  return `<h3>Repayment Plan</h3>
    <p class="status ok">Download the Repayment Plan for Loan ${escapeHtml(String(lot.loanNumber))}.</p>
    ${lotButtons}`;
}

async function loadMemberLoanNoticeContext(subject) {
  let applications = [];
  try {
    const res = await fetch("/api/me/loan-applications");
    const data = await res.json();
    if (res.ok) applications = data.applications || [];
  } catch (_) {
    applications = [];
  }
  let lots = [];
  let memberId = currentUser?.memberId || currentUser?.member_id || null;
  try {
    const res = await fetch("/api/me/account");
    const data = await res.json();
    if (res.ok) {
      lots = data.loanSummary?.lots || [];
      memberId = data.profile?.member_id || memberId;
    }
  } catch (_) {
    lots = [];
  }
  return {
    application: pickLoanApplicationForThread(applications, subject),
    lots,
    memberId,
  };
}

async function loadMemberOptionsForLoanApprove() {
  try {
    const res = await fetch("/api/members?profiles=true");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load members");
    return (data.members || data || []).map((m) => ({
      id: m.id || m.member_id,
      name: m.display_name || m.displayName || m.name || `Member ${m.id}`,
    }));
  } catch {
    return [];
  }
}

async function loadFlexxFormsLoanApplications() {
  const list = $("#flexxformsLoanApplicationsList");
  if (!list) return;
  try {
    const res = await fetch("/api/flexxforms/loan-applications");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load loan applications");
    const apps = data.applications || [];
    if (!apps.length) {
      list.innerHTML =
        '<p class="hint">None yet. Assign a Loan Form Id, then members submit from Apply for a Loan on My Account.</p>';
      return;
    }
    const renderLoanApplicationCard = (a) => {
        const p = a.parsed || {};
        const terms = a.terms || null;
        const amount =
          (terms?.principal != null ? terms.principal : p.principal) != null
            ? fmt.format(Number(terms?.principal ?? p.principal))
            : "Amount not parsed";
        const termMonths = terms?.termMonths || p.termMonths || 12;
        const term = `${termMonths} Months`;
        const borrower = a.memberName
          ? `Linked Member: ${a.memberName}`
          : "Borrower Not Linked Yet";
        const answers = (p.answerSummary || [])
          .slice(0, 12)
          .map(
            (row) =>
              `<li><strong>${escapeHtml(row.label || "Field")}:</strong> ${escapeHtml(row.value || "")}</li>`
          )
          .join("");
        const covered =
          a.coverage?.covered || terms?.coveredByDeposits
            ? `<p class="hint">No Guarantor Needed: Amount Covered by Contributions.</p>`
            : a.coverage && !a.coverage.covered
              ? `<p class="hint">Amount Exceeds Borrower Contributions (${fmt.format(
                  a.coverage.depositBalance || 0
                )}): Guarantors Will Be Verified When You Preview the Schedule.</p>`
              : "";
        const acceptedNote =
          a.status === "terms_accepted"
            ? `<p class="status ok">Member Accepted Terms. You Can Approve This Loan.</p>`
            : a.status === "terms_offered"
              ? `<p class="hint">Waiting for the Member to Accept or Reject Terms in the Portal Inbox.</p>`
              : a.status === "terms_rejected"
                ? `<p class="status err">Member Rejected Terms. You Can Offer New Terms or Reject the Application.</p>`
                : a.status === "approved" && a.disbursementTxId
                  ? `<p class="status ok">Approved. Loan Account Is Open on Loans and the Member Profile.</p>`
                  : a.status === "approved"
                    ? `<p class="hint">Approved. Waiting for the Bank Outflow of ${escapeHtml(
                        amount
                      )} to Open the Loan Account.</p>`
                    : "";
        const offerBtn =
          a.status !== "approved" && a.status !== "rejected"
            ? `<button type="button" class="btn ${
                a.status === "terms_accepted" ? "small" : "primary small"
              } ff-open-loan-approve" data-id="${a.id}">${
                a.status === "terms_offered" || a.status === "terms_accepted"
                  ? "Review Terms"
                  : "Offer Repayment Terms"
              }</button>`
            : "";
        const approveBtn =
          a.status === "terms_accepted"
            ? `<button type="button" class="btn primary small ff-approve-loan-application" data-id="${a.id}">Approve Loan</button>`
            : "";
        const rejectBtn =
          a.status !== "approved" && a.status !== "rejected"
            ? `<button type="button" class="btn small ff-reject-loan-application" data-id="${a.id}">Reject</button>`
            : "";
        const deleteBtn =
          a.status !== "approved"
            ? `<button type="button" class="btn linkish small ff-delete-loan-application" data-id="${a.id}">Delete</button>`
            : "";
        const viewLoanBtn = a.loanId
          ? `<span class="badge ok">Loan #${a.loanId}</span>`
          : "";
        const statusBadgeClass =
          a.status === "terms_accepted" || a.status === "approved"
            ? "badge ok"
            : a.status === "terms_offered"
              ? "badge warn"
              : "badge";
        return `<article class="flexxforms-application-card${
          a.status === "terms_accepted" ? " loan-terms-accepted" : ""
        }" data-loan-app-id="${a.id}">
          <div class="flexxforms-application-head">
            <strong>${escapeHtml(a.applicantName || "Loan Applicant")}</strong>
            <span class="${statusBadgeClass}">${escapeHtml(formatLoanApplicationStatus(a.status))}</span>
          </div>
          <p class="hint">${escapeHtml(a.applicantEmail || "No email")}${a.createdAt ? ` · ${escapeHtml(a.createdAt)}` : ""}</p>
          <p class="hint">${escapeHtml(borrower)} · ${escapeHtml(amount)} · ${escapeHtml(term)}</p>
          ${p.purpose ? `<p class="hint">Purpose: ${escapeHtml(p.purpose)}</p>` : ""}
          ${covered}
          ${acceptedNote}
          ${terms ? renderLoanTermsSummaryHtml(terms) : ""}
          ${
            terms?.schedule?.length
              ? repaymentPlanDownloadButtons({ applicationId: a.id })
              : ""
          }
          ${
            p.guarantor1Name || p.guarantor2Name
              ? `<p class="hint">Guarantors (from form): ${escapeHtml(
                  [p.guarantor1Name, p.guarantor2Name].filter(Boolean).join(", ")
                )}</p>`
              : ""
          }
          ${a.processingError ? `<p class="status err">${escapeHtml(a.processingError)}</p>` : ""}
          ${answers ? `<details class="profile-disclosure"><summary>Submitted Answers</summary><ul class="flexxforms-application-checklist">${answers}</ul></details>` : ""}
          <div class="flexxforms-application-actions">${offerBtn}${approveBtn}${rejectBtn}${viewLoanBtn}${deleteBtn}</div>
          <div class="ff-loan-approve-form hidden" data-approve-form="${a.id}"></div>
        </article>`;
    };
    const concludedLoanStatuses = new Set(["approved", "rejected"]);
    const activeApps = apps.filter((a) => !concludedLoanStatuses.has(a.status));
    const concludedApps = apps.filter((a) => concludedLoanStatuses.has(a.status));
    list.innerHTML = activeApps.length
      ? activeApps.map(renderLoanApplicationCard).join("")
      : '<p class="hint">No Loan Applications Waiting for Review.</p>';
    const loanConcluded = $("#flexxformsLoanConcluded");
    if (loanConcluded) {
      loanConcluded.innerHTML = concludedApps.length
        ? `<details class="ff-concluded-toggle"><summary>Concluded Loan Applications (${concludedApps.length})</summary><div class="flexxforms-applications-list">${concludedApps
            .map(renderLoanApplicationCard)
            .join("")}</div></details>`
        : "";
    }
    const bindScope = list.parentElement || list;
    bindScope.querySelectorAll(".ff-open-loan-approve").forEach((btn) => {
      btn.addEventListener("click", () => openFlexxFormsLoanApproveForm(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-approve-loan-application").forEach((btn) => {
      btn.addEventListener("click", () => approveFlexxFormsLoanApplication(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-reject-loan-application").forEach((btn) => {
      btn.addEventListener("click", () => rejectFlexxFormsLoanApplication(btn.dataset.id));
    });
    bindScope.querySelectorAll(".ff-delete-loan-application").forEach((btn) => {
      btn.addEventListener("click", () => deleteFlexxFormsLoanApplication(btn.dataset.id));
    });
    bindRepaymentPlanButtons(bindScope);
  } catch {
    list.innerHTML = '<p class="hint">Unable to load loan applications</p>';
  }
}

async function openFlexxFormsLoanApproveForm(applicationId) {
  const status = $("#flexxformsFormsStatus");
  const host = document.querySelector(`[data-approve-form="${applicationId}"]`);
  if (!host) return;
  const detailRes = await fetch(`/api/flexxforms/loan-applications/${applicationId}`);
  const detailData = await detailRes.json();
  if (!detailRes.ok) {
    setFormStatus(status, detailData.error || "Failed to load application", false);
    return;
  }
  const app = detailData.application || {};
  const parsed = app.parsed || {};
  const terms = app.terms || {};
  const members = await loadMemberOptionsForLoanApprove();
  if (!members.length) {
    setFormStatus(status, "No active members available to link as borrower.", false);
    return;
  }
  const optionsHtml = members
    .map(
      (m) =>
        `<option value="${m.id}"${Number(m.id) === Number(app.memberId) ? " selected" : ""}>${escapeHtml(m.name)}</option>`
    )
    .join("");
  const principalDefault =
    terms.principal != null
      ? String(terms.principal)
      : parsed.principal != null
        ? String(parsed.principal)
        : "";
  const termDefault = String(terms.termMonths || parsed.termMonths || 12);
  const startDefault = (
    terms.startDate ||
    parsed.startDate ||
    new Date().toISOString().slice(0, 10)
  ).slice(0, 10);
  const normName = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const nameToks = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(/\s+/)
      .filter(Boolean);
  const editDist1 = (a, b) => {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    if (a.length === b.length) {
      let diffs = 0;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diffs++;
      return diffs <= 1;
    }
    const short = a.length < b.length ? a : b;
    const long = a.length < b.length ? b : a;
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < short.length && j < long.length) {
      if (short[i] === long[j]) {
        i++;
        j++;
        continue;
      }
      if (skipped) return false;
      skipped = true;
      j++;
    }
    return true;
  };
  const tokScore = (inputTok, memberTok) => {
    if (inputTok === memberTok) return 1;
    if (inputTok.length >= 3 && memberTok.includes(inputTok)) return 0.8;
    if (memberTok.length >= 3 && inputTok.includes(memberTok)) return 0.8;
    if (editDist1(inputTok, memberTok)) return 0.6;
    return 0;
  };
  const matchMemberId = (name) => {
    const n = normName(name);
    if (!n) return null;
    const exact = members.find((m) => normName(m.name) === n);
    if (exact) return exact.id;
    const inputTokens = nameToks(name);
    const candidates = members
      .map((m) => {
        const mToks = nameToks(m.name);
        let matched = 0;
        let score = 0;
        for (const tok of inputTokens) {
          let best = 0;
          for (const mt of mToks) {
            const s = tokScore(tok, mt);
            if (s > best) best = s;
          }
          if (best > 0) matched++;
          score += best;
        }
        return { id: m.id, matched, score };
      })
      .filter(
        (c) =>
          c.matched >= Math.min(2, inputTokens.length) &&
          c.matched / inputTokens.length >= 0.6
      )
      .sort((a, b) => b.score - a.score);
    if (!candidates.length) return null;
    if (candidates.length > 1 && candidates[1].score >= candidates[0].score - 0.4) {
      return null;
    }
    return candidates[0].id;
  };
  const guarantorOptions = (selectedId) =>
    `<option value="">Not Needed/Unmatched</option>` +
    members
      .map(
        (m) =>
          `<option value="${m.id}"${Number(m.id) === Number(selectedId) ? " selected" : ""}>${escapeHtml(m.name)}</option>`
      )
      .join("");
  const g1Sel = terms.guarantor1Id || matchMemberId(parsed.guarantor1Name);
  const g2Sel = terms.guarantor2Id || matchMemberId(parsed.guarantor2Name);
  host.classList.remove("hidden");
  host.innerHTML = `
    <form class="entry-form ff-loan-approve-entry" data-approve-id="${applicationId}">
      <p class="subtle">Confirm borrower, amount, and term. Missing term defaults to 12 months. The current Cooperative rate is used unless you change Loan Payment Policy. When the amount exceeds the borrower's contributions, two guarantors are required and the total deposits of borrower and both guarantors must cover the amount: the verification is recorded with the terms. Send the schedule to the member; they must Accept Terms before you can approve.</p>
      <label>Borrower
        <select name="borrowerId" required>${optionsHtml}</select>
      </label>
      <label>Principal
        <input type="number" name="principal" min="1" step="0.01" value="${escapeHtml(principalDefault)}" required />
      </label>
      <label>Term (Months)
        <input type="number" name="termMonths" min="1" step="1" value="${escapeHtml(termDefault)}" required />
      </label>
      <label>Start Date
        <input type="date" name="startDate" value="${escapeHtml(startDefault)}" required />
      </label>
      <label>Guarantor 1${parsed.guarantor1Name ? ` (Application Says: ${escapeHtml(parsed.guarantor1Name)})` : ""}
        <select name="guarantor1Id">${guarantorOptions(g1Sel)}</select>
      </label>
      <label>Guarantor 2${parsed.guarantor2Name ? ` (Application Says: ${escapeHtml(parsed.guarantor2Name)})` : ""}
        <select name="guarantor2Id">${guarantorOptions(g2Sel)}</select>
      </label>
      <div class="ff-loan-terms-preview">${terms.schedule ? renderLoanTermsSummaryHtml(terms) : ""}</div>
      <div class="ff-loan-docs-preview"></div>
      <div class="panel-head-actions">
        <button type="button" class="btn ff-preview-loan-terms">Preview Schedule</button>
        <button type="button" class="btn ff-preview-loan-docs">Preview Signing Documents</button>
        <button type="submit" class="btn primary">Send Terms to Member</button>
        <button type="button" class="btn ff-cancel-loan-approve">Cancel</button>
      </div>
    </form>`;
  host.querySelector(".ff-cancel-loan-approve")?.addEventListener("click", () => {
    host.classList.add("hidden");
    host.innerHTML = "";
  });
  const collectBody = (form) => ({
    borrowerId: Number(form.borrowerId.value),
    principal: Number(form.principal.value),
    termMonths: Number(form.termMonths.value),
    startDate: form.startDate.value,
    guarantor1Id: Number(form.guarantor1Id.value) || null,
    guarantor2Id: Number(form.guarantor2Id.value) || null,
  });
  host.querySelector(".ff-preview-loan-docs")?.addEventListener("click", async () => {
    const form = host.querySelector("form");
    if (!form) return;
    const btn = host.querySelector(".ff-preview-loan-docs");
    const pane = host.querySelector(".ff-loan-docs-preview");
    try {
      if (btn) btn.disabled = true;
      const res = await fetch(`/api/flexxforms/loan-applications/${applicationId}/preview-documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(collectBody(form)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Preview failed");
      const docs = data.documents || [];
      if (pane) {
        pane.innerHTML = docs.length
          ? docs
              .map(
                (d) => `<div class="ff-doc-preview-card">
                  <p class="ff-doc-preview-head">${escapeHtml(d.name)}${d.guarantorName ? ` <span class="subtle">for ${escapeHtml(d.guarantorName)}</span>` : ""}</p>
                  <p class="subtle">Signers: ${d.signers.map((s) => `${escapeHtml(s.name)}${s.viaName ? ` (signatory ${escapeHtml(s.viaName)})` : ""} (${escapeHtml(s.role)})`).join(", ")} &middot; ${d.filledFields} fields prefilled</p>
                  <div class="ff-doc-preview-body">${d.html}</div>
                </div>`
              )
              .join("")
          : '<p class="hint">No signing documents are configured yet. Set the Guarantor and Borrower Master Document Ids above, then preview again.</p>';
      }
      setFormStatus(status, docs.length ? "Document preview ready: prefilled fields are highlighted." : "No master documents configured.", true);
    } catch (err) {
      if (pane) pane.innerHTML = "";
      setFormStatus(status, err.message || "Document preview failed", false);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  host.querySelector(".ff-preview-loan-terms")?.addEventListener("click", async () => {
    const form = host.querySelector("form");
    if (!form) return;
    try {
      const res = await fetch(`/api/flexxforms/loan-applications/${applicationId}/preview-terms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(collectBody(form)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Preview failed");
      const preview = host.querySelector(".ff-loan-terms-preview");
      if (preview) preview.innerHTML = renderLoanTermsSummaryHtml(data.terms);
      setFormStatus(status, "Schedule preview ready. Send Terms to Member when this looks right.", true);
    } catch (err) {
      const preview = host.querySelector(".ff-loan-terms-preview");
      if (preview) preview.innerHTML = `<p class="status err">${escapeHtml(err.message)}</p>`;
      setFormStatus(status, err.message, false);
    }
  });
  host.querySelector("form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      const res = await fetch(`/api/flexxforms/loan-applications/${applicationId}/offer-terms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(collectBody(form)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send terms");
      setFormStatus(
        status,
        "Repayment terms sent to the member. Wait for Accept Terms in the portal before approving.",
        true
      );
      await loadFlexxFormsLoanApplications();
      await loadLoanApplicationsDashboardBanner();
    } catch (err) {
      setFormStatus(status, err.message, false);
    }
  });
}

async function approveFlexxFormsLoanApplication(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm(
      "Approve this loan? The member will be notified. The loan account and Loans portfolio open after the approved amount leaves the Cooperative bank and is imported from the next statement.",
      { title: "Approve Loan", variant: "warning", confirmLabel: "Approve Loan" }
    ))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/loan-applications/${applicationId}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Approval failed");
    setFormStatus(
      status,
      data.alreadyApproved
        ? `Already approved. Waiting for the bank outflow of ${fmt.format(
            data.principal || 0
          )} to open the loan account.`
        : `Loan application approved. The member was notified. Import the bank outflow of ${fmt.format(
            data.principal || 0
          )} to open the loan account and add it to the Loans portfolio.`,
      true
    );
    await loadFlexxFormsLoanApplications();
    await loadLoanApplicationsDashboardBanner();
    if (typeof loadLoans === "function") await loadLoans();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function loadLoanApplicationsDashboardBanner() {
  const banner = $("#loanApplicationsAwaitingBanner");
  if (!banner || currentUser?.role !== "admin") return;
  try {
    const res = await fetch("/api/flexxforms/loan-applications");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load loan applications");
    const apps = data.applications || [];
    const accepted = apps.filter((a) => a.status === "terms_accepted");
    const offered = apps.filter((a) => a.status === "terms_offered");
    if (!accepted.length && !offered.length) {
      banner.classList.add("hidden");
      banner.textContent = "";
      return;
    }
    const parts = [];
    if (accepted.length) {
      parts.push(
        `${accepted.length} Loan Application${accepted.length === 1 ? "" : "s"} with Accepted Terms ready to approve on Forms & Documents.`
      );
    }
    if (offered.length) {
      parts.push(
        `${offered.length} waiting for the member to Accept Terms.`
      );
    }
    banner.textContent = parts.join(" ");
    banner.classList.remove("hidden");
  } catch {
    banner.classList.add("hidden");
  }
}

async function rejectFlexxFormsLoanApplication(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm("Reject this loan application? It will stay listed as Rejected.", {
      title: "Reject Loan Application",
      variant: "danger",
      confirmLabel: "Reject",
    }))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/loan-applications/${applicationId}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Rejected by Cooperative administrator" }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Reject failed");
    setFormStatus(status, "Loan application rejected.", true);
    await loadFlexxFormsLoanApplications();
    await loadLoanApplicationsDashboardBanner();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function deleteFlexxFormsLoanApplication(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm("Delete this loan application record? Approved loans cannot be deleted here.", {
      title: "Delete Loan Application",
      variant: "danger",
      confirmLabel: "Delete",
    }))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/loan-applications/${applicationId}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Delete failed");
    setFormStatus(status, "Loan application deleted.", true);
    await loadFlexxFormsLoanApplications();
    await loadLoanApplicationsDashboardBanner();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function approveFlexxFormsApplication(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm(
      "Accept this applicant as a member? A portal login will be created and emailed when possible. You can verify deposits after that.",
      { title: "Accept Member", variant: "warning", confirmLabel: "Accept Member" }
    ))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/applications/${applicationId}/approve`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Approval failed");
    const login = data.login || null;
    if (login?.tempPassword) {
      const emailNote = describePasswordEmailResult(login.emailResult, login.notifyEmail);
      setFormStatus(
        status,
        `Member accepted and portal login created. ${emailNote}`,
        true
      );
      showMemberPasswordResetResult(login, $("#memberApprovalLoginResult"));
    } else if (login?.error) {
      setFormStatus(
        status,
        `Member accepted, but login setup failed: ${login.error}`,
        false
      );
    } else {
      setFormStatus(status, "Member accepted and account activated.", true);
    }
    await loadFlexxFormsApplications();
    if (typeof loadMembers === "function") await loadMembers();
    if (typeof loadUsers === "function") await loadUsers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function verifyFlexxFormsDeposits(applicationId) {
  const status = $("#flexxformsFormsStatus");
  if (!applicationId) return;
  if (
    !(await appConfirm(
      "Verify this member's deposits? If the membership fee and initial contribution are not on the books yet, PFM will record the standard amounts as of today, then email the member and post a portal notice.",
      { title: "Verify Deposits", variant: "warning", confirmLabel: "Verify Deposits" }
    ))
  ) {
    return;
  }
  try {
    const res = await fetch(`/api/flexxforms/applications/${applicationId}/verify-deposits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recordPayments: true }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Verify deposits failed");
    if (data.alreadyVerified) {
      setFormStatus(status, "Deposits were already verified for this member.", true);
    } else {
      setFormStatus(
        status,
        "Deposits verified. The member was emailed and a portal notice was posted.",
        true
      );
    }
    await loadFlexxFormsApplications();
    if (typeof loadMembers === "function") await loadMembers();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

$("#flexxformsSettingsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#flexxformsFormsStatus");
  try {
    const res = await fetch("/api/flexxforms/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        membershipFormId: $("#ffMembershipFormId")?.value,
        loanFormId: $("#ffLoanFormId")?.value,
        guarantorMasterDocId: $("#ffGuarantorMasterDocId")?.value,
        borrowerMasterDocId: $("#ffBorrowerMasterDocId")?.value,
        docVenueCounty: $("#ffDocVenueCounty")?.value,
        docVenueState: $("#ffDocVenueState")?.value,
        docLenderAddress1: $("#ffDocLenderAddress1")?.value,
        docLenderAddress2: $("#ffDocLenderAddress2")?.value,
        docLenderCity: $("#ffDocLenderCity")?.value,
        docLenderState: $("#ffDocLenderState")?.value,
        docLenderZip: $("#ffDocLenderZip")?.value,
        docLenderPhone: $("#ffDocLenderPhone")?.value,
        docSignatoryMemberIds: collectDocSignatoryIds(),
        autoIssueLoanDocs: $("#ffAutoIssueLoanDocs")?.checked === true,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");
    setFormStatus(status, "Form and document ids saved.", true);
    await loadFlexxFormsSettings();
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#retryFlexxFormsProvision")?.addEventListener("click", async () => {
  const status = $("#flexxformsFormsStatus");
  setFormStatus(status, "Retrying FlexxForms setup…", true);
  try {
    const res = await fetch("/api/flexxforms/retry-provision", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Retry failed");
    setFormStatus(status, "FlexxForms workspace is ready.", true);
    await loadFlexxFormsSettings();
    if (data.settings?.magicLinkUrl) {
      const tempLine = $("#flexxformsTempPasswordLine");
      if (tempLine) {
        tempLine.innerHTML = `One-Time FlexxForms Sign-In Link (expires soon, open it now): <a href="${escapeHtml(data.settings.magicLinkUrl)}" target="_blank" rel="noopener">Sign In to FlexxForms</a>`;
        tempLine.classList.remove("hidden");
      }
    }
  } catch (err) {
    setFormStatus(status, err.message, false);
    await loadFlexxFormsSettings();
  }
});

$("#refreshFlexxFormsForms")?.addEventListener("click", async () => {
  const section = $("#flexxformsCatalogSection");
  const picker = $("#flexxformsFormsPicker");
  const status = $("#flexxformsFormsStatus");
  if (!flexxFormsProvisioned) {
    setFormStatus(
      status,
      "FlexxForms workspace is not connected yet. Click Retry FlexxForms Setup first.",
      false
    );
    return;
  }
  section?.classList.remove("hidden");
  if (picker) {
    picker.innerHTML = '<p class="flexxforms-catalog-loading hint">Loading forms and documents from FlexxForms…</p>';
  }
  try {
    const res = await fetch("/api/flexxforms/forms");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to list FlexxForms catalog");
    const forms = Array.isArray(data.forms) ? data.forms : [];
    const templates = Array.isArray(data.templates) ? data.templates : [];
    renderFlexxFormsCatalog(forms, templates, status);
    const total = forms.length + templates.length;
    if (total) {
      setFormStatus(
        status,
        `Loaded ${forms.length} form(s) and ${templates.length} master document(s). Assign each item, then Save Form & Document Ids.`,
        true
      );
    } else {
      setFormStatus(status, "Nothing published in FlexxForms yet.", false);
    }
  } catch (err) {
    section?.classList.add("hidden");
    if (picker) picker.innerHTML = "";
    setFormStatus(status, err.message, false);
  }
});

async function claimMyLoanApplication(payload = {}) {
  const submissionId =
    payload.formSubmissionId ||
    payload.submissionId ||
    payload.submission_id ||
    payload.id ||
    null;
  if (!submissionId && !payload.applicationId) return;
  try {
    await fetch("/api/me/loan-applications/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submissionId,
        applicationId: payload.applicationId || null,
      }),
    });
  } catch {
    /* webhook may land a moment later; admin can still link */
  }
}

async function loadMyLoanTermsCard() {
  const card = $("#myLoanTermsCard");
  const hint = $("#myLoanTermsHint");
  const list = $("#myLoanTermsList");
  const badge = $("#myLoanTermsBadge");
  if (!card || currentUser?.role !== "member") return;
  try {
    const res = await fetch("/api/me/loan-applications");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load loan applications");
    const apps = (data.applications || []).filter(
      (a) =>
        a.terms &&
        ["terms_offered", "terms_accepted", "terms_rejected", "approved"].includes(a.status)
    );
    if (!apps.length) {
      card.classList.add("hidden");
      if (list) list.innerHTML = "";
      return;
    }
    card.classList.remove("hidden");
    const awaiting = apps.filter((a) => a.status === "terms_offered").length;
    if (badge) {
      badge.textContent = awaiting ? String(awaiting) : ":";
      badge.className = awaiting ? "badge warn" : "badge";
    }
    if (hint) {
      hint.textContent = awaiting
        ? "Review the Schedule Below, Then Accept or Reject These Terms. You Can Also Do This from the Inbox Notice."
        : "Your Loan Application Status and Repayment Schedule.";
    }
    if (!list) return;
    list.innerHTML = apps
      .map((a) => `<article class="loan-terms-member-card loans-col" data-member-loan-app="${a.id}">${renderMemberLoanTermsActionCard(a)}</article>`)
      .join("");
    bindLoanTermsDecisionButtons(list);
    bindRepaymentPlanButtons(list);
  } catch {
    card.classList.add("hidden");
  }
}

function bindLoanTermsDecisionButtons(host) {
  if (!host) return;
  host.querySelectorAll(".js-accept-loan-terms").forEach((btn) => {
    btn.addEventListener("click", () => decideMyLoanTerms(btn.dataset.id, "accept", btn));
  });
  host.querySelectorAll(".js-reject-loan-terms").forEach((btn) => {
    btn.addEventListener("click", () => decideMyLoanTerms(btn.dataset.id, "reject", btn));
  });
}

async function decideMyLoanTerms(applicationId, action, button) {
  if (!applicationId) return;
  if (action === "reject") {
    const ok = await appConfirm(
      "Reject these repayment terms? Your Cooperative administrator will see that you declined.",
      { title: "Reject Terms", variant: "danger", confirmLabel: "Reject Terms" }
    );
    if (!ok) return;
  }
  setButtonBusy(button, true);
  const path = action === "reject" ? "reject-terms" : "accept-terms";
  try {
    const res = await fetch(`/api/me/loan-applications/${applicationId}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Could not ${action} terms`);
    await loadMyLoanTermsCard();
    if (memberMessagesActiveThreadId) {
      await refreshMemberLoanTermsInboxCard();
    }
    if (typeof refreshMyMessagesEntry === "function") await refreshMyMessagesEntry();
  } catch (err) {
    const inboxStatus = $("#inboxLoanTermsStatus");
    const hint = $("#myLoanTermsHint");
    if (inboxStatus) {
      inboxStatus.textContent = err.message;
      inboxStatus.className = "status err";
    } else if (hint) {
      hint.textContent = err.message;
    }
  } finally {
    setButtonBusy(button, false);
  }
}

function pickLoanApplicationForThread(apps, subject) {
  const pending = (apps || []).filter(
    (a) =>
      a.terms &&
      ["terms_offered", "terms_accepted", "terms_rejected", "approved"].includes(a.status)
  );
  if (!pending.length) return null;
  if (isLoanDisbursedNoticeSubject(subject)) {
    return (
      pending.find((a) => a.status === "approved" && a.disbursementTxId) ||
      pending.find((a) => a.status === "approved") ||
      pending[0]
    );
  }
  if (isLoanApprovedNoticeSubject(subject)) {
    return pending.find((a) => a.status === "approved") || pending[0];
  }
  if (isLoanTermsNoticeSubject(subject)) {
    return (
      pending.find((a) => a.status === "terms_offered") ||
      pending.find((a) => a.status === "terms_accepted") ||
      pending.find((a) => a.status === "terms_rejected") ||
      pending[0]
    );
  }
  return null;
}

function bindInboxLoanNoticeActions(host) {
  if (!host) return;
  bindLoanTermsDecisionButtons(host);
  bindRepaymentPlanButtons(host);
}

async function refreshMemberLoanTermsInboxCard(thread = null) {
  const card = $("#memberLoanTermsInboxCard");
  if (!card || currentUser?.role !== "member") return null;
  const subject = thread?.subject || $("#memberMessagesThreadSubject")?.textContent || "";
  if (!isLoanPortalNoticeSubject(subject)) {
    card.classList.add("hidden");
    card.innerHTML = "";
    return null;
  }
  try {
    const ctx = await loadMemberLoanNoticeContext(subject);
    card.innerHTML = renderInboxLoanDownloadCard(ctx);
    card.classList.remove("hidden");
    bindInboxLoanNoticeActions(card);
    return ctx;
  } catch {
    card.classList.add("hidden");
    card.innerHTML = "";
    return null;
  }
}

async function loadMyLoanApplyEmbed() {
  const card = $("#myLoanApplyCard");
  const hint = $("#myLoanApplyHint");
  const host = $("#myLoanApplyEmbed");
  if (!card || currentUser?.role !== "member") return;
  try {
    const res = await fetch("/api/flexxforms/config");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load forms");
    const formId = data.config?.loanFormId;
    const embedUrl = data.config?.loanEmbedUrl;
    card.classList.remove("hidden");
    if (!formId && !embedUrl) {
      if (hint) {
        hint.textContent =
          "Ask your administrator to publish a loan form in Manage Forms & Documents.";
      }
      host?.classList.add("hidden");
      return;
    }
    if (hint) {
      hint.textContent =
        "Complete the Loan Application Below. Your Cooperative Administrator Will Send a Repayment Schedule for You to Accept Before the Loan Can Be Approved.";
    }
    if (host && window.mountFlexxFormsEmbed) {
      host.classList.remove("hidden");
      await window.mountFlexxFormsEmbed(host, {
        formId,
        embedUrl,
        formTitle: "Loan Application",
        onCompleted: (completedPayload) => {
          if (hint) {
            hint.textContent =
              "Application Submitted. Your Cooperative Administrator Will Review It Before the Loan Is Created.";
          }
          claimMyLoanApplication(completedPayload || {});
          setTimeout(() => claimMyLoanApplication(completedPayload || {}), 2500);
        },
      });
    }
  } catch {
    card.classList.add("hidden");
  }
}

async function openLoanAgreementsPanel(loanId, borrowerName) {
  activeLoanAgreementsId = loanId;
  const panel = $("#loanAgreementsPanel");
  const meta = $("#loanAgreementsMeta");
  const embeds = $("#loanAgreementsEmbeds");
  const status = $("#loanAgreementsStatus");
  if (!panel) return;
  panel.classList.remove("hidden");
  if (meta) meta.textContent = `Loan #${loanId}${borrowerName ? ` · ${borrowerName}` : ""}`;
  if (embeds) embeds.innerHTML = "";
  if (status) status.textContent = "";
  try {
    const res = await fetch(`/api/loans/${encodeURIComponent(loanId)}/flexxforms-documents`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load agreements");
    renderLoanAgreementEmbeds(data.documents);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

function loanSigningStageLabel(stage) {
  const labels = {
    documents_not_required: "No Signing Required",
    awaiting_documents: "Awaiting Documents",
    awaiting_signatures: "Awaiting Signatures",
    ready_for_disbursement: "Ready for Disbursement",
  };
  return labels[stage] || stage || "Unknown";
}

function renderLoanAgreementEmbeds(docs) {
  const embeds = $("#loanAgreementsEmbeds");
  if (!embeds) return;
  if (!docs) {
    embeds.innerHTML = "";
    return;
  }
  const signing = docs.signing;
  const blocks = [];
  if (signing) {
    const stageLabel = loanSigningStageLabel(signing.stage);
    const checklist = (signing.required || [])
      .map((req) => {
        const doc = req.document;
        const name =
          req.kind === "guarantor"
            ? `${req.label} (${req.guarantorName || "Guarantor"})`
            : req.label;
        const status = doc ? doc.status || "pending" : "not issued";
        return `<li>${escapeHtml(name)}: <strong>${escapeHtml(status.replaceAll("_", " "))}</strong></li>`;
      })
      .join("");
    blocks.push(
      `<div class="loan-signing-pipeline">
         <p class="subtle">Signing Stage: <strong>${escapeHtml(stageLabel)}</strong>${
           signing.allSigned ? " — all documents signed." : ""
         }</p>
         ${checklist ? `<ul class="loan-signing-checklist">${checklist}</ul>` : ""}
       </div>`
    );
  }
  const docRows = Array.isArray(docs.loanDocuments) ? docs.loanDocuments : [];
  for (const doc of docRows) {
    const signerLinks = (doc.signers || [])
      .filter((s) => s.signingUrl)
      .map(
        (s) =>
          `<a class="btn" href="${escapeHtml(s.signingUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.label || s.name || "Signer")} ↗</a>`
      )
      .join(" ");
    const title =
      doc.kind === "guarantor"
        ? `Guarantor agreement (${doc.guarantorName || "Guarantor"})`
        : "Borrower agreement";
    const frame = doc.embedUrl || doc.signUrl;
    const actionBtn =
      doc.status === "completed"
        ? `<button type="button" class="btn resend-executed-btn" data-doc-row-id="${doc.id}">Resend Executed Copies</button>`
        : `<button type="button" class="btn remind-signers-btn" data-doc-row-id="${doc.id}">Remind Unsigned Signers</button>`;
    const downloadBtn = `<button type="button" class="btn download-doc-btn" data-doc-row-id="${doc.id}">Download Signed PDF</button>`;
    const voidBtns =
      doc.status === "completed"
        ? (doc.signers || [])
            .filter((s) => s && s.id)
            .map(
              (s) =>
                `<button type="button" class="btn void-signature-btn" data-doc-row-id="${doc.id}" data-signer-id="${escapeHtml(String(s.id))}" data-signer-name="${escapeHtml(s.label || s.name || "Signer")}">Void ${escapeHtml(s.label || s.name || "Signer")} Signature</button>`
            )
            .join(" ")
        : "";
    blocks.push(
      `<div><p class="subtle">${escapeHtml(title)} · ${escapeHtml((doc.status || "pending").replaceAll("_", " "))}</p>
       ${signerLinks ? `<div class="loan-signer-links">${signerLinks}</div>` : ""}
       ${actionBtn}
       ${downloadBtn}
       ${voidBtns}
       ${frame ? `<iframe class="loan-agreement-frame" title="${escapeHtml(title)}" src="${escapeHtml(frame)}"></iframe>` : ""}</div>`
    );
  }
  if (!docRows.length) {
    if (docs.guarantorEmbedUrl || docs.guarantorSignUrl) {
      const url = docs.guarantorEmbedUrl || docs.guarantorSignUrl;
      blocks.push(
        `<div><p class="subtle">Guarantor agreement (${escapeHtml(docs.guarantorDocStatus || "pending")})</p>
         <iframe class="loan-agreement-frame" title="Guarantor agreement" src="${escapeHtml(url)}"></iframe></div>`
      );
    }
    if (docs.borrowerEmbedUrl || docs.borrowerSignUrl) {
      const url = docs.borrowerEmbedUrl || docs.borrowerSignUrl;
      blocks.push(
        `<div><p class="subtle">Borrower agreement (${escapeHtml(docs.borrowerDocStatus || "pending")})</p>
         <iframe class="loan-agreement-frame" title="Borrower agreement" src="${escapeHtml(url)}"></iframe></div>`
      );
    }
  }
  embeds.innerHTML = blocks.join("") || '<p class="subtle">No agreements created yet.</p>';
  embeds.querySelectorAll(".resend-executed-btn").forEach((btn) => {
    btn.addEventListener("click", () => resendExecutedCopies(btn.dataset.docRowId));
  });
  embeds.querySelectorAll(".remind-signers-btn").forEach((btn) => {
    btn.addEventListener("click", () => remindPendingSigners(btn.dataset.docRowId));
  });
  embeds.querySelectorAll(".download-doc-btn").forEach((btn) => {
    btn.addEventListener("click", () => downloadLoanDocument(btn));
  });
  embeds.querySelectorAll(".void-signature-btn").forEach((btn) => {
    btn.addEventListener("click", () => voidDocumentSignature(btn));
  });
}

async function voidDocumentSignature(btn) {
  const status = $("#loanAgreementsStatus");
  const docRowId = btn?.dataset.docRowId;
  const signerId = btn?.dataset.signerId;
  const signerName = btn?.dataset.signerName || "this signer";
  if (!activeLoanAgreementsId || !docRowId || !signerId) return;
  if (
    !window.confirm(
      `Void ${signerName}'s recorded signature? The document drops back to partially signed and the signer gets a fresh signing link to sign again.`
    )
  )
    return;
  if (status) status.textContent = "";
  try {
    const res = await fetch(
      `/api/loans/${encodeURIComponent(activeLoanAgreementsId)}/flexxforms-documents/${encodeURIComponent(docRowId)}/clear-signature`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signerId }),
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to void signature");
    setFormStatus(
      status,
      "Signature voided. Use Remind Unsigned Signers to send a fresh link.",
      true
    );
    if (activeLoanAgreementsId) await openLoanAgreementsPanel(activeLoanAgreementsId);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function resendExecutedCopies(docRowId) {
  const status = $("#loanAgreementsStatus");
  if (!activeLoanAgreementsId || !docRowId) return;
  if (status) status.textContent = "";
  try {
    const res = await fetch(
      `/api/loans/${encodeURIComponent(activeLoanAgreementsId)}/flexxforms-documents/${encodeURIComponent(docRowId)}/resend-executed`,
      { method: "POST", headers: { "Content-Type": "application/json" } }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to resend");
    const n = (data.deliveries || []).length;
    setFormStatus(status, `Executed copy sent to ${n} signer${n === 1 ? "" : "s"}.`, true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function remindPendingSigners(docRowId) {
  const status = $("#loanAgreementsStatus");
  if (!activeLoanAgreementsId || !docRowId) return;
  if (status) status.textContent = "";
  try {
    const res = await fetch(
      `/api/loans/${encodeURIComponent(activeLoanAgreementsId)}/flexxforms-documents/${encodeURIComponent(docRowId)}/remind-signers`,
      { method: "POST", headers: { "Content-Type": "application/json" } }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to send reminders");
    const n = (data.deliveries || []).length;
    setFormStatus(
      status,
      `Fresh signing link sent to ${n} unsigned signer${n === 1 ? "" : "s"}.`,
      true
    );
    if (activeLoanAgreementsId) await openLoanAgreementsPanel(activeLoanAgreementsId);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function downloadLoanDocument(button) {
  const docRowId = button?.dataset.docRowId;
  if (!activeLoanAgreementsId || !docRowId) return;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "Downloading...";
  try {
    const res = await fetch(
      `/api/loans/${encodeURIComponent(activeLoanAgreementsId)}/flexxforms-documents/${encodeURIComponent(docRowId)}/download`
    );
    if (!res.ok) {
      let message = "Failed to download document";
      try {
        const data = await res.json();
        message = data.error || message;
      } catch (_) {}
      throw new Error(message);
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = match?.[1] || `Loan-${activeLoanAgreementsId}-signed.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    setFormStatus($("#loanAgreementsStatus"), err.message, false);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

async function createLoanAgreement(purpose) {
  const status = $("#loanAgreementsStatus");
  if (!activeLoanAgreementsId) {
    setFormStatus(status, "Select a loan first.", false);
    return;
  }
  try {
    const res = await fetch(
      `/api/loans/${encodeURIComponent(activeLoanAgreementsId)}/flexxforms-documents`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose }),
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to create agreement");
    setFormStatus(status, `${purpose} agreement created.`, true);
    renderLoanAgreementEmbeds(data.documents);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

$("#createGuarantorAgreementBtn")?.addEventListener("click", () => createLoanAgreement("guarantor"));
$("#createBorrowerAgreementBtn")?.addEventListener("click", () => createLoanAgreement("borrower"));
$("#createAllAgreementsBtn")?.addEventListener("click", () => createLoanAgreement("all"));

function openMembershipApplyScreen(slug) {
  hideAllScreens();
  $("#membershipApplyScreen")?.classList.remove("hidden");
  const slugInput = $("#membershipApplyOrgSlug");
  const preset = slug || localStorage.getItem(ORG_SLUG_KEY) || DEFAULT_ORG_SLUG || "";
  if (slugInput && preset) slugInput.value = preset;
  if (preset) $("#loadMembershipApplyBtn")?.click();
}

$("#closeMembershipApplyBtn")?.addEventListener("click", () => {
  showLoginForPortal("member");
});

$("#loadMembershipApplyBtn")?.addEventListener("click", async () => {
  const status = $("#membershipApplyStatus");
  const success = $("#membershipApplySuccess");
  const hint = $("#membershipApplyHint");
  const host = $("#membershipApplyEmbed");
  const slug = ($("#membershipApplyOrgSlug")?.value || "").trim();
  if (!slug) {
    setFormStatus(status, "Organization code is required.", false);
    return;
  }
  try {
    const res = await nativeFetch(
      `/api/public/organizations/${encodeURIComponent(slug)}/flexxforms`
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Unable to load application form");
    const formId = data.membershipFormId;
    const embedUrl = data.membershipEmbedUrl;
    if (!formId && !embedUrl) {
      if (hint) {
        hint.textContent =
          "Ask your administrator to publish a membership form in Manage Forms & Documents.";
      }
      host?.classList.add("hidden");
      setFormStatus(status, "Membership form is not published yet.", false);
      return;
    }
    rememberOrgSlug(slug);
    if (hint) {
      hint.textContent = `${data.organizationName || "Cooperative"} membership application. Powered by FlexxForms.`;
    }
    if (success) {
      success.textContent = "";
      success.classList.add("hidden");
    }
    if (host && window.mountFlexxFormsEmbed) {
      await window.mountFlexxFormsEmbed(host, {
        formId,
        embedUrl,
        formTitle: "Membership application",
        onSubmitting: () => {
          setFormStatus(status, "Submitting your application…", true);
        },
        onError: (data) => {
          const msg =
            data?.message || data?.error || "Please fix the highlighted fields and try again.";
          setFormStatus(status, msg, false);
        },
        onCompleted: () => {
          setFormStatus(status, "", true);
          if (success) {
            success.textContent =
              "Thank you! Your application was received. Our administrators will review it after your membership fee and initial contribution are confirmed.";
            success.classList.remove("hidden");
          }
          host.classList.add("hidden");
          host.scrollIntoView({ behavior: "smooth", block: "start" });
        },
      });
    }
    setFormStatus(status, "", true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

document.addEventListener("change", (e) => {
  if (e.target?.classList?.contains("ledger-tx-type")) {
    submitLedgerReclassify(e.target);
  }
  if (
    e.target?.classList?.contains("ledger-split-amount") ||
    e.target?.classList?.contains("ledger-split-type") ||
    e.target?.classList?.contains("ledger-split-member")
  ) {
    updateLedgerSplitSumStatus();
  }
});

document.addEventListener("input", (e) => {
  if (e.target?.classList?.contains("ledger-split-amount")) {
    updateLedgerSplitSumStatus();
  }
});

document.addEventListener("click", (e) => {
  const splitBtn = e.target?.closest?.(".ledger-tx-split-btn");
  if (splitBtn) {
    openLedgerSplitModal({
      date: splitBtn.dataset.txDate,
      amount: Number(splitBtn.dataset.txAmount),
      description: splitBtn.dataset.txDescription,
      type: splitBtn.dataset.txType,
      memberId: Number(splitBtn.dataset.memberId) || null,
    });
    return;
  }
  if (e.target?.id === "ledgerSplitAddLine") {
    const host = $("#ledgerSplitLines");
    const count = host?.querySelectorAll(".ledger-split-line").length || 0;
    host?.insertAdjacentHTML("beforeend", ledgerSplitLineHtml({ ledgerType: "deposit" }, count));
    updateLedgerSplitSumStatus();
    return;
  }
  if (e.target?.id === "ledgerSplitCancel") {
    $("#ledgerSplitModal")?.classList.add("hidden");
    return;
  }
  if (e.target?.id === "ledgerSplitSave") {
    submitLedgerSplit();
    return;
  }
  if (e.target?.id === "ledgerAdjDownloadCsv") {
    downloadBankLedgerReference(e.target, "csv");
    return;
  }
  if (e.target?.id === "ledgerAdjDownloadXlsx") {
    downloadBankLedgerReference(e.target, "xlsx");
  }
});

function initLoginFromUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const org = params.get("organizationSlug") || params.get("org");
  const identifier = params.get("identifier") || params.get("username") || params.get("email");
  const hadSensitive = params.has("password");
  if (org) rememberOrgSlug(org.trim().toLowerCase());
  if (org || identifier || hadSensitive) {
    const portal = getPortalFromPath();
    const form = document.querySelector(`.login-form[data-portal="${portal}"]`);
    if (form) {
      if (org) {
        const orgInput = form.querySelector('[name="organizationSlug"]');
        if (orgInput) orgInput.value = org.trim().toLowerCase();
      }
      if (identifier) {
        const idInput = form.querySelector('[name="identifier"]');
        if (idInput) idInput.value = identifier;
      }
    }
    if (hadSensitive || org || identifier) {
      params.delete("password");
      params.delete("organizationSlug");
      params.delete("org");
      params.delete("identifier");
      params.delete("username");
      params.delete("email");
      const next = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
      window.history.replaceState({}, "", next);
    }
    fillOrgSlugInputs(org?.trim().toLowerCase() || preferredOrgSlug());
  }
}

/* —— Cooperative inbox messaging (all tenants) —— */
let adminMessagesActiveThreadId = null;
let memberMessagesActiveThreadId = null;
let adminMessageRecipientsCache = [];

function previewMessageBody(body, max = 120) {
  const text = String(body || "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function formatMessageWhen(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return String(value);
  }
}

function updateUnreadBadge(el, unread) {
  if (!el) return;
  const count = Number(unread?.unreadMessages || 0);
  if (count > 0) {
    el.textContent = count > 99 ? "99+" : String(count);
    el.classList.remove("hidden");
    el.classList.add("messages-unread-flash");
  } else {
    el.textContent = ":";
    el.classList.add("hidden");
    el.classList.remove("messages-unread-flash");
  }
}

function updateTabAttentionBadge(el, count, tabSelector) {
  if (!el) return;
  const n = Number(count || 0);
  const tab = tabSelector ? document.querySelector(tabSelector) : el.closest(".tab");
  if (n > 0) {
    el.textContent = n > 99 ? "99+" : String(n);
    el.classList.remove("hidden");
    el.classList.add("messages-unread-flash");
    tab?.classList.add("has-attention");
  } else {
    el.textContent = "0";
    el.classList.add("hidden");
    el.classList.remove("messages-unread-flash");
    tab?.classList.remove("has-attention");
  }
}

function updateMembershipAppsNag(summary) {
  const nag = $("#adminMembershipAppsNag");
  const text = $("#adminMembershipAppsNagText");
  if (!nag) return;
  const count = Number(summary?.pendingCount || 0);
  if (count <= 0 || currentUser?.role !== "admin") {
    nag.classList.add("hidden");
    return;
  }
  nag.classList.remove("hidden");
  if (text) {
    text.textContent =
      count === 1
        ? "1 Membership Application Needs Attention: Open Forms & Documents"
        : `${count} Membership Applications Need Attention: Open Forms & Documents`;
  }
}

let depositAlertBackfillStarted = false;

function maybeBackfillRecentDepositAlerts() {
  if (depositAlertBackfillStarted || currentUser?.role !== "admin") return;
  depositAlertBackfillStarted = true;
  fetch("/api/bank-import/deposits/notify-latest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ maxAgeHours: 72 }),
  }).catch(() => {});
}

async function refreshAdminAttentionBadges() {
  if (currentUser?.role !== "admin") {
    updateMembershipAppsNag({ pendingCount: 0 });
    updateTabAttentionBadge($("#formsTabPendingBadge"), 0, '.tab[data-tab="forms"]');
    updateTabAttentionBadge($("#messagesTabUnreadBadge"), 0, '.tab[data-tab="messages"]');
    return;
  }
  maybeBackfillRecentDepositAlerts();
  try {
    const [appsRes, msgRes] = await Promise.all([
      fetch("/api/flexxforms/applications/summary"),
      fetch("/api/messages/unread"),
    ]);
    const apps = appsRes.ok ? await appsRes.json() : { pendingCount: 0 };
    const unread = msgRes.ok ? await msgRes.json() : { unreadMessages: 0 };
    updateMembershipAppsNag(apps);
    updateTabAttentionBadge(
      $("#formsTabPendingBadge"),
      apps.pendingCount || 0,
      '.tab[data-tab="forms"]'
    );
    updateTabAttentionBadge(
      $("#messagesTabUnreadBadge"),
      unread.unreadMessages || 0,
      '.tab[data-tab="messages"]'
    );
    updateUnreadBadge($("#adminMessagesUnreadBadge"), unread);
  } catch {
    /* ignore badge refresh errors */
  }
}

async function refreshMyMessagesEntry() {
  const btn = $("#openMyMessagesBtn");
  const label = $("#openMyMessagesLabel");
  const badge = $("#myMessagesUnreadBadge");
  const hint = $("#myMessagesEntryHint");
  if (!btn || currentUser?.role !== "member") return;
  try {
    const res = await fetch("/api/me/messages/unread");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load messages");
    const count = Number(data.unreadMessages || 0);
    if (count > 0) {
      btn.classList.add("has-unread");
      if (label) label.textContent = "Unread Messages";
      if (hint) {
        hint.textContent =
          count === 1
            ? "You Have 1 Unread Message. Open Your Inbox to Read It."
            : `You Have ${count} Unread Messages. Open Your Inbox to Read Them.`;
      }
    } else {
      btn.classList.remove("has-unread");
      if (label) label.textContent = "Messages";
      if (hint) hint.textContent = "Open Your Inbox to Read and Send Messages.";
    }
    updateUnreadBadge(badge, data);
  } catch {
    btn.classList.remove("has-unread");
    if (label) label.textContent = "Messages";
    if (badge) badge.classList.add("hidden");
  }
}

function threadCounterpartLabel(thread) {
  if (currentUser?.role === "member") {
    return String(currentUser?.organizationName || "").trim() || "Cooperative";
  }
  if (thread.audience === "all") return "All Members";
  if (thread.counterpartName) {
    const extra = Number(thread.memberCount || 0) - 1;
    return extra > 0 ? `${thread.counterpartName} +${extra}` : thread.counterpartName;
  }
  return "System";
}

function threadInitials(name) {
  const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
}

function threadAvatarHue(name) {
  let hash = 0;
  for (const ch of String(name || "")) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return hash;
}

function renderThreadList(listEl, threads, { onOpen, emptyText }) {
  if (!listEl) return;
  if (!threads?.length) {
    listEl.innerHTML = `<li class="hint">${escapeHtml(emptyText)}</li>`;
    return;
  }
  listEl.innerHTML = threads
    .map((thread) => {
      const name = threadCounterpartLabel(thread);
      const initials = threadInitials(name);
      const hue = threadAvatarHue(name);
      const unread =
        thread.unreadCount > 0
          ? `<span class="badge messages-unread-flash">${thread.unreadCount}</span>`
          : "";
      return `
        <li>
          <button type="button" class="messages-thread-item${thread.hasUnread ? " has-unread" : ""}" data-thread-id="${thread.id}">
            <span class="messages-thread-avatar" style="--avatar-hue:${hue}">${escapeHtml(initials)}</span>
            <span class="messages-thread-item-main">
              <span class="messages-thread-item-title">
                <span class="messages-thread-item-name">${escapeHtml(name)}</span>
                <span class="messages-thread-item-meta">${escapeHtml(formatMessageWhen(thread.lastMessageAt))}</span>
              </span>
              <span class="messages-thread-item-subject">${escapeHtml(thread.subject || "Message")}</span>
              <span class="messages-thread-item-preview">${escapeHtml(previewMessageBody(thread.lastBody))}</span>
            </span>
            <span class="messages-thread-item-side">${unread}</span>
          </button>
        </li>`;
    })
    .join("");
  listEl.querySelectorAll("[data-thread-id]").forEach((btn) => {
    btn.addEventListener("click", () => onOpen(Number(btn.dataset.threadId)));
  });
}

function messageAttachmentBasePath() {
  return currentUser?.role === "member" ? "/api/me/messages/attachments" : "/api/messages/attachments";
}

function renderMessageAttachmentsHtml(attachments) {
  if (!attachments?.length) return "";
  const base = messageAttachmentBasePath();
  const items = attachments
    .map((file) => {
      const viewUrl = `${base}/${encodeURIComponent(file.id)}`;
      const downloadUrl = `${viewUrl}/download`;
      const label = escapeHtml(file.originalName || "Attachment");
      const sizeKb = file.sizeBytes ? ` · ${Math.max(1, Math.round(file.sizeBytes / 1024))} KB` : "";
      if (String(file.mimeType || "").startsWith("image/")) {
        return `<figure class="messages-attachment-figure">
          <a href="${viewUrl}" target="_blank" rel="noopener noreferrer">
            <img class="messages-attachment-image" src="${viewUrl}" alt="${label}" loading="lazy" />
          </a>
          <figcaption><a href="${downloadUrl}">${label}</a>${sizeKb}</figcaption>
        </figure>`;
      }
      if (file.mimeType === "application/pdf" || file.viewableInline) {
        return `<div class="messages-attachment-row">
          <a class="btn small" href="${viewUrl}" target="_blank" rel="noopener noreferrer">View</a>
          <a class="btn linkish small" href="${downloadUrl}">Download</a>
          <span>${label}${sizeKb}</span>
        </div>`;
      }
      return `<div class="messages-attachment-row">
        <a class="btn small" href="${downloadUrl}">Download</a>
        <span>${label}${sizeKb}</span>
      </div>`;
    })
    .join("");
  return `<div class="messages-attachments">${items}</div>`;
}

function sanitizePastedHtmlClient(html) {
  const template = document.createElement("template");
  let source = String(html || "");
  const frag = /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i.exec(source);
  if (frag) source = frag[1];
  template.innerHTML = source;
  const allowed = new Set([
    "P",
    "BR",
    "STRONG",
    "B",
    "EM",
    "I",
    "U",
    "UL",
    "OL",
    "LI",
    "H1",
    "H2",
    "H3",
    "A",
    "TABLE",
    "THEAD",
    "TBODY",
    "TR",
    "TH",
    "TD",
    "BLOCKQUOTE",
    "HR",
  ]);
  const unwrap = new Set(["SPAN", "FONT", "DIV", "SECTION", "ARTICLE"]);
  const walk = (node) => {
    const children = [...node.childNodes];
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName;
        if (unwrap.has(tag)) {
          while (child.firstChild) node.insertBefore(child.firstChild, child);
          node.removeChild(child);
          continue;
        }
        if (!allowed.has(tag)) {
          node.removeChild(child);
          continue;
        }
        [...child.attributes].forEach((attr) => {
          const name = attr.name.toLowerCase();
          if (tag === "A" && name === "href" && /^https?:\/\//i.test(attr.value)) {
            child.setAttribute("target", "_blank");
            child.setAttribute("rel", "noopener noreferrer");
            return;
          }
          child.removeAttribute(attr.name);
        });
        walk(child);
      } else if (child.nodeType === Node.COMMENT_NODE) {
        node.removeChild(child);
      }
    }
  };
  walk(template.content);
  return template.innerHTML.trim();
}

function getRichEditorHtml(editor) {
  if (!editor) return "";
  const html = String(editor.innerHTML || "")
    .replace(/<p><br\s*\/?><\/p>/gi, "")
    .replace(/&nbsp;/g, " ")
    .trim();
  const text = String(editor.textContent || "").replace(/\u00a0/g, " ").trim();
  if (!text) return "";
  return html || `<p>${escapeHtml(text)}</p>`;
}

function clearRichEditor(editor) {
  if (!editor) return;
  editor.innerHTML = "";
}

function bindRichEditor(editor) {
  if (!editor || editor.dataset.richBound === "1") return;
  editor.dataset.richBound = "1";
  editor.addEventListener("paste", (e) => {
    const html = e.clipboardData?.getData("text/html");
    const text = e.clipboardData?.getData("text/plain") || "";
    if (!html && !text) return;
    e.preventDefault();
    const cleaned = html
      ? sanitizePastedHtmlClient(html)
      : `<p>${escapeHtml(text).replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>")}</p>`;
    document.execCommand("insertHTML", false, cleaned || escapeHtml(text));
  });
}

function initAdminRichComposers() {
  const compose = $("#adminMessageBodyEditor");
  const reply = $("#adminMessageReplyEditor");
  bindRichEditor(compose);
  bindRichEditor(reply);
  document.querySelectorAll("[data-rich-cmd]").forEach((btn) => {
    if (btn.dataset.richBound === "1") return;
    btn.dataset.richBound = "1";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const targetId = btn.dataset.richTarget || "adminMessageBodyEditor";
      const editor = document.getElementById(targetId);
      if (!editor) return;
      editor.focus();
      const cmd = btn.dataset.richCmd;
      const value = btn.dataset.richValue || null;
      if (cmd === "formatBlock" && value) {
        document.execCommand("formatBlock", false, value);
      } else {
        document.execCommand(cmd, false, value);
      }
    });
  });
}

function renderThreadMessages(host, messages, currentUserId, { replaceSystemHtml = null } = {}) {
  if (!host) return;
  if (!messages?.length) {
    host.innerHTML =
      '<p class="subtle messages-thread-empty">No Messages in This Conversation Yet.</p>';
    return;
  }
  host.innerHTML = messages
    .map((msg) => {
      const fromSelf =
        msg.senderRole !== "system" && Number(msg.senderUserId) === Number(currentUserId);
      const roleLabelText =
        msg.senderRole === "system"
          ? "System Notice"
          : msg.senderRole === "admin"
            ? "Cooperative Admin"
            : escapeHtml(msg.senderName || "Member");
      const bodyHtml =
        msg.senderRole === "system" && replaceSystemHtml
          ? replaceSystemHtml
          : msg.bodyHtml ||
            `<p>${escapeHtml(msg.body || "").replace(/\n/g, "<br>")}</p>`;
      return `
        <article class="messages-bubble${fromSelf ? " from-self" : ""}">
          <div class="messages-bubble-meta">
            <strong>${roleLabelText}</strong>
            <span>${escapeHtml(formatMessageWhen(msg.createdAt))}</span>
          </div>
          ${renderMessageAttachmentsHtml(msg.attachments || [])}
          <div class="messages-bubble-body messages-md-body">${bodyHtml}</div>
        </article>`;
    })
    .join("");
  host.scrollTop = host.scrollHeight;
}

function showAdminMessagesList() {
  adminMessagesActiveThreadId = null;
  $("#adminMessagesListView")?.classList.remove("hidden");
  $("#adminMessagesThreadView")?.classList.add("hidden");
}

function showAdminMessagesThread() {
  $("#adminMessagesListView")?.classList.add("hidden");
  $("#adminMessagesThreadView")?.classList.remove("hidden");
}

function showMemberMessagesList() {
  memberMessagesActiveThreadId = null;
  $("#memberMessagesListView")?.classList.remove("hidden");
  $("#memberMessagesThreadView")?.classList.add("hidden");
  $("#memberMessageComposeCard")?.classList.remove("hidden");
  const card = $("#memberLoanTermsInboxCard");
  if (card) {
    card.classList.add("hidden");
    card.innerHTML = "";
  }
}

function showMemberMessagesThread() {
  $("#memberMessagesListView")?.classList.add("hidden");
  $("#memberMessagesThreadView")?.classList.remove("hidden");
  $("#memberMessageComposeCard")?.classList.add("hidden");
}

async function loadAdminMessageRecipients() {
  const list = $("#adminMessageRecipientList");
  try {
    const res = await fetch("/api/messages/recipients");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load members");
    adminMessageRecipientsCache = data.members || [];
    if (!list) return;
    if (!adminMessageRecipientsCache.length) {
      list.innerHTML =
        '<p class="subtle">No Members with Portal Logins Yet. Create Logins on the Users Tab First.</p>';
      return;
    }
    list.innerHTML = adminMessageRecipientsCache
      .map(
        (m) => `
      <label>
        <input type="checkbox" name="adminMessageMember" value="${m.memberId}" />
        <span>${escapeHtml(m.memberName)}${m.email ? ` · ${escapeHtml(m.email)}` : ""}</span>
      </label>`
      )
      .join("");
    updateAdminRecipientCount();
    list.addEventListener("change", updateAdminRecipientCount);
  } catch (err) {
    if (list) list.innerHTML = `<p class="subtle">${escapeHtml(err.message)}</p>`;
  }
}

function updateAdminRecipientCount() {
  const el = $("#adminMessageRecipientCount");
  if (!el) return;
  const total = adminMessageRecipientsCache.length;
  const picked = document.querySelectorAll('input[name="adminMessageMember"]:checked').length;
  el.textContent = total ? `${picked} of ${total} Selected` : "";
}

function syncAdminAudiencePicker() {
  const selected = document.querySelector('input[name="adminMessageAudience"]:checked')?.value === "selected";
  $("#adminMessageRecipientPicker")?.classList.toggle("hidden", !selected);
}

let adminMessagesFolder = "inbox";

function syncAdminMessagesFolderUi() {
  const folder = adminMessagesFolder || "inbox";
  document.querySelectorAll(".messages-folder-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.folder === folder);
  });
  const title = $("#adminMessagesFolderTitle");
  const hint = $("#adminMessagesFolderHint");
  const list = $("#adminMessagesThreadList");
  const emailView = $("#adminMessagesEmailNoticesView");
  const isEmail = folder === "email";
  list?.classList.toggle("hidden", isEmail);
  emailView?.classList.toggle("hidden", !isEmail);
  if (title) {
    title.textContent =
      folder === "sent" ? "Sent" : folder === "email" ? "Email Notices" : "Inbox";
  }
  if (hint) {
    hint.textContent =
      folder === "sent"
        ? "Portal Messages This Cooperative Has Sent to Members."
        : folder === "email"
          ? "Automatic Notices Sent to Members. Open a Send to Read the Exact Copy and Recipients."
          : "Open a Conversation to Read and Reply.";
  }
}

async function loadMessagesEmailNotices() {
  const summaryEl = $("#messagesEmailAuditSummary");
  const statusEl = $("#messagesEmailAuditStatus");
  const body = $("#messagesEmailAuditBody");
  if (!body || currentUser?.role !== "admin") return;
  try {
    if (statusEl) {
      statusEl.textContent = "Loading email notices…";
      statusEl.className = "status";
    }
    const res = await fetch("/api/books/email-audit?limit=50");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load email notices");
    const summary = data.summary || {};
    const batches = data.batches || [];
    if (summaryEl) {
      const configured = summary.emailConfigured ? "Configured" : "Not Configured";
      const last = summary.lastBatchAt ? formatEmailAuditWhen(summary.lastBatchAt) : "None Yet";
      summaryEl.textContent =
        `Email: ${configured}. Eligible Recipients: ${summary.recipientCount ?? 0}. ` +
        `Sends Logged: ${summary.batchCount ?? 0}. Last Send: ${last}.`;
    }
    if (!batches.length) {
      body.innerHTML =
        `<tr><td colspan="6" class="hint">No Email Notices Yet. Meeting Announcements, Loan Payment Due Notices, and Deposit Confirmations Appear Here After They Send.</td></tr>`;
    } else {
      body.innerHTML = batches
        .map((batch) => {
          const failed = Number(batch.detailFailedCount) || 0;
          const sent = batch.hasRecipientDetails
            ? Number(batch.detailSentCount) || 0
            : Number(batch.recipientCount) || 0;
          const subject = batch.subject || batch.triggerLabel || ":";
          return `<tr>
            <td>${escapeHtml(formatEmailAuditWhen(batch.sentAt))}</td>
            <td>${escapeHtml(batch.triggerLabel || batch.triggerType || ":")}</td>
            <td>${escapeHtml(subject)}</td>
            <td>${sent}</td>
            <td>${failed}</td>
            <td><a class="btn btn-ghost" href="${emailNoticeHref(batch.id)}" target="_blank" rel="noopener noreferrer">View Message</a></td>
          </tr>`;
        })
        .join("");
    }
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.className = "status";
    }
  } catch (err) {
    if (body) {
      body.innerHTML = `<tr><td colspan="6" class="status err">${escapeHtml(err.message)}</td></tr>`;
    }
    if (statusEl) {
      statusEl.textContent = err.message;
      statusEl.className = "status err";
    }
  }
}

async function loadMessagesEmailAuditBatch(batchId) {
  const detail = $("#messagesEmailAuditDetail");
  const meta = $("#messagesEmailAuditDetailMeta");
  const body = $("#messagesEmailAuditDetailBody");
  if (!body) return;
  try {
    const res = await fetch(`/api/books/email-audit/batches/${encodeURIComponent(batchId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load recipients");
    detail?.classList.remove("hidden");
    const batch = data.batch || {};
    const deliveries = data.deliveries || [];
    renderEmailNoticeCopies($("#messagesEmailAuditCopy"), deliveries);
    if (meta) {
      meta.textContent = `${batch.triggerLabel || batch.triggerType || "Email"}: ${
        batch.subject || "No Subject"
      }`;
    }
    body.innerHTML = deliveries.length
      ? deliveries
          .map(
            (row) => `<tr>
              <td>${escapeHtml(row.memberName || ":")}</td>
              <td>${escapeHtml(row.email || ":")}</td>
              <td>${escapeHtml(statusLabelForDelivery(row.status))}</td>
              <td>${escapeHtml(row.errorMessage || ":")}</td>
            </tr>`
          )
          .join("")
      : `<tr><td colspan="4" class="hint">No recipient rows for this send.</td></tr>`;
  } catch (err) {
    detail?.classList.remove("hidden");
    if (body) {
      body.innerHTML = `<tr><td colspan="4" class="status err">${escapeHtml(err.message)}</td></tr>`;
    }
  }
}

async function loadAdminMessagesPanel() {
  showAdminMessagesList();
  initAdminRichComposers();
  await loadAdminMessageRecipients();
  syncAdminAudiencePicker();
  syncAdminMessagesFolderUi();
  const list = $("#adminMessagesThreadList");
  if (adminMessagesFolder === "email") {
    await loadMessagesEmailNotices();
    await refreshAdminAttentionBadges();
    return;
  }
  try {
    const res = await fetch(`/api/messages/inbox?folder=${encodeURIComponent(adminMessagesFolder)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load messages");
    updateUnreadBadge($("#adminMessagesUnreadBadge"), data.unread);
    const emptyText =
      adminMessagesFolder === "sent"
        ? "No Sent Messages Yet. Compose a Note Above to See It Here."
        : "No Messages Yet. Send Minutes or a Note to Members Above.";
    renderThreadList(list, data.threads || [], {
      emptyText,
      onOpen: openAdminMessageThread,
    });
    await refreshAdminAttentionBadges();
  } catch (err) {
    if (list) list.innerHTML = `<li class="hint">${escapeHtml(err.message)}</li>`;
  }
}

async function openAdminMessageThread(threadId) {
  const status = $("#adminMessageReplyStatus");
  try {
    const res = await fetch(`/api/messages/threads/${encodeURIComponent(threadId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to open message");
    adminMessagesActiveThreadId = threadId;
    const thread = data.thread;
    $("#adminMessagesThreadSubject").textContent = thread.subject || "Message";
    const memberNames = (thread.participants || [])
      .filter((p) => p.role === "member")
      .map((p) => p.displayName)
      .filter(Boolean);
    $("#adminMessagesThreadMeta").textContent = memberNames.length
      ? `With: ${memberNames.join(", ")}`
      : thread.createdByRole === "system"
        ? "System Notice for Cooperative Admins"
        : "Conversation";
    renderThreadMessages($("#adminMessagesThreadMessages"), thread.messages || [], currentUser?.id);
    clearRichEditor($("#adminMessageReplyEditor"));
    showAdminMessagesThread();
    updateUnreadBadge($("#adminMessagesUnreadBadge"), thread.unread);
    await refreshAdminAttentionBadges();
    setFormStatus(status, "", true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

async function loadMemberMessagesPanel() {
  showMemberMessagesList();
  const list = $("#memberMessagesThreadList");
  try {
    const res = await fetch("/api/me/messages/inbox");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load inbox");
    updateUnreadBadge($("#memberMessagesUnreadBadge"), data.unread);
    updateUnreadBadge($("#myMessagesUnreadBadge"), data.unread);
    renderThreadList(list, data.threads || [], {
      emptyText: "No Messages Yet. You Can Message Your Cooperative Admin Above.",
      onOpen: openMemberMessageThread,
    });
    await refreshMyMessagesEntry();
  } catch (err) {
    if (list) list.innerHTML = `<li class="hint">${escapeHtml(err.message)}</li>`;
  }
}

async function openMemberMessageThread(threadId) {
  const status = $("#memberMessageReplyStatus");
  try {
    const res = await fetch(`/api/me/messages/threads/${encodeURIComponent(threadId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to open message");
    memberMessagesActiveThreadId = threadId;
    const thread = data.thread;
    $("#memberMessagesThreadSubject").textContent = thread.subject || "Message";
    $("#memberMessagesThreadMeta").textContent = "Conversation with Cooperative Admin";
    const noticeCtx = await refreshMemberLoanTermsInboxCard(thread);
    const noticeHtml = noticeCtx ? renderInboxLoanDownloadCard(noticeCtx) : null;
    renderThreadMessages($("#memberMessagesThreadMessages"), thread.messages || [], currentUser?.id, {
      replaceSystemHtml: noticeHtml,
    });
    bindInboxLoanNoticeActions($("#memberMessagesThreadMessages"));
    if (noticeHtml) $("#memberLoanTermsInboxCard")?.classList.add("hidden");
    $("#memberMessageReplyBody").value = "";
    showMemberMessagesThread();
    updateUnreadBadge($("#memberMessagesUnreadBadge"), thread.unread);
    await refreshMyMessagesEntry();
    setFormStatus(status, "", true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
}

$("#adminMembershipAppsNagBtn")?.addEventListener("click", () => {
  switchTab("forms");
});

$("#openMyMessagesBtn")?.addEventListener("click", () => {
  switchTab("member-messages");
});

$("#memberMessagesBackToAccount")?.addEventListener("click", () => {
  switchTab("my-account");
});

document.querySelectorAll(".messages-folder-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    adminMessagesFolder = btn.dataset.folder || "inbox";
    loadAdminMessagesPanel();
  });
});

$("#refreshAdminMessages")?.addEventListener("click", () => loadAdminMessagesPanel());
$("#refreshMemberMessages")?.addEventListener("click", () => loadMemberMessagesPanel());
$("#adminMessagesBackBtn")?.addEventListener("click", () => {
  showAdminMessagesList();
  loadAdminMessagesPanel();
});
$("#memberMessagesBackBtn")?.addEventListener("click", () => {
  showMemberMessagesList();
  loadMemberMessagesPanel();
});

$("#memberMessagesMarkUnreadBtn")?.addEventListener("click", async () => {
  const status = $("#memberMessageReplyStatus");
  if (!memberMessagesActiveThreadId) return;
  try {
    const res = await fetch(
      `/api/me/messages/threads/${encodeURIComponent(memberMessagesActiveThreadId)}/unread`,
      { method: "POST" }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to mark unread");
    updateUnreadBadge($("#memberMessagesUnreadBadge"), data.unread);
    showMemberMessagesList();
    await loadMemberMessagesPanel();
    setFormStatus(status, "", true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

document.querySelectorAll('input[name="adminMessageAudience"]').forEach((input) => {
  input.addEventListener("change", syncAdminAudiencePicker);
});

$("#adminMessageSelectAll")?.addEventListener("click", () => {
  document.querySelectorAll('input[name="adminMessageMember"]').forEach((el) => {
    el.checked = true;
  });
});
$("#adminMessageClearAll")?.addEventListener("click", () => {
  document.querySelectorAll('input[name="adminMessageMember"]').forEach((el) => {
    el.checked = false;
  });
});

function refreshAdminAttachmentList() {
  const input = $("#adminMessageAttachments");
  const list = $("#adminMessageAttachmentList");
  if (!list) return;
  const files = [...(input?.files || [])];
  list.innerHTML = files.length
    ? files.map((f) => `<li>${escapeHtml(f.name)} (${Math.max(1, Math.round(f.size / 1024))} KB)</li>`).join("")
    : "";
}

$("#adminMessageAttachments")?.addEventListener("change", refreshAdminAttachmentList);
initAdminRichComposers();

$("#adminMessageComposeForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#adminMessageComposeStatus");
  const audience =
    document.querySelector('input[name="adminMessageAudience"]:checked')?.value === "all"
      ? "all"
      : "selected";
  const memberIds =
    audience === "selected"
      ? [...document.querySelectorAll('input[name="adminMessageMember"]:checked')].map((el) =>
          Number(el.value)
        )
      : [];
  const formData = new FormData();
  formData.append("subject", $("#adminMessageSubject")?.value || "");
  formData.append("body", getRichEditorHtml($("#adminMessageBodyEditor")));
  formData.append("bodyFormat", "html");
  formData.append("audience", audience);
  formData.append("memberIds", JSON.stringify(memberIds));
  [...($("#adminMessageAttachments")?.files || [])].forEach((file) => {
    formData.append("attachments", file);
  });
  try {
    const res = await fetch("/api/messages/threads", {
      method: "POST",
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to send message");
    $("#adminMessageSubject").value = "";
    clearRichEditor($("#adminMessageBodyEditor"));
    if ($("#adminMessageAttachments")) $("#adminMessageAttachments").value = "";
    refreshAdminAttachmentList();
    document.querySelectorAll('input[name="adminMessageMember"]').forEach((el) => {
      el.checked = false;
    });
    setFormStatus(status, "Message sent.", true);
    await loadAdminMessagesPanel();
    if (data.thread?.id) openAdminMessageThread(data.thread.id);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#adminMessageReplyForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#adminMessageReplyStatus");
  if (!adminMessagesActiveThreadId) {
    setFormStatus(status, "Open a conversation first.", false);
    return;
  }
  const formData = new FormData();
  formData.append("body", getRichEditorHtml($("#adminMessageReplyEditor")));
  formData.append("bodyFormat", "html");
  [...($("#adminMessageReplyAttachments")?.files || [])].forEach((file) => {
    formData.append("attachments", file);
  });
  try {
    const res = await fetch(
      `/api/messages/threads/${encodeURIComponent(adminMessagesActiveThreadId)}/reply`,
      {
        method: "POST",
        body: formData,
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to send reply");
    clearRichEditor($("#adminMessageReplyEditor"));
    if ($("#adminMessageReplyAttachments")) $("#adminMessageReplyAttachments").value = "";
    renderThreadMessages($("#adminMessagesThreadMessages"), data.thread?.messages || [], currentUser?.id);
    updateUnreadBadge($("#adminMessagesUnreadBadge"), data.unread);
    setFormStatus(status, "Reply sent.", true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#memberMessageComposeForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#memberMessageComposeStatus");
  try {
    const res = await fetch("/api/me/messages/threads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: $("#memberMessageSubject")?.value,
        body: $("#memberMessageBody")?.value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to send message");
    $("#memberMessageSubject").value = "";
    $("#memberMessageBody").value = "";
    setFormStatus(status, "Message sent to Cooperative Admin.", true);
    await loadMemberMessagesPanel();
    if (data.thread?.id) openMemberMessageThread(data.thread.id);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

$("#memberMessageReplyForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#memberMessageReplyStatus");
  if (!memberMessagesActiveThreadId) {
    setFormStatus(status, "Open a conversation first.", false);
    return;
  }
  try {
    const res = await fetch(
      `/api/me/messages/threads/${encodeURIComponent(memberMessagesActiveThreadId)}/reply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: $("#memberMessageReplyBody")?.value }),
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to send reply");
    $("#memberMessageReplyBody").value = "";
    const noticeCtx = await refreshMemberLoanTermsInboxCard(data.thread);
    const noticeHtml = noticeCtx ? renderInboxLoanDownloadCard(noticeCtx) : null;
    renderThreadMessages(
      $("#memberMessagesThreadMessages"),
      data.thread?.messages || [],
      currentUser?.id,
      {
        replaceSystemHtml: noticeHtml,
      }
    );
    bindInboxLoanNoticeActions($("#memberMessagesThreadMessages"));
    if (noticeHtml) $("#memberLoanTermsInboxCard")?.classList.add("hidden");
    updateUnreadBadge($("#memberMessagesUnreadBadge"), data.unread);
    await refreshMyMessagesEntry();
    setFormStatus(status, "Reply sent.", true);
  } catch (err) {
    setFormStatus(status, err.message, false);
  }
});

applyAppBranding();
initLoginFromUrlParams();
initAppNoticeModal();
fillOrgSlugInputs();

function bootApplication() {
  const portal = getPortalFromPath();
  if (!sessionToken && portal !== "register" && !isPublicPagePath()) {
    if (isEmailNoticeStandalone()) {
      $("#bootSplash")?.classList.remove("hidden");
    } else {
      showLoginForPortal(portal, "", { probing: true });
    }
  }
  try {
    initRecordSectionCollapseButtons();
    initCooperativeReportViewer();
    const applyOrgFromUrl = new URLSearchParams(window.location.search).get("apply");
    if (applyOrgFromUrl && portal !== "platform" && !isPublicPagePath()) {
      window.location.replace(
        `/c/${encodeURIComponent(applyOrgFromUrl.trim().toLowerCase())}/apply`
      );
      return;
    }
    loadCountryCatalog();
    initSuggestPickers();
    if (portal === "platform") {
      bootstrapPlatformApp();
    } else if (isPublicPagePath()) {
      bootstrapPublicApp();
    } else {
      bootstrapApp();
    }
  } catch (err) {
    console.error("PFM boot failed:", err);
    if (!isPublicPagePath() && portal !== "platform") {
      showLoginForPortal(portal, err.message || "Unable to start the application.");
    }
  }
}

bootApplication();