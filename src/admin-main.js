import "./admin.css";
import {
  supabase,
  supabaseConfigured,
  supabaseConfigurationError
} from "./auth.js";

const app = document.querySelector("#admin-app");
const storageBucket = "verisure-catalog";
const tabs = [
  ["overview", "Overview"],
  ["companies", "Companies"],
  ["products", "Products"],
  ["batches", "Batches & codes"],
  ["announcements", "Announcements"],
  ["cases", "Customer cases"],
  ["audit", "Audit log"]
];
const state = {
  session: null,
  access: "loading",
  accessError: "",
  loadingData: false,
  loadError: "",
  notice: "",
  noticeIsError: false,
  tab: "overview",
  analytics: null,
  locationAnalytics: [],
  companies: [],
  products: [],
  batches: [],
  codes: [],
  notifications: [],
  enquiries: [],
  reports: [],
  audit: [],
  editingCompanyId: "",
  editingProductId: "",
  latestCode: null,
  reportPhotoUrl: ""
};
let sessionGeneration = 0;
let dataGeneration = 0;

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function formatDate(value) {
  return value ? new Date(value).toLocaleString() : "—";
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number(value) || 0);
}

function safeImageUrl(value) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function setNotice(message, isError = false) {
  state.notice = message;
  state.noticeIsError = isError;
}

function render() {
  if (!supabaseConfigured || !supabase) {
    app.innerHTML = `<main class="admin-login-wrap"><section class="admin-login-card"><div class="admin-brand"><span class="admin-brand-mark">V</span><span>VeriSure<small>ADMINISTRATOR PORTAL</small></span></div><h1>Administrator sign in</h1><p>Administrator authentication is unavailable until Supabase is configured.</p><div class="admin-notice error">${escapeHtml(supabaseConfigurationError || "Set the Supabase URL and public client key to continue.")}</div><a class="admin-link" href="/">Return to VeriSure</a></section></main>`;
    return;
  }
  if (state.access === "loading" || state.access === "checking") {
    app.innerHTML = `<main class="admin-loading" role="status">Checking administrator access…</main>`;
    return;
  }
  if (state.access === "anonymous") {
    app.innerHTML = renderLogin();
    return;
  }
  if (state.access === "denied") {
    app.innerHTML = `<main class="admin-login-wrap"><section class="admin-login-card"><div class="admin-brand"><span class="admin-brand-mark">V</span><span>VeriSure<small>ADMINISTRATOR PORTAL</small></span></div><h1>Administrator access required</h1><p>This account is not authorised to access the administrator environment. Ask a project administrator to provision your account.</p>${state.accessError ? `<div class="admin-notice error">${escapeHtml(state.accessError)}</div>` : ""}<div class="admin-actions"><button class="admin-button secondary" type="button" data-action="sign-out">Sign out</button><a class="admin-link" href="/">Customer portal</a></div></section></main>`;
    return;
  }
  if (state.access === "error") {
    app.innerHTML = `<main class="admin-login-wrap"><section class="admin-login-card"><div class="admin-brand"><span class="admin-brand-mark">V</span><span>VeriSure<small>ADMINISTRATOR PORTAL</small></span></div><h1>Could not confirm access</h1><p>The server could not verify your administrator role. No administrator data is displayed.</p><div class="admin-notice error">${escapeHtml(state.accessError)}</div><div class="admin-actions"><button class="admin-button" type="button" data-action="retry-access">Try again</button><button class="admin-button secondary" type="button" data-action="sign-out">Sign out</button></div></section></main>`;
    return;
  }
  app.innerHTML = renderDashboard();
}

function renderLogin() {
  return `<main class="admin-login-wrap"><section class="admin-login-card"><div class="admin-brand"><span class="admin-brand-mark">V</span><span>VeriSure<small>ADMINISTRATOR PORTAL</small></span></div><h1>Administrator sign in</h1><p>Sign in with an authorised administrator account. Administrator access is verified by the backend.</p>${state.notice ? `<div class="admin-notice ${state.noticeIsError ? "error" : ""}" role="${state.noticeIsError ? "alert" : "status"}">${escapeHtml(state.notice)}</div>` : ""}<form class="admin-form" data-admin-form="login"><label>Email address<input name="email" type="email" required autocomplete="username"/></label><label>Password<input name="password" type="password" required autocomplete="current-password"/></label><button class="admin-button" type="submit">Sign in securely</button></form><p class="admin-login-foot">Administrator accounts are provisioned by a project owner. This portal does not offer customer registration or role changes.</p><a class="admin-link" href="/">Return to customer portal</a></section></main>`;
}

function renderDashboard() {
  const activeTab = tabs.find(([key]) => key === state.tab) ? state.tab : "overview";
  return `<div class="admin-page"><header class="admin-topbar"><a class="admin-brand" href="/admin.html"><span class="admin-brand-mark">V</span><span>VeriSure<small>SECURE ADMINISTRATION</small></span></a><div class="admin-user"><span>${escapeHtml(state.session?.user?.email || "Administrator")}</span><button type="button" data-action="sign-out">Sign out</button></div></header><div class="admin-layout"><nav class="admin-nav" aria-label="Administrator sections">${tabs.map(([key, label]) => `<button type="button" data-tab="${key}" ${activeTab === key ? 'aria-current="page"' : ""}>${label}</button>`).join("")}</nav><main class="admin-main">${state.notice ? `<div class="admin-notice ${state.noticeIsError ? "error" : ""}" role="${state.noticeIsError ? "alert" : "status"}">${escapeHtml(state.notice)}</div>` : ""}${state.loadingData ? `<section class="admin-card admin-loading" role="status">Loading protected administrator data…</section>` : state.loadError ? `<section class="admin-card"><h2>Administrator data unavailable</h2><p class="admin-notice error">${escapeHtml(state.loadError)}</p><button class="admin-button" type="button" data-action="refresh">Retry</button></section>` : renderTab(activeTab)}</main></div></div>${state.reportPhotoUrl ? `<div class="admin-photo-backdrop" role="dialog" aria-modal="true" aria-label="Private counterfeit report photo"><button class="admin-button secondary" type="button" data-action="close-report-photo">Close photo</button><img src="${escapeHtml(state.reportPhotoUrl)}" alt="Private customer-submitted report photograph"/></div>` : ""}`;
}

function renderTab(tab) {
  if (tab === "companies") return renderCompanies();
  if (tab === "products") return renderProducts();
  if (tab === "batches") return renderBatches();
  if (tab === "announcements") return renderAnnouncements();
  if (tab === "cases") return renderCases();
  if (tab === "audit") return renderAudit();
  return renderOverview();
}

function renderHeading(title, subtitle) {
  return `<div class="admin-heading"><div><div class="admin-eyebrow">VERISURE ADMINISTRATION</div><h1>${title}</h1><p>${subtitle}</p></div><button class="admin-button secondary" type="button" data-action="refresh">Refresh data</button></div>`;
}

function renderOverview() {
  const metrics = [
    ["Registered customers", state.analytics.total_customers],
    ["Registered companies", state.analytics.total_companies],
    ["Registered products", state.analytics.total_products],
    ["Verification scans (retained)", state.analytics.total_scans],
    ["Successful verifications", state.analytics.successful_verifications],
    ["Suspicious attempts", state.analytics.suspicious_attempts],
    ["Unrecognised attempts", state.analytics.unrecognised_attempts]
  ];
  const topProducts = Array.isArray(state.analytics.most_scanned_products)
    ? state.analytics.most_scanned_products
    : [];
  const locations = state.locationAnalytics;
  return `${renderHeading("Administrator overview", "Live totals from the protected database. Verification records are retained for 365 days.")}<section class="admin-stats">${metrics.map(([label, value]) => `<article class="admin-stat"><span>${escapeHtml(label)}</span><strong>${formatNumber(value)}</strong></article>`).join("")}</section><section class="admin-card"><h2>Most frequently scanned products</h2>${topProducts.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>PRODUCT</th><th>COMPANY</th><th>SCANS</th></tr></thead><tbody>${topProducts.map((item) => `<tr><td><strong>${escapeHtml(item.product_name)}</strong></td><td>${escapeHtml(item.company_name || "—")}</td><td>${formatNumber(item.scan_count)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="admin-empty">No registered products have been scanned yet.</div>`}</section><section class="admin-card"><h2>Approximate verification network country</h2><p>Aggregated, opt-in country codes from network headers; these do not show where products were made or a precise customer location.</p>${locations.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>COUNTRY CODE</th><th>SCANS</th><th>SUSPICIOUS</th></tr></thead><tbody>${locations.map((item) => `<tr><td><code>${escapeHtml(item.country_code)}</code></td><td>${formatNumber(item.total_scans)}</td><td>${formatNumber(item.suspicious_scans)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="admin-empty">No opt-in approximate country data is available.</div>`}</section>`;
}

function renderCompanies() {
  const company = state.companies.find((item) => item.id === state.editingCompanyId) || null;
  const logo = safeImageUrl(company?.logo_url);
  return `${renderHeading("Companies", "Register and maintain manufacturer records and logos.")}<section class="admin-card"><h2>${company ? "Edit company" : "Register company"}</h2><form class="admin-form" data-admin-form="company" data-id="${escapeHtml(company?.id || "")}"><div class="admin-form-grid"><label>Company name<input name="name" required maxlength="160" value="${escapeHtml(company?.name || "")}"/></label><label>Registration number<input name="registration_number" maxlength="80" value="${escapeHtml(company?.registration_number || "")}"/></label><label>Website URL<input name="website_url" type="url" placeholder="https://" value="${escapeHtml(company?.website_url || "")}"/></label><label>Contact email<input name="contact_email" type="email" value="${escapeHtml(company?.contact_email || "")}"/></label></div><label>Company description<textarea name="description" maxlength="4000">${escapeHtml(company?.description || "")}</textarea></label><label>Company logo<input name="image" type="file" accept="image/png,image/jpeg,image/webp"/></label>${logo ? `<img class="admin-thumb" src="${escapeHtml(logo)}" alt="Current company logo"/>` : ""}<label class="admin-checkbox"><input name="is_active" type="checkbox" ${company?.is_active === false ? "" : "checked"}/> Company is active</label><div class="admin-actions"><button class="admin-button" type="submit">${company ? "Save company" : "Register company"}</button>${company ? `<button class="admin-button secondary" type="button" data-action="cancel-edit">Cancel</button>` : ""}</div></form></section><section class="admin-card"><h2>Registered companies</h2>${state.companies.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>COMPANY</th><th>REGISTRATION</th><th>PRODUCTS</th><th>STATUS</th><th></th></tr></thead><tbody>${state.companies.map((item) => `<tr><td><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.contact_email || "")}</small></td><td>${escapeHtml(item.registration_number || "—")}</td><td>${state.products.filter((product) => product.company_id === item.id).length}</td><td><span class="admin-status ${item.is_active ? "" : "inactive"}">${item.is_active ? "Active" : "Inactive"}</span></td><td><button class="admin-button secondary small" type="button" data-action="edit-company" data-id="${escapeHtml(item.id)}">Edit</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="admin-empty">No companies have been registered.</div>`}</section>`;
}

function renderProducts() {
  const product = state.products.find((item) => item.id === state.editingProductId) || null;
  const companies = state.companies.filter((item) => item.is_active);
  const companyOptions = companies.map((item) => `<option value="${escapeHtml(item.id)}" ${product?.company_id === item.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("");
  const image = safeImageUrl(product?.product_image_url);
  return `${renderHeading("Products", "Manage registered product details and images.")}${!companies.length ? `<div class="admin-notice">Register an active company before adding a product.</div>` : ""}<section class="admin-card"><h2>${product ? "Edit product" : "Register product"}</h2><form class="admin-form" data-admin-form="product" data-id="${escapeHtml(product?.id || "")}"><div class="admin-form-grid"><label>Product name<input name="name" required maxlength="160" value="${escapeHtml(product?.name || "")}"/></label><label>Company<select name="company_id" required><option value="">Select a company</option>${companyOptions}</select></label><label>Category<input name="category" required maxlength="80" value="${escapeHtml(product?.category || "")}"/></label><label>Registration number<input name="registration_number" maxlength="80" value="${escapeHtml(product?.registration_number || "")}"/></label></div><label>Product description<textarea name="description" maxlength="4000">${escapeHtml(product?.description || "")}</textarea></label><label>Product image<input name="image" type="file" accept="image/png,image/jpeg,image/webp"/></label>${image ? `<img class="admin-thumb" src="${escapeHtml(image)}" alt="Current product image"/>` : ""}<label class="admin-checkbox"><input name="is_active" type="checkbox" ${product?.is_active === false ? "" : "checked"}/> Product is active</label><div class="admin-actions"><button class="admin-button" type="submit" ${companies.length ? "" : "disabled"}>${product ? "Save product" : "Register product"}</button>${product ? `<button class="admin-button secondary" type="button" data-action="cancel-edit">Cancel</button>` : ""}</div></form></section><section class="admin-card"><h2>Registered products</h2>${state.products.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>PRODUCT</th><th>COMPANY</th><th>CATEGORY</th><th>CODES</th><th>STATUS</th><th></th></tr></thead><tbody>${state.products.map((item) => { const companyItem = state.companies.find((entry) => entry.id === item.company_id); const imageUrl = safeImageUrl(item.product_image_url); return `<tr><td>${imageUrl ? `<img class="admin-thumb" src="${escapeHtml(imageUrl)}" alt=""/>` : ""}<strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.registration_number || "")}</small></td><td>${escapeHtml(companyItem?.name || item.manufacturer || "—")}</td><td>${escapeHtml(item.category)}</td><td>${state.codes.filter((code) => code.product_id === item.id).length}</td><td><span class="admin-status ${item.is_active ? "" : "inactive"}">${item.is_active ? "Active" : "Inactive"}</span></td><td><button class="admin-button secondary small" type="button" data-action="edit-product" data-id="${escapeHtml(item.id)}">Edit</button></td></tr>`; }).join("")}</tbody></table></div>` : `<div class="admin-empty">No products have been registered.</div>`}</section>`;
}

function renderBatches() {
  const products = state.products.filter((item) => item.is_active);
  const options = products.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("");
  const latest = state.latestCode
    ? `<div class="admin-inline-code"><div><strong>New verification code — copy it now</strong><br/><code>${escapeHtml(state.latestCode.code)}</code><small>This value is shown once and is not stored in readable form.</small></div><button class="admin-button secondary small" type="button" data-action="copy-code">Copy</button></div>`
    : "";
  return `${renderHeading("Batches and verification codes", "Register batches and issue one-time-displayed unique codes.")}${latest}<section class="admin-card"><h2>Register product batch</h2>${products.length ? `<form class="admin-form" data-admin-form="batch"><div class="admin-form-grid"><label>Product<select name="product_id" required><option value="">Select a product</option>${options}</select></label><label>Batch number<input name="batch_number" required maxlength="100"/></label><label>Serial number (optional)<input name="serial_number" maxlength="100"/></label></div><button class="admin-button" type="submit">Register batch</button></form>` : `<div class="admin-empty">Add an active product before registering a batch.</div>`}</section><section class="admin-card"><h2>Registered batches</h2>${state.batches.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>PRODUCT</th><th>BATCH</th><th>SERIAL</th><th>STATUS</th><th></th></tr></thead><tbody>${state.batches.map((batch) => { const product = state.products.find((item) => item.id === batch.product_id); return `<tr><td>${escapeHtml(product?.name || "Product unavailable")}</td><td>${escapeHtml(batch.batch_number)}</td><td>${escapeHtml(batch.serial_number || "—")}</td><td><span class="admin-status ${batch.is_active ? "" : "inactive"}">${batch.is_active ? "Active" : "Inactive"}</span></td><td><button class="admin-button small" type="button" data-action="generate-code" data-id="${escapeHtml(batch.id)}" ${batch.is_active && product?.is_active ? "" : "disabled"}>Generate code</button></td></tr>`; }).join("")}</tbody></table></div>` : `<div class="admin-empty">No batches have been registered.</div>`}</section><section class="admin-card"><h2>Verification codes</h2>${state.codes.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>PRODUCT / BATCH</th><th>CODE ID</th><th>CHECKS</th><th>LAST CHECK</th><th>STATUS</th><th></th></tr></thead><tbody>${state.codes.map((code) => { const product = state.products.find((item) => item.id === code.product_id); const batch = state.batches.find((item) => item.id === code.batch_id); return `<tr><td>${escapeHtml(product?.name || "Product unavailable")}<small>${escapeHtml(batch?.batch_number || code.batch_or_serial || "—")}</small></td><td><code>${escapeHtml(code.id.slice(0, 8))}…</code></td><td>${formatNumber(code.verification_count)}</td><td>${formatDate(code.last_verified_at)}</td><td><span class="admin-status ${code.is_flagged || !code.is_active ? "flagged" : ""}">${code.is_flagged ? "Flagged" : code.is_active ? "Active" : "Disabled"}</span></td><td>${code.is_active ? `<button class="admin-button danger small" type="button" data-action="disable-code" data-id="${escapeHtml(code.id)}">Flag & disable</button>` : "—"}</td></tr>`; }).join("")}</tbody></table></div>` : `<div class="admin-empty">No verification codes have been generated.</div>`}</section>`;
}

function renderAnnouncements() {
  const companyOptions = state.companies.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("");
  return `${renderHeading("Company announcements", "Draft and publish customer-facing company updates.")}<section class="admin-card"><h2>New announcement</h2><form class="admin-form" data-admin-form="announcement"><div class="admin-form-grid"><label>Title<input name="title" required maxlength="160"/></label><label>Company (optional)<select name="company_id"><option value="">VeriSure announcement</option>${companyOptions}</select></label></div><label>Announcement<textarea name="body" required maxlength="8000"></textarea></label><label class="admin-checkbox"><input name="is_published" type="checkbox"/> Publish immediately</label><button class="admin-button" type="submit">Save announcement</button></form></section><section class="admin-card"><h2>Announcements</h2>${state.notifications.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>ANNOUNCEMENT</th><th>COMPANY</th><th>STATUS</th><th>DATE</th><th></th></tr></thead><tbody>${state.notifications.map((item) => { const company = state.companies.find((entry) => entry.id === item.company_id); return `<tr><td><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.body)}</small></td><td>${escapeHtml(company?.name || "VeriSure")}</td><td><span class="admin-status ${item.is_published ? "" : "pending"}">${item.is_published ? "Published" : "Draft"}</span></td><td>${formatDate(item.published_at || item.created_at)}</td><td><button class="admin-button secondary small" type="button" data-action="toggle-announcement" data-id="${escapeHtml(item.id)}" data-published="${String(item.is_published)}">${item.is_published ? "Unpublish" : "Publish"}</button></td></tr>`; }).join("")}</tbody></table></div>` : `<div class="admin-empty">No announcements have been created.</div>`}</section>`;
}

function renderCases() {
  const enquiries = state.enquiries.length
    ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>SUBJECT / MESSAGE</th><th>CUSTOMER</th><th>DATE</th><th>STATUS</th></tr></thead><tbody>${state.enquiries.map((item) => `<tr><td><strong>${escapeHtml(item.subject)}</strong><small>${escapeHtml(item.message)}</small></td><td>${escapeHtml(item.customer_name || "Customer")}<small><a href="mailto:${escapeHtml(item.customer_email || "")}">${escapeHtml(item.customer_email || "No email supplied")}</a></small><code>${escapeHtml(item.customer_id.slice(0, 8))}…</code></td><td>${formatDate(item.created_at)}</td><td>${renderCaseStatusSelect("enquiry", item.id, item.status, ["OPEN", "IN_PROGRESS", "CLOSED"])}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="admin-empty">No customer enquiries have been received.</div>`;
  const reports = state.reports.length
    ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>REPORT</th><th>CUSTOMER ID</th><th>DATE</th><th>STATUS</th></tr></thead><tbody>${state.reports.map((item) => { const linkedProduct = state.products.find((product) => product.id === item.product_id); return `<tr><td><strong>${escapeHtml(item.product_name || linkedProduct?.name || "Product not specified")}</strong><small>${escapeHtml(item.description)}</small><small>Verification reference: ${item.verification_code_id ? `${escapeHtml(item.verification_code_id.slice(0, 8))}…` : "No registered code match"}</small>${item.photo_path ? `<button class="admin-button secondary small" type="button" data-action="view-report-photo" data-path="${escapeHtml(item.photo_path)}">View private photo</button>` : ""}</td><td><code>${escapeHtml(item.customer_id.slice(0, 8))}…</code></td><td>${formatDate(item.created_at)}</td><td>${renderCaseStatusSelect("report", item.id, item.status, ["OPEN", "IN_REVIEW", "RESOLVED"])}</td></tr>`; }).join("")}</tbody></table></div>`
    : `<div class="admin-empty">No counterfeit reports have been submitted.</div>`;
  return `${renderHeading("Customer cases", "Private enquiries and counterfeit reports are visible to authorised administrators only. Verification codes are stored as digests, not readable text.")}<section class="admin-card"><h2>Customer enquiries</h2>${enquiries}</section><section class="admin-card"><h2>Counterfeit reports</h2>${reports}</section>`;
}

function renderCaseStatusSelect(type, id, status, options) {
  return `<select class="admin-filter" data-case-type="${type}" data-id="${escapeHtml(id)}">${options.map((option) => `<option value="${option}" ${status === option ? "selected" : ""}>${option.replace("_", " ")}</option>`).join("")}</select>`;
}

function renderAudit() {
  return `${renderHeading("Audit log", "Recent administrator changes. Sensitive content and customer messages are not copied into the log.")}<section class="admin-card"><h2>Recent administrative activity</h2>${state.audit.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>TIME</th><th>ADMIN</th><th>ACTION</th><th>ENTITY</th><th>RECORD</th></tr></thead><tbody>${state.audit.map((item) => `<tr><td>${formatDate(item.created_at)}</td><td><code>${item.actor_id ? `${escapeHtml(item.actor_id.slice(0, 8))}…` : "System"}</code></td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.entity_type)}</td><td><code>${item.entity_id ? `${escapeHtml(item.entity_id.slice(0, 8))}…` : "—"}</code></td></tr>`).join("")}</tbody></table></div>` : `<div class="admin-empty">No administrator changes have been recorded.</div>`}</section>`;
}

async function queryData(query, label, expectArray = true) {
  const { data, error } = await query;
  if (error) throw new Error(`${label}: ${error.message}`);
  if (expectArray && !Array.isArray(data)) throw new Error(`${label}: the server returned an invalid response.`);
  return data;
}

async function loadAdminData() {
  if (state.access !== "allowed") return;
  const generation = ++dataGeneration;
  state.loadingData = true;
  state.loadError = "";
  render();
  try {
    const [
      analytics,
      locationAnalytics,
      companies,
      products,
      batches,
      codes,
      notifications,
      enquiries,
      reports,
      audit
    ] = await Promise.all([
      queryData(supabase.rpc("get_admin_analytics"), "Analytics", false),
      queryData(supabase.rpc("get_admin_verification_locations"), "Verification location analytics", false),
      queryData(supabase.from("companies").select("id,name,registration_number,description,logo_url,website_url,contact_email,is_active,created_at,updated_at").order("name").limit(1000), "Companies"),
      queryData(supabase.from("registered_products").select("id,company_id,name,manufacturer,category,registration_number,description,product_image_url,is_active,created_at,updated_at").order("name").limit(1000), "Products"),
      queryData(supabase.from("product_batches").select("id,product_id,batch_number,serial_number,is_active,created_at,updated_at").order("created_at", { ascending: false }).limit(1000), "Product batches"),
      queryData(supabase.from("verification_codes").select("id,product_id,batch_id,batch_or_serial,is_flagged,verification_count,is_active,created_at,last_verified_at,created_by").order("created_at", { ascending: false }).limit(1000), "Verification codes"),
      queryData(supabase.from("notifications").select("id,company_id,title,body,is_published,published_at,created_at").order("created_at", { ascending: false }).limit(500), "Announcements"),
      queryData(supabase.from("customer_enquiries").select("id,customer_id,customer_name,customer_email,subject,message,status,created_at").order("created_at", { ascending: false }).limit(500), "Customer enquiries"),
      queryData(supabase.from("counterfeit_reports").select("id,customer_id,product_id,verification_code_id,description,status,created_at,product_name,photo_path").order("created_at", { ascending: false }).limit(500), "Counterfeit reports"),
      queryData(supabase.from("audit_logs").select("id,actor_id,action,entity_type,entity_id,created_at").order("created_at", { ascending: false }).limit(100), "Audit log")
    ]);
    if (generation !== dataGeneration) return;
    if (!analytics || typeof analytics !== "object" || !Array.isArray(analytics.most_scanned_products) || !Array.isArray(locationAnalytics)) {
      throw new Error("Analytics: the server returned an invalid response.");
    }
    Object.assign(state, { analytics, locationAnalytics, companies, products, batches, codes, notifications, enquiries, reports, audit });
  } catch (error) {
    if (generation !== dataGeneration) return;
    console.error("Could not load protected administrator data.", error);
    state.loadError = error.message || "Administrator data could not be loaded.";
  } finally {
    if (generation === dataGeneration) {
      state.loadingData = false;
      render();
    }
  }
}

async function evaluateSession(session) {
  const generation = ++sessionGeneration;
  state.session = session;
  state.accessError = "";
  state.loadError = "";
  state.latestCode = null;
  if (!session) {
    state.access = "anonymous";
    state.loadingData = false;
    render();
    return;
  }

  state.access = "checking";
  state.loadingData = false;
  render();
  let data;
  let error;
  try {
    const result = await supabase.rpc("is_admin");
    data = result.data;
    error = result.error;
  } catch (requestError) {
    if (generation !== sessionGeneration) return;
    state.access = "error";
    state.accessError = requestError.message || "Administrator access could not be verified.";
    render();
    return;
  }
  if (generation !== sessionGeneration) return;
  if (error) {
    state.access = "error";
    state.accessError = `Administrator access could not be verified. Apply the administrator database migration and try again. ${error.message}`;
    render();
    return;
  }
  if (data !== true) {
    state.access = "denied";
    render();
    return;
  }
  state.access = "allowed";
  await loadAdminData();
}

async function loadImage(form, subfolder, currentUrl) {
  const file = form.querySelector('input[name="image"]')?.files?.[0];
  if (!file) return currentUrl || null;
  const supportedTypes = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  };
  if (!supportedTypes[file.type] || file.size > 5 * 1024 * 1024) {
    throw new Error("Choose a JPEG, PNG, or WebP image no larger than 5 MB.");
  }
  const path = `${subfolder}/${crypto.randomUUID()}.${supportedTypes[file.type]}`;
  const { error } = await supabase.storage.from(storageBucket).upload(path, file, {
    contentType: file.type,
    upsert: false
  });
  if (error) throw new Error(`Image upload failed: ${error.message}`);
  return supabase.storage.from(storageBucket).getPublicUrl(path).data.publicUrl;
}

async function handleFormSubmit(form) {
  const button = form.querySelector('[type="submit"]');
  if (button) button.disabled = true;
  setNotice("");
  try {
    const values = new FormData(form);
    const id = form.dataset.id;
    if (form.dataset.adminForm === "login") {
      const { error } = await supabase.auth.signInWithPassword({
        email: String(values.get("email") || "").trim().toLowerCase(),
        password: String(values.get("password") || "")
      });
      if (error) throw error;
      return;
    }
    if (form.dataset.adminForm === "company") {
      const existing = state.companies.find((item) => item.id === id);
      const logoUrl = await loadImage(form, "companies", existing?.logo_url);
      const payload = {
        name: String(values.get("name") || "").trim(),
        registration_number: String(values.get("registration_number") || "").trim() || null,
        description: String(values.get("description") || "").trim(),
        website_url: String(values.get("website_url") || "").trim() || null,
        contact_email: String(values.get("contact_email") || "").trim().toLowerCase() || null,
        logo_url: logoUrl,
        is_active: Boolean(values.get("is_active"))
      };
      const result = id
        ? await supabase.from("companies").update(payload).eq("id", id)
        : await supabase.from("companies").insert(payload);
      if (result.error) throw result.error;
      state.editingCompanyId = "";
      setNotice(id ? "Company updated." : "Company registered.");
    } else if (form.dataset.adminForm === "product") {
      const existing = state.products.find((item) => item.id === id);
      const company = state.companies.find((item) => item.id === values.get("company_id"));
      if (!company || !company.is_active) throw new Error("Choose an active registered company.");
      const imageUrl = await loadImage(form, "products", existing?.product_image_url);
      const payload = {
        company_id: company.id,
        name: String(values.get("name") || "").trim(),
        manufacturer: company.name,
        category: String(values.get("category") || "").trim(),
        registration_number: String(values.get("registration_number") || "").trim() || null,
        description: String(values.get("description") || "").trim(),
        product_image_url: imageUrl,
        is_active: Boolean(values.get("is_active"))
      };
      const result = id
        ? await supabase.from("registered_products").update(payload).eq("id", id)
        : await supabase.from("registered_products").insert(payload);
      if (result.error) throw result.error;
      state.editingProductId = "";
      setNotice(id ? "Product updated." : "Product registered.");
    } else if (form.dataset.adminForm === "batch") {
      const product = state.products.find((item) => item.id === values.get("product_id"));
      if (!product?.is_active) throw new Error("Choose an active registered product.");
      const { error } = await supabase.from("product_batches").insert({
        product_id: product.id,
        batch_number: String(values.get("batch_number") || "").trim(),
        serial_number: String(values.get("serial_number") || "").trim() || null
      });
      if (error) throw error;
      setNotice("Product batch registered.");
    } else if (form.dataset.adminForm === "announcement") {
      const isPublished = Boolean(values.get("is_published"));
      const { error } = await supabase.from("notifications").insert({
        company_id: String(values.get("company_id") || "") || null,
        title: String(values.get("title") || "").trim(),
        body: String(values.get("body") || "").trim(),
        is_published: isPublished,
        published_at: isPublished ? new Date().toISOString() : null
      });
      if (error) throw error;
      setNotice(isPublished ? "Announcement published." : "Announcement saved as a draft.");
    }
    await loadAdminData();
  } catch (error) {
    console.error("Administrator action failed.", error);
    setNotice(error.message || "The administrator action failed.", true);
    render();
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

async function handleAction(action, target) {
  if (action === "sign-out") {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch (error) {
      console.error("Administrator sign-out failed.", error);
      setNotice(error.message || "Sign out failed.", true);
      render();
    }
    return;
  }
  if (action === "retry-access") {
    await evaluateSession(state.session);
    return;
  }
  if (action === "refresh") {
    await loadAdminData();
    return;
  }
  if (action === "view-report-photo") {
    try {
      const { data, error } = await supabase.storage
        .from("customer-reports")
        .createSignedUrl(target.dataset.path, 60);
      if (error) throw error;
      if (!data?.signedUrl) throw new Error("The photo service returned an invalid response.");
      state.reportPhotoUrl = data.signedUrl;
      render();
    } catch (error) {
      console.error("Could not open the private report photo.", error);
      setNotice(error.message || "The report photo could not be opened.", true);
      render();
    }
    return;
  }
  if (action === "close-report-photo") {
    state.reportPhotoUrl = "";
    render();
    return;
  }
  if (action === "edit-company") {
    state.editingCompanyId = target.dataset.id;
    state.tab = "companies";
    render();
    return;
  }
  if (action === "edit-product") {
    state.editingProductId = target.dataset.id;
    state.tab = "products";
    render();
    return;
  }
  if (action === "cancel-edit") {
    state.editingCompanyId = "";
    state.editingProductId = "";
    render();
    return;
  }
  if (action === "generate-code") {
    if (!window.confirm("Generate a new unique verification code for this batch? It will be displayed only once.")) return;
    target.disabled = true;
    try {
      const { data, error } = await supabase.rpc("create_verification_code", { p_batch_id: target.dataset.id });
      if (error) throw error;
      if (!data || typeof data.code !== "string" || typeof data.id !== "string") {
        throw new Error("The server did not return a valid one-time verification code.");
      }
      state.latestCode = data;
      state.tab = "batches";
      setNotice("Unique verification code generated. Copy and save it now; it cannot be retrieved again.");
      await loadAdminData();
    } catch (error) {
      console.error("Could not generate the verification code.", error);
      setNotice(error.message || "Code generation failed.", true);
      render();
    } finally {
      if (target.isConnected) target.disabled = false;
    }
    return;
  }
  if (action === "disable-code") {
    if (!window.confirm("Flag and disable this code? Future checks will be marked suspicious.")) return;
    target.disabled = true;
    try {
      const { error } = await supabase.from("verification_codes").update({
        is_active: false,
        is_flagged: true
      }).eq("id", target.dataset.id);
      if (error) throw error;
      setNotice("Verification code flagged and disabled.");
      await loadAdminData();
    } catch (error) {
      console.error("Could not disable the verification code.", error);
      setNotice(error.message || "Could not disable the code.", true);
      render();
    } finally {
      if (target.isConnected) target.disabled = false;
    }
    return;
  }
  if (action === "toggle-announcement") {
    target.disabled = true;
    try {
      const published = target.dataset.published !== "true";
      const { error } = await supabase.from("notifications").update({
        is_published: published,
        published_at: published ? new Date().toISOString() : null
      }).eq("id", target.dataset.id);
      if (error) throw error;
      setNotice(published ? "Announcement published." : "Announcement unpublished.");
      await loadAdminData();
    } catch (error) {
      console.error("Could not update the announcement.", error);
      setNotice(error.message || "Could not update the announcement.", true);
      render();
    } finally {
      if (target.isConnected) target.disabled = false;
    }
    return;
  }
  if (action === "copy-code") {
    if (!state.latestCode?.code || !navigator.clipboard) {
      setNotice("Clipboard access is unavailable. Select and copy the displayed code.", true);
      render();
      return;
    }
    try {
      await navigator.clipboard.writeText(state.latestCode.code);
      setNotice("Verification code copied.");
      render();
    } catch (error) {
      console.error("Could not copy the generated code.", error);
      setNotice("Clipboard access was denied. Select and copy the displayed code.", true);
      render();
    }
  }
}

async function updateCaseStatus(select) {
  const table = select.dataset.caseType === "enquiry" ? "customer_enquiries" : "counterfeit_reports";
  select.disabled = true;
  try {
    const { error } = await supabase.from(table).update({ status: select.value }).eq("id", select.dataset.id);
    if (error) throw error;
    setNotice("Customer case status updated.");
    await loadAdminData();
  } catch (error) {
    console.error("Could not update the customer case.", error);
    setNotice(error.message || "Could not update the customer case.", true);
    render();
  } finally {
    if (select.isConnected) select.disabled = false;
  }
}

app.addEventListener("click", (event) => {
  const target = event.target instanceof Element
    ? event.target.closest("[data-tab], [data-action]")
    : null;
  if (!target) return;
  if (target.dataset.tab) {
    if (state.tab === "batches" && target.dataset.tab !== "batches") state.latestCode = null;
    state.tab = target.dataset.tab;
    state.editingCompanyId = "";
    state.editingProductId = "";
    render();
    return;
  }
  void handleAction(target.dataset.action, target);
});

app.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.adminForm) return;
  event.preventDefault();
  void handleFormSubmit(form);
});

app.addEventListener("change", (event) => {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.dataset.caseType) {
    void updateCaseStatus(target);
  }
});

if (supabaseConfigured && supabase) {
  let initialSessionHandled = false;
  const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === "INITIAL_SESSION") {
      if (initialSessionHandled) return;
      initialSessionHandled = true;
      void evaluateSession(session);
      return;
    }
    if (event === "TOKEN_REFRESHED" && state.session?.user?.id === session?.user?.id) {
      state.session = session;
      return;
    }
    void evaluateSession(session);
  });
  supabase.auth.getSession().then(({ data, error }) => {
    if (initialSessionHandled) return;
    initialSessionHandled = true;
    if (error) {
      console.error("Could not restore the administrator session.", error);
      state.access = "error";
      state.accessError = error.message || "The administrator session could not be restored.";
      render();
      return;
    }
    void evaluateSession(data.session);
  }).catch((error) => {
    console.error("Could not initialize administrator authentication.", error);
    state.access = "error";
    state.accessError = error.message || "Administrator authentication could not be initialized.";
    render();
  });
  window.addEventListener("pagehide", () => authListener.subscription.unsubscribe(), { once: true });
} else {
  render();
}
