import "./style.css";
import {
  authFeatures,
  supabase,
  supabaseConfigured,
  supabaseConfigurationError
} from "./auth.js";

const STORAGE_KEY = "verisure-demo-records-v1";
const HISTORY_KEY = "verisure-verification-history-v1";
const THEME_KEY = "verisure-theme-v1";
const COOKIE_KEY = "verisure-cookie-preferences-v1";
const PROFILE_NAME = "Samuel Adekunle";
const PROFILE_FIRST_NAME = PROFILE_NAME.split(" ")[0];
const PROFILE_INITIALS = PROFILE_NAME.split(" ").map((name) => name[0]).join("");

const demoData = {
  products: [
    { id: "p1", name: "PureSpring Drinking Water", company: "PureSpring Beverages Ltd.", regNo: "NAFDAC-DEMO-001", category: "Beverages", createdAt: "2026-10-12" },
    { id: "p2", name: "Daily Harvest Tomato Paste", company: "Harvest Foods Nigeria", regNo: "NAFDAC-DEMO-002", category: "Food", createdAt: "2026-10-18" },
    { id: "p3", name: "GentleCare Baby Lotion", company: "GentleCare Consumer Products", regNo: "NAFDAC-DEMO-003", category: "Cosmetics", createdAt: "2026-11-03" },
    { id: "p4", name: "VitaBoost Orange Drink", company: "VitaBoost Nigeria Ltd.", regNo: "NAFDAC-DEMO-004", category: "Beverages", createdAt: "2026-11-10" }
  ],
  batches: [
    { id: "b1", productId: "p1", code: "VS-PS-26-10482", batchNo: "PS-10482", units: 2400, expiry: "2027-06-30", createdAt: "2026-11-28", scans: 142 },
    { id: "b2", productId: "p2", code: "VS-HF-26-88317", batchNo: "HF-88317", units: 1800, expiry: "2027-10-12", createdAt: "2026-11-27", scans: 86 },
    { id: "b3", productId: "p3", code: "VS-GC-26-22741", batchNo: "GC-22741", units: 950, expiry: "2027-12-01", createdAt: "2026-11-25", scans: 61 },
    { id: "b4", productId: "p4", code: "VS-VB-26-59106", batchNo: "VB-59106", units: 3100, expiry: "2027-08-15", createdAt: "2026-11-23", scans: 0 }
  ]
};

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
  completeProfile: "/complete-profile"
};
const pathViews = Object.fromEntries(Object.entries(viewPaths).map(([view, path]) => [path, view]));

let data = loadData();
let history = loadHistory();
let activeView = resolveView(window.location.hash);
let searchTerm = "";
let activeCamera = null;
let scanLoop = null;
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
  return structuredClone(demoData);
}

function loadHistory() {
  try {
    const saved = localStorage.getItem(HISTORY_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (error) {
    console.error("Could not load verification history.", error);
  }
  return [];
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
          ${navItem("notifications", "bell", "Notifications")}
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
  `;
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
    notfound: "Page not found"
  }[activeView];
}

function pageDescription() {
  return {
    home: "VeriSure helps consumers check product details using a product QR code or verification code.",
    verify: "Scan a product QR code or enter its verification code to review the available product details.",
    history: "Review product verification checks saved in this browser.",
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
    notfound: "The VeriSure page you requested could not be found."
  }[activeView];
}

function renderFooter() {
  return `<footer class="site-footer">
    <div class="footer-main">
      <div class="footer-about"><a class="brand" href="#/" data-view="home"><span class="brand-mark">${icon("shield", 21)}</span><span class="brand-name">VeriSure<span>.</span></span></a><p>Product information, made easier to check.</p><small>VeriSure is an independent prototype and is not affiliated with or endorsed by any regulator.</small></div>
      <div class="footer-links"><a href="#/help-centre" data-view="help">About VeriSure</a><a href="#/help-centre" data-view="help">Contact Us</a><a href="#/help-centre" data-view="help">Help Centre</a><a href="#/login" data-view="login">Sign in</a><a href="#/register" data-view="register">Create account</a><button type="button" data-action="show-policy" data-policy="privacy">Privacy Policy</button><button type="button" data-action="show-policy" data-policy="terms">Terms and Conditions</button><button type="button" data-action="cookie-preferences">Cookie Preferences</button></div>
    </div>
    <div class="footer-bottom"><span>© ${new Date().getFullYear()} VeriSure. All rights reserved.</span><span>Demo experience · Product checks are not official regulatory decisions.</span></div>
  </footer>`;
}

function renderHome() {
  const recent = history.slice(0, 3);
  const newProducts = [...data.products].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
  const recentSection = recent.length
    ? `<div class="recent-checks">${recent.map((item) => `<article class="recent-check"><span class="recent-status ${item.matched ? "matched" : "unmatched"}">${item.matched ? icon("check", 17) : icon("close", 17)}</span><div><strong>${escapeHtml(item.productName || "Code checked")}</strong><small>${escapeHtml(item.code)} · ${new Date(item.checkedAt).toLocaleDateString()}</small></div><span class="recent-result">${item.matched ? "Demo record match" : "No match"}</span></article>`).join("")}</div>`
    : `<div class="empty-state compact-empty"><span class="empty-icon">${icon("scan", 23)}</span><h3>No checks yet</h3><p>Your product checks will appear here after you scan or enter a code.</p></div>`;
  return `
    <section class="welcome-hero">
      <div class="hero-copy"><span class="eyebrow"><span class="eyebrow-dot"></span> PRODUCT INFORMATION, WITH CLARITY</span><h1>Know more about<br/>what you bring home.</h1><p>Use a product’s unique code to review the information available in VeriSure. A check is one step toward making an informed choice.</p><div class="hero-actions"><a class="button button-primary button-large" href="#/verify-product" data-view="verify">${icon("scan", 19)} Scan a product</a><a class="button button-outline button-large" href="#/verify-product" data-view="verify" data-focus-code="true">Enter verification code</a></div><div class="hero-note">${icon("shield", 16)} A code match alone cannot confirm authenticity or safety.</div></div>
      <div class="hero-art" aria-hidden="true"><div class="hero-ring ring-one"></div><div class="hero-ring ring-two"></div><div class="hero-product"><span class="hero-product-mark">${icon("shield", 35)}</span><span class="hero-product-lines"></span><span class="hero-product-tag">CHECK<br/>THE CODE</span></div><span class="hero-spark spark-one">${icon("check", 17)}</span><span class="hero-spark spark-two">${icon("scan", 17)}</span></div>
    </section>
    <div class="notice-banner">${icon("shield", 19)}<p><strong>Demo experience.</strong> VeriSure currently checks sample records in this browser only. Results are not official product registrations, authenticity checks, or safety guarantees.</p></div>
    <section class="content-section how-section"><div class="section-heading"><span class="eyebrow">A SIMPLE PRODUCT CHECK</span><h2>How verification works</h2><p>Follow the code on the product and review the returned details carefully.</p></div><div class="steps-grid"><article class="step-card"><span class="step-number">01</span><span class="step-icon">${icon("scan", 21)}</span><h3>Find the code</h3><p>Look for a QR label or unique verification code on the product packaging.</p></article><article class="step-card"><span class="step-number">02</span><span class="step-icon">${icon("camera", 21)}</span><h3>Scan or enter it</h3><p>Use your camera or type the code exactly as it appears on the label.</p></article><article class="step-card"><span class="step-number">03</span><span class="step-icon">${icon("check", 21)}</span><h3>Review the details</h3><p>Compare the available product information with the package in your hands.</p></article></div></section>
    <section class="content-section recent-section"><div class="section-heading section-heading-row"><div><span class="eyebrow">YOUR ACTIVITY</span><h2>Recently checked</h2><p>Checks saved on this device only.</p></div><a href="#/verification-history" data-view="history" class="text-link">View history ${icon("arrow", 15)}</a></div>${recentSection}</section>
    <section class="updates-section"><div class="updates-copy"><span class="eyebrow">FROM THE VERISURE TEAM</span><h2>Updates & new products</h2><p>There are no company announcements yet. These latest entries are sample catalogue records, not launch announcements.</p><div class="new-product-list">${newProducts.map((product) => `<div class="new-product-item"><span class="new-product-icon">${icon("box", 17)}</span><span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.company)} · Sample record</small></span></div>`).join("")}</div><a href="#/companies" data-view="companies" class="text-link">Browse listed companies ${icon("arrow", 15)}</a></div><span class="updates-mark">${icon("layers", 30)}</span></section>
    <section class="closing-cta"><div><span class="eyebrow">READY TO CHECK?</span><h2>Start with the code on your product.</h2><p>Scan the QR code or enter the printed verification code to see whether a demo record matches.</p></div><a href="#/verify-product" data-view="verify" class="button button-light button-large">${icon("scan", 18)} Verify a product ${icon("arrow", 16)}</a></section>
  `;
}

function renderHistory() {
  const entries = history.map((item) => `<article class="history-entry"><span class="recent-status ${item.matched ? "matched" : "unmatched"}">${item.matched ? icon("check", 17) : icon("close", 17)}</span><div class="history-entry-info"><strong>${escapeHtml(item.productName || "No matching product")}</strong><small>${escapeHtml(item.code)} · ${new Date(item.checkedAt).toLocaleString()}</small></div><span class="recent-result">${item.matched ? "Demo record match" : "No match in demo data"}</span></article>`).join("");
  return `<section class="page-intro"><span class="eyebrow">YOUR ACTIVITY</span><h1>Verification history</h1><p>Only checks made on this device are listed. Your history is stored locally in this browser.</p></section><div class="notice-banner">${icon("shield", 18)}<p>History is private to this browser and is not synced to an account.</p></div><section class="panel history-panel" aria-live="polite">${entries || `<div class="empty-state"><span class="empty-icon">${icon("calendar", 25)}</span><h2>No verification history</h2><p>When you check a product code, its result will appear here.</p><a class="button button-primary" href="#/verify-product" data-view="verify">${icon("scan", 17)} Verify a product</a></div>`}</section>`;
}

function renderCompanies() {
  const companies = [...new Set(data.products.map((product) => product.company))].sort();
  return `<section class="page-intro"><span class="eyebrow">PRODUCT DIRECTORY</span><h1>Companies</h1><p>Company names shown here are taken from the local demonstration catalogue.</p></section><div class="notice-banner">${icon("shield", 18)}<p>These are sample records only. VeriSure is not connected to an official company or product register.</p></div>${companies.length ? `<div class="company-grid">${companies.map((company) => `<article class="company-card"><span class="company-icon">${icon("box", 21)}</span><span class="company-sample">SAMPLE LISTING</span><h2>${escapeHtml(company)}</h2><p>${data.products.filter((product) => product.company === company).length} sample product record(s)</p></article>`).join("")}</div>` : `<div class="empty-state"><h2>No companies listed</h2><p>Company information will appear here when available.</p></div>`}`;
}

function renderNotifications() {
  return `<section class="page-intro"><span class="eyebrow">UPDATES</span><h1>Notifications</h1><p>Important updates about your VeriSure activity will appear here.</p></section><div class="empty-state panel"><span class="empty-icon">${icon("bell", 24)}</span><h2>You’re all caught up</h2><p>There are no notifications right now.</p></div>`;
}

function renderHelp() {
  return `<section class="page-intro"><span class="eyebrow">SUPPORT & INFORMATION</span><h1>Help Centre</h1><p>Useful information for checking product details and using VeriSure.</p></section><section class="help-grid"><article class="help-content-card"><span class="step-icon">${icon("scan", 21)}</span><h2>How do I verify a product?</h2><p>Choose “Verify Product”, allow camera access to scan a QR code, or enter the code printed on the product label.</p></article><article class="help-content-card"><span class="step-icon">${icon("shield", 21)}</span><h2>What does a code match mean?</h2><p>A match means the entered code exists in the sample records available to this demonstration. It does not prove a product is genuine, registered, or safe.</p></article><article class="help-content-card"><span class="step-icon">${icon("calendar", 21)}</span><h2>Where is my verification history stored?</h2><p>Checks are saved in your browser on this device. They are not uploaded or synced to an account.</p></article><article class="help-content-card"><span class="step-icon">${icon("user", 21)}</span><h2>Can I change how VeriSure looks?</h2><p>Yes. Open My Profile to choose light mode, dark mode, or your device’s system setting.</p></article></section><section class="contact-card"><div><span class="eyebrow">CONTACT & ABOUT</span><h2>About VeriSure</h2><p>VeriSure is an independent prototype exploring product information and consumer trust. It is not an official regulatory service.</p><p>Contact details are not configured for this prototype. For product safety concerns, contact the manufacturer or the relevant local authority directly.</p></div></section>`;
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
  return `<section class="page-intro"><span class="eyebrow">CUSTOMER ACCOUNT</span><h1>My Profile</h1><p>Review and update your account information and security settings.</p></section>
    ${authProfileError ? `<div class="auth-message error" role="alert">${escapeHtml(authProfileError)}</div>` : ""}
    <section class="panel account-summary"><span class="profile-avatar">${icon("user", 20)}</span><div><h2>${escapeHtml(`${authProfile.first_name} ${authProfile.last_name}`.trim())}</h2><p>${escapeHtml(authUser.email || "")}</p></div><span class="verification-badge ${emailVerified ? "verified" : "unverified"}">${emailVerified ? "Email verified" : "Email not verified"}</span></section>
    ${!emailVerified ? `<div class="auth-inline-note"><p>Verify your email to secure your account.</p><button class="text-button" type="button" data-action="resend-verification" ${!authFeatures.emailDelivery ? "disabled" : ""}>Resend verification email</button></div>` : ""}
    <section class="panel preferences-panel"><div class="preference-heading"><span class="preference-icon">${icon("user", 22)}</span><div><h2>Appearance</h2><p>System default follows your device’s appearance setting.</p></div></div><label class="theme-label" for="theme-preference">Theme preference</label><select class="theme-select" id="theme-preference"><option value="system" ${themePreference === "system" ? "selected" : ""}>System default</option><option value="light" ${themePreference === "light" ? "selected" : ""}>Light mode</option><option value="dark" ${themePreference === "dark" ? "selected" : ""}>Dark mode</option></select><p class="preference-note" role="status">Your preference is saved in this browser.</p></section>
    <section class="panel account-section"><div class="account-section-heading"><h2>Personal information</h2><p>Phone numbers are stored in international E.164 format.</p></div><form id="profile-form" class="auth-form">
      <div class="form-row"><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name" value="${escapeHtml(authProfile.first_name)}"/></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name" value="${escapeHtml(authProfile.last_name)}"/></label></div>
      ${renderPhoneFields("profile-phone", phone)}
      <label class="consent-option"><input type="checkbox" name="marketingConsent" ${authProfile.marketing_consent ? "checked" : ""}/> <span>Send me optional VeriSure product announcements and updates.</span></label>
      <p class="phone-status">${authProfile.phone_verified_at ? "Phone verified" : "Phone not verified"}${authFeatures.phoneOtp ? "" : " · SMS verification is not configured."}</p>
      <div class="auth-message" id="profile-message" role="status" aria-live="polite"></div><button class="button button-primary" type="submit">Save profile</button>
    </form>${pendingPhone && authFeatures.phoneOtp ? `<form id="phone-otp-form" class="auth-form otp-form"><label for="phone-otp">SMS verification code</label><input id="phone-otp" name="token" inputmode="numeric" autocomplete="one-time-code" required minlength="6" maxlength="8"/><p class="field-help">Enter the code sent to ${escapeHtml(pendingPhone)}.</p><div class="auth-message" id="phone-otp-message" role="status" aria-live="polite"></div><button class="button button-secondary" type="submit">Verify phone</button></form>` : ""}</section>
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
    if (["profile", "completeProfile", "resetPassword"].includes(activeView)) {
      activeView = "login";
      window.location.hash = `#${viewPaths.login}`;
    }
    render();
    return;
  }

  if (event === "PASSWORD_RECOVERY") {
    navigateToView("resetPassword");
    return;
  }

  render();
  const userId = authUser.id;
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

function initializeAuth() {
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
    <div class="demo-notice">${icon("shield", 18)}<span>Scanning a demo QR only checks this browser’s sample records. It does not confirm official registration, authenticity, or product safety.</span><button data-action="dismiss-notice" aria-label="Dismiss notice">${icon("close", 16)}</button></div>
    <div class="list-toolbar"><div class="toolbar-count"><strong>${batches.length} batch records</strong><span>·</span><span>Unique code per batch</span></div><label class="search-field">${icon("search", 17)}<input type="search" id="batch-search" placeholder="Search batches..." value="${escapeHtml(searchTerm)}" aria-label="Search batches"/></label></div>
    <section class="panel registry-panel"><div class="registry-table-wrap"><table><thead><tr><th>PRODUCT</th><th>BATCH NUMBER</th><th>VERIFY CODE</th><th>UNITS</th><th>BEST BEFORE</th><th>SCANS</th><th>QR</th></tr></thead><tbody>${batches.length ? batches.map((batch) => { const product = getProduct(batch.productId); return `<tr><td><span class="table-product"><span class="table-thumb">${icon("box", 16)}</span><span><strong>${escapeHtml(product?.name || "Unknown product")}</strong><small>${escapeHtml(product?.regNo || "")}</small></span></span></td><td><span class="mono-code">${escapeHtml(batch.batchNo)}</span></td><td><span class="mono-code code-chip">${escapeHtml(batch.code)}</span></td><td>${formatNumber(batch.units)}</td><td>${formatDate(batch.expiry)}</td><td>${formatNumber(batch.scans || 0)}</td><td><button class="button button-quiet button-small" data-action="show-qr" data-id="${escapeHtml(batch.id)}">${icon("scan", 15)} View</button></td></tr>`; }).join("") : `<tr><td class="empty-cell" colspan="7">No batches match your search.</td></tr>`}</tbody></table></div></section>
    <div class="registry-footnote">${icon("layers", 16)} QR content contains a unique batch code. Protect the physical label to reduce copying.</div>
  `;
}

function renderVerify() {
  return `
    <section class="page-intro"><span class="eyebrow">CUSTOMER PRODUCT CHECK</span><h1>Verify a product</h1><p>Scan a product QR code or enter the verification code printed on its label.</p></section>
    <div class="notice-banner">${icon("shield", 18)}<p><strong>Demo only.</strong> This page checks sample records saved in this browser. A match does not confirm official registration, authenticity, or product safety.</p></div>
    <div class="verify-layout">
      <section class="panel verify-card"><div class="verify-card-head"><span class="verify-big-icon">${icon("scan", 25)}</span><div><h2>Verify a product</h2><p>Find the code printed beside the QR label.</p></div></div>
        <button class="camera-view" id="camera-view" data-action="start-camera"><span class="camera-frame"><i></i><i></i><i></i><i></i><span>${icon("camera", 27)}</span></span><strong>Scan a QR code with your camera</strong><small>Camera scanning requires permission and a secure connection.</small></button>
        <div class="or-divider"><span></span>OR ENTER CODE<span></span></div>
        <form id="verify-form" class="code-form"><label for="verify-code">Product verification code</label><div class="code-input-wrap">${icon("scan", 18)}<input id="verify-code" name="code" placeholder="e.g. VS-PS-26-10482" autocomplete="off" required/><button type="submit" class="button button-primary">Check product ${icon("arrow", 15)}</button></div><small>Use the unique batch verification code on the label—not the registration reference.</small></form>
        <div id="verification-result" aria-live="polite"></div>
      </section>
      <aside class="verify-side"><div class="how-card"><span class="how-kicker">HOW IT WORKS</span><h2>Three steps.<br/>More informed choices.</h2><div class="how-step"><span>01</span><div><strong>Find the label</strong><p>Look for the product’s QR code or verification code.</p></div></div><div class="how-step"><span>02</span><div><strong>Scan or enter it</strong><p>Use your phone camera or type the batch code.</p></div></div><div class="how-step"><span>03</span><div><strong>Review the details</strong><p>Compare the result with what’s printed on the package.</p></div></div></div>
        <div class="consumer-caution">${icon("shield", 19)}<div><strong>Stay informed, stay cautious</strong><p>A copied code can still match. If details look wrong or you suspect a counterfeit, contact the manufacturer and NAFDAC directly.</p></div></div>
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
  try {
    localStorage.setItem(COOKIE_KEY, "essential");
    closeModal();
    showToast("Cookie preferences saved.");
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
        <label>Product name<input name="name" placeholder="e.g. PureSpring Drinking Water" required maxlength="90"/></label>
        <div class="form-row"><label>Company name<input name="company" placeholder="Company or manufacturer" required maxlength="90"/></label><label>Category<select name="category"><option>Beverages</option><option>Food</option><option>Cosmetics</option><option>Medicines</option><option>Household</option><option>Other</option></select></label></div>
        <label>Registration reference <span class="label-hint">Use a placeholder for this demo</span><input name="regNo" placeholder="e.g. NAFDAC-DEMO-005" required maxlength="40"/></label>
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
  renderModal(`<div class="qr-modal-content"><div class="modal-icon">${icon("scan", 21)}</div><span class="eyebrow">BATCH VERIFICATION LABEL</span><h2>${escapeHtml(product?.name || "Product")}</h2><p>${escapeHtml(product?.company || "")} · ${escapeHtml(product?.regNo || "")}</p><div class="qr-loading">Preparing QR code…</div><div class="qr-details"><span>Batch number</span><strong>${escapeHtml(batch.batchNo)}</strong><span>Unique verification code</span><strong class="mono-code">${escapeHtml(batch.code)}</strong></div><p class="qr-warning">${icon("shield", 15)} Demo label only — not an official NAFDAC label.</p><button class="button button-secondary qr-print" data-action="print-qr">${icon("download", 16)} Print batch label</button></div>`, "Batch QR code");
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

function verifyCode(rawCode) {
  const code = rawCode.trim().replace(/^VERIFY:/i, "").trim().toUpperCase();
  const batch = data.batches.find((item) => item.code.toUpperCase() === code || item.batchNo.toUpperCase() === code);
  const result = document.querySelector("#verification-result");
  if (!result) return;
  const product = batch ? getProduct(batch.productId) : null;
  history.unshift({
    code,
    matched: Boolean(batch),
    productName: product?.name || "",
    checkedAt: new Date().toISOString()
  });
  history = history.slice(0, 100);
  saveHistory();
  if (!batch) {
    result.innerHTML = `<div class="result-card result-unknown"><span class="result-icon">${icon("close", 21)}</span><div><span class="result-label">NO MATCH IN THIS DEMO</span><h3>We couldn’t find this batch.</h3><p>Check that the code was entered correctly. This prototype only checks sample records saved in this browser.</p><strong class="result-code">${escapeHtml(code || "No code entered")}</strong></div></div>`;
    return;
  }
  batch.scans = Number(batch.scans || 0) + 1;
  saveData();
  result.innerHTML = `<div class="result-card result-match"><span class="result-icon">${icon("check", 21)}</span><div><span class="result-label">DEMO RECORD MATCHED</span><h3>This code matches a saved batch.</h3><p>Compare the details below with the product and packaging in front of you.</p><div class="result-details"><span>Product</span><strong>${escapeHtml(product?.name || "Unknown product")}</strong><span>Company in demo record</span><strong>${escapeHtml(product?.company || "Not recorded")}</strong><span>Demo registration reference</span><strong>${escapeHtml(product?.regNo || "Not recorded")}</strong><span>Batch / lot number</span><strong>${escapeHtml(batch.batchNo)}</strong><span>Best before / expiry</span><strong>${formatDate(batch.expiry)}</strong></div><div class="result-caution">${icon("shield", 16)} A code match alone cannot confirm authenticity, official registration, or safety.</div></div></div>`;
}

function showToast(message) {
  const root = document.querySelector("#toast-root");
  if (!root) return;
  root.innerHTML = `<div class="toast">${icon("shield", 17)} ${escapeHtml(message)}</div>`;
  window.setTimeout(() => { if (root) root.innerHTML = ""; }, 3400);
}

async function startCamera() {
  const cameraButton = document.querySelector("#camera-view");
  if (!("BarcodeDetector" in window)) {
    showToast("QR camera scanning is not supported in this browser. Enter the code manually.");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Camera access requires HTTPS or localhost. Enter the code manually.");
    return;
  }
  try {
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    activeCamera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
    cameraButton.innerHTML = `<video id="camera-video" autoplay playsinline muted></video><span class="camera-active-label">Point at a product QR code</span><button class="camera-stop" type="button" data-action="stop-camera">Stop camera</button>`;
    const video = document.querySelector("#camera-video");
    video.srcObject = activeCamera;
    await video.play();
    scanLoop = window.setInterval(async () => {
      if (!video.videoWidth || !activeCamera) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length && codes[0].rawValue) {
          stopCamera();
          const codeInput = document.querySelector("#verify-code");
          if (codeInput) codeInput.value = codes[0].rawValue;
          verifyCode(codes[0].rawValue);
        }
      } catch (error) {
        console.error("Could not read a QR code from the camera.", error);
        stopCamera();
        showToast("Could not read that QR code. Please enter the code manually.");
      }
    }, 350);
  } catch (error) {
    console.error("Could not start camera scanning.", error);
    stopCamera();
    showToast(error.name === "NotAllowedError" ? "Camera permission was denied. Enter the code manually." : "Could not start the camera. Enter the code manually.");
  }
}

function stopCamera() {
  if (scanLoop) window.clearInterval(scanLoop);
  scanLoop = null;
  if (activeCamera) activeCamera.getTracks().forEach((track) => track.stop());
  activeCamera = null;
  const view = document.querySelector("#camera-view");
  if (view) view.innerHTML = `<span class="camera-frame"><i></i><i></i><i></i><i></i><span>${icon("camera", 27)}</span></span><strong>Scan a QR code with your camera</strong><small>Camera scanning requires permission and a secure connection.</small>`;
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
  showToast("Batch saved. A unique QR label is ready.");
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
  printWindow.document.write(`<!doctype html><html><head><title>Batch verification label</title><style>body{font:16px Arial,sans-serif;color:#173b31;padding:32px;text-align:center}.label{max-width:380px;margin:0 auto;border:1px solid #dce5df;border-radius:16px;padding:28px}.label img{width:220px;height:220px}.info{display:grid;grid-template-columns:1fr 1fr;text-align:left;gap:12px;padding:18px 0}.info div:nth-child(odd){color:#64736c}.warning{font-size:12px;color:#8a693b;border-top:1px solid #eee;padding-top:16px}</style></head><body><main class="label"><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(company)}</p><img src="${image}" alt="Batch QR code"/><section class="info">${details}</section><p class="warning">Demo label only · Not an official NAFDAC label</p></main><script>window.onload=()=>window.print();</script></body></html>`);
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
  if (action === "google-sign-in") void startGoogleSignIn(target);
  if (action === "resend-verification") {
    pendingAuthEmail = authUser?.email || "";
    pendingAuthNotice = "";
    navigateToView("resendVerification");
  }
  if (action === "show-policy") {
    const isPrivacy = target.dataset.policy === "privacy";
    renderModal(`<h2>${isPrivacy ? "Privacy Policy" : "Terms and Conditions"}</h2><p>${isPrivacy ? "Account details are processed by Supabase when authentication is configured. Appearance preferences and verification history are stored locally in this browser; verification history is not uploaded to your account." : "VeriSure is an independent demonstration. Product records and verification responses shown here are sample data and are not official product or safety determinations."}</p><p>VeriSure is not an official regulatory service. Contact details for this prototype are not configured.</p>`, isPrivacy ? "Privacy Policy" : "Terms and Conditions");
  }
  if (action === "cookie-preferences") renderModal(`<h2>Cookie Preferences</h2><p>This prototype does not use advertising or analytics cookies. Appearance preferences and verification history are stored locally in your browser.</p><label class="cookie-option"><input type="checkbox" checked disabled/> Essential local preferences</label><button class="button button-primary modal-submit" type="button" data-action="save-cookie-preferences">Save preferences</button>`, "Cookie Preferences");
  if (action === "clear-history") {
    history = [];
    saveHistory();
    render();
  }
  if (action === "start-camera") startCamera();
  if (action === "stop-camera") stopCamera();
});

app.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.id === "verify-form") {
    event.preventDefault();
    const submitButton = form.querySelector('[type="submit"]');
    const code = new FormData(form).get("code");
    submitButton.disabled = true;
    form.setAttribute("aria-busy", "true");
    document.querySelector("#verification-result").innerHTML = `<div class="loading-state" role="status">${icon("scan", 18)} Checking the code against available demo records…</div>`;
    window.setTimeout(() => {
      verifyCode(code);
      submitButton.disabled = false;
      form.setAttribute("aria-busy", "false");
    }, 120);
    return;
  }

  const formHandlers = {
    "registration-form": handleRegistration,
    "login-form": handleLogin,
    "forgot-password-form": handleForgotPassword,
    "resend-verification-form": handleResendVerification,
    "complete-profile-form": handleCompleteProfile,
    "profile-form": handleProfileUpdate,
    "phone-otp-form": handlePhoneOtp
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

app.addEventListener("change", (event) => {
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
    }
  }
});

render();
