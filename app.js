const app = document.querySelector("#app");

const state = {
  user: null,
  authMode: "login",
  view: "dashboard",
  dashboard: null,
  product: null,
  productTab: "overview",
  shares: [],
  providers: null,
  busy: false
};

const icons = {
  phone: "▣", laptop: "▤", appliance: "◈", accessory: "◇", other: "◌",
  dashboard: "◫", products: "▤", providers: "⌖", privacy: "◌", add: "+", export: "↗"
};

function escapeHtml(value = "") {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  })[character]);
}

function formatDate(value, options = { day: "numeric", month: "short", year: "numeric" }) {
  if (!value) return "Not recorded";
  const text = String(value);
  // Date-only values get a midday time so no zone can shift the day; timestamps show in local time.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00` : text);
  return Number.isNaN(date.getTime()) ? "Not recorded" : new Intl.DateTimeFormat(undefined, options).format(date);
}

// Today in the user's own time zone (toISOString() would give the UTC date).
function localDate(date = new Date()) {
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDateTime(value) {
  if (!value) return "No expiry";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "No expiry" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatMoney(value) {
  return typeof value === "number" ? new Intl.NumberFormat(undefined, { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value) : "";
}

function productIcon(category) {
  const normalised = String(category || "").toLowerCase();
  if (normalised.includes("phone")) return icons.phone;
  if (normalised.includes("laptop") || normalised.includes("computer")) return icons.laptop;
  if (normalised.includes("appliance")) return icons.appliance;
  if (normalised.includes("accessor")) return icons.accessory;
  return icons.other;
}

function resetSession() {
  Object.assign(state, { user: null, authMode: "login", view: "dashboard", dashboard: null, product: null, productTab: "overview", shares: [], providers: null });
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // A 401 while signed in means the session is gone (12-hour limit or a server restart).
    if (response.status === 401 && state.user) {
      resetSession();
      render();
      setToast("Your session ended. Please sign in again.", "error");
    }
    throw new Error(data.error || "The request could not be completed.");
  }
  return data;
}

// The toast lives outside #app, so showing or hiding it never re-renders the page.
function setToast(message, type = "success") {
  const region = document.querySelector("#toast-region");
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "error" : ""}`;
  toast.textContent = message;
  region.replaceChildren(toast);
  window.clearTimeout(setToast.timer);
  setToast.timer = window.setTimeout(() => region.replaceChildren(), 4200);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function brand() {
  return `<a class="brand" href="/" data-brand aria-label="ReLife home"><span class="brand-mark" aria-hidden="true">↗</span><span>ReLife</span></a>`;
}

function sourcePill(source) {
  const label = source?.label || "Not recorded";
  return `<span class="source">${escapeHtml(label)}</span>`;
}

function statusPill(status) {
  const map = { Active: "status-active", "Ending soon": "status-soon", Expired: "status-expired" };
  return `<span class="status ${map[status] || "status-neutral"}">${escapeHtml(status || "Not recorded")}</span>`;
}

function appShell(content, title, description, actions = "") {
  const nav = [
    ["dashboard", icons.dashboard, "Overview"],
    ["products", icons.products, "Products"],
    ["providers", icons.providers, "Service directory"],
    ["privacy", icons.privacy, "Privacy & account"]
  ];
  return `
    <div class="app-shell">
      <aside class="sidebar">
        ${brand()}
        <nav class="nav" aria-label="Main navigation">
          ${nav.map(([view, icon, label]) => `<button class="nav-link ${state.view === view || (state.view.startsWith("product") && view === "products") ? "is-active" : ""}" data-nav="${view}"><span class="nav-icon" aria-hidden="true">${icon}</span>${label}</button>`).join("")}
        </nav>
        <div class="sidebar-bottom">
          <div class="account-chip"><strong>${escapeHtml(state.user.name)}</strong><span>${escapeHtml(state.user.email)}</span></div>
          <button class="button button-quiet" data-action="logout">Sign out</button>
        </div>
        <button class="button button-secondary mobile-only" data-action="logout">Sign out</button>
      </aside>
      <main class="main" id="main">
        <header class="topbar">
          <div><p class="eyebrow">ReLife workspace</p><h1>${escapeHtml(title)}</h1>${description ? `<p>${escapeHtml(description)}</p>` : ""}</div>
          ${actions ? `<div class="topbar-actions">${actions}</div>` : ""}
        </header>
        ${content}
      </main>
    </div>
  `;
}

function authView() {
  const isRegister = state.authMode === "register";
  return `
    <div class="auth-shell">
      <section class="auth-story" aria-label="About ReLife">
        ${brand()}
        <div class="auth-copy">
          <p class="eyebrow">Digital product passports</p>
          <h1 class="display">Keep what matters in the loop.</h1>
          <p>ReLife brings the identity, care, warranty, repairability, and lifecycle of the things you own into one private, usable record.</p>
        </div>
        <div class="feature-row" aria-label="Core features"><span>Private by default</span><span>Source-aware data</span><span>Repair before replace</span></div>
      </section>
      <main class="auth-panel" id="main">
        <section class="auth-card" aria-labelledby="auth-heading">
          <div class="auth-switch" role="group" aria-label="Account action">
            <button class="${!isRegister ? "is-active" : ""}" data-auth-mode="login">Sign in</button>
            <button class="${isRegister ? "is-active" : ""}" data-auth-mode="register">Create account</button>
          </div>
          <h1 id="auth-heading">${isRegister ? "Start a private ReLife workspace" : "Welcome back"}</h1>
          <p>${isRegister ? "Create an account to begin recording the products you care for." : "Sign in to continue to your product passports."}</p>
          <form data-form="${isRegister ? "register" : "login"}" novalidate>
            <div class="form-grid one">
              ${isRegister ? `<div class="field"><label for="name">Name</label><input id="name" name="name" autocomplete="name" required maxlength="100" placeholder="Your name"></div>` : ""}
              <div class="field"><label for="email">Email</label><input id="email" name="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="you@example.com"></div>
              <div class="field"><label for="password">Password</label><input id="password" name="password" autocomplete="${isRegister ? "new-password" : "current-password"}" required minlength="10" type="password" placeholder="${isRegister ? "At least 10 characters" : "Your password"}">${isRegister ? `<p class="helper">Use a unique password of at least 10 characters.</p>` : ""}</div>
            </div>
            <p class="error" data-form-error role="alert"></p>
            <button class="button button-primary button-block" type="submit">${isRegister ? "Create private workspace" : "Sign in"}</button>
          </form>
        </section>
      </main>
    </div>`;
}

function dashboardView() {
  const data = state.dashboard;
  if (!data) return appShell(loadingMarkup(), "Your overview", "Loading your private product records.");
  const productRows = data.products.length
    ? data.products.slice(0, 5).map((product) => productCard(product)).join("")
    : emptyState("Your workspace is ready", "Register your first product to create a private passport, track its warranty, and build a service history.", "Register a product", "new-product");
  const eventRows = data.recentEvents.length
    ? data.recentEvents.map((event) => `<div class="event-item"><span class="event-dot" aria-hidden="true"></span><div><strong>${escapeHtml(event.eventType)}</strong><small>${formatDate(event.eventDate)} · ${escapeHtml(event.description)}</small></div></div>`).join("")
    : `<div class="empty"><h3>No lifecycle events yet</h3><p>Maintenance and repair records will appear here once you add them to a passport.</p></div>`;
  return appShell(`
    <section class="metrics" aria-label="Workspace summary">
      <article class="metric"><span>Registered products</span><strong>${data.metrics.productCount}</strong><small>Private passport records</small></article>
      <article class="metric"><span>Warranty ending soon</span><strong>${data.metrics.endingSoon}</strong><small>Within the next 30 days</small></article>
      <article class="metric"><span>Lifecycle events</span><strong>${data.metrics.eventCount}</strong><small>Care, repair, and service history</small></article>
    </section>
    <section class="content-grid">
      <article class="panel"><div class="panel-heading"><h2>Products</h2><button class="button button-quiet" data-nav="products">View all</button></div><div class="panel-body"><div class="product-list">${productRows}</div></div></article>
      <aside class="panel"><div class="panel-heading"><h2>Recent care</h2></div><div class="panel-body"><div class="event-list">${eventRows}</div></div></aside>
    </section>
  `, "Your overview", "A calm, private place for the things you intend to keep.", `<button class="button button-primary" data-nav="new-product">${icons.add} Register product</button>`);
}

function productCard(product) {
  return `<button class="product-card" data-open-product="${product.id}"><span class="product-symbol" aria-hidden="true">${productIcon(product.category)}</span><span><strong>${escapeHtml(product.productName)}</strong><small>${escapeHtml(product.brand)}${product.model ? ` · ${escapeHtml(product.model)}` : ""}</small></span><span class="arrow" aria-hidden="true">→</span></button>`;
}

function emptyState(title, message, actionLabel, action) {
  return `<div class="empty"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p>${action ? `<button class="button button-primary" data-nav="${action}">${escapeHtml(actionLabel)}</button>` : ""}</div>`;
}

function loadingMarkup() {
  return `<div class="loading"><span>Loading ReLife</span></div>`;
}

function productsView() {
  if (!state.dashboard) return appShell(loadingMarkup(), "Your products", "Loading your product passports.");
  const products = state.dashboard.products;
  return appShell(`
    <section class="panel">
      <div class="panel-heading"><h2>${products.length} product ${products.length === 1 ? "passport" : "passports"}</h2><label class="sr-only" for="product-search">Search products</label><input id="product-search" class="search" data-product-search placeholder="Search name, brand, or model" style="max-width: 16rem; min-height: 2.35rem" /></div>
      <div class="panel-body"><div class="product-list" data-product-list>${products.length ? products.map(productCard).join("") : emptyState("No products registered", "Start with the item whose records you need most often.", "Register a product", "new-product")}</div></div>
    </section>
  `, "Your products", "Every passport starts with the details you can verify today.", `<button class="button button-primary" data-nav="new-product">${icons.add} Register product</button>`);
}

function productFormView(product = null) {
  const editing = Boolean(product);
  const value = (field) => escapeHtml(product?.[field] || "");
  return appShell(`
    <form class="form-surface" data-form="${editing ? "edit-product" : "new-product"}" novalidate>
      <h2>${editing ? "Update product record" : "Register a product"}</h2>
      <p>${editing ? "Changes are labelled as user-provided and update the passport immediately." : "Start with the information on the product, packaging, invoice, or warranty document. You can add more later."}</p>
      <div class="form-grid">
        <div class="field"><label for="productName">Product name <span aria-hidden="true">*</span></label><input id="productName" name="productName" required maxlength="100" value="${value("productName")}" placeholder="e.g. Galaxy S23"></div>
        <div class="field"><label for="brand">Brand <span aria-hidden="true">*</span></label><input id="brand" name="brand" required maxlength="100" value="${value("brand")}" placeholder="e.g. Samsung"></div>
        <div class="field"><label for="category">Category <span aria-hidden="true">*</span></label><select id="category" name="category" required>${categoryOptions(product?.category)}</select></div>
        <div class="field"><label for="model">Model</label><input id="model" name="model" maxlength="100" value="${value("model")}" placeholder="Model number or variant"></div>
        <div class="field"><label for="serialNumber">Serial or asset identifier</label><input id="serialNumber" name="serialNumber" maxlength="100" value="${value("serialNumber")}" placeholder="Kept private by default"></div>
        <div class="field"><label for="purchaseDate">Purchase date</label><input id="purchaseDate" name="purchaseDate" type="date" value="${value("purchaseDate")}"></div>
        <div class="field"><label for="warrantyExpiry">Warranty expiry</label><input id="warrantyExpiry" name="warrantyExpiry" type="date" value="${value("warrantyExpiry")}"></div>
        <div class="field full"><label for="notes">Notes</label><textarea id="notes" name="notes" maxlength="1000" placeholder="Anything useful to remember about condition, configuration, or care.">${value("notes")}</textarea></div>
      </div>
      <p class="helper">Fields marked * are required. All initial fields are recorded as <strong>user-provided</strong>; ReLife does not infer manufacturer data.</p>
      <p class="error" data-form-error role="alert"></p>
      <div class="form-actions"><button class="button button-secondary" type="button" data-nav="${editing ? `product/${product.id}` : "products"}">Cancel</button><button class="button button-primary" type="submit">${editing ? "Save changes" : "Create passport"}</button></div>
    </form>
  `, editing ? "Update product" : "New product passport", editing ? "Maintain an accurate record without overwriting the original provenance." : "Create a structured private record you can maintain throughout the product’s lifecycle.");
}

function categoryOptions(selected) {
  const categories = ["Phone", "Laptop / computer", "Home appliance", "Audio / camera", "Electronic accessory", "Other"];
  return `<option value="">Select category</option>${categories.map((category) => `<option value="${escapeHtml(category)}" ${category === selected ? "selected" : ""}>${escapeHtml(category)}</option>`).join("")}`;
}

function passportView() {
  const product = state.product;
  if (!product) return appShell(loadingMarkup(), "Product passport", "Opening your product record.");
  const tabs = [["overview", "Overview"], ["documents", "Documents"], ["lifecycle", "Lifecycle"], ["repairability", "Repairability"], ["sharing", "Sharing"]];
  return appShell(`
    <section class="passport-header">
      <div><p class="eyebrow">Digital product passport</p><h2 class="passport-title">${escapeHtml(product.productName)}</h2><div class="passport-kicker"><span>${escapeHtml(product.brand)}${product.model ? ` · ${escapeHtml(product.model)}` : ""}</span>${statusPill(product.warrantyStatus)}</div></div>
      <div class="topbar-actions"><button class="button button-secondary" data-nav="edit-product">Edit record</button><button class="button button-danger" data-action="delete-product">Delete</button></div>
    </section>
    <div class="tabs" role="tablist" aria-label="Product passport sections">${tabs.map(([tab, label]) => `<button class="tab ${state.productTab === tab ? "is-active" : ""}" role="tab" aria-selected="${state.productTab === tab}" data-product-tab="${tab}">${label}</button>`).join("")}</div>
    ${passportTabContent(product)}
  `, "Product passport", "A source-aware product record. Private by default.", `<button class="button button-secondary" data-nav="products">← Products</button>`);
}

function passportTabContent(product) {
  if (state.productTab === "documents") return documentsTab(product);
  if (state.productTab === "lifecycle") return lifecycleTab(product);
  if (state.productTab === "repairability") return repairabilityTab(product);
  if (state.productTab === "sharing") return sharingTab(product);
  return overviewTab(product);
}

function overviewTab(product) {
  const fields = [
    ["Product name", product.productName, product.fieldSources.productName], ["Brand", product.brand, product.fieldSources.brand],
    ["Category", product.category, product.fieldSources.category], ["Model", product.model || "Not recorded", product.fieldSources.model],
    ["Serial or asset ID", product.serialNumber || "Not recorded", product.fieldSources.serialNumber],
    ["Purchase date", formatDate(product.purchaseDate), product.fieldSources.purchaseDate],
    ["Warranty expiry", formatDate(product.warrantyExpiry), product.fieldSources.warrantyExpiry]
  ];
  return `<div class="passport-grid">
    <article class="panel"><div class="panel-body"><h3 class="section-title">Identity & ownership record</h3><dl class="detail-list">${fields.map(([label, value, source]) => `<div class="detail-row"><dt>${label}</dt><dd>${escapeHtml(value)}</dd>${sourcePill(source)}</div>`).join("")}</dl></div></article>
    <aside class="panel"><div class="panel-body"><h3 class="section-title">Careful by design</h3><p class="note-box"><strong>Private by default.</strong> Serial identifiers, invoices, and purchase information are never shown in a shared passport unless a production owner explicitly implements additional permissions.</p><div class="guardrail">ReLife labels the information you enter; it does not validate manufacturer specifications or decide warranty coverage.</div>${product.notes ? `<h3 class="section-title" style="margin-top: 1.35rem">Your notes</h3><p class="note-box">${escapeHtml(product.notes)}</p>` : ""}</div></aside>
  </div>`;
}

function documentsTab(product) {
  const rows = product.documents.length ? product.documents.map((document) => `
    <div class="document-row"><span class="doc-icon" aria-hidden="true">▱</span><span><strong>${escapeHtml(document.name)}</strong><small>${escapeHtml(document.documentType)} · ${Math.ceil(document.size / 1024)} KB · ${formatDate(document.createdAt)}</small></span><span class="document-actions"><a class="button button-quiet" href="/api/documents/${document.id}/download">Download</a><button class="button button-quiet" data-action="delete-document" data-document-id="${document.id}">Remove</button></span></div>`).join("") : emptyState("No documents attached", "Add an invoice, manual, warranty certificate, or service receipt. Files stay private to your signed-in account.");
  return `<div class="passport-grid"><article class="panel"><div class="panel-heading"><h2>Private documents</h2></div><div class="panel-body"><div class="document-list">${rows}</div></div></article>
    <aside class="form-surface"><h2>Add a document</h2><p>PDF, JPG, PNG, WEBP, or TXT up to 2 MB. Stored only in this prototype’s local server data.</p><form data-form="upload-document" novalidate><div class="form-grid one"><div class="field"><label for="documentType">Document type</label><select id="documentType" name="documentType" required><option value="">Choose type</option><option>Invoice</option><option>Manual</option><option>Warranty certificate</option><option>Service receipt</option><option>Other</option></select></div><div class="field"><label for="documentFile">File</label><input id="documentFile" name="documentFile" type="file" accept=".pdf,image/png,image/jpeg,image/webp,text/plain" required><p class="helper">Files never appear in public share links.</p></div></div><p class="error" data-form-error role="alert"></p><button class="button button-primary button-block" type="submit">Store private document</button></form></aside></div>`;
}

function lifecycleTab(product) {
  const timeline = product.events.length ? product.events.map((event) => `<article class="timeline-item"><div class="timeline-marker" aria-hidden="true"></div><div class="timeline-content"><h3>${escapeHtml(event.eventType)}</h3><p>${escapeHtml(event.description)}</p><div class="timeline-meta"><span>${formatDate(event.eventDate)}</span>${event.provider ? `<span>${escapeHtml(event.provider)}</span>` : ""}${typeof event.cost === "number" ? `<span>${formatMoney(event.cost)}</span>` : ""}</div></div></article>`).join("") : emptyState("No lifecycle events yet", "Start the record when you maintain, repair, replace a part, or refurbish this product.");
  return `<div class="passport-grid"><article class="panel"><div class="panel-heading"><h2>Product lifecycle</h2></div><div class="panel-body"><div class="timeline">${timeline}</div></div></article>
    <aside class="form-surface"><h2>Add an event</h2><p>Keep a chronological, owner-controlled service record.</p><form data-form="new-event" novalidate><div class="form-grid one"><div class="field"><label for="eventType">Event type</label><select id="eventType" name="eventType" required><option value="">Choose type</option><option>Maintenance</option><option>Repair</option><option>Part replacement</option><option>Refurbishment</option><option>Inspection</option><option>Other</option></select></div><div class="field"><label for="eventDate">Date</label><input id="eventDate" name="eventDate" type="date" required value="${localDate()}"></div><div class="field"><label for="provider">Service provider (optional)</label><input id="provider" name="provider" maxlength="160" placeholder="Business or person who performed it"></div><div class="field"><label for="cost">Cost in INR (optional)</label><input id="cost" name="cost" type="number" min="0" step="1" placeholder="0"></div><div class="field"><label for="eventDescription">What happened</label><textarea id="eventDescription" name="description" required maxlength="1400" placeholder="Describe the maintenance or repair work completed."></textarea></div></div><p class="error" data-form-error role="alert"></p><button class="button button-primary button-block" type="submit">Add lifecycle event</button></form></aside></div>`;
}

function repairDetails(repair) {
  const section = (title, value) => value ? `<h3>${title}</h3><p>${escapeHtml(value)}</p>` : "";
  return `<div class="repair-content">${section("Replaceable parts", repair.replaceableParts)}${section("Tools recorded", repair.toolsRequired)}${section("Guidance", repair.guidance)}${section("Source", [repair.sourceReference, repair.sourceUrl].filter(Boolean).join("\n"))}</div>`;
}

function repairabilityTab(product) {
  const repair = product.repairability || { status: "unavailable" };
  const available = repair.status === "available";
  return `<div class="passport-grid"><article class="panel"><div class="panel-heading"><h2>Repairability record</h2>${available ? sourcePill({ label: "Sourced record" }) : statusPill("Not available")}</div><div class="panel-body"><div class="repair-status ${available ? "" : "unavailable"}"><span class="repair-status-icon" aria-hidden="true">${available ? "✓" : "?"}</span><div><h3>${available ? "Information recorded with a source" : "No repairability information recorded"}</h3><p>${available ? "Review the cited material before starting any repair." : "ReLife deliberately leaves this blank until the owner has a reliable, product-specific source."}</p></div></div>${available ? repairDetails(repair) : ""}<div class="guardrail">This prototype does not provide safety-critical repair advice or invent scores. Verify model-specific material before opening a device.</div></div></article>
  <aside class="form-surface"><h2>${available ? "Update repairability" : "Add sourced information"}</h2><p>Only mark information available when you can retain a reliable reference.</p><form data-form="repairability" novalidate><div class="form-grid one"><div class="field"><label for="repairStatus">Availability</label><select id="repairStatus" name="status"><option value="unavailable" ${!available ? "selected" : ""}>Unavailable</option><option value="available" ${available ? "selected" : ""}>Available with a source</option></select></div><div class="field"><label for="replaceableParts">Replaceable parts</label><textarea id="replaceableParts" name="replaceableParts" maxlength="1200" placeholder="Only record what your source supports.">${escapeHtml(repair.replaceableParts || "")}</textarea></div><div class="field"><label for="toolsRequired">Tools required</label><textarea id="toolsRequired" name="toolsRequired" maxlength="800" placeholder="Optional, sourced details.">${escapeHtml(repair.toolsRequired || "")}</textarea></div><div class="field"><label for="repairGuidance">Repair notes</label><textarea id="repairGuidance" name="guidance" maxlength="1600" placeholder="Do not add unsafe or unsupported instructions.">${escapeHtml(repair.guidance || "")}</textarea></div><div class="field"><label for="sourceReference">Source reference</label><textarea id="sourceReference" name="sourceReference" maxlength="500" placeholder="Manual title, repair guide, or verified reference.">${escapeHtml(repair.sourceReference || "")}</textarea></div><div class="field"><label for="sourceUrl">Source URL (optional)</label><input id="sourceUrl" name="sourceUrl" type="url" maxlength="500" value="${escapeHtml(repair.sourceUrl || "")}" placeholder="https://"></div></div><p class="error" data-form-error role="alert"></p><button class="button button-primary button-block" type="submit">Save repairability record</button></form></aside></div>`;
}

function sharingTab(product) {
  const activeShares = state.shares.filter((share) => !share.revokedAt && (!share.expiresAt || new Date(share.expiresAt) > new Date()));
  const latest = activeShares[0];
  const currentUrl = latest ? `${window.location.origin}/share/${latest.token}` : "";
  const history = state.shares.length ? `<div class="share-history">${state.shares.map((share) => `<div class="share-history-item"><span><strong>${share.revokedAt ? "Revoked" : share.expiresAt && new Date(share.expiresAt) <= new Date() ? "Expired" : "Active"} share</strong><small>Created ${formatDateTime(share.createdAt)}${share.expiresAt ? ` · Expires ${formatDateTime(share.expiresAt)}` : " · No expiry"}</small></span>${!share.revokedAt ? `<button class="button button-danger" data-action="revoke-share" data-share-id="${share.id}">Revoke</button>` : ""}</div>`).join("")}</div>` : "";
  return `<div class="share-layout"><section class="form-surface"><h2>Controlled passport sharing</h2><p>Create a time-bound link. ReLife shares only the sections you select—never identifiers, documents, notes, or purchase records.</p><form data-form="new-share" novalidate><fieldset style="border:0;padding:0;margin:0"><legend>Sections to share</legend><div class="check-list" style="margin-top:.65rem"><label class="check-row"><input type="checkbox" name="fields" value="identity" checked><span><strong>Product identity</strong><small>Name, brand, model, and category only.</small></span></label><label class="check-row"><input type="checkbox" name="fields" value="warranty"><span><strong>Warranty status</strong><small>Expiry date and status, never purchase proof.</small></span></label><label class="check-row"><input type="checkbox" name="fields" value="repairability"><span><strong>Repairability record</strong><small>Only sourced information stored in this passport.</small></span></label><label class="check-row"><input type="checkbox" name="fields" value="timeline"><span><strong>Lifecycle timeline</strong><small>Events without cost, receipts, or private identifiers.</small></span></label></div></fieldset><div class="field" style="margin-top:1rem"><label for="shareExpiry">Expiry (optional)</label><input id="shareExpiry" name="expiresAt" type="datetime-local"><p class="helper">Leave blank only when you intend to revoke the link manually.</p></div><p class="error" data-form-error role="alert"></p><button class="button button-primary button-block" type="submit">Generate controlled link</button></form></section>
  <aside class="share-card"><h3>${latest ? "Active share link" : "No active link"}</h3><p>${latest ? "Anyone with this link can see only its selected fields until it expires or you revoke it." : "Generate a link only when you are ready to share selected passport information."}</p>${latest ? `<img class="qr" alt="QR code for selected ReLife passport fields" src="https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(currentUrl)}"><code class="share-url">${escapeHtml(currentUrl)}</code><button class="button button-secondary button-block" data-action="copy-share" data-share-url="${escapeHtml(currentUrl)}">Copy link</button>` : ""}${history}</aside></div>`;
}

function providersView() {
  const providers = state.providers;
  return appShell(`<section class="provider-note"><span class="provider-note-icon" aria-hidden="true">⌖</span><div><h2>Curated service directory</h2><p>${escapeHtml(providers?.note || "Loading source-aware service directory.")}</p><p class="helper" style="margin-top:.55rem">Last checked: ${providers?.updatedAt ? formatDateTime(providers.updatedAt) : "—"}. In a production release, provider onboarding, source review, and change controls would be required before listings appear.</p></div></section>`, "Service directory", "Only sourced, maintainable provider information belongs here.");
}

function privacyView() {
  return appShell(`<section class="form-surface account-panel"><h2>Privacy & account</h2><p>This prototype keeps your account, product records, document files, and share data in the local ReLife server data folder. It is a private development environment, not a production hosting service.</p><div class="security-list"><div><strong>Private documents</strong><br>Downloads require your active signed-in server session. Public shares have no document access route.</div><div><strong>Share safeguards</strong><br>Public links exclude serial identifiers, invoices, notes, costs, profile details, and purchase information by design.</div><div><strong>Prototype boundary</strong><br>Local JSON storage and in-memory sessions are durable enough for this development demo but must be replaced by managed data, Blob storage, HTTPS, and production authentication before real-world use.</div></div><form data-form="delete-account" novalidate><div class="field"><label for="confirmPassword">Confirm password to delete this local account</label><input id="confirmPassword" name="password" type="password" autocomplete="current-password" required><p class="helper">This permanently removes your local products, documents, events, and share links from this prototype.</p></div><p class="error" data-form-error role="alert"></p><button class="button button-danger" type="submit">Delete local account and data</button></form></section>`, "Privacy & account", "Understand what is stored, what is shared, and where this prototype stops.");
}

function publicView(data, failure = "") {
  if (failure) return `<div class="public-shell"><div class="public-top">${brand()}</div><main class="public-card" id="main"><p class="eyebrow">Shared passport unavailable</p><h1 class="passport-title">This link is no longer active.</h1><p class="public-notice">${escapeHtml(failure)}</p></main></div>`;
  const product = data.product || {};
  const identity = product.identity;
  return `<div class="public-shell"><div class="public-top">${brand()}<span class="status status-neutral">Selected fields only</span></div><main class="public-card" id="main"><p class="eyebrow">Shared digital product passport</p><h1 class="passport-title">${escapeHtml(identity?.productName || "Product passport")}</h1><p class="passport-kicker">Only information chosen by the owner is visible on this page.</p><p class="public-notice">Private identifiers, documents, notes, purchase details, and repair costs are not part of this share.</p>${identity ? `<h2>Identity</h2><dl class="detail-list"><div class="detail-row"><dt>Brand</dt><dd>${escapeHtml(identity.brand)}</dd>${sourcePill(identity.sources.brand)}</div><div class="detail-row"><dt>Model</dt><dd>${escapeHtml(identity.model || "Not recorded")}</dd>${sourcePill(identity.sources.model)}</div><div class="detail-row"><dt>Category</dt><dd>${escapeHtml(identity.category)}</dd>${sourcePill(identity.sources.category)}</div></dl>` : ""}${product.warranty ? `<h2>Warranty</h2><dl class="detail-list"><div class="detail-row"><dt>Expiry</dt><dd>${formatDate(product.warranty.warrantyExpiry)}</dd>${sourcePill(product.warranty.source)}</div><div class="detail-row"><dt>Status</dt><dd>${statusPill(product.warranty.warrantyStatus)}</dd></div></dl>` : ""}${product.repairability ? `<h2>Repairability</h2>${product.repairability.status === "available" ? repairDetails(product.repairability) : `<p class="public-notice">No sourced repairability information is available in this passport.</p>`}` : ""}${product.events ? `<h2>Lifecycle history</h2><div class="timeline">${product.events.map((event) => `<article class="timeline-item"><div class="timeline-marker" aria-hidden="true"></div><div class="timeline-content"><h3>${escapeHtml(event.eventType)}</h3><p>${escapeHtml(event.description)}</p><div class="timeline-meta"><span>${formatDate(event.eventDate)}</span>${event.provider ? `<span>${escapeHtml(event.provider)}</span>` : ""}</div></div></article>`).join("") || `<p class="helper">No events were included in this share.</p>`}</div>` : ""}</main></div>`;
}

function render() {
  // Re-rendering replaces every button, so remember which one had keyboard focus.
  const focused = app.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = ["data-product-tab", "data-nav", "data-auth-mode"].find((name) => focused?.hasAttribute(name));
  let html = "";
  if (!state.user) html = authView();
  else if (state.view === "dashboard") html = dashboardView();
  else if (state.view === "products") html = productsView();
  else if (state.view === "new-product") html = productFormView();
  else if (state.view === "edit-product") html = productFormView(state.product);
  else if (state.view === "providers") html = providersView();
  else if (state.view === "privacy") html = privacyView();
  else if (state.view.startsWith("product")) html = passportView();
  app.innerHTML = html;
  // The tab and menu bars swipe sideways on phones; keep the current item in view after a re-render.
  for (const item of app.querySelectorAll(".tab.is-active, .nav-link.is-active")) {
    const bar = item.parentElement;
    bar.scrollLeft = item.offsetLeft - bar.offsetLeft - (bar.clientWidth - item.offsetWidth) / 2;
  }
  if (focusKey) app.querySelector(`[${focusKey}="${CSS.escape(focused.getAttribute(focusKey))}"]`)?.focus({ preventScroll: true });
}

async function loadDashboard() {
  state.dashboard = (await api("/api/dashboard"));
}

async function openProduct(id) {
  state.product = (await api(`/api/products/${id}`)).product;
  state.productTab = "overview";
  state.shares = [];
  state.view = "product";
  render();
}

async function loadShares() {
  if (!state.product) return;
  state.shares = (await api(`/api/products/${state.product.id}/shares`)).shares;
}

async function navigate(view) {
  if (view.startsWith("product/")) return openProduct(view.slice("product/".length));
  state.view = view;
  if (["dashboard", "products"].includes(view)) await loadDashboard();
  if (view === "providers") state.providers = await api("/api/providers");
  render();
}

function formDataToObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function showFormError(form, message) {
  const error = form.querySelector("[data-form-error]");
  if (error) error.textContent = message;
}

function setFormBusy(form, busy) {
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = busy;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The selected file could not be read."));
    reader.readAsDataURL(file);
  });
}

async function handleForm(form) {
  const kind = form.dataset.form;
  showFormError(form, "");
  setFormBusy(form, true);
  try {
    const values = formDataToObject(form);
    // A half-typed date or number reports an empty value and would be dropped without a word.
    const incomplete = [...form.elements].find((element) => element.validity?.badInput);
    if (incomplete) throw new Error(`Complete or clear “${incomplete.labels[0].textContent.replace("*", "").trim()}” before saving.`);
    if (kind === "login" || kind === "register") {
      const result = await api(`/api/auth/${kind}`, { method: "POST", body: JSON.stringify(values) });
      state.user = result.user;
      state.view = "dashboard";
      await loadDashboard();
      render();
      setToast(kind === "register" ? "Your private ReLife workspace is ready." : "You are signed in.");
      return;
    }
    if (kind === "new-product" || kind === "edit-product") {
      const result = await api(kind === "new-product" ? "/api/products" : `/api/products/${state.product.id}`, { method: kind === "new-product" ? "POST" : "PATCH", body: JSON.stringify(values) });
      state.product = result.product;
      state.productTab = "overview";
      state.view = "product";
      await loadDashboard();
      render();
      setToast(kind === "new-product" ? "Passport created. Add documents or lifecycle events when you are ready." : "Product record updated.");
      return;
    }
    if (kind === "new-event") {
      await api(`/api/products/${state.product.id}/events`, { method: "POST", body: JSON.stringify(values) });
      state.product = (await api(`/api/products/${state.product.id}`)).product;
      await loadDashboard();
      render();
      setToast("Lifecycle event added.");
      return;
    }
    if (kind === "upload-document") {
      const file = form.documentFile.files[0];
      if (!file) throw new Error("Choose a document before saving.");
      if (!file.size) throw new Error("That file is empty.");
      const permitted = ["application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain"];
      if (!permitted.includes(file.type)) throw new Error("Choose a PDF, JPG, PNG, WEBP, or TXT file.");
      if (file.size > 2 * 1024 * 1024) throw new Error("Documents must be 2 MB or smaller.");
      await api(`/api/products/${state.product.id}/documents`, { method: "POST", body: JSON.stringify({ documentType: values.documentType, name: file.name, mimeType: file.type, dataUrl: await readFileAsDataUrl(file) }) });
      state.product = (await api(`/api/products/${state.product.id}`)).product;
      render();
      setToast("Private document stored.");
      return;
    }
    if (kind === "repairability") {
      await api(`/api/products/${state.product.id}/repairability`, { method: "POST", body: JSON.stringify(values) });
      state.product = (await api(`/api/products/${state.product.id}`)).product;
      render();
      setToast(values.status === "available" ? "Repairability record saved with its source." : "Saved. These details stay hidden until you mark them “Available with a source”.");
      return;
    }
    if (kind === "new-share") {
      const fields = [...form.querySelectorAll('input[name="fields"]:checked')].map((input) => input.value);
      // datetime-local has no time zone, so convert here rather than let the server guess it.
      const expiresAt = values.expiresAt ? new Date(values.expiresAt).toISOString() : "";
      await api(`/api/products/${state.product.id}/shares`, { method: "POST", body: JSON.stringify({ fields, expiresAt }) });
      await loadShares();
      render();
      setToast("Controlled share link created. It exposes only the sections you selected.");
      return;
    }
    if (kind === "delete-account") {
      if (!window.confirm("Delete your local account and every product, document, event, and share link? This cannot be undone.")) return;
      await api("/api/me", { method: "DELETE", body: JSON.stringify(values) });
      resetSession();
      render();
      setToast("Your local account and prototype data were deleted.");
    }
  } catch (error) {
    showFormError(form, errorMessage(error));
  } finally {
    setFormBusy(form, false);
  }
}

app.addEventListener("click", async (event) => {
  const button = event.target.closest("button, a[data-brand]");
  if (!button) return;
  if (button.matches("a[data-brand]")) {
    // Signed out, or on a shared page, there is no in-app home, so let the link work normally.
    if (!state.user) return;
    event.preventDefault();
    await navigate("dashboard").catch((error) => setToast(errorMessage(error), "error"));
    return;
  }
  const authMode = button.dataset.authMode;
  const nav = button.dataset.nav;
  const productId = button.dataset.openProduct;
  const tab = button.dataset.productTab;
  const action = button.dataset.action;
  try {
    if (authMode) { state.authMode = authMode; render(); return; }
    if (nav) { await navigate(nav); return; }
    if (productId) { await openProduct(productId); return; }
    if (tab) { state.productTab = tab; if (tab === "sharing") await loadShares(); render(); return; }
    if (action === "logout") {
      await api("/api/auth/logout", { method: "POST" });
      resetSession(); render(); setToast("You have been signed out."); return;
    }
    if (action === "delete-product") {
      if (!window.confirm(`Delete ${state.product.productName}, including its documents, lifecycle events, and share links? This cannot be undone.`)) return;
      await api(`/api/products/${state.product.id}`, { method: "DELETE" });
      state.product = null; await navigate("products"); setToast("Product passport deleted."); return;
    }
    if (action === "delete-document") {
      if (!window.confirm("Remove this private document from the prototype?")) return;
      await api(`/api/documents/${button.dataset.documentId}`, { method: "DELETE" });
      state.product = (await api(`/api/products/${state.product.id}`)).product; render(); setToast("Document removed."); return;
    }
    if (action === "revoke-share") {
      await api(`/api/shares/${button.dataset.shareId}/revoke`, { method: "POST" });
      await loadShares(); render(); setToast("Share link revoked."); return;
    }
    if (action === "copy-share") {
      await navigator.clipboard.writeText(button.dataset.shareUrl);
      setToast("Share link copied to your clipboard."); return;
    }

  } catch (error) {
    setToast(errorMessage(error), "error");
  }
});

app.addEventListener("submit", (event) => {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  handleForm(form);
});

app.addEventListener("input", (event) => {
  const search = event.target.closest("[data-product-search]");
  if (!search || !state.dashboard) return;
  const query = search.value.trim().toLowerCase();
  const matches = state.dashboard.products.filter((product) => [product.productName, product.brand, product.model].some((value) => String(value || "").toLowerCase().includes(query)));
  const list = document.querySelector("[data-product-list]");
  if (list) list.innerHTML = matches.length ? matches.map(productCard).join("") : emptyState("No matching products", "Try another name, brand, or model.");
});

async function boot() {
  const publicMatch = window.location.pathname.match(/^\/share\/([^/]+)$/);
  if (publicMatch) {
    try { app.innerHTML = publicView(await api(`/api/public/${publicMatch[1]}`)); }
    catch (error) { app.innerHTML = publicView(null, errorMessage(error)); }
    return;
  }
  try {
    const session = await api("/api/me");
    state.user = session.user;
    if (state.user) await loadDashboard();
  } catch (error) {
    state.user = null;
    setToast(errorMessage(error), "error");
  }
  render();
}

boot();
