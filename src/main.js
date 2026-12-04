const STORAGE_KEY = "verisure-demo-records-v1";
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

let data = loadData();
let activeView = "overview";
let searchTerm = "";
let activeCamera = null;
let scanLoop = null;

const app = document.querySelector("#app");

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
    overview: renderOverview,
    products: renderProducts,
    batches: renderBatches,
    verify: renderVerify
  };
  app.innerHTML = `
    <aside class="sidebar">
      <a class="brand" href="#" data-view="overview" aria-label="VeriSure home">
        <span class="brand-mark">${icon("shield", 22)}</span>
        <span class="brand-name">verisure<span>.</span><small>PRODUCT ASSURANCE</small></span>
      </a>
      <div class="workspace-label">WORKSPACE</div>
      <div class="company-switcher"><span class="company-avatar">P</span><span class="company-copy"><strong>PureSpring Beverages</strong><small>Company workspace</small></span>${icon("chevron", 16)}</div>
      <div class="nav-label">MENU</div>
      <nav class="main-nav" aria-label="Main navigation">
        ${navItem("overview", "grid", "Overview")}
        ${navItem("products", "box", "Product registry")}
        ${navItem("batches", "layers", "Batch records", `<span class="nav-count">${data.batches.length}</span>`)}
      </nav>
      <div class="nav-label tools-label">TOOLS</div>
      <nav class="main-nav" aria-label="Verification tools">
        ${navItem("verify", "scan", "Verify a product", '<span class="nav-new">LIVE</span>')}
      </nav>
      <div class="sidebar-bottom">
        <div class="help-card"><span class="help-icon">${icon("shield", 18)}</span><strong>Building safer products</strong><p>Every batch deserves a clear, trustworthy identity.</p><a href="#" data-view="verify">Try product verification ${icon("arrow", 14)}</a></div>
        <div class="profile"><span class="profile-avatar">${PROFILE_INITIALS}</span><span><strong>${PROFILE_NAME}</strong><small>Workspace admin</small></span>${icon("more", 18)}</div>
      </div>
    </aside>
    <main class="main-shell">
      <header class="topbar">
        <div class="breadcrumb"><span>Workspace</span>${icon("chevron", 14)}<strong>${pageTitle()}</strong></div>
        <div class="topbar-actions"><span class="environment-pill"><span></span> DEMO ENVIRONMENT</span><button class="icon-button notification-button" aria-label="Notifications">${icon("bell")}<i></i></button><span class="topbar-divider"></span><span class="today">${getTodayShortLabel()}</span></div>
      </header>
      <section class="page-content">${pages[activeView]()}</section>
      <footer class="app-footer"><span>VeriSure is an independent product-traceability prototype.</span><span>Demo data only · Not affiliated with or endorsed by NAFDAC</span></footer>
    </main>
    <div id="modal-root"></div>
    <div id="toast-root" aria-live="polite"></div>
  `;
}

function navItem(view, glyph, label, badge = "") {
  return `<a class="nav-item ${activeView === view ? "active" : ""}" href="#" data-view="${view}"><span class="nav-icon">${icon(glyph, 19)}</span><span>${label}</span>${badge}</a>`;
}

function pageTitle() {
  return { overview: "Overview", products: "Product registry", batches: "Batch records", verify: "Verify a product" }[activeView];
}

function renderOverview() {
  const totalUnits = data.batches.reduce((sum, batch) => sum + Number(batch.units || 0), 0);
  const totalScans = data.batches.reduce((sum, batch) => sum + Number(batch.scans || 0), 0);
  const recent = [...data.batches].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4);
  return `
    <div class="page-heading">
      <div><div class="eyebrow"><span class="eyebrow-dot"></span> ${getTodayLabel()}</div><h1>${getGreeting()}, ${PROFILE_FIRST_NAME} <span class="wave">✦</span></h1><p class="page-subtitle">Here’s what’s happening across your product portfolio.</p></div>
      <button class="button button-primary" data-action="new-product">${icon("plus", 18)} Register a product</button>
    </div>
    <div class="demo-notice">${icon("shield", 18)}<span><strong>Prototype workspace.</strong> The records below are sample data and are not linked to NAFDAC’s official product register. Do not rely on them to decide whether a real product is safe or registered.</span><button data-action="dismiss-notice" aria-label="Dismiss notice">${icon("close", 16)}</button></div>
    <div class="metrics-grid">
      ${metricCard("Registered products", data.products.length, "Product identities in this workspace", "box", "green", "+2 this month")}
      ${metricCard("Active batches", data.batches.length, `${formatNumber(totalUnits)} units recorded`, "layers", "blue", "Across all products")}
      ${metricCard("Customer scans", formatNumber(totalScans), "Verification lookups in demo", "scan", "violet", "All time")}
      ${metricCard("Flagged batches", "0", "No reports in this demo", "shield", "amber", "Needs review")}
    </div>
    <div class="dashboard-grid">
      <section class="panel recent-panel">
        <div class="panel-heading"><div><h2>Recent batch activity</h2><p>Your latest product runs and their verification codes</p></div><a class="text-link" href="#" data-view="batches">View all ${icon("arrow", 14)}</a></div>
        <div class="table-wrap"><table><thead><tr><th>PRODUCT</th><th>BATCH ID</th><th>CREATED</th><th>UNITS</th><th>STATUS</th><th></th></tr></thead><tbody>${recent.map((batch) => batchRow(batch)).join("")}</tbody></table></div>
      </section>
      <aside class="panel quick-panel"><div class="quick-icon">${icon("scan", 23)}</div><span class="quick-eyebrow">CUSTOMER EXPERIENCE</span><h2>Give every product<br/>a story customers can trust.</h2><p>Customers can scan a batch QR code to view the product details saved in this demo workspace.</p><button class="button button-dark" data-view="verify">${icon("scan", 17)} Try the verifier ${icon("arrow", 15)}</button><div class="quick-foot">${icon("shield", 15)} Product checks are demo-only</div></aside>
    </div>
    <section class="panel products-panel">
      <div class="panel-heading"><div><h2>Your product registry</h2><p>Product identities connected to batch-level verification</p></div><a class="text-link" href="#" data-view="products">Explore products ${icon("arrow", 14)}</a></div>
      <div class="product-list">${data.products.slice(0, 4).map((product, index) => productListItem(product, index)).join("")}</div>
    </section>
  `;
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
    <div class="page-heading verify-heading"><div><div class="eyebrow"><span class="eyebrow-dot"></span> CUSTOMER PRODUCT CHECK</div><h1>Know what you’re buying.</h1><p class="page-subtitle">Scan the QR code on a product or enter its verification code below.</p></div></div>
    <div class="demo-notice">${icon("shield", 18)}<span>This is a demo—not an official NAFDAC service. A match here does not prove a real product is registered, genuine, or safe. Check official NAFDAC channels for reliable guidance.</span><button data-action="dismiss-notice" aria-label="Dismiss notice">${icon("close", 16)}</button></div>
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
  root.innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><button class="modal-close icon-button" data-action="close-modal" aria-label="Close dialog">${icon("close", 19)}</button>${content}</section></div>`;
  root.querySelector(".modal-backdrop").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeModal();
  });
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
}

function verifyCode(rawCode) {
  const code = rawCode.trim().replace(/^VERIFY:/i, "").trim().toUpperCase();
  const batch = data.batches.find((item) => item.code.toUpperCase() === code || item.batchNo.toUpperCase() === code);
  const result = document.querySelector("#verification-result");
  if (!result) return;
  if (!batch) {
    result.innerHTML = `<div class="result-card result-unknown"><span class="result-icon">${icon("close", 21)}</span><div><span class="result-label">NO MATCH IN THIS DEMO</span><h3>We couldn’t find this batch.</h3><p>Check that the code was entered correctly. This prototype only checks sample records saved in this browser.</p><strong class="result-code">${escapeHtml(code || "No code entered")}</strong></div></div>`;
    return;
  }
  const product = getProduct(batch.productId);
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
  const target = event.target.closest("[data-view], [data-action]");
  if (!target) return;
  if (target.dataset.view) {
    event.preventDefault();
    stopCamera();
    activeView = target.dataset.view;
    searchTerm = "";
    render();
    return;
  }
  const action = target.dataset.action;
  if (action === "new-product") openNewBatchModal("new");
  if (action === "new-batch") openNewBatchModal("existing");
  if (action === "close-modal") closeModal();
  if (action === "show-qr") openQrModal(target.dataset.id);
  if (action === "product-menu") {
    activeView = "batches";
    searchTerm = getProduct(target.dataset.id)?.name || "";
    render();
  }
  if (action === "start-camera") startCamera();
  if (action === "stop-camera") stopCamera();
  if (action === "print-qr") handlePrint();
  if (action === "dismiss-notice") target.closest(".demo-notice")?.remove();
});

app.addEventListener("submit", (event) => {
  if (event.target.id === "new-product-form") {
    event.preventDefault();
    createProductAndBatch(event.target);
  }
  if (event.target.id === "verify-form") {
    event.preventDefault();
    verifyCode(new FormData(event.target).get("code"));
  }
});

app.addEventListener("input", (event) => {
  if (event.target.id === "product-search" || event.target.id === "batch-search") {
    searchTerm = event.target.value;
    if (event.target.id === "product-search") document.querySelector("#product-rows").innerHTML = productRows();
    if (event.target.id === "batch-search") {
      const focused = event.target;
      render();
      const replacement = document.querySelector("#batch-search");
      replacement.focus();
      replacement.setSelectionRange(searchTerm.length, searchTerm.length);
    }
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeModal();
    stopCamera();
  }
});

render();
