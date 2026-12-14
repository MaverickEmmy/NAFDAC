import "./style.css";
import {
  authFeatures,
  supabase,
  supabaseConfigured,
  supabaseConfigurationError
} from "./auth.js";
import {
  getScanStatistics,
  isValidVerificationCode,
  normalizeVerificationCode,
  requestProductVerification
} from "./verification.js";

const STORAGE_KEY = "verisure-business-preview-records-v2";
const HISTORY_KEY = "verisure-verification-history-v2";
const THEME_KEY = "verisure-theme-v1";
const COOKIE_KEY = "verisure-cookie-preferences-v1";
const PROFILE_NAME = "Samuel Adekunle";
const PROFILE_FIRST_NAME = PROFILE_NAME.split(" ")[0];
const PROFILE_INITIALS = PROFILE_NAME.split(" ").map((name) => name[0]).join("");

const viewPaths = {
  home: "/",
  verify: "/verify-product",
  history: "/verification-history",
  companies: "/companies",
  notifications: "/notifications",
  help: "/help-centre",
  profile: "/my-profile",
  login: "/login",
  register: "/register",
  forgotPassword: "/forgot-password",
  resendVerification: "/resend-verification",
  resetPassword: "/reset-password",
  completeProfile: "/complete-profile",
  privacy: "/privacy-policy",
  terms: "/terms-and-conditions"
};
const pathViews = Object.fromEntries(Object.entries(viewPaths).map(([view, path]) => [path, view]));

let data = loadData();
let history = loadHistory();
let customerNotifications = [];
let notificationsLoading = false;
let notificationsError = "";
let notificationUnreadCount = 0;
let notificationPreferences = {
  marketing_enabled: false,
  verification_alerts_enabled: true,
  location_intelligence_enabled: false
};
let notificationPreferencesError = "";
let companyDirectory = [];
let followedCompanyIds = new Set();
let companiesLoading = false;
let companiesError = "";
let pendingReport = { productName: "", code: "" };
let cookiePreferences = loadCookiePreferences();
let activeView = resolveView(window.location.hash);
let searchTerm = "";
let historySearchTerm = "";
let historyStatusFilter = "ALL";
let cameraControls = null;
let activeVerificationResult = null;
let mobileMenuOpen = false;
let themePreference = "system";
let modalTrigger = null;
let authSession = null;
let authUser = null;
let authProfile = null;
let authProfileError = "";
let authReady = !supabaseConfigured;
let pendingPhone = "";
let pendingAccountChange = null;
let pendingAuthEmail = "";
let pendingAuthNotice = "";
let pendingMarketingConsent = false;
let authInitialized = false;

const app = document.querySelector("#app");
try {
  const savedTheme = localStorage.getItem(THEME_KEY);
  if (["system", "light", "dark"].includes(savedTheme)) themePreference = savedTheme;
} catch (error) {
  console.error("Could not load appearance preferences.", error);
}
document.documentElement.dataset.theme = themePreference;

function resolveView(hash) {
  const path = hash.replace(/^#/, "") || "/";
  return pathViews[path] || (hash ? "notfound" : "home");
}

function loadData() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed.products) && Array.isArray(parsed.batches)) return parsed;
    }
  } catch (error) {
    console.error("Could not load saved demo records.", error);
  }
  return { products: [], batches: [] };
}

function loadHistory() {
  try {
    const saved = localStorage.getItem(HISTORY_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return parsed.filter((entry) =>
          entry &&
          typeof entry.code === "string" &&
          ["AUTHENTIC", "SUSPICIOUS", "UNRECOGNISED"].includes(entry.status) &&
          typeof entry.verified_at === "string"
        );
      }
    }
  } catch (error) {
    console.error("Could not load verification history.", error);
  }
  return [];
}

function loadCookiePreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(COOKIE_KEY) || "null");
    if (
      saved &&
      saved.essential === true &&
      typeof saved.analytics === "boolean" &&
      typeof saved.marketing === "boolean"
    ) return saved;
  } catch (error) {
    console.error("Could not load cookie preferences.", error);
  }
  return null;
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch (error) {
    console.error("Could not save verification history.", error);
    showToast("Your browser could not save this history. Check available storage.");
  }
}

function saveData() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (error) {
    console.error("Could not save demo records.", error);
    showToast("Your browser could not save this change. Check available storage.");
  }
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function makeQrCanvas(payload, size = 264) {
  const version = 2;
  const dimension = version * 4 + 17;
  const bytes = Array.from(new TextEncoder().encode(payload));
  if (bytes.length > 32) throw new Error("The batch code is too long for this QR label.");

  const bits = [];
  const appendBits = (value, length) => {
    for (let index = length - 1; index >= 0; index--) bits.push((value >>> index) & 1);
  };
  appendBits(0b0100, 4);
  appendBits(bytes.length, 8);
  bytes.forEach((byte) => appendBits(byte, 8));
  for (let index = 0; index < Math.min(4, 34 * 8 - bits.length); index++) bits.push(0);
  while (bits.length % 8) bits.push(0);

  const data = [];
  for (let index = 0; index < bits.length; index += 8) {
    data.push(bits.slice(index, index + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let pad = 0; data.length < 34; pad++) data.push(pad % 2 ? 0x11 : 0xec);

  const multiply = (left, right) => {
    let result = 0;
    for (let bit = 7; bit >= 0; bit--) {
      result = (result << 1) ^ ((result >>> 7) * 0x11d);
      if ((right >>> bit) & 1) result ^= left;
    }
    return result;
  };
  let generator = [1];
  let alpha = 1;
  for (let root = 0; root < 10; root++) {
    const next = new Array(generator.length + 1).fill(0);
    generator.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= multiply(coefficient, alpha);
    });
    generator = next;
    alpha = multiply(alpha, 2);
  }
  const remainder = new Array(10).fill(0);
  data.forEach((byte) => {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    remainder.forEach((_, index) => { remainder[index] ^= multiply(generator[index + 1], factor); });
  });
  const stream = [...data, ...remainder].flatMap((byte) => Array.from({ length: 8 }, (_, bit) => (byte >>> (7 - bit)) & 1));
  const matrix = Array.from({ length: dimension }, () => new Array(dimension).fill(null));
  const setFunction = (x, y, value) => {
    if (x >= 0 && y >= 0 && x < dimension && y < dimension) matrix[y][x] = value ? 1 : 0;
  };
  const finder = (centerX, centerY) => {
    for (let y = -1; y <= 7; y++) {
      for (let x = -1; x <= 7; x++) {
        const distance = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        setFunction(centerX + x - 3, centerY + y - 3, x >= 0 && x <= 6 && y >= 0 && y <= 6 && (distance === 3 || distance <= 1));
      }
    }
  };
  finder(3, 3);
  finder(dimension - 4, 3);
  finder(3, dimension - 4);
  for (let index = 8; index < dimension - 8; index++) {
    setFunction(index, 6, index % 2 === 0);
    setFunction(6, index, index % 2 === 0);
  }
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      setFunction(18 + x, 18 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
  }

  const mask = 0;
  const formatData = (0b01 << 3) | mask;
  let formatRemainder = formatData << 10;
  for (let bit = 14; bit >= 10; bit--) {
    if ((formatRemainder >>> bit) & 1) formatRemainder ^= 0x537 << (bit - 10);
  }
  const format = ((formatData << 10) | formatRemainder) ^ 0x5412;
  const formatPositions = [
    ...Array.from({ length: 6 }, (_, index) => [8, index]),
    [8, 7], [8, 8], [7, 8],
    ...Array.from({ length: 6 }, (_, index) => [5 - index, 8]),
    ...Array.from({ length: 8 }, (_, index) => [dimension - 1 - index, 8]),
    ...Array.from({ length: 7 }, (_, index) => [8, dimension - 7 + index])
  ];
  formatPositions.forEach(([x, y], index) => setFunction(x, y, (format >>> index) & 1));
  setFunction(8, dimension - 8, true);

  let bitIndex = 0;
  let upward = true;
  for (let right = dimension - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let offset = 0; offset < dimension; offset++) {
      const y = upward ? dimension - 1 - offset : offset;
      for (let columnOffset = 0; columnOffset < 2; columnOffset++) {
        const x = right - columnOffset;
        if (matrix[y][x] !== null) continue;
        const value = bitIndex < stream.length ? stream[bitIndex++] : 0;
        matrix[y][x] = value ^ ((x + y) % 2 === 0 ? 1 : 0);
      }
    }
    upward = !upward;
  }

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const moduleSize = size / (dimension + 8);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size, size);
  context.fillStyle = "#123d31";
  matrix.forEach((row, y) => row.forEach((value, x) => {
    if (value) context.fillRect((x + 4) * moduleSize, (y + 4) * moduleSize, moduleSize + 0.2, moduleSize + 0.2);
  }));
  return canvas;
}

function icon(name, size = 20) {
  const paths = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
    box: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 8 9 5 9-5"/><path d="M3 8v9l9 5 9-5V8"/><path d="M12 13v9"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3"/><path d="M16 4h3a1 1 0 0 1 1 1v3"/><path d="M20 16v3a1 1 0 0 1-1 1h-3"/><path d="M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M7 12h10"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    arrow: '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
    camera: '<path d="M14 5h-4l-2 2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2-2Z"/><circle cx="12" cy="13" r="3"/>',
    close: '<path d="m18 6-12 12M6 6l12 12"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    user: '<path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="8" r="4"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
    shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
    flask: '<path d="M9 3h6M10 3v7l-5.2 8.3A2.5 2.5 0 0 0 6.9 22h10.2a2.5 2.5 0 0 0 2.1-3.7L14 10V3"/><path d="M8 16h8"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.box}</svg>`;
}

function formatNumber(number) {
  return new Intl.NumberFormat("en-NG").format(number);
}

function formatDate(value) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function getTodayLabel() {
  return new Date().toLocaleDateString("en-NG", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).toUpperCase();
}

function getTodayShortLabel() {
  return new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function getProduct(productId) {
  return data.products.find((product) => product.id === productId);
}

function render() {
  const pages = {
    home: renderHome,
    verify: renderVerify,
    history: renderHistory,
    companies: renderCompanies,
    notifications: renderNotifications,
    help: renderHelp,
    profile: renderProfile,
    login: renderLogin,
    register: renderRegistration,
    forgotPassword: renderForgotPassword,
    resendVerification: renderResendVerification,
    resetPassword: renderResetPassword,
    completeProfile: renderCompleteProfile,
    privacy: renderPrivacyPolicy,
    terms: renderTermsAndConditions,
    notfound: renderNotFound
  };
  if (activeView === "profile" && authReady && !authUser) {
    activeView = "login";
    window.location.hash = `#${viewPaths.login}`;
  }
  if (activeView === "completeProfile" && authReady && !authUser) {
    activeView = "login";
    window.location.hash = `#${viewPaths.login}`;
  }
  if (activeView === "resetPassword" && authReady && !authUser) {
    activeView = "forgotPassword";
    window.location.hash = `#${viewPaths.forgotPassword}`;
  }
  const title = pageTitle();
  document.title = `${title} | VeriSure`;
  document.querySelector('meta[name="description"]').content = pageDescription();
  document.querySelector('meta[property="og:title"]').content = `${title} | VeriSure`;
  document.querySelector('meta[property="og:description"]').content = pageDescription();
  app.innerHTML = `
    <a class="skip-link" href="#main-content">Skip to content</a>
    <div class="site-shell">
      <header class="site-header">
        <a class="brand" href="#/" data-view="home" aria-label="VeriSure home">
          <span class="brand-mark">${icon("shield", 23)}</span><span class="brand-name">VeriSure<span>.</span></span>
        </a>
        <button class="menu-toggle" type="button" aria-expanded="${mobileMenuOpen}" aria-controls="primary-navigation" data-action="toggle-menu">${icon(mobileMenuOpen ? "close" : "menu", 21)}<span>${mobileMenuOpen ? "Close menu" : "Menu"}</span></button>
        <nav class="primary-navigation ${mobileMenuOpen ? "is-open" : ""}" id="primary-navigation" aria-label="Main navigation">
          ${navItem("home", "grid", "Home")}
          ${navItem("verify", "scan", "Verify Product")}
          ${navItem("history", "calendar", "Verification History")}
          ${navItem("companies", "box", "Companies")}
          ${navItem("notifications", "bell", "Notifications", notificationUnreadCount ? `<span class="notification-badge" aria-label="${notificationUnreadCount} unread">${notificationUnreadCount > 99 ? "99+" : notificationUnreadCount}</span>` : "")}
          ${navItem("help", "shield", "Help Centre")}
          ${navItem("profile", "user", "My Profile")}
          ${authUser
            ? `<button class="nav-item nav-action" type="button" data-action="confirm-sign-out">${icon("user", 18)}<span>Sign out</span></button>`
            : `${navItem("login", "user", "Sign in")}${navItem("register", "plus", "Create account")}`}
        </nav>
      </header>
      <main class="page-content" id="main-content" tabindex="-1">${pages[activeView]()}</main>
      ${renderFooter()}
    </div>
    <div id="modal-root"></div><div id="toast-root" aria-live="polite"></div>
    ${renderCookieConsent()}
  `;
}

function updateNotificationBadge() {
  const link = document.querySelector('.nav-item[data-view="notifications"]');
  if (!link) return;
  const current = link.querySelector(".notification-badge");
  if (!notificationUnreadCount) {
    current?.remove();
    return;
  }
  const label = `${notificationUnreadCount} unread`;
  const text = notificationUnreadCount > 99 ? "99+" : String(notificationUnreadCount);
  if (current) {
    current.textContent = text;
    current.setAttribute("aria-label", label);
  } else {
    link.insertAdjacentHTML("beforeend", `<span class="notification-badge" aria-label="${label}">${text}</span>`);
  }
}

function navItem(view, glyph, label, badge = "") {
  return `<a class="nav-item ${activeView === view ? "active" : ""}" href="#${viewPaths[view]}" data-view="${view}" ${activeView === view ? 'aria-current="page"' : ""}><span class="nav-icon">${icon(glyph, 18)}</span><span>${label}</span>${badge}</a>`;
}

function pageTitle() {
  return {
    home: "Home",
    verify: "Verify a product",
    history: "Verification history",
    companies: "Companies",
    notifications: "Notifications",
    help: "Help Centre",
    profile: "My profile",
    login: "Sign in",
    register: "Create account",
    forgotPassword: "Forgot password",
    resendVerification: "Verify email",
    resetPassword: "Reset password",
    completeProfile: "Complete your account",
    privacy: "Privacy policy",
    terms: "Terms and conditions",
    notfound: "Page not found"
  }[activeView];
}

function pageDescription() {
  return {
    home: "VeriSure helps consumers check product details using a product QR code or verification code.",
    verify: "Scan a product QR code or enter its verification code for a server-validated product check.",
    history: "Review product verification checks saved privately in this browser.",
    companies: "Browse company names represented in the VeriSure demonstration catalogue.",
    notifications: "See updates and notifications from VeriSure.",
    help: "Find guidance on product checks, account preferences, and using VeriSure.",
    profile: "Manage your VeriSure appearance preferences.",
    login: "Sign in securely to manage your VeriSure customer account.",
    register: "Create a VeriSure customer account to manage your profile.",
    forgotPassword: "Request a secure password reset link for your VeriSure account.",
    resendVerification: "Resend the secure email verification link for your account.",
    resetPassword: "Set a new password for your VeriSure account.",
    completeProfile: "Complete your VeriSure account details and consent preferences.",
    privacy: "Draft privacy policy describing VeriSure's actual data practices.",
    terms: "Draft terms and conditions for VeriSure customer use.",
    notfound: "The VeriSure page you requested could not be found."
  }[activeView];
}

function renderFooter() {
  return `<footer class="site-footer">
    <div class="footer-main">
      <div class="footer-about"><a class="brand" href="#/" data-view="home"><span class="brand-mark">${icon("shield", 21)}</span><span class="brand-name">VeriSure<span>.</span></span></a><p>Product information, made easier to check.</p><small>VeriSure is an independent prototype and is not affiliated with or endorsed by any regulator.</small></div>
      <div class="footer-links"><a href="#/help-centre" data-view="help">About VeriSure</a><a href="#/help-centre" data-view="help">Contact Us</a><a href="#/help-centre" data-view="help">Help Centre</a><a href="#/privacy-policy" data-view="privacy">Privacy Policy (draft)</a><a href="#/terms-and-conditions" data-view="terms">Terms and Conditions (draft)</a><button type="button" data-action="cookie-preferences">Cookie Preferences</button></div>
    </div>
    <div class="footer-bottom"><span>© ${new Date().getFullYear()} VeriSure. All rights reserved.</span><span>A code check is not proof of physical product authenticity.</span></div>
  </footer>`;
}

function renderCookieConsent() {
  if (cookiePreferences) return "";
  return `<aside class="cookie-consent" aria-label="Cookie and browser storage choices"><div><strong>Privacy choices</strong><p>Essential browser storage supports sign-in and saved preferences. Optional analytics and marketing tracking are off; no analytics or marketing trackers are currently configured.</p></div><div class="cookie-consent-actions"><button class="button button-secondary button-small" type="button" data-action="reject-cookies">Reject optional</button><button class="button button-secondary button-small" type="button" data-action="customize-cookies">Customize</button><button class="button button-primary button-small" type="button" data-action="accept-cookies">Accept optional</button></div></aside>`;
}

function renderCookiePreferencesModal() {
  const preferences = cookiePreferences || { analytics: false, marketing: false };
  renderModal(`<h2>Cookie and storage preferences</h2><p>Essential local storage supports authentication, security and saved choices and cannot be disabled here. Optional tracking services are not currently configured; enabling a category will not load a tracker unless the owner later integrates one with consent gating.</p><label class="cookie-option"><input type="checkbox" checked disabled/> Essential storage (always active)</label><label class="cookie-option"><input id="cookie-analytics" type="checkbox" ${preferences.analytics ? "checked" : ""}/> Analytics cookies or similar storage</label><label class="cookie-option"><input id="cookie-marketing" type="checkbox" ${preferences.marketing ? "checked" : ""}/> Marketing cookies or similar storage</label><p class="field-help">Your choices are stored in this browser. You can reopen this panel from the footer.</p><button class="button button-primary modal-submit" type="button" data-action="save-cookie-preferences">Save preferences</button>`, "Cookie and storage preferences");
}

function renderHome() {
  const recent = history.slice(0, 3);
  const recentSection = recent.length
    ? `<div class="recent-checks">${recent.map((item) => `<article class="recent-check"><span class="recent-status ${item.status.toLowerCase()}">${icon(item.status === "AUTHENTIC" ? "check" : "close", 17)}</span><div><strong>${escapeHtml(item.product?.name || "Unrecognised code")}</strong><small>${escapeHtml(item.code)} · ${new Date(item.verified_at).toLocaleDateString()}</small></div><span class="recent-result">${escapeHtml(item.status)}</span></article>`).join("")}</div>`
    : `<div class="empty-state compact-empty"><span class="empty-icon">${icon("scan", 23)}</span><h3>No checks yet</h3><p>Your product checks will appear here after you scan or enter a code.</p></div>`;
  return `
    <section class="welcome-hero">
      <div class="hero-copy"><span class="eyebrow"><span class="eyebrow-dot"></span> PRODUCT INFORMATION, WITH CLARITY</span><h1>Know more about<br/>what you bring home.</h1><p>Use a product’s unique code to review the information available in VeriSure. A check is one step toward making an informed choice.</p><div class="hero-actions"><a class="button button-primary button-large" href="#/verify-product" data-view="verify">${icon("scan", 19)} Scan a product</a><a class="button button-outline button-large" href="#/verify-product" data-view="verify" data-focus-code="true">Enter verification code</a></div><div class="hero-note">${icon("shield", 16)} A code match alone cannot confirm authenticity or safety.</div></div>
      <div class="hero-art" aria-hidden="true"><div class="hero-ring ring-one"></div><div class="hero-ring ring-two"></div><div class="hero-product"><span class="hero-product-mark">${icon("shield", 35)}</span><span class="hero-product-lines"></span><span class="hero-product-tag">CHECK<br/>THE CODE</span></div><span class="hero-spark spark-one">${icon("check", 17)}</span><span class="hero-spark spark-two">${icon("scan", 17)}</span></div>
    </section>
    <div class="notice-banner">${icon("shield", 19)}<p><strong>Backend-validated checks.</strong> A registered code is not proof that the physical product is genuine. Repeated use is flagged for review.</p></div>
    ${renderScanStatistics()}
    <section class="content-section how-section"><div class="section-heading"><span class="eyebrow">A SIMPLE PRODUCT CHECK</span><h2>How verification works</h2><p>Follow the code on the product and review the returned details carefully.</p></div><div class="steps-grid"><article class="step-card"><span class="step-number">01</span><span class="step-icon">${icon("scan", 21)}</span><h3>Find the code</h3><p>Look for a QR label or unique verification code on the product packaging.</p></article><article class="step-card"><span class="step-number">02</span><span class="step-icon">${icon("camera", 21)}</span><h3>Scan or enter it</h3><p>Use your camera or type the code exactly as it appears on the label.</p></article><article class="step-card"><span class="step-number">03</span><span class="step-icon">${icon("check", 21)}</span><h3>Review the details</h3><p>Compare the available product information with the package in your hands.</p></article></div></section>
    <section class="content-section recent-section"><div class="section-heading section-heading-row"><div><span class="eyebrow">YOUR ACTIVITY</span><h2>Recently checked</h2><p>Checks saved on this device only.</p></div><a href="#/verification-history" data-view="history" class="text-link">View history ${icon("arrow", 15)}</a></div>${recentSection}</section>
    <section class="closing-cta"><div><span class="eyebrow">READY TO CHECK?</span><h2>Start with the code on your product.</h2><p>Scan the QR code or enter the printed verification code to request a backend check.</p></div><a href="#/verify-product" data-view="verify" class="button button-light button-large">${icon("scan", 18)} Verify a product ${icon("arrow", 16)}</a></section>
  `;
}

function renderScanStatistics() {
  const statistics = getScanStatistics(history);
  return `<section class="scan-statistics" aria-label="Scan statistics"><div class="section-heading"><span class="eyebrow">YOUR ACTIVITY</span><h2>Scan statistics</h2><p>Counts are based on verification history saved on this device.</p></div><div class="metrics-grid">${metricCard("Total scans", formatNumber(statistics.total), "On this device", "scan", "green", "All checks")}${metricCard("Successful verifications", formatNumber(statistics.authentic), "Registered, first use", "check", "blue", "Authentic")}${metricCard("Suspicious products", formatNumber(statistics.suspicious), "Repeated code use", "shield", "amber", "Review")}${metricCard("Unrecognised codes", formatNumber(statistics.unrecognised), "Not registered", "search", "violet", "No match")}</div></section>`;
}

function renderHistoryEntries() {
  const query = historySearchTerm.trim().toLowerCase();
  const entries = history.filter((item) => {
    const matchesStatus = historyStatusFilter === "ALL" || item.status === historyStatusFilter;
    const matchesQuery = `${item.code} ${item.product?.name || ""} ${item.product?.manufacturer || ""}`.toLowerCase().includes(query);
    return matchesStatus && matchesQuery;
  });
  if (!entries.length) {
    const message = history.length
      ? "No saved checks match your search or filter."
      : "When you verify a code, the result will appear here.";
    return `<div class="empty-state"><span class="empty-icon">${icon("calendar", 25)}</span><h2>${history.length ? "No matching checks" : "No verification history"}</h2><p>${message}</p>${history.length ? "" : `<a class="button button-primary" href="#/verify-product" data-view="verify">${icon("scan", 17)} Verify a product</a>`}</div>`;
  }
  return entries.map((item) => `<article class="history-entry"><span class="recent-status ${item.status.toLowerCase()}">${icon(item.status === "AUTHENTIC" ? "check" : "close", 17)}</span><div class="history-entry-info"><strong>${escapeHtml(item.product?.name || "Unrecognised code")}</strong><small>${escapeHtml(item.code)} · ${new Date(item.verified_at).toLocaleString()}</small></div><span class="recent-result">${escapeHtml(item.status)}</span><button class="button button-secondary button-small" type="button" data-action="revisit-result" data-id="${escapeHtml(item.id)}">View result</button></article>`).join("");
}

function renderHistory() {
  return `<section class="page-intro"><span class="eyebrow">YOUR ACTIVITY</span><h1>Verification history</h1><p>Only checks made on this device are listed. Your history is stored locally in this browser.</p></section>${renderScanStatistics()}<div class="history-toolbar"><label class="search-field">${icon("search", 17)}<input type="search" id="history-search" placeholder="Search products or codes" value="${escapeHtml(historySearchTerm)}" aria-label="Search verification history"/></label><label class="history-filter-label" for="history-status-filter">Result</label><select id="history-status-filter" class="history-filter"><option value="ALL" ${historyStatusFilter === "ALL" ? "selected" : ""}>All results</option><option value="AUTHENTIC" ${historyStatusFilter === "AUTHENTIC" ? "selected" : ""}>Authentic</option><option value="SUSPICIOUS" ${historyStatusFilter === "SUSPICIOUS" ? "selected" : ""}>Suspicious</option><option value="UNRECOGNISED" ${historyStatusFilter === "UNRECOGNISED" ? "selected" : ""}>Unrecognised</option></select></div><div class="notice-banner">${icon("shield", 18)}<p>History and activity counts stay in this browser; no customer identity or precise location is shared with other customers.</p></div><section class="panel history-panel" id="history-entries" aria-live="polite">${renderHistoryEntries()}</section>`;
}

function renderCompanies() {
  if (companiesLoading) return `<section class="page-intro"><span class="eyebrow">COMPANY DIRECTORY</span><h1>Companies</h1><p>Discover registered companies and choose which ones to follow.</p></section><div class="empty-state panel" role="status">Loading registered companies…</div>`;
  const cards = companyDirectory.map((company) => {
    const followed = followedCompanyIds.has(company.id);
    const logoUrl = safeProductImageUrl(company.logo_url);
    return `<article class="company-card">${logoUrl ? `<img class="company-logo" src="${escapeHtml(logoUrl)}" alt="" loading="lazy"/>` : `<span class="company-icon">${icon("box", 21)}</span>`}<span class="eyebrow">REGISTERED COMPANY</span><h2>${escapeHtml(company.name)}</h2><p>${escapeHtml(company.description || "Company information is available from the registered directory.")}</p><small>${formatNumber(company.product_count)} registered product(s)</small>${safeProductImageUrl(company.website_url) ? `<a class="text-link company-site" href="${escapeHtml(company.website_url)}" target="_blank" rel="noopener noreferrer">Company website</a>` : ""}${authUser ? `<button class="button ${followed ? "button-secondary" : "button-primary"} button-small" type="button" data-action="toggle-company-follow" data-id="${escapeHtml(company.id)}" aria-pressed="${followed}">${followed ? "Following" : "Follow company"}</button>` : `<a class="button button-secondary button-small" href="#/login" data-view="login">Sign in to follow</a>`}</article>`;
  }).join("");
  return `<section class="page-intro"><span class="eyebrow">COMPANY DIRECTORY</span><h1>Companies</h1><p>Discover registered companies and follow their updates. Product announcements are sent only when you have opted in to marketing notifications.</p></section>${companiesError ? `<div class="notice-banner" role="alert">${icon("shield", 18)}<p>${escapeHtml(companiesError)}</p></div>` : ""}${companiesError ? "" : cards ? `<section class="company-grid">${cards}</section>` : `<div class="empty-state panel"><span class="empty-icon">${icon("box", 23)}</span><h2>No registered companies available</h2><p>Company listings will appear here when registered companies are published.</p></div>`}`;
}

function renderNotifications() {
  if (!authUser) {
    return `<section class="page-intro"><span class="eyebrow">CUSTOMER UPDATES</span><h1>Notifications</h1><p>Your private notification centre is available when you sign in.</p></section><div class="empty-state panel"><span class="empty-icon">${icon("bell", 24)}</span><h2>Sign in to view your notifications</h2><p>Follow companies and manage notification preferences from your customer account.</p><a class="button button-primary" href="#/login" data-view="login">Sign in</a></div>`;
  }
  const entries = customerNotifications.map((item) => {
    const kind = item.kind === "VERIFICATION_ALERT" ? "VERIFICATION ALERT" : item.kind === "NEW_PRODUCT" ? "NEW PRODUCT" : "COMPANY UPDATE";
    const revisit = item.kind === "VERIFICATION_ALERT" ? `<a class="text-link" href="#/verification-history" data-view="history">Review verification history</a>` : `<a class="text-link" href="#/companies" data-view="companies">View companies</a>`;
    return `<article class="notification-entry ${item.is_read ? "" : "unread"}"><span class="notification-type">${escapeHtml(kind)}</span><time datetime="${escapeHtml(item.created_at)}">${new Date(item.created_at).toLocaleString()}</time><h2>${escapeHtml(item.title)}</h2><p>${escapeHtml(item.body)}</p><div class="notification-actions">${revisit}${item.is_read ? `<span class="notification-read-label">Read</span>` : `<button class="text-button" type="button" data-action="mark-notification-read" data-id="${escapeHtml(item.id)}">Mark as read</button>`}</div></article>`;
  }).join("");
  return `<section class="page-intro page-intro-actions"><div><span class="eyebrow">CUSTOMER UPDATES</span><h1>Notifications</h1><p>Company updates and important verification alerts sent to your account.</p></div>${notificationUnreadCount ? `<button class="button button-secondary" type="button" data-action="mark-all-notifications-read">Mark all read</button>` : ""}</section>${notificationPreferencesError ? `<div class="notice-banner" role="alert">${icon("shield", 18)}<p>${escapeHtml(notificationPreferencesError)}</p></div>` : ""}${notificationsError ? `<div class="notice-banner" role="alert">${icon("shield", 18)}<p>${escapeHtml(notificationsError)}</p></div>` : notificationsLoading ? `<div class="empty-state panel" role="status">Loading your notifications…</div>` : entries ? `<section class="notification-list">${entries}</section>` : `<div class="empty-state panel"><span class="empty-icon">${icon("bell", 24)}</span><h2>No notifications yet</h2><p>Follow companies and enable in-app updates to receive company news. Suspicious repeat verification checks may also appear here.</p><a class="button button-secondary" href="#/companies" data-view="companies">Discover companies</a></div>`}`;
}

async function loadCustomerNotifications() {
  if (notificationsLoading) return;
  if (!supabase) {
    notificationsError = "Announcements are unavailable until the VeriSure backend is configured.";
    if (activeView === "notifications") render();
    return;
  }
  if (!authUser) {
    customerNotifications = [];
    notificationUnreadCount = 0;
    notificationsError = "";
    if (activeView === "notifications") render();
    return;
  }
  notificationsLoading = true;
  if (activeView === "notifications") render();
  try {
    const [notificationsResult, unreadResult] = await Promise.all([
      supabase
        .from("customer_notifications")
        .select("id,kind,title,body,company_id,product_id,is_marketing,is_read,created_at")
        .eq("user_id", authUser.id)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("customer_notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", authUser.id)
        .eq("is_read", false)
    ]);
    if (notificationsResult.error) throw notificationsResult.error;
    if (unreadResult.error) throw unreadResult.error;
    const notifications = notificationsResult.data;
    if (!Array.isArray(notifications)) throw new Error("The notification service returned an invalid response.");
    customerNotifications = notifications;
    notificationUnreadCount = unreadResult.count || 0;
    notificationsError = "";
  } catch (error) {
    console.error("Could not load customer notifications.", error);
    notificationsError = "Your notifications are temporarily unavailable. Confirm the customer-engagement migration is applied.";
  } finally {
    notificationsLoading = false;
    if (activeView === "notifications") render();
    else updateNotificationBadge();
  }
}

async function loadCompanyDirectory() {
  if (companiesLoading) return;
  if (!supabase) {
    companiesError = "The registered company directory is unavailable until the VeriSure backend is configured.";
    if (["companies", "profile"].includes(activeView)) render();
    return;
  }
  companiesLoading = true;
  companiesError = "";
  if (["companies", "profile"].includes(activeView)) render();
  try {
    const [{ data: companies, error: companiesQueryError }, followsResult] = await Promise.all([
      supabase.rpc("get_company_directory"),
      authUser
        ? supabase.from("company_follows").select("company_id")
        : Promise.resolve({ data: [], error: null })
    ]);
    if (companiesQueryError) throw companiesQueryError;
    if (followsResult.error) throw followsResult.error;
    if (!Array.isArray(companies) || !Array.isArray(followsResult.data)) {
      throw new Error("The company directory returned an invalid response.");
    }
    companyDirectory = companies;
    followedCompanyIds = new Set(followsResult.data.map((follow) => follow.company_id));
  } catch (error) {
    console.error("Could not load the registered company directory.", error);
    companiesError = "The registered company directory is temporarily unavailable.";
  } finally {
    companiesLoading = false;
    if (["companies", "profile"].includes(activeView)) render();
  }
}

async function toggleCompanyFollow(button) {
  if (!supabase || !authUser) {
    showToast("Sign in to follow companies.");
    return;
  }
  const companyId = button.dataset.id;
  const wasFollowing = followedCompanyIds.has(companyId);
  button.disabled = true;
  try {
    const result = wasFollowing
      ? await supabase.from("company_follows").delete().eq("company_id", companyId).eq("user_id", authUser.id)
      : await supabase.from("company_follows").insert({ company_id: companyId, user_id: authUser.id });
    if (result.error) throw result.error;
    if (wasFollowing) followedCompanyIds.delete(companyId);
    else followedCompanyIds.add(companyId);
    showToast(wasFollowing ? "Company unfollowed." : "Company followed.");
    render();
  } catch (error) {
    console.error("Could not update the followed companies.", error);
    showToast(error.message || "Company follow settings could not be updated.");
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

async function markCustomerNotificationsRead(notificationId = "") {
  if (!supabase || !authUser) return;
  try {
    let query = supabase.from("customer_notifications").update({ is_read: true }).eq("user_id", authUser.id);
    if (notificationId) query = query.eq("id", notificationId);
    const { error } = await query;
    if (error) throw error;
    await loadCustomerNotifications();
  } catch (error) {
    console.error("Could not update notification read status.", error);
    showToast(error.message || "Notification status could not be updated.");
  }
}

async function loadNotificationPreferencesForForm() {
  if (!supabase || !authUser) return;
  const { data: preferences, error } = await supabase
    .from("customer_notification_preferences")
    .select("marketing_enabled,verification_alerts_enabled,location_intelligence_enabled")
    .eq("user_id", authUser.id)
    .maybeSingle();
  if (error) throw error;
  notificationPreferences = preferences || {
    marketing_enabled: false,
    verification_alerts_enabled: true,
    location_intelligence_enabled: false
  };
}

async function handleNotificationPreferencesSubmit(form) {
  if (!supabase || !authUser) return;
  setFormBusy(form, true);
  try {
    const values = new FormData(form);
    const { error } = await supabase.rpc("update_customer_notification_preferences", {
      p_marketing_enabled: Boolean(values.get("marketingEnabled")),
      p_verification_alerts_enabled: Boolean(values.get("verificationAlertsEnabled")),
      p_location_intelligence_enabled: Boolean(values.get("locationIntelligenceEnabled"))
    });
    if (error) throw error;
    await loadNotificationPreferencesForForm();
    notificationPreferencesError = "";
    setAuthMessage("notification-preferences-message", "Notification preferences saved.", "success");
  } catch (error) {
    console.error("Could not save notification preferences.", error);
    setAuthMessage("notification-preferences-message", error.message || "Notification preferences could not be saved.");
  } finally {
    setFormBusy(form, false);
  }
}

async function handleEnquirySubmit(form) {
  if (!supabase || !authUser) {
    setAuthMessage("enquiry-message", "Sign in before submitting an enquiry.");
    return;
  }
  const values = new FormData(form);
  setFormBusy(form, true);
  try {
    const { error } = await supabase.rpc("submit_customer_enquiry", {
      p_customer_name: String(values.get("name") || "").trim(),
      p_customer_email: String(values.get("email") || "").trim().toLowerCase(),
      p_subject: String(values.get("subject") || "").trim(),
      p_message: String(values.get("message") || "").trim()
    });
    if (error) throw error;
    form.reset();
    setAuthMessage("enquiry-message", "Your enquiry was sent securely to the VeriSure support team.", "success");
  } catch (error) {
    console.error("Could not submit the customer enquiry.", error);
    setAuthMessage("enquiry-message", error.message || "Your enquiry could not be submitted.");
  } finally {
    setFormBusy(form, false);
  }
}

async function prepareReportPhoto(file) {
  if (!file) return null;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error("Choose a JPEG, PNG or WebP photograph no larger than 5 MB.");
  }
  if (typeof createImageBitmap !== "function") {
    throw new Error("This browser cannot safely remove photograph metadata. Submit the report without an image.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The photograph could not be prepared for private upload.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob) throw new Error("The photograph could not be prepared for private upload.");
    return new File([blob], `report-${crypto.randomUUID()}.jpg`, { type: "image/jpeg" });
  } finally {
    bitmap.close?.();
  }
}

async function handleCounterfeitReportSubmit(form) {
  if (!supabase || !authUser) {
    setAuthMessage("report-message", "Sign in before submitting a counterfeit report.");
    return;
  }
  const values = new FormData(form);
  const productName = String(values.get("productName") || "").trim();
  const rawCode = String(values.get("verificationCode") || "").trim();
  const code = rawCode ? normalizeVerificationCode(rawCode) : "";
  const description = String(values.get("description") || "").trim();
  if (rawCode && !isValidVerificationCode(code)) {
    setAuthMessage("report-message", "Enter a valid code using 6–80 letters, numbers, or hyphens.");
    return;
  }
  setFormBusy(form, true);
  let uploadedPath = "";
  try {
    const photo = await prepareReportPhoto(values.get("photo"));
    if (photo) {
      uploadedPath = `${authUser.id}/${crypto.randomUUID()}.jpg`;
      const { error: uploadError } = await supabase.storage
        .from("customer-reports")
        .upload(uploadedPath, photo, { contentType: photo.type, upsert: false });
      if (uploadError) throw uploadError;
    }
    const { error } = await supabase.rpc("submit_counterfeit_report", {
      p_product_name: productName,
      p_verification_code: code || null,
      p_description: description,
      p_photo_path: uploadedPath || null
    });
    if (error) throw error;
    form.reset();
    pendingReport = { productName: "", code: "" };
    setAuthMessage("report-message", "Your report was submitted privately for administrator review.", "success");
  } catch (error) {
    console.error("Could not submit the counterfeit report.", error);
    if (uploadedPath) {
      const { error: cleanupError } = await supabase.storage.from("customer-reports").remove([uploadedPath]);
      if (cleanupError) {
        console.error("The unlinked report photograph could not be removed.", cleanupError);
        setAuthMessage("report-message", `${error.message || "The report could not be submitted."} The uploaded photo also needs administrator cleanup.`);
        return;
      }
    }
    setAuthMessage("report-message", error.message || "Your report could not be submitted.");
  } finally {
    setFormBusy(form, false);
  }
}

function renderHelp() {
  const name = authProfile ? `${authProfile.first_name} ${authProfile.last_name}`.trim() : "";
  const email = authUser?.email || "";
  const gatedForm = (form) => authUser ? form : `<div class="auth-inline-note"><p>Sign in to securely submit a support request.</p><a href="#/login" data-view="login">Sign in to continue</a></div>`;
  return `<section class="page-intro"><span class="eyebrow">SUPPORT & INFORMATION</span><h1>Help Centre</h1><p>Guidance for checking products, understanding results and contacting the VeriSure support team.</p></section>
    <section class="help-grid"><article class="help-content-card"><span class="step-icon">${icon("scan", 21)}</span><h2>How do I verify a product?</h2><p>Choose Verify Product, allow camera access when prompted, or enter the code printed on the label. The code is checked against the registered backend.</p></article><article class="help-content-card"><span class="step-icon">${icon("shield", 21)}</span><h2>How should I interpret results?</h2><p>AUTHENTIC means the code is registered and has not previously been used. SUSPICIOUS means repeat use or a flag was found. UNRECOGNISED means there is no active registered match. None proves the physical item is genuine or safe.</p></article><article class="help-content-card"><span class="step-icon">${icon("calendar", 21)}</span><h2>What if a result looks suspicious?</h2><p>Compare the details and packaging, avoid relying on a copied code, and submit a counterfeit report with the information available. Contact the manufacturer or relevant authority about urgent safety risks.</p></article><article class="help-content-card"><span class="step-icon">${icon("user", 21)}</span><h2>How do I manage my account?</h2><p>My Profile lets you update personal details, change your password, manage notification and privacy settings, and request account deletion.</p></article></section>
    <section class="contact-card help-section" id="contact"><div><span class="eyebrow">CONTACT & ABOUT</span><h2>Contact VeriSure</h2><p>Use this private support form to send an enquiry. It is available to signed-in customers. No support email or postal contact has been configured for this prototype.</p>${gatedForm(`<form id="customer-enquiry-form" class="auth-form"><div class="form-row"><label>Name<input name="name" required maxlength="160" autocomplete="name" value="${escapeHtml(name)}"/></label><label>Email<input name="email" type="email" required maxlength="254" autocomplete="email" value="${escapeHtml(email)}"/></label></div><label>Subject<input name="subject" required maxlength="180"/></label><label>Message<textarea name="message" required maxlength="8000" rows="5"></textarea></label><p class="field-help">Your name, email and message are visible to authorised support administrators.</p><div class="auth-message" id="enquiry-message" role="status" aria-live="polite"></div><button class="button button-primary" type="submit">Submit enquiry</button></form>`)}</div></section>
    <section class="contact-card help-section"><div><span class="eyebrow">COUNTERFEIT REPORT</span><h2>Report a suspicious product</h2><p>Reports are private to you and authorised administrators. Verification codes are stored as a one-way digest; photos are uploaded to private storage.</p>${gatedForm(`<form id="counterfeit-report-form" class="auth-form"><label>Product name<input name="productName" required maxlength="160" value="${escapeHtml(pendingReport.productName)}"/></label><label>Verification code (optional)<input name="verificationCode" maxlength="80" autocomplete="off" value="${escapeHtml(pendingReport.code)}"/></label><label>Describe the issue<textarea name="description" required maxlength="8000" rows="5"></textarea></label><label>Photograph (optional)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"/></label><p class="field-help">Images are resized and metadata is removed before upload. Maximum original image size: 5 MB.</p><div class="auth-message" id="report-message" role="status" aria-live="polite"></div><button class="button button-primary" type="submit">Submit counterfeit report</button></form>`)}</div></section>
    <section class="contact-card help-section"><div><span class="eyebrow">FREQUENTLY ASKED QUESTIONS</span><h2>More guidance</h2><details><summary>Does an AUTHENTIC result prove my product is genuine?</summary><p>No. It confirms that a code matched a registered record and had no earlier recorded use. A copied label can be scanned first; compare the physical product and contact the manufacturer if unsure.</p></details><details><summary>Does the location shown to administrators identify where the product was made?</summary><p>No. VeriSure may record an approximate country reported by the network edge for a verification request. It is not the product's manufacturing location and may not identify a customer's actual location.</p></details><details><summary>Who can see my enquiry or report?</summary><p>You can access your own submissions; only authorised administrators can review support cases. Other customers cannot see them.</p></details><p>VeriSure is an independent prototype and is not an official regulatory service. No legal identity, postal address or regulator endorsement is claimed.</p></div></section>`;
}

function renderPrivacyPolicy() {
  return `<section class="page-intro"><span class="eyebrow">OWNER / LEGAL REVIEW REQUIRED</span><h1>Privacy Policy (draft)</h1><p>This draft describes current application behavior. It is not legal advice or a claim of regulatory approval.</p></section><article class="legal-document">
    <h2>Who operates VeriSure</h2><p>The legal identity and contact address of the platform operator have not been supplied. The owner must add these details and confirm controller and processor roles before public launch. No company address or regulatory approval is implied here.</p>
    <h2>Information collected</h2><ul>
      <li>Account data: email, password credential managed by Supabase Auth, name, optional phone number, accepted-terms record, and optional marketing-consent choice.</li>
      <li>Verification data: result, time, linked product/code record where available, and account ID when signed in. Raw codes are not stored in the verification ledger.</li>
      <li>Security data: the verification service uses the network address transiently to create an HMAC rate-limit key; the application stores the digest, not the raw address, and attempts to remove keys older than one day. Hosting providers may process network data under their own policies.</li>
      <li>Optional location data: if you are signed in and explicitly enable the setting, a valid two-letter country code supplied by the edge network may be stored with a verification record for up to 365 days. No precise location is collected by this feature.</li>
      <li>Engagement data: followed company IDs, notification preferences, and private in-app notices.</li>
      <li>Support data: enquiry name, email, subject and message; counterfeit report product name, issue description, optional one-way code hash, private photo path and case status.</li>
      <li>Browser data: Supabase authentication session storage, appearance preference, local verification history and preview records, and cookie/storage choices. These browser histories are not uploaded by the local-history feature.</li>
    </ul>
    <h2>Why information is used</h2><p>Data supports authentication, customer support, report investigation, code checks, repeat-use detection, consented in-app company announcements, safety alerts and account settings. Company marketing notices require both marketing consent and an enabled notification preference. This implementation does not send marketing email and does not load an analytics or advertising tracker.</p>
    <h2>Storage and access</h2><p>Account, case, notification and verification records are stored in the Supabase project configured by the operator. Row Level Security limits customer records to their owner and administrator access to provisioned roles. Catalog images are public; counterfeit report photographs are stored in a private bucket and served to administrators through short-lived signed links. The owner must disclose the chosen hosting region, subprocessors and any international transfers before launch.</p>
    <h2>Location and verification patterns</h2><p>Coarse country data is recorded only for signed-in customers who opt in, when the network edge supplies a valid country header. Verification events can also be used to identify repeated code activity. A network country is approximate; it is not evidence of a customer's precise location or where a product was manufactured.</p>
    <h2>Retention and deletion</h2><p>Verification records and in-app notifications are retained for 365 days; resolved enquiries and counterfeit reports are eligible for deletion after 365 days. Open cases remain until resolved. Administrator audit records are retained for two years. The owner must schedule both database retention and private-photo cleanup. Account deletion removes the Auth account, profile, follows, preferences, enquiries, reports and personal notifications; associated photos are removed or queued for private-storage cleanup. Provider logs and backups may have separate retention windows that the owner must verify.</p>
    <h2>Your choices and rights</h2><p>You may update profile details, withdraw optional marketing consent, change notification, location and browser-storage preferences, unfollow companies, read your notices, submit an access/correction request through Help, or delete your account in My Profile. Some data-rights requests need owner review and are not an automated export feature. Applicable rights may include access, correction, erasure, restriction, objection and complaint to the relevant authority. Applicable requirements, including the Nigeria Data Protection Act 2023 where relevant, require owner and qualified legal review.</p>
    <h2>Contact and changes</h2><p>No privacy email or postal address is configured. Use the signed-in Help Centre enquiry form; the operator must replace this placeholder with a monitored privacy contact before launch. The owner should publish material policy changes and obtain any required renewed consent.</p>
  </article>`;
}

function renderTermsAndConditions() {
  return `<section class="page-intro"><span class="eyebrow">OWNER / LEGAL REVIEW REQUIRED</span><h1>Terms and Conditions (draft)</h1><p>Draft terms for owner and qualified legal review. They have not been approved by counsel.</p></section><article class="legal-document">
    <h2>Using VeriSure</h2><p>Use the service lawfully, provide accurate information, and do not interfere with the platform, attempt unauthorised access, submit malicious files, abuse verification or reporting forms, or use another person's account. The operator may restrict access to protect the service or investigate suspected misuse.</p>
    <h2>Accounts</h2><p>Keep your sign-in credentials private, use accurate account details, and tell the operator through Help if you suspect account misuse. You are responsible for activity performed through your account, subject to applicable law. Administrator access is separately provisioned by the platform owner and is not a customer setting.</p>
    <h2>Verification limitations</h2><p>Results depend on registered product information, submitted codes, the security and availability of the verification system, and the accuracy of operator-supplied records. AUTHENTIC means only that a code matched an eligible registered record under current rules. A copied QR label may be scanned first. Results do not certify a physical item, its safety, regulatory status, source, or manufacturing location. Check the physical packaging and consult the manufacturer or relevant authority where needed.</p>
    <h2>Reports and enquiries</h2><p>Submit truthful, relevant information and only photographs you are authorised to share. Do not include unnecessary sensitive information. Reports are private submissions for investigation, not public accusations or findings. Do not use the report process to harass, defame or knowingly submit false information. The operator may review, retain, correct or remove submissions under applicable law and the published retention schedule.</p>
    <h2>Platform limitations</h2><p>VeriSure is an independent prototype, not a regulator or emergency, medical, safety or regulatory service. Features may be unavailable, incomplete or changed. Do not rely on a verification result as the sole basis for a safety decision. Live operation depends on configured external services, accurate company registrations and appropriate maintenance. No warranty or liability term is asserted in this draft; qualified counsel must prepare those terms.</p>
    <h2>Contact and disputes</h2><p>The operator's legal identity, governing-law choice, dispute process and contact details have not been supplied. These draft terms must not be used in production until the owner and qualified counsel complete those details. Signed-in customers can currently submit an enquiry through the Help Centre.</p>
  </article>`;
}

function renderProfile() {
  if (!authReady) return renderAuthLoading("Checking your session…");
  if (!authUser) return renderLogin();
  if (!authProfile && authProfileError) {
    return renderAuthLayout("Profile unavailable", authProfileError, `<button class="button button-secondary" type="button" data-action="confirm-sign-out">Sign out</button>`);
  }
  if (!authProfile) return renderAuthLoading("Loading your secure profile…");
  if (!authProfile.terms_accepted_at || !authProfile.first_name || !authProfile.last_name) return renderCompleteProfile();

  const phone = authProfile.phone_e164 || authUser.phone || "";
  const emailVerified = Boolean(authUser.email_confirmed_at || authUser.confirmed_at);
  const followedCompanies = companyDirectory.filter((company) => followedCompanyIds.has(company.id));
  return `<section class="page-intro"><span class="eyebrow">CUSTOMER ACCOUNT</span><h1>My Profile</h1><p>Review and update your account information and security settings.</p></section>
    ${authProfileError ? `<div class="auth-message error" role="alert">${escapeHtml(authProfileError)}</div>` : ""}
    <section class="panel account-summary"><span class="profile-avatar">${icon("user", 20)}</span><div><h2>${escapeHtml(`${authProfile.first_name} ${authProfile.last_name}`.trim())}</h2><p>${escapeHtml(authUser.email || "")}</p></div><span class="verification-badge ${emailVerified ? "verified" : "unverified"}">${emailVerified ? "Email verified" : "Email not verified"}</span></section>
    ${!emailVerified ? `<div class="auth-inline-note"><p>Verify your email to secure your account.</p><button class="text-button" type="button" data-action="resend-verification" ${!authFeatures.emailDelivery ? "disabled" : ""}>Resend verification email</button></div>` : ""}
    <section class="panel preferences-panel"><div class="preference-heading"><span class="preference-icon">${icon("user", 22)}</span><div><h2>Appearance</h2><p>System default follows your device’s appearance setting.</p></div></div><label class="theme-label" for="theme-preference">Theme preference</label><select class="theme-select" id="theme-preference"><option value="system" ${themePreference === "system" ? "selected" : ""}>System default</option><option value="light" ${themePreference === "light" ? "selected" : ""}>Light mode</option><option value="dark" ${themePreference === "dark" ? "selected" : ""}>Dark mode</option></select><p class="preference-note" role="status">Your preference is saved in this browser.</p></section>
    <section class="panel account-section"><div class="account-section-heading"><h2>Personal information</h2><p>Phone numbers are stored in international E.164 format.</p></div><form id="profile-form" class="auth-form">
      <div class="form-row"><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name" value="${escapeHtml(authProfile.first_name)}"/></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name" value="${escapeHtml(authProfile.last_name)}"/></label></div>
      ${renderPhoneFields("profile-phone", phone)}
      <label class="consent-option"><input type="checkbox" name="marketingConsent" ${authProfile.marketing_consent ? "checked" : ""}/> <span>I consent to optional in-app product and company announcements. This choice is optional and can be withdrawn.</span></label>
      <p class="phone-status">${authProfile.phone_verified_at ? "Phone verified" : "Phone not verified"}${authFeatures.phoneOtp ? "" : " · SMS verification is not configured."}</p>
      <div class="auth-message" id="profile-message" role="status" aria-live="polite"></div><button class="button button-primary" type="submit">Save profile</button>
    </form>${pendingPhone && authFeatures.phoneOtp ? `<form id="phone-otp-form" class="auth-form otp-form"><label for="phone-otp">SMS verification code</label><input id="phone-otp" name="token" inputmode="numeric" autocomplete="one-time-code" required minlength="6" maxlength="8"/><p class="field-help">Enter the code sent to ${escapeHtml(pendingPhone)}.</p><div class="auth-message" id="phone-otp-message" role="status" aria-live="polite"></div><button class="button button-secondary" type="submit">Verify phone</button></form>` : ""}</section>
    <section class="panel account-section"><div class="account-section-heading"><h2>Notification and privacy preferences</h2><p>Company updates are in-app only and require both marketing consent and this preference. Safety alerts are service messages; coarse country data is optional.</p></div>${notificationPreferencesError ? `<div class="auth-message error" role="alert">${escapeHtml(notificationPreferencesError)}</div>` : ""}<form id="notification-preferences-form" class="auth-form"><label class="consent-option"><input type="checkbox" name="marketingEnabled" ${notificationPreferences.marketing_enabled ? "checked" : ""} ${authProfile.marketing_consent ? "" : "disabled"}/> <span>Show new product and company announcements from companies I follow.</span></label>${!authProfile.marketing_consent ? `<p class="field-help">First opt in to optional announcements in Personal information, then save preferences here.</p>` : ""}<label class="consent-option"><input type="checkbox" name="verificationAlertsEnabled" ${notificationPreferences.verification_alerts_enabled ? "checked" : ""}/> <span>Show important suspicious-verification alerts.</span></label><label class="consent-option"><input type="checkbox" name="locationIntelligenceEnabled" ${notificationPreferences.location_intelligence_enabled ? "checked" : ""}/> <span>Allow approximate country-level verification data for aggregated security analysis. No raw IP or precise location is stored.</span></label><div class="auth-message" id="notification-preferences-message" role="status" aria-live="polite"></div><button class="button button-secondary" type="submit">Save preferences</button></form><div class="followed-companies-settings"><h3>Followed companies</h3>${followedCompanies.length ? `<ul>${followedCompanies.map((company) => `<li>${escapeHtml(company.name)}</li>`).join("")}</ul>` : `<p>No companies followed yet.</p>`}<a class="text-link" href="#/companies" data-view="companies">Discover and manage companies</a></div></section>
    <section class="panel account-section"><div class="account-section-heading"><h2>Change email address</h2><p>We’ll keep your current email until you confirm the new address.</p></div><form id="change-email-form" class="auth-form"><label>New email<input type="email" name="email" required autocomplete="email"/></label><label>Confirm new email<input type="email" name="confirmEmail" required autocomplete="email"/></label><div class="auth-message" id="email-change-message" role="status" aria-live="polite"></div><button class="button button-secondary" type="submit" ${!authFeatures.emailDelivery ? "disabled" : ""}>Update email</button></form>${!authFeatures.emailDelivery ? `<p class="field-help">Email delivery is disabled until SMTP is configured and tested.</p>` : ""}</section>
    <section class="panel account-section"><div class="account-section-heading"><h2>Change password</h2><p>Choose a new password with at least 12 characters, including upper- and lowercase letters and a number.</p></div><form id="change-password-form" class="auth-form"><label>New password<input type="password" name="password" required minlength="12" autocomplete="new-password"/></label><label>Confirm new password<input type="password" name="confirmPassword" required minlength="12" autocomplete="new-password"/></label><div class="auth-message" id="password-change-message" role="status" aria-live="polite"></div><button class="button button-secondary" type="submit">Change password</button></form></section>
    <section class="panel account-section account-danger"><div class="account-section-heading"><h2>Delete account</h2><p>Deletion removes your VeriSure Auth account and profile. This cannot be undone.</p></div><button class="button button-danger" type="button" data-action="confirm-delete-account">Request account deletion</button></section>
    <p class="account-created">Account created ${authUser.created_at ? new Date(authUser.created_at).toLocaleDateString() : "date unavailable"} · Terms accepted ${authProfile.terms_accepted_at ? new Date(authProfile.terms_accepted_at).toLocaleDateString() : "not recorded"}</p>`;
}

function renderNotFound() {
  return `<section class="not-found"><span class="not-found-code">404</span><span class="eyebrow">PAGE NOT FOUND</span><h1>We can’t find that page.</h1><p>The link may be incorrect, or the page may have moved.</p><a class="button button-primary button-large" href="#/" data-view="home">${icon("arrow", 17)} Return to homepage</a></section>`;
}

const countryCodes = [
  ["+234", "Nigeria +234"], ["+1", "United States/Canada +1"], ["+44", "United Kingdom +44"],
  ["+61", "Australia +61"], ["+27", "South Africa +27"], ["+91", "India +91"]
];

function renderPhoneFields(id, currentPhone = "") {
  const code = countryCodes.find(([prefix]) => currentPhone.startsWith(prefix))?.[0] || "+234";
  const national = currentPhone.startsWith(code) ? currentPhone.slice(code.length) : "";
  return `<div class="phone-fields"><label for="${id}-code">Country code<select id="${id}-code" name="countryCode">${countryCodes.map(([prefix, label]) => `<option value="${prefix}" ${prefix === code ? "selected" : ""}>${label}</option>`).join("")}</select></label><label for="${id}-number">Phone number<input id="${id}-number" name="phoneNumber" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="8012345678" value="${escapeHtml(national)}" pattern="[0-9]{7,14}" minlength="7" maxlength="14" required/><span class="field-help">Enter digits only, without the leading zero or country code.</span></label></div>`;
}

function authSetupNotice() {
  if (!supabaseConfigured) {
    const detail = supabaseConfigurationError || "Set the Supabase project URL and publishable/anon key in .env.local.";
    return `<div class="auth-setup-notice" role="status"><strong>Authentication is not configured.</strong><p>${escapeHtml(detail)} Follow <a href="AUTH_SETUP.md" target="_blank" rel="noreferrer">the setup guide</a> before using account features.</p></div>`;
  }
  return "";
}

function authProviderNotice(feature, label, setupText) {
  if (feature) return "";
  return `<p class="provider-pending-note" id="${label}-setup">${setupText}</p>`;
}

function googleButton(context) {
  const enabled = supabaseConfigured && authFeatures.googleOAuth;
  return `<button class="google-button" type="button" data-action="google-sign-in" data-context="${context}" ${enabled ? "" : "disabled"}><span class="google-mark" aria-hidden="true">G</span>Continue with Google</button>${authProviderNotice(enabled, "google", enabled ? "" : "Google OAuth is disabled until it is configured and tested in Supabase.")}`;
}

function renderAuthLayout(title, description, content) {
  return `<section class="auth-page"><div class="auth-card"><a class="auth-brand" href="#/" data-view="home"><span class="brand-mark">${icon("shield", 21)}</span><span>VeriSure<span>.</span></span></a><span class="eyebrow">CUSTOMER ACCOUNT</span><h1>${title}</h1><p class="auth-intro">${description}</p>${authSetupNotice()}${content}</div></section>`;
}

function renderLogin() {
  const canLogIn = supabaseConfigured;
  return renderAuthLayout("Welcome back", "Sign in to manage your VeriSure customer account.", `
    ${googleButton("login")}<div class="auth-divider"><span>or sign in with email</span></div>
    <form id="login-form" class="auth-form"><label>Email address<input name="email" type="email" required autocomplete="email"/></label><label>Password<input name="password" type="password" required autocomplete="current-password"/></label><div class="auth-message" id="login-message" role="status" aria-live="polite"></div><button class="button button-primary auth-submit" type="submit" ${canLogIn ? "" : "disabled"}>Sign in</button></form>
    <div class="auth-links"><a href="#${viewPaths.forgotPassword}" data-view="forgotPassword">Forgot password?</a><a href="#${viewPaths.resendVerification}" data-view="resendVerification">Resend verification email</a></div>
    <p class="auth-switch">New to VeriSure? <a href="#${viewPaths.register}" data-view="register">Create an account</a></p>`);
}

function renderRegistration() {
  const canRegister = supabaseConfigured && authFeatures.emailDelivery;
  return renderAuthLayout("Create your account", "Set up a secure customer account to manage your VeriSure profile.", `
    ${googleButton("register")}<div class="auth-divider"><span>or register with email</span></div>
    ${authProviderNotice(authFeatures.emailDelivery, "email", "Email registration is disabled until an SMTP provider is configured and test messages succeed.")}
    <form id="registration-form" class="auth-form">
      <div class="form-row"><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name"/></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name"/></label></div>
      ${renderPhoneFields("register-phone")}
      <div class="form-row"><label>Email address<input name="email" type="email" required autocomplete="email"/></label><label>Confirm email<input name="confirmEmail" type="email" required autocomplete="email"/></label></div>
      <div class="form-row"><label>Password<input name="password" type="password" required minlength="12" autocomplete="new-password" aria-describedby="password-guidance"/></label><label>Confirm password<input name="confirmPassword" type="password" required minlength="12" autocomplete="new-password"/></label></div>
      <p class="field-help" id="password-guidance">At least 12 characters, including uppercase and lowercase letters and a number.</p>
      <label class="consent-option"><input type="checkbox" name="terms" required/> <span>I accept the <button type="button" class="inline-button" data-action="show-policy" data-policy="terms">Terms and Conditions</button> and <button type="button" class="inline-button" data-action="show-policy" data-policy="privacy">Privacy Policy</button>.</span></label>
      <label class="consent-option"><input type="checkbox" name="marketingConsent"/> <span>Send me optional product announcements and updates.</span></label>
      <div class="auth-message" id="registration-message" role="status" aria-live="polite"></div>
      <button class="button button-primary auth-submit" type="submit" ${canRegister ? "" : "disabled"}>Create account</button>
    </form><p class="auth-switch">Already have an account? <a href="#${viewPaths.login}" data-view="login">Sign in</a></p>`);
}

function renderForgotPassword() {
  const canSend = supabaseConfigured && authFeatures.emailDelivery;
  return renderAuthLayout("Reset your password", "We’ll send a secure password reset link to your account email.", `
    ${authProviderNotice(authFeatures.emailDelivery, "email", "Password recovery is disabled until SMTP is configured and tested.")}
    <form id="forgot-password-form" class="auth-form"><label>Email address<input name="email" type="email" required autocomplete="email"/></label><div class="auth-message" id="forgot-message" role="status" aria-live="polite"></div><button class="button button-primary auth-submit" type="submit" ${canSend ? "" : "disabled"}>Send reset link</button></form>
    <p class="auth-switch"><a href="#${viewPaths.login}" data-view="login">Return to sign in</a></p>`);
}

function renderResendVerification() {
  const canSend = supabaseConfigured && authFeatures.emailDelivery;
  return renderAuthLayout("Verify your email", "Enter your email address and we’ll resend the verification link if a pending account exists.", `
    ${authProviderNotice(authFeatures.emailDelivery, "email", "Verification email delivery is disabled until SMTP is configured and tested.")}
    ${pendingAuthNotice ? `<p class="auth-message success" role="status">${escapeHtml(pendingAuthNotice)}</p>` : ""}
    <form id="resend-verification-form" class="auth-form"><label>Email address<input name="email" type="email" required autocomplete="email" value="${escapeHtml(pendingAuthEmail)}"/></label><div class="auth-message" id="resend-message" role="status" aria-live="polite"></div><button class="button button-primary auth-submit" type="submit" ${canSend ? "" : "disabled"}>Resend verification email</button></form>
    <p class="auth-switch"><a href="#${viewPaths.login}" data-view="login">Return to sign in</a></p>`);
}

function renderResetPassword() {
  if (!authReady) return renderAuthLoading("Checking your password reset link…");
  if (!authUser) {
    return renderAuthLayout("Reset link unavailable", "Open the latest password reset email on this device, or request a new link.", `<p class="auth-message error" role="alert">This reset link is invalid or expired.</p><a class="button button-primary auth-submit" href="#${viewPaths.forgotPassword}" data-view="forgotPassword">Request a new link</a>`);
  }
  return renderAuthLayout("Choose a new password", "Use a strong password that you have not used elsewhere.", `
    <form id="reset-password-form" class="auth-form"><label>New password<input name="password" type="password" required minlength="12" autocomplete="new-password"/></label><label>Confirm new password<input name="confirmPassword" type="password" required minlength="12" autocomplete="new-password"/></label><div class="auth-message" id="reset-message" role="status" aria-live="polite"></div><button class="button button-primary auth-submit" type="submit">Update password</button></form>`);
}

function renderCompleteProfile() {
  if (!authReady) return renderAuthLoading("Checking your account…");
  if (!authUser) return renderLogin();
  const profile = authProfile || {};
  const phone = profile.phone_e164 || "";
  return renderAuthLayout("Complete your customer profile", "Please provide the account details and accept the terms before continuing.", `
    <form id="complete-profile-form" class="auth-form">
      <div class="form-row"><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name" value="${escapeHtml(profile.first_name || "")}"/></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name" value="${escapeHtml(profile.last_name || "")}"/></label></div>
      ${renderPhoneFields("complete-phone", phone)}
      <label class="consent-option"><input type="checkbox" name="terms" required/> <span>I accept the <button type="button" class="inline-button" data-action="show-policy" data-policy="terms">Terms and Conditions</button> and <button type="button" class="inline-button" data-action="show-policy" data-policy="privacy">Privacy Policy</button>.</span></label>
      <label class="consent-option"><input type="checkbox" name="marketingConsent" ${profile.marketing_consent || pendingMarketingConsent ? "checked" : ""}/> <span>Send me optional product announcements and updates.</span></label>
      <div class="auth-message" id="complete-profile-message" role="status" aria-live="polite"></div>
      <button class="button button-primary auth-submit" type="submit">Save and continue</button>
    </form>`);
}

function renderAuthLoading(message) {
  return `<section class="auth-page"><div class="auth-card auth-loading" role="status">${icon("shield", 24)}<p>${escapeHtml(message)}</p></div></section>`;
}

function authErrorMessage(error) {
  const message = error?.message || "";
  const normalized = message.toLowerCase();
  if (normalized.includes("invalid login credentials")) return "Email or password is incorrect.";
  if (normalized.includes("email not confirmed")) return "Verify your email before signing in. You can resend the verification link.";
  if (normalized.includes("too many requests") || normalized.includes("rate limit")) return "Too many attempts. Wait a few minutes before trying again.";
  if (normalized.includes("password should be")) return "Choose a stronger password that meets the password requirements.";
  return message || "The request could not be completed. Please try again.";
}

function setAuthMessage(id, message, tone = "error") {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = message;
  element.className = `auth-message ${tone}`;
}

function setFormBusy(form, busy) {
  const submit = form.querySelector('[type="submit"]');
  if (submit) submit.disabled = busy;
  form.setAttribute("aria-busy", String(busy));
}

function getPasswordError(password) {
  if (password.length < 12) return "Use at least 12 characters.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Include an uppercase letter, a lowercase letter, and a number.";
  }
  return "";
}

function getFormPhone(form) {
  const values = new FormData(form);
  const countryCode = String(values.get("countryCode") || "");
  const nationalNumber = String(values.get("phoneNumber") || "").replace(/\D/g, "");
  if (!/^\+[1-9]\d{0,2}$/.test(countryCode) || !/^\d{7,14}$/.test(nationalNumber)) {
    return { error: "Enter a valid phone number and country code." };
  }
  const phone = `${countryCode}${nationalNumber}`;
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return { error: "Enter a valid international phone number." };
  return { phone };
}

function navigateToView(view) {
  if (!viewPaths[view]) return;
  activeView = view;
  mobileMenuOpen = false;
  const destination = `#${viewPaths[view]}`;
  if (window.location.hash !== destination) window.location.hash = destination;
  render();
  loadViewData(view);
}

function loadViewData(view) {
  if (view === "notifications") void loadCustomerNotifications();
  if (view === "companies") void loadCompanyDirectory();
  if (view === "profile" && authUser) {
    void loadNotificationPreferences(authUser.id);
    void loadCompanyDirectory();
  }
}

function isAuthEntryView(view) {
  return ["login", "register", "forgotPassword", "resendVerification"].includes(view);
}

function handleAuthState(event, session) {
  const previousUserId = authUser?.id;
  authSession = session;
  authUser = session?.user || null;
  authReady = true;
  authProfileError = "";
  if (event === "INITIAL_SESSION" && !previousUserId && session) {
    try {
      pendingMarketingConsent = sessionStorage.getItem("verisure-google-marketing-consent") === "true";
    } catch (error) {
      console.error("Could not read the pending consent preference.", error);
    }
  } else if (event === "INITIAL_SESSION" && !session) {
    try {
      sessionStorage.removeItem("verisure-google-marketing-consent");
    } catch (error) {
      console.error("Could not clear the pending consent preference.", error);
    }
  }
  authProfile = null;
  pendingPhone = "";

  if (!authUser) {
    customerNotifications = [];
    notificationUnreadCount = 0;
    notificationPreferences = {
      marketing_enabled: false,
      verification_alerts_enabled: true,
      location_intelligence_enabled: false
    };
    followedCompanyIds = new Set();
    updateNotificationBadge();
    if (["profile", "completeProfile", "resetPassword"].includes(activeView)) {
      activeView = "login";
      window.location.hash = `#${viewPaths.login}`;
    }
    render();
    loadViewData(activeView);
    return;
  }

  if (event === "PASSWORD_RECOVERY") {
    navigateToView("resetPassword");
    return;
  }

  render();
  const userId = authUser.id;
  loadViewData(activeView);
  void loadCustomerNotifications();
  window.setTimeout(() => { void loadCustomerProfile(userId); }, 0);
}

async function loadCustomerProfile(userId) {
  if (!supabase || authUser?.id !== userId) return;
  const { data: customerProfile, error } = await supabase
    .from("profiles")
    .select("id,first_name,last_name,phone_e164,phone_verified_at,marketing_consent,terms_accepted_at,terms_version,created_at,updated_at")
    .eq("id", userId)
    .maybeSingle();
  if (authUser?.id !== userId) return;
  if (error) {
    console.error("Could not load the customer profile.", error);
    authProfileError = "Your profile could not be loaded. Confirm the Supabase customer-profile migration is applied.";
    render();
    return;
  }
  if (!customerProfile) {
    authProfileError = "Your profile is missing. Confirm the Supabase customer-profile migration is applied.";
    render();
    return;
  }
  authProfile = customerProfile;
  void loadNotificationPreferences(userId);
  if (!customerProfile.terms_accepted_at || !customerProfile.first_name || !customerProfile.last_name) {
    navigateToView("completeProfile");
    return;
  }
  pendingMarketingConsent = false;
  try {
    sessionStorage.removeItem("verisure-google-marketing-consent");
  } catch (error) {
    console.error("Could not clear the pending consent preference.", error);
  }
  if (activeView === "completeProfile" || isAuthEntryView(activeView)) {
    navigateToView("profile");
    return;
  }
  render();
}

async function loadNotificationPreferences(userId) {
  if (!supabase || authUser?.id !== userId) return;
  const { data: preferences, error } = await supabase
    .from("customer_notification_preferences")
    .select("marketing_enabled,verification_alerts_enabled,location_intelligence_enabled")
    .eq("user_id", userId)
    .maybeSingle();
  if (authUser?.id !== userId) return;
  if (error) {
    console.error("Could not load notification preferences.", error);
    notificationPreferencesError = "Notification preferences are unavailable. Confirm the customer-engagement migration is applied.";
  } else {
    notificationPreferences = preferences || {
      marketing_enabled: false,
      verification_alerts_enabled: true,
      location_intelligence_enabled: false
    };
    notificationPreferencesError = "";
  }
  if (activeView === "profile") render();
}

function initializeAuth() {
  if (authInitialized) return;
  authInitialized = true;
  if (!supabaseConfigured || !supabase) {
    authReady = true;
    return;
  }

  let initialSessionHandled = false;
  const initializeSession = (session) => {
    if (initialSessionHandled) return;
    initialSessionHandled = true;
    handleAuthState("INITIAL_SESSION", session);
  };
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "INITIAL_SESSION") {
      initializeSession(session);
      return;
    }
    if (event === "TOKEN_REFRESHED" && authUser?.id === session?.user?.id) {
      authSession = session;
      authUser = session.user;
      return;
    }
    handleAuthState(event, session);
  });
  void supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      console.error("Could not restore the customer session.", error);
      authProfileError = "Your session could not be restored. Sign in again.";
    }
    initializeSession(data.session);
  }).catch((error) => {
    console.error("Could not initialize Supabase Auth.", error);
    if (initialSessionHandled) return;
    initialSessionHandled = true;
    authReady = true;
    authProfileError = "Authentication could not be initialized. Check the Supabase configuration.";
    render();
  });
}

async function handleRegistration(form) {
  const values = new FormData(form);
  const email = String(values.get("email") || "").trim().toLowerCase();
  const confirmEmail = String(values.get("confirmEmail") || "").trim().toLowerCase();
  const password = String(values.get("password") || "");
  const phone = getFormPhone(form);
  if (email !== confirmEmail) return setAuthMessage("registration-message", "Email addresses do not match.");
  if (password !== String(values.get("confirmPassword") || "")) return setAuthMessage("registration-message", "Passwords do not match.");
  const passwordError = getPasswordError(password);
  if (passwordError) return setAuthMessage("registration-message", passwordError);
  if (phone.error) return setAuthMessage("registration-message", phone.error);
  if (!values.get("terms")) return setAuthMessage("registration-message", "Accept the Terms and Conditions to create an account.");
  if (!supabaseConfigured || !authFeatures.emailDelivery || !supabase) {
    return setAuthMessage("registration-message", "Email registration is unavailable until Supabase and verified SMTP delivery are configured.");
  }

  setFormBusy(form, true);
  try {
    const { data: result, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: {
          first_name: String(values.get("firstName") || "").trim(),
          last_name: String(values.get("lastName") || "").trim(),
          phone_e164: phone.phone,
          terms_accepted: true,
          marketing_consent: Boolean(values.get("marketingConsent"))
        }
      }
    });
    if (error) throw error;

    pendingAuthEmail = email;
    if (result.session) {
      navigateToView("profile");
    } else {
      pendingAuthNotice = "If the address can be registered, a verification link has been sent. Check your inbox before signing in.";
      navigateToView("resendVerification");
    }
  } catch (error) {
    console.error("Customer registration failed.", error);
    setAuthMessage("registration-message", authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

async function handleLogin(form) {
  if (!supabaseConfigured || !supabase) return setAuthMessage("login-message", "Supabase authentication is not configured.");
  const values = new FormData(form);
  setFormBusy(form, true);
  try {
    const { data: result, error } = await supabase.auth.signInWithPassword({
      email: String(values.get("email") || "").trim().toLowerCase(),
      password: String(values.get("password") || "")
    });
    if (error) throw error;
    if (!result.session) throw new Error("Supabase did not return an authenticated session.");
  } catch (error) {
    console.error("Customer sign-in failed.", error);
    setAuthMessage("login-message", authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

async function startGoogleSignIn(button) {
  if (!supabaseConfigured || !authFeatures.googleOAuth || !supabase) {
    showToast("Google sign-in is unavailable until OAuth is configured and tested.");
    return;
  }
  if (button.dataset.context === "register") {
    const form = document.querySelector("#registration-form");
    if (!form?.querySelector('[name="terms"]')?.checked) {
      setAuthMessage("registration-message", "Accept the Terms and Conditions before continuing with Google.");
      return;
    }
    pendingMarketingConsent = Boolean(form.querySelector('[name="marketingConsent"]')?.checked);
    try {
      sessionStorage.setItem("verisure-google-marketing-consent", String(pendingMarketingConsent));
    } catch (error) {
      console.error("Could not save the pending consent preference.", error);
    }
  }

  button.disabled = true;
  try {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin }
    });
    if (error) throw error;
  } catch (error) {
    console.error("Google OAuth could not be started.", error);
    showToast(authErrorMessage(error));
    if (button.isConnected) button.disabled = false;
  }
}

async function handleForgotPassword(form) {
  if (!supabaseConfigured || !authFeatures.emailDelivery || !supabase) {
    return setAuthMessage("forgot-message", "Password recovery is unavailable until Supabase and verified email delivery are configured.");
  }
  const email = String(new FormData(form).get("email") || "").trim().toLowerCase();
  setFormBusy(form, true);
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    if (error) throw error;
    setAuthMessage("forgot-message", "If an account exists for this address, a password reset link has been sent.", "success");
  } catch (error) {
    console.error("Password recovery request failed.", error);
    setAuthMessage("forgot-message", authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

async function handleResendVerification(form) {
  if (!supabaseConfigured || !authFeatures.emailDelivery || !supabase) {
    return setAuthMessage("resend-message", "Verification email delivery is unavailable until SMTP is configured and tested.");
  }
  const email = String(new FormData(form).get("email") || "").trim().toLowerCase();
  setFormBusy(form, true);
  try {
    const { error } = await supabase.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: window.location.origin }
    });
    if (error) throw error;
    setAuthMessage("resend-message", "If this address has a pending account, a new verification link has been sent.", "success");
  } catch (error) {
    console.error("Could not resend the verification email.", error);
    setAuthMessage("resend-message", authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

async function handlePasswordUpdate(form, messageId) {
  const values = new FormData(form);
  const password = String(values.get("password") || "");
  if (password !== String(values.get("confirmPassword") || "")) return setAuthMessage(messageId, "Passwords do not match.");
  const passwordError = getPasswordError(password);
  if (passwordError) return setAuthMessage(messageId, passwordError);
  if (!supabase || !authUser) return setAuthMessage(messageId, "Sign in again before changing your password.");
  setFormBusy(form, true);
  try {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    setAuthMessage(messageId, "Your password was updated.", "success");
    if (form.id === "reset-password-form") {
      pendingAccountChange = null;
      window.setTimeout(() => navigateToView("profile"), 700);
    }
  } catch (error) {
    console.error("Password update failed.", error);
    setAuthMessage(messageId, authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

function requestSensitiveChange(type, value) {
  pendingAccountChange = { type, value };
  const title = type === "email" ? "Confirm email change" : "Confirm password change";
  const description = type === "email"
    ? `A confirmation link will be sent to ${escapeHtml(value)}. Your current email stays active until the new address is confirmed.`
    : "This will update the password for your VeriSure account.";
  renderModal(`<h2>${title}</h2><p>${description}</p><div class="modal-actions"><button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="button" data-action="apply-account-change">Confirm change</button></div>`, title);
}

async function applySensitiveChange() {
  const change = pendingAccountChange;
  if (!change || !supabase || !authUser) return;
  pendingAccountChange = null;
  closeModal();
  const messageId = change.type === "email" ? "email-change-message" : "password-change-message";
  try {
    const result = change.type === "email"
      ? await supabase.auth.updateUser({ email: change.value }, { emailRedirectTo: window.location.origin })
      : await supabase.auth.updateUser({ password: change.value });
    if (result.error) throw result.error;
    setAuthMessage(messageId, change.type === "email"
      ? "A confirmation link was sent. Your current email remains active until you confirm the change."
      : "Your password was updated.", "success");
  } catch (error) {
    console.error(`Customer ${change.type} update failed.`, error);
    setAuthMessage(messageId, authErrorMessage(error));
  }
}

async function handleProfileUpdate(form) {
  if (!supabase || !authUser || !authProfile) return;
  const values = new FormData(form);
  const firstName = String(values.get("firstName") || "").trim();
  const lastName = String(values.get("lastName") || "").trim();
  const phone = getFormPhone(form);
  const phoneChanged = phone.phone !== (authProfile.phone_e164 || "");
  const previousMarketingConsent = authProfile.marketing_consent;
  if (!firstName || !lastName) return setAuthMessage("profile-message", "Enter your first and last name.");
  if (phone.error) return setAuthMessage("profile-message", phone.error);
  setFormBusy(form, true);
  try {
    const { data: updatedProfile, error } = await supabase
      .from("profiles")
      .update({
        first_name: firstName,
        last_name: lastName,
        phone_e164: phone.phone,
        marketing_consent: Boolean(values.get("marketingConsent"))
      })
      .eq("id", authUser.id)
      .select("id,first_name,last_name,phone_e164,phone_verified_at,marketing_consent,terms_accepted_at,terms_version,created_at,updated_at")
      .single();
    if (error) throw error;
    authProfile = updatedProfile;
    if (!updatedProfile.marketing_consent) {
      notificationPreferences = { ...notificationPreferences, marketing_enabled: false };
    }
    if (previousMarketingConsent !== updatedProfile.marketing_consent) {
      void loadNotificationPreferences(authUser.id);
    }
    render();
    setAuthMessage("profile-message", "Your profile was updated.", "success");

    if (authFeatures.phoneOtp && phone.phone !== authUser.phone) {
      const { error: phoneError } = await supabase.auth.updateUser({ phone: phone.phone });
      if (phoneError) throw phoneError;
      pendingPhone = phone.phone;
      render();
      setAuthMessage("profile-message", "A phone verification code was requested. Enter it below to confirm this number.", "success");
    } else if (!authFeatures.phoneOtp && phoneChanged) {
      setAuthMessage("profile-message", "Profile saved. The phone number is unverified because SMS verification is not configured.", "success");
    }
  } catch (error) {
    console.error("Customer profile update failed.", error);
    setAuthMessage("profile-message", authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

async function handleCompleteProfile(form) {
  if (!supabase || !authUser || !authFeatures) return;
  const values = new FormData(form);
  const firstName = String(values.get("firstName") || "").trim();
  const lastName = String(values.get("lastName") || "").trim();
  const phone = getFormPhone(form);
  const marketingConsent = Boolean(values.get("marketingConsent"));
  if (!firstName || !lastName) return setAuthMessage("complete-profile-message", "Enter your first and last name.");
  if (phone.error) return setAuthMessage("complete-profile-message", phone.error);
  if (!values.get("terms")) return setAuthMessage("complete-profile-message", "Accept the Terms and Conditions to continue.");
  setFormBusy(form, true);
  try {
    const { error: consentError } = await supabase.rpc("accept_customer_terms", { p_marketing_consent: marketingConsent });
    if (consentError) throw consentError;
    const { error: profileError } = await supabase
      .from("profiles")
      .update({ first_name: firstName, last_name: lastName, phone_e164: phone.phone, marketing_consent: marketingConsent })
      .eq("id", authUser.id);
    if (profileError) throw profileError;
    if (authFeatures.phoneOtp && phone.phone !== authUser.phone) {
      const { error: phoneError } = await supabase.auth.updateUser({ phone: phone.phone });
      if (phoneError) throw phoneError;
      pendingPhone = phone.phone;
    }
    await loadCustomerProfile(authUser.id);
    if (activeView === "profile" && pendingPhone) {
      render();
      showToast("Your account is ready. Verify your phone number from your profile.");
    }
  } catch (error) {
    console.error("Could not complete the customer profile.", error);
    setAuthMessage("complete-profile-message", authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

async function handlePhoneOtp(form) {
  if (!supabase || !authUser || !pendingPhone || !authFeatures.phoneOtp) return;
  setFormBusy(form, true);
  try {
    const token = String(new FormData(form).get("token") || "").trim();
    const { error } = await supabase.auth.verifyOtp({ phone: pendingPhone, token, type: "phone_change" });
    if (error) throw error;
    pendingPhone = "";
    await loadCustomerProfile(authUser.id);
    setAuthMessage("profile-message", "Phone number verified.", "success");
  } catch (error) {
    console.error("Phone verification failed.", error);
    setAuthMessage("phone-otp-message", authErrorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

async function handleAccountDeletion() {
  if (!supabase || !authUser) {
    showToast("Sign in again before requesting account deletion.");
    return;
  }
  if (document.querySelector("#delete-account-confirmation")?.value !== "DELETE MY ACCOUNT") {
    setAuthMessage("delete-account-message", 'Type "DELETE MY ACCOUNT" exactly to continue.');
    return;
  }
  const button = document.querySelector('[data-action="execute-account-deletion"]');
  if (button) button.disabled = true;
  try {
    const { data: result, error } = await supabase.functions.invoke("delete-account", {
      body: { confirmation: "DELETE MY ACCOUNT" }
    });
    if (error) throw error;
    if (!result?.deleted) throw new Error("The server did not confirm account deletion.");
    const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
    if (signOutError) console.error("The deleted account's local session could not be cleared.", signOutError);
    authUser = null;
    authSession = null;
    authProfile = null;
    closeModal();
    navigateToView("home");
    showToast("Your account and profile were deleted.");
  } catch (error) {
    console.error("Account deletion failed.", error);
    setAuthMessage("delete-account-message", authErrorMessage(error));
    if (button) button.disabled = false;
  }
}

function metricCard(label, value, note, glyph, tone, tag) {
  return `<article class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon ${tone}">${icon(glyph, 19)}</span></div><div class="metric-value">${value}</div><div class="metric-bottom"><span>${note}</span><span class="metric-tag">${tag}</span></div></article>`;
}

function productListItem(product, index) {
  return `<div class="product-list-row"><span class="product-thumb thumb-${index % 4}">${icon(index % 2 ? "flask" : "box", 20)}</span><span class="product-list-name"><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.company)} · ${escapeHtml(product.category)}</small></span><span class="registration-number">${escapeHtml(product.regNo)}</span><span class="product-state"><i></i> Demo record</span><button class="icon-button small-icon" data-action="product-menu" data-id="${escapeHtml(product.id)}" aria-label="Product actions">${icon("more", 17)}</button></div>`;
}

function batchRow(batch) {
  const product = getProduct(batch.productId);
  return `<tr><td><span class="table-product"><span class="table-thumb">${icon("box", 16)}</span><span><strong>${escapeHtml(product?.name || "Unknown product")}</strong><small>${escapeHtml(product?.regNo || "")}</small></span></span></td><td><span class="mono-code">${escapeHtml(batch.batchNo)}</span></td><td>${formatDate(batch.createdAt)}</td><td>${formatNumber(batch.units)}</td><td><span class="status-pill"><i></i> Active demo</span></td><td><button class="icon-button small-icon" data-action="show-qr" data-id="${escapeHtml(batch.id)}" aria-label="Show QR code">${icon("scan", 17)}</button></td></tr>`;
}

function renderProducts() {
  return `
    <div class="page-heading"><div><div class="eyebrow"><span class="eyebrow-dot"></span> COMPANY CATALOGUE</div><h1>Product registry</h1><p class="page-subtitle">Maintain product identities and their demo registration references.</p></div><button class="button button-primary" data-action="new-product">${icon("plus", 18)} Register a product</button></div>
    <div class="demo-notice">${icon("shield", 18)}<span>Demo records only. Registration references shown here are placeholders, not actual NAFDAC registrations.</span><button data-action="dismiss-notice" aria-label="Dismiss notice">${icon("close", 16)}</button></div>
    <div class="list-toolbar"><div class="toolbar-count"><strong>${data.products.length} products</strong><span>·</span><span>In this workspace</span></div><label class="search-field">${icon("search", 17)}<input type="search" id="product-search" placeholder="Search products..." value="${escapeHtml(searchTerm)}" aria-label="Search products"/></label></div>
    <section class="panel registry-panel"><div class="registry-table-wrap"><table><thead><tr><th>PRODUCT</th><th>COMPANY</th><th>DEMO REG. REFERENCE</th><th>BATCHES</th><th>ADDED</th><th></th></tr></thead><tbody id="product-rows">${productRows()}</tbody></table></div></section>
    <div class="registry-footnote">${icon("shield", 16)} The official NAFDAC register is not connected to this prototype.</div>
  `;
}

function productRows() {
  const filtered = data.products.filter((product) => `${product.name} ${product.company} ${product.regNo} ${product.category}`.toLowerCase().includes(searchTerm.toLowerCase()));
  if (!filtered.length) return `<tr><td class="empty-cell" colspan="6">No products match your search.</td></tr>`;
  return filtered.map((product, index) => `<tr><td><span class="table-product"><span class="product-thumb thumb-${index % 4}">${icon(index % 2 ? "flask" : "box", 19)}</span><span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.category)}</small></span></span></td><td>${escapeHtml(product.company)}</td><td><span class="mono-code">${escapeHtml(product.regNo)}</span></td><td>${data.batches.filter((batch) => batch.productId === product.id).length} batches</td><td>${formatDate(product.createdAt)}</td><td><button class="icon-button small-icon" data-action="product-menu" data-id="${escapeHtml(product.id)}" aria-label="Product actions">${icon("more", 17)}</button></td></tr>`).join("");
}

function renderBatches() {
  const batches = [...data.batches].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter((batch) => {
    const product = getProduct(batch.productId);
    return `${batch.batchNo} ${batch.code} ${product?.name || ""}`.toLowerCase().includes(searchTerm.toLowerCase());
  });
  return `
    <div class="page-heading"><div><div class="eyebrow"><span class="eyebrow-dot"></span> PRODUCTION TRACEABILITY</div><h1>Batch records</h1><p class="page-subtitle">Every batch gets its own unique, scannable verification code.</p></div><button class="button button-primary" data-action="new-batch">${icon("plus", 18)} Create a batch</button></div>
    <div class="demo-notice">${icon("shield", 18)}<span>Products and codes added here are local previews only. They are not registered in the backend and cannot produce an authentic verification result.</span><button data-action="dismiss-notice" aria-label="Dismiss notice">${icon("close", 16)}</button></div>
    <div class="list-toolbar"><div class="toolbar-count"><strong>${batches.length} batch records</strong><span>·</span><span>Unique code per batch</span></div><label class="search-field">${icon("search", 17)}<input type="search" id="batch-search" placeholder="Search batches..." value="${escapeHtml(searchTerm)}" aria-label="Search batches"/></label></div>
    <section class="panel registry-panel"><div class="registry-table-wrap"><table><thead><tr><th>PRODUCT</th><th>BATCH NUMBER</th><th>VERIFY CODE</th><th>UNITS</th><th>BEST BEFORE</th><th>SCANS</th><th>QR</th></tr></thead><tbody>${batches.length ? batches.map((batch) => { const product = getProduct(batch.productId); return `<tr><td><span class="table-product"><span class="table-thumb">${icon("box", 16)}</span><span><strong>${escapeHtml(product?.name || "Unknown product")}</strong><small>${escapeHtml(product?.regNo || "")}</small></span></span></td><td><span class="mono-code">${escapeHtml(batch.batchNo)}</span></td><td><span class="mono-code code-chip">${escapeHtml(batch.code)}</span></td><td>${formatNumber(batch.units)}</td><td>${formatDate(batch.expiry)}</td><td>${formatNumber(batch.scans || 0)}</td><td><button class="button button-quiet button-small" data-action="show-qr" data-id="${escapeHtml(batch.id)}">${icon("scan", 15)} View</button></td></tr>`; }).join("") : `<tr><td class="empty-cell" colspan="7">No batches match your search.</td></tr>`}</tbody></table></div></section>
    <div class="registry-footnote">${icon("layers", 16)} QR content contains a unique batch code. Protect the physical label to reduce copying.</div>
  `;
}

function renderVerify() {
  return `
    <section class="page-intro"><span class="eyebrow">CUSTOMER PRODUCT CHECK</span><h1>Verify a product</h1><p>Scan a product QR code or enter the verification code printed on its label.</p></section>
    <div class="notice-banner">${icon("shield", 18)}<p><strong>Verified by the backend.</strong> A valid code match does not prove that the physical product is genuine; copied QR codes can still be scanned.</p></div>
    <div class="verify-layout">
      <section class="panel verify-card"><div class="verify-card-head"><span class="verify-big-icon">${icon("scan", 25)}</span><div><h2>Verify a product</h2><p>Find the code printed beside the QR label.</p></div></div>
        <div class="camera-view" id="camera-view"><button class="camera-trigger" type="button" data-action="start-camera"><span class="camera-frame"><i></i><i></i><i></i><i></i><span>${icon("camera", 27)}</span></span><strong>Scan a QR code with your camera</strong><small>Camera permission is requested only when you start scanning.</small></button><p class="camera-instructions" id="camera-instructions" role="status" aria-live="polite">If camera access is unavailable, enter the printed code below.</p></div>
        <div class="or-divider"><span></span>OR ENTER CODE<span></span></div>
        <form id="verify-form" class="code-form"><label for="verify-code">Product verification code</label><div class="code-input-wrap">${icon("scan", 18)}<input id="verify-code" name="code" placeholder="Enter the code on the product" autocomplete="off" autocapitalize="characters" minlength="6" maxlength="80" required/><button type="submit" class="button button-primary">Check product ${icon("arrow", 15)}</button></div><small>Use the unique code on the product label. The code is checked by the VeriSure backend.</small></form>
        <div id="verification-result" aria-live="polite">${activeVerificationResult ? renderVerificationResult(activeVerificationResult) : ""}</div>
      </section>
      <aside class="verify-side"><div class="how-card"><span class="how-kicker">HOW IT WORKS</span><h2>Three steps.<br/>More informed choices.</h2><div class="how-step"><span>01</span><div><strong>Find the label</strong><p>Look for the product’s QR code or verification code.</p></div></div><div class="how-step"><span>02</span><div><strong>Scan or enter it</strong><p>Use your phone camera or type the batch code.</p></div></div><div class="how-step"><span>03</span><div><strong>Review the details</strong><p>Compare the result with what’s printed on the package.</p></div></div></div>
        <div class="consumer-caution">${icon("shield", 19)}<div><strong>A code is not a physical seal</strong><p>A first scan can still use a copied QR code. Check the packaging and product details; contact the manufacturer or NAFDAC if something seems wrong.</p></div></div>
      </aside>
    </div>
  `;
}

function renderModal(content, title = "Dialog") {
  const root = document.querySelector("#modal-root");
  modalTrigger = document.activeElement;
  root.innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><button class="modal-close icon-button" data-action="close-modal" aria-label="Close dialog">${icon("close", 19)}</button>${content}</section></div>`;
  root.querySelector(".modal-close").focus();
  if (!root.dataset.actionsBound) {
    root.addEventListener("click", (event) => {
      const action = event.target instanceof Element
        ? event.target.closest("[data-action]")?.dataset.action
        : "";
      if (action === "close-modal") closeModal();
      if (action === "save-cookie-preferences") saveCookiePreferences();
      if (action === "apply-account-change") void applySensitiveChange();
      if (action === "sign-out-confirmed") void signOutCustomer();
      if (action === "execute-account-deletion") void handleAccountDeletion();
    });
    root.dataset.actionsBound = "true";
  }
  root.querySelector(".modal-backdrop").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeModal();
  });
}

function saveCookiePreferences() {
  const analytics = Boolean(document.querySelector("#cookie-analytics")?.checked);
  const marketing = Boolean(document.querySelector("#cookie-marketing")?.checked);
  persistCookiePreferences(analytics, marketing);
}

function persistCookiePreferences(analytics, marketing) {
  try {
    cookiePreferences = {
      essential: true,
      analytics,
      marketing,
      updated_at: new Date().toISOString()
    };
    localStorage.setItem(COOKIE_KEY, JSON.stringify(cookiePreferences));
    closeModal();
    render();
    showToast("Your privacy preferences were saved.");
  } catch (error) {
    console.error("Could not save cookie preferences.", error);
    showToast("Your browser could not save this preference.");
  }
}

function openNewBatchModal(defaultMode = "new") {
  const productOptions = data.products.map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)} — ${escapeHtml(product.regNo)}</option>`).join("");
  renderModal(`
    <div class="modal-heading"><div class="modal-icon">${icon("box", 21)}</div><span class="eyebrow">PRODUCT TRACEABILITY</span><h2>${defaultMode === "new" ? "Register a product & batch" : "Create a production batch"}</h2><p>${defaultMode === "new" ? "Save a product identity and create its first unique verification code." : "Choose a registered product and assign a unique code to its new batch."}</p></div>
    <form id="new-product-form" class="modal-form">
      <label>Product action<select name="productMode" id="product-mode"><option value="new" ${defaultMode === "new" ? "selected" : ""}>Register a new product</option><option value="existing" ${defaultMode === "existing" ? "selected" : ""}>Add a batch to an existing product</option></select></label>
      <div id="new-product-fields">
        <div class="form-section-label">PRODUCT DETAILS</div>
        <label>Product name<input name="name" placeholder="Product name" required maxlength="90"/></label>
        <div class="form-row"><label>Company name<input name="company" placeholder="Company or manufacturer" required maxlength="90"/></label><label>Category<select name="category"><option>Beverages</option><option>Food</option><option>Cosmetics</option><option>Medicines</option><option>Household</option><option>Other</option></select></label></div>
        <label>Registration reference <span class="label-hint">Local preview only</span><input name="regNo" placeholder="Registration reference" required maxlength="40"/></label>
      </div>
      <div id="existing-product-field" hidden><label>Choose an existing product<select name="existingProductId">${productOptions}</select></label></div>
      <div class="form-section-label batch-label">BATCH DETAILS</div>
      <div class="form-row"><label>Batch / lot number<input name="batchNo" placeholder="e.g. PS-2026-001" required maxlength="40"/></label><label>Units produced<input name="units" type="number" min="1" step="1" placeholder="e.g. 1200" required/></label></div>
      <label>Best before / expiry date<input name="expiry" type="date" required/></label>
      <p class="form-disclaimer">${icon("shield", 15)} This demo does not validate official product registration.</p>
      <button class="button button-primary modal-submit" type="submit">Save product & generate batch code ${icon("arrow", 16)}</button>
    </form>
  `, "Register a product and batch");
  const productMode = document.querySelector("#product-mode");
  const syncProductFields = () => {
    const isNew = productMode.value === "new";
    document.querySelector("#new-product-fields").hidden = !isNew;
    document.querySelector("#existing-product-field").hidden = isNew;
    document.querySelectorAll("#new-product-fields input").forEach((input) => { input.required = isNew; });
  };
  productMode.addEventListener("change", syncProductFields);
  syncProductFields();
}

async function openQrModal(batchId) {
  const batch = data.batches.find((item) => item.id === batchId);
  if (!batch) return showToast("That batch record could not be found.");
  const product = getProduct(batch.productId);
  renderModal(`<div class="qr-modal-content"><div class="modal-icon">${icon("scan", 21)}</div><span class="eyebrow">LOCAL PREVIEW LABEL</span><h2>${escapeHtml(product?.name || "Product")}</h2><p>${escapeHtml(product?.company || "")} · ${escapeHtml(product?.regNo || "")}</p><div class="qr-loading">Preparing QR code…</div><div class="qr-details"><span>Batch number</span><strong>${escapeHtml(batch.batchNo)}</strong><span>Preview code</span><strong class="mono-code">${escapeHtml(batch.code)}</strong></div><p class="qr-warning">${icon("shield", 15)} Local preview only — not registered in the verification backend or an official NAFDAC label.</p><button class="button button-secondary qr-print" data-action="print-qr">${icon("download", 16)} Print preview label</button></div>`, "Batch QR code");
  try {
    const canvas = makeQrCanvas(`VERIFY:${batch.code}`);
    const loading = document.querySelector(".qr-loading");
    loading.replaceWith(canvas);
    canvas.className = "qr-canvas";
    canvas.setAttribute("aria-label", `QR code for batch ${batch.batchNo}`);
  } catch (error) {
    console.error("Could not generate the batch QR code.", error);
    document.querySelector(".qr-loading").textContent = "QR code could not be generated. Use the verification code below instead.";
  }
}

function closeModal() {
  document.querySelector("#modal-root").innerHTML = "";
  if (modalTrigger?.isConnected) modalTrigger.focus();
  modalTrigger = null;
}

async function signOutCustomer() {
  if (!supabase) {
    showToast("Authentication is not configured.");
    return;
  }
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    closeModal();
    navigateToView("home");
  } catch (error) {
    console.error("Customer sign-out failed.", error);
    showToast(authErrorMessage(error));
  }
}

function confirmAccountDeletion() {
  renderModal(`
    <h2>Delete your account?</h2>
    <p>This permanently deletes your VeriSure account and profile. Local verification history saved in this browser is not deleted.</p>
    <label for="delete-account-confirmation">Type <strong>DELETE MY ACCOUNT</strong> to confirm</label>
    <input id="delete-account-confirmation" autocomplete="off" spellcheck="false"/>
    <div class="auth-message" id="delete-account-message" role="status" aria-live="polite"></div>
    <div class="modal-actions"><button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-danger" type="button" data-action="execute-account-deletion">Delete account</button></div>
  `, "Delete account");
}

function safeProductImageUrl(value) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function renderVerificationResult(entry) {
  const statusContent = {
    AUTHENTIC: {
      title: "Code found in the registered database.",
      description: "This code is registered and has not been used before. That does not prove this physical product is genuine; copied codes can be scanned first."
    },
    SUSPICIOUS: {
      title: "Repeated use detected.",
      description: "This registered code has been used before. The repeated activity is suspicious and the physical product should be checked carefully."
    },
    UNRECOGNISED: {
      title: "Code not recognised.",
      description: "The backend did not find this code in the registered product database. Check the characters and contact the manufacturer if needed."
    }
  }[entry.status];
  const product = entry.product;
  const imageUrl = safeProductImageUrl(product?.image_url);
  const image = product
    ? imageUrl
      ? `<img class="verification-product-image" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(product.name)}" loading="lazy"/>`
      : `<span class="verification-product-placeholder" aria-hidden="true">${icon("box", 26)}</span>`
    : "";
  const details = product
    ? `<div class="result-details"><span>Product name</span><strong>${escapeHtml(product.name)}</strong><span>Manufacturer</span><strong>${escapeHtml(product.manufacturer)}</strong><span>Product category</span><strong>${escapeHtml(product.category)}</strong>${entry.batch_or_serial ? `<span>Batch / serial number</span><strong>${escapeHtml(entry.batch_or_serial)}</strong>` : ""}<span>Verification date</span><strong>${escapeHtml(new Date(entry.verified_at).toLocaleString())}</strong></div>`
    : `<div class="result-details"><span>Verification date</span><strong>${escapeHtml(new Date(entry.verified_at).toLocaleString())}</strong></div>`;
  return `<article class="result-card result-${entry.status.toLowerCase()}"><span class="result-icon">${icon(entry.status === "AUTHENTIC" ? "check" : "close", 21)}</span><div class="result-content"><span class="result-label">${escapeHtml(entry.status)}</span><h3>${escapeHtml(statusContent.title)}</h3><p>${escapeHtml(statusContent.description)}</p><strong class="result-code">${escapeHtml(entry.code)}</strong>${product ? `<div class="verification-product">${image}<span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.manufacturer)}</small></span></div>` : ""}${details}<div class="result-caution">${icon("shield", 16)} Verification is a code check, not a guarantee of authenticity or product safety.</div><button class="text-button" type="button" data-action="report-product">Report this product</button></div></article>`;
}

function renderVerificationError(message) {
  return `<div class="verification-error" role="alert">${icon("shield", 17)}<span>${escapeHtml(message)}</span></div>`;
}

async function verifyCode(rawCode) {
  const code = normalizeVerificationCode(rawCode);
  const result = document.querySelector("#verification-result");
  if (!result) return;
  if (!isValidVerificationCode(code)) {
    result.innerHTML = renderVerificationError("Enter a valid code using 6–80 letters, numbers, or hyphens.");
    return;
  }

  const form = document.querySelector("#verify-form");
  const submitButton = form?.querySelector('[type="submit"]');
  if (submitButton) submitButton.disabled = true;
  if (form) form.setAttribute("aria-busy", "true");
  activeVerificationResult = null;
  result.innerHTML = `<div class="loading-state" role="status">${icon("scan", 18)} Sending a secure verification request…</div>`;

  try {
    const response = await requestProductVerification(supabase, code);
    const entry = { id: crypto.randomUUID(), code, ...response };
    history.unshift(entry);
    history = history.slice(0, 100);
    saveHistory();
    activeVerificationResult = entry;
    result.innerHTML = renderVerificationResult(entry);
    if (authUser) void loadCustomerNotifications();
  } catch (error) {
    console.error("Product verification failed.", error);
    const message = error.message === "Failed to send a request to the Edge Function"
      ? "Could not reach the verification service. No result was recorded; please try again later."
      : error.message || "The verification service is unavailable. No result was recorded.";
    result.innerHTML = renderVerificationError(message);
  } finally {
    if (submitButton?.isConnected) submitButton.disabled = false;
    if (form?.isConnected) form.setAttribute("aria-busy", "false");
  }
}

function showToast(message) {
  const root = document.querySelector("#toast-root");
  if (!root) return;
  root.innerHTML = `<div class="toast">${icon("shield", 17)} ${escapeHtml(message)}</div>`;
  window.setTimeout(() => { if (root) root.innerHTML = ""; }, 3400);
}

function setCameraInstructions(message) {
  const instructions = document.querySelector("#camera-instructions");
  if (instructions) instructions.textContent = message;
}

async function startCamera() {
  const cameraView = document.querySelector("#camera-view");
  if (!cameraView) return;
  if (!window.isSecureContext) {
    setCameraInstructions("Camera access requires HTTPS or localhost. Enter the printed code below instead.");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    setCameraInstructions("This browser cannot access a camera. Enter the printed code below instead.");
    return;
  }

  cameraView.innerHTML = `<video id="camera-video" autoplay playsinline muted></video><p class="camera-instructions" id="camera-instructions" role="status" aria-live="polite">Requesting camera permission…</p><button class="camera-stop" type="button" data-action="stop-camera">Stop camera</button>`;
  try {
    const { BrowserQRCodeReader } = await import("@zxing/browser");
    const reader = new BrowserQRCodeReader();
    const video = document.querySelector("#camera-video");
    let codeFound = false;
    cameraControls = await reader.decodeFromConstraints({
      audio: false,
      video: { facingMode: { ideal: "environment" } }
    }, video, (result) => {
      if (!result || codeFound) return;
      codeFound = true;
      const code = result.getText();
      stopCamera();
      const codeInput = document.querySelector("#verify-code");
      if (codeInput) codeInput.value = normalizeVerificationCode(code);
      void verifyCode(code);
    });
    if (!codeFound) setCameraInstructions("Camera is ready. Hold the product QR code steadily in view.");
  } catch (error) {
    console.error("Could not start QR camera scanning.", error);
    stopCamera();
    const message = error.name === "NotAllowedError" || error.name === "PermissionDeniedError"
      ? "Camera permission was denied. Allow camera access in your browser or device settings, then try again. You can enter the code manually."
      : error.name === "NotFoundException" || error.name === "NotFoundError"
        ? "No camera was found. Connect a camera or enter the code manually."
        : error.name === "NotReadableError"
          ? "The camera is unavailable or in use by another app. Close other camera apps or enter the code manually."
          : "QR scanning could not start. Check camera permissions and use the manual code option if needed.";
    setCameraInstructions(message);
  }
}

function stopCamera() {
  if (cameraControls) cameraControls.stop();
  cameraControls = null;
  const view = document.querySelector("#camera-view");
  if (view) {
    view.innerHTML = `<button class="camera-trigger" type="button" data-action="start-camera"><span class="camera-frame"><i></i><i></i><i></i><i></i><span>${icon("camera", 27)}</span></span><strong>Scan a QR code with your camera</strong><small>Camera permission is requested only when you start scanning.</small></button><p class="camera-instructions" id="camera-instructions" role="status" aria-live="polite">If camera access is unavailable, enter the printed code below.</p>`;
  }
}

function createProductAndBatch(form) {
  const values = new FormData(form);
  const batchNo = values.get("batchNo").trim().toUpperCase();
  const units = Number(values.get("units"));
  const expiry = values.get("expiry");
  if (!Number.isSafeInteger(units) || units < 1 || !expiry || new Date(`${expiry}T00:00:00`) < new Date(new Date().toDateString())) {
    showToast("Enter a positive whole number of units and a valid future expiry date.");
    return;
  }
  if (data.batches.some((batch) => batch.batchNo.toUpperCase() === batchNo)) {
    showToast("That batch number is already in use. Choose a unique batch number.");
    return;
  }
  let productId = values.get("existingProductId");
  if (values.get("productMode") === "new") {
    const name = values.get("name").trim();
    const company = values.get("company").trim();
    const regNo = values.get("regNo").trim().toUpperCase();
    if (data.products.some((product) => product.regNo.toUpperCase() === regNo)) {
      showToast("That registration reference is already in use in this demo.");
      return;
    }
    productId = `p-${crypto.randomUUID()}`;
    data.products.unshift({ id: productId, name, company, regNo, category: values.get("category"), createdAt: new Date().toISOString().slice(0, 10) });
  } else if (!getProduct(productId)) {
    showToast("Choose a product from the list.");
    return;
  }
  const code = `VS-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
  const batch = { id: `b-${crypto.randomUUID()}`, productId, code, batchNo, units, expiry, createdAt: new Date().toISOString().slice(0, 10), scans: 0 };
  data.batches.unshift(batch);
  saveData();
  closeModal();
  activeView = "batches";
  render();
  openQrModal(batch.id);
  showToast("Local preview saved. Its code is not registered in the verification backend.");
}

function handlePrint() {
  const qrContent = document.querySelector(".qr-modal-content");
  if (!qrContent) return;
  const printWindow = window.open("", "_blank", "width=600,height=720");
  if (!printWindow) {
    showToast("Allow pop-ups to print the batch label.");
    return;
  }
  const canvas = qrContent.querySelector("canvas");
  const image = canvas?.toDataURL("image/png") || "";
  const heading = qrContent.querySelector("h2")?.textContent || "Product";
  const company = qrContent.querySelector(".qr-modal-content > p")?.textContent || "";
  const details = [...qrContent.querySelectorAll(".qr-details span, .qr-details strong")].map((node) => `<div>${escapeHtml(node.textContent)}</div>`).join("");
  printWindow.document.write(`<!doctype html><html><head><title>Local preview QR label</title><style>body{font:16px Arial,sans-serif;color:#173b31;padding:32px;text-align:center}.label{max-width:380px;margin:0 auto;border:1px solid #dce5df;border-radius:16px;padding:28px}.label img{width:220px;height:220px}.info{display:grid;grid-template-columns:1fr 1fr;text-align:left;gap:12px;padding:18px 0}.info div:nth-child(odd){color:#64736c}.warning{font-size:12px;color:#8a693b;border-top:1px solid #eee;padding-top:16px}</style></head><body><main class="label"><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(company)}</p><img src="${image}" alt="Preview QR code"/><section class="info">${details}</section><p class="warning">Local preview only · Not registered in the verification backend or an official NAFDAC label</p></main><script>window.onload=()=>window.print();</script></body></html>`);
  printWindow.document.close();
}

app.addEventListener("click", (event) => {
  const target = event.target instanceof Element
    ? event.target.closest("[data-view], [data-action]")
    : null;
  if (!target) return;
  if (target.dataset.view) {
    event.preventDefault();
    stopCamera();
    activeView = target.dataset.view;
    searchTerm = "";
    mobileMenuOpen = false;
    const destination = `#${viewPaths[activeView]}`;
    if (window.location.hash !== destination) window.location.hash = destination;
    render();
    loadViewData(activeView);
    if (target.dataset.focusCode) document.querySelector("#verify-code")?.focus();
    return;
  }
  const action = target.dataset.action;
  if (action === "toggle-menu") {
    mobileMenuOpen = !mobileMenuOpen;
    render();
    document.querySelector(".menu-toggle")?.focus();
  }
  if (action === "close-modal") closeModal();
  if (action === "confirm-sign-out") {
    renderModal(`<h2>Sign out of VeriSure?</h2><p>You can sign in again at any time to manage your customer account.</p><div class="modal-actions"><button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="button" data-action="sign-out-confirmed">Sign out</button></div>`, "Sign out");
  }
  if (action === "confirm-delete-account") confirmAccountDeletion();
  if (action === "toggle-company-follow") void toggleCompanyFollow(target);
  if (action === "mark-notification-read") void markCustomerNotificationsRead(target.dataset.id);
  if (action === "mark-all-notifications-read") void markCustomerNotificationsRead();
  if (action === "report-product") {
    pendingReport = {
      productName: activeVerificationResult?.product?.name || "",
      code: activeVerificationResult?.code || ""
    };
    navigateToView("help");
    window.setTimeout(() => document.querySelector("#counterfeit-report-form [name='description']")?.focus(), 0);
  }
  if (action === "google-sign-in") void startGoogleSignIn(target);
  if (action === "resend-verification") {
    pendingAuthEmail = authUser?.email || "";
    pendingAuthNotice = "";
    navigateToView("resendVerification");
  }
  if (action === "show-policy") {
    const isPrivacy = target.dataset.policy === "privacy";
    const view = isPrivacy ? "privacy" : "terms";
    renderModal(`<h2>${isPrivacy ? "Privacy Policy (draft)" : "Terms and Conditions (draft)"}</h2><p>${isPrivacy ? "The draft explains account data, verification records, reports, location safeguards, retention and customer choices." : "The draft covers acceptable use, account responsibilities, reporting, verification limitations and platform availability."}</p><p>These documents require owner and qualified legal review; no legal identity, address or regulatory approval is claimed.</p><a class="button button-primary modal-submit" href="#${viewPaths[view]}" data-view="${view}">Read the full draft</a>`, isPrivacy ? "Privacy Policy draft" : "Terms and Conditions draft");
  }
  if (action === "cookie-preferences" || action === "customize-cookies") renderCookiePreferencesModal();
  if (action === "accept-cookies") persistCookiePreferences(true, true);
  if (action === "reject-cookies") persistCookiePreferences(false, false);
  if (action === "clear-history") {
    history = [];
    saveHistory();
    render();
  }
  if (action === "start-camera") startCamera();
  if (action === "stop-camera") stopCamera();
  if (action === "revisit-result") {
    const entry = history.find((item) => item.id === target.dataset.id);
    if (entry) {
      activeVerificationResult = entry;
      navigateToView("verify");
    }
  }
});

app.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.id === "verify-form") {
    event.preventDefault();
    void verifyCode(new FormData(form).get("code"));
    return;
  }

  const formHandlers = {
    "registration-form": handleRegistration,
    "login-form": handleLogin,
    "forgot-password-form": handleForgotPassword,
    "resend-verification-form": handleResendVerification,
    "complete-profile-form": handleCompleteProfile,
    "profile-form": handleProfileUpdate,
    "phone-otp-form": handlePhoneOtp,
    "customer-enquiry-form": handleEnquirySubmit,
    "counterfeit-report-form": handleCounterfeitReportSubmit,
    "notification-preferences-form": handleNotificationPreferencesSubmit
  };
  if (formHandlers[form.id]) {
    event.preventDefault();
    void formHandlers[form.id](form);
    return;
  }

  if (form.id === "reset-password-form") {
    event.preventDefault();
    void handlePasswordUpdate(form, "reset-message");
  } else if (form.id === "change-password-form") {
    event.preventDefault();
    const values = new FormData(form);
    const password = String(values.get("password") || "");
    if (password !== String(values.get("confirmPassword") || "")) {
      setAuthMessage("password-change-message", "Passwords do not match.");
      return;
    }
    const passwordError = getPasswordError(password);
    if (passwordError) {
      setAuthMessage("password-change-message", passwordError);
      return;
    }
    requestSensitiveChange("password", password);
  } else if (form.id === "change-email-form") {
    event.preventDefault();
    const values = new FormData(form);
    const email = String(values.get("email") || "").trim().toLowerCase();
    const confirmEmail = String(values.get("confirmEmail") || "").trim().toLowerCase();
    if (email !== confirmEmail) {
      setAuthMessage("email-change-message", "Email addresses do not match.");
      return;
    }
    if (email === String(authUser?.email || "").toLowerCase()) {
      setAuthMessage("email-change-message", "Enter an email address different from your current one.");
      return;
    }
    requestSensitiveChange("email", email);
  }
});

app.addEventListener("input", (event) => {
  if (event.target.id === "history-search") {
    historySearchTerm = event.target.value;
    const entries = document.querySelector("#history-entries");
    if (entries) entries.innerHTML = renderHistoryEntries();
  }
});

app.addEventListener("change", (event) => {
  if (event.target.id === "history-status-filter") {
    historyStatusFilter = event.target.value;
    const entries = document.querySelector("#history-entries");
    if (entries) entries.innerHTML = renderHistoryEntries();
  }
  if (event.target.id === "theme-preference") {
    themePreference = event.target.value;
    document.documentElement.dataset.theme = themePreference;
    try {
      localStorage.setItem(THEME_KEY, themePreference);
      const note = document.querySelector(".preference-note");
      if (note) note.textContent = "Your preference is saved in this browser.";
    } catch (error) {
      console.error("Could not save appearance preferences.", error);
      const note = document.querySelector(".preference-note");
      if (note) note.textContent = "This browser could not save your preference.";
    }
  }
});

window.addEventListener("hashchange", () => {
  const nextView = resolveView(window.location.hash);
  if (nextView !== activeView) {
    activeView = nextView;
    mobileMenuOpen = false;
    stopCamera();
    render();
    loadViewData(nextView);
    initializeAuth();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeModal();
    stopCamera();
    if (mobileMenuOpen) {
      mobileMenuOpen = false;
      render();
      loadViewData(activeView);
    }
  }
});

render();
