import { createServer } from "node:http";
import { promises as fs } from "node:fs";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "public");
const dataDir = path.join(__dirname, "data");
const uploadDir = path.join(dataDir, "uploads");
const databaseFile = path.join(dataDir, "relife-data.json");
const scrypt = promisify(crypto.scrypt);
const sessions = new Map();
const allowedMimeTypes = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain"
]);
const maxUploadBytes = 2 * 1024 * 1024;

async function ensureStore() {
  await fs.mkdir(uploadDir, { recursive: true });
  try {
    await fs.access(databaseFile);
  } catch {
    await fs.writeFile(
      databaseFile,
      JSON.stringify({ users: [], products: [], events: [], documents: [], shares: [] }, null, 2),
      // "wx" never overwrites, so a failed access check can't replace real data with an empty store.
      { encoding: "utf8", flag: "wx" }
    ).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
  }
}

async function readDatabase() {
  await ensureStore();
  return JSON.parse(await fs.readFile(databaseFile, "utf8"));
}

// Writes run one at a time; otherwise concurrent requests overwrite each other's changes.
let writeQueue = Promise.resolve();

function updateDatabase(mutator) {
  const run = writeQueue.then(async () => {
    const database = await readDatabase();
    const result = await mutator(database);
    const temp = `${databaseFile}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, JSON.stringify(database, null, 2), "utf8");
      await fs.rename(temp, databaseFile);
    } finally {
      await fs.rm(temp, { force: true });
    }
    return result;
  });
  writeQueue = run.catch(() => {});
  return run;
}

function now() {
  return new Date().toISOString();
}

function id(prefix) {
  return `${prefix}_${crypto.randomBytes(10).toString("hex")}`;
}

function safeText(value, max = 250) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function newestFirst(a, b) {
  return b.eventDate.localeCompare(a.eventDate) || b.createdAt.localeCompare(a.createdAt);
}

function safeFilename(value, max = 180) {
  const cleaned = safeText(value, 1000).replace(/[^\p{L}\p{M}\p{N}._ ()-]/gu, "_");
  const characters = Array.from(cleaned);
  if (characters.length <= max) return cleaned;
  const extension = path.extname(cleaned).slice(0, 12);
  return characters.slice(0, max - extension.length).join("") + extension;
}

function email(value) {
  const candidate = safeText(value, 254).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate) ? candidate : "";
}

function parseCookies(request) {
  const result = {};
  const raw = request.headers.cookie || "";
  for (const pair of raw.split(";")) {
    const equals = pair.indexOf("=");
    if (equals === -1) continue;
    const key = pair.slice(0, equals).trim();
    const value = pair.slice(equals + 1).trim();
    try {
      result[key] = decodeURIComponent(value);
    } catch {
      // Cookies are shared by every app on 127.0.0.1, so skip any that are badly encoded.
    }
  }
  return result;
}

function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  response.end(JSON.stringify(body));
}

function text(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(body);
}

function parseJson(request, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let received = 0;
    let chunks = [];
    const tooLarge = () => Object.assign(new Error("Request body is too large."), { status: 413 });
    request.on("data", (chunk) => {
      received += chunk.length;
      if (received <= limit) return void chunks.push(chunk);
      // Keep draining so the client can receive the 413; cut off only absurdly large bodies.
      chunks = [];
      if (received > limit * 8) {
        reject(tooLarge());
        request.destroy();
      }
    });
    request.on("end", () => {
      if (received > limit) return reject(tooLarge());
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = raw ? JSON.parse(raw) : {};
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Not an object");
        resolve(body);
      } catch {
        reject(Object.assign(new Error("Invalid JSON request."), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("base64url");
  const derived = await scrypt(password, salt, 64);
  return { salt, hash: Buffer.from(derived).toString("base64url") };
}

async function passwordMatches(password, user) {
  if (typeof password !== "string") return false;
  const derived = await scrypt(password, user.passwordSalt, 64);
  const saved = Buffer.from(user.passwordHash, "base64url");
  return saved.length === derived.length && crypto.timingSafeEqual(saved, derived);
}

function makeSession(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + 1000 * 60 * 60 * 12;
  sessions.set(token, { userId, expiresAt });
  return token;
}

function clearExpiredSessions() {
  const time = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= time) sessions.delete(token);
  }
}

function sessionUserId(request) {
  clearExpiredSessions();
  const token = parseCookies(request).relife_session;
  const session = token && sessions.get(token);
  return session?.userId || null;
}

async function currentUser(request) {
  const userId = sessionUserId(request);
  if (!userId) return null;
  const database = await readDatabase();
  return database.users.find((user) => user.id === userId) || null;
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt };
}

function requireUser(handler) {
  return async (request, response, url, user) => {
    if (!user) return json(response, 401, { error: "Please sign in to continue." });
    return handler(request, response, url, user);
  };
}

function productForOwner(database, productId, userId) {
  return database.products.find((product) => product.id === productId && product.userId === userId) || null;
}

function warrantyStatus(date) {
  if (!date || !isCalendarDate(date)) return "Not recorded";
  const today = new Date();
  // Compare whole calendar days so the answer doesn't change with the time of day.
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000;
  if (days < 0) return "Expired";
  return days <= 30 ? "Ending soon" : "Active";
}

function productPayload(database, product, includePrivate = true) {
  const events = database.events
    .filter((event) => event.productId === product.id)
    .sort(newestFirst);
  const documents = includePrivate
    ? database.documents.filter((document) => document.productId === product.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];
  return {
    ...product,
    warrantyStatus: warrantyStatus(product.warrantyExpiry),
    events,
    documents
  };
}

function validateProduct(input) {
  const productName = safeText(input.productName, 100);
  const brand = safeText(input.brand, 100);
  const category = safeText(input.category, 60);
  const model = safeText(input.model, 100);
  const serialNumber = safeText(input.serialNumber, 100);
  const purchaseDate = safeText(input.purchaseDate, 32);
  const warrantyExpiry = safeText(input.warrantyExpiry, 32);
  const notes = safeText(input.notes, 1000);
  if (!productName || !brand || !category) {
    return { error: "Product name, brand, and category are required." };
  }
  if ([purchaseDate, warrantyExpiry].some((date) => date && !isCalendarDate(date))) {
    return { error: "Enter real calendar dates in YYYY-MM-DD form." };
  }
  return { value: { productName, brand, category, model, serialNumber, purchaseDate, warrantyExpiry, notes } };
}

function sourceRecord(label = "User provided", updatedAt = now()) {
  return { label, verifiedAt: null, updatedAt };
}

function cleanRepairability(input, existing = {}) {
  const status = ["available", "unavailable"].includes(input.status) ? input.status : existing.status || "unavailable";
  const sourceReference = safeText(input.sourceReference, 500);
  if (status === "available" && !sourceReference) {
    return { error: "A source reference is required before repairability information can be marked available." };
  }
  const sourceUrl = safeText(input.sourceUrl, 500);
  if (sourceUrl && !/^https?:\/\/\S+$/i.test(sourceUrl)) {
    return { error: "The source URL must start with http:// or https://." };
  }
  return {
    value: {
      status,
      replaceableParts: safeText(input.replaceableParts, 1200),
      toolsRequired: safeText(input.toolsRequired, 800),
      guidance: safeText(input.guidance, 1600),
      sourceReference,
      sourceUrl,
      updatedAt: now()
    }
  };
}

function responseError(response, error) {
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  if (response.headersSent) return response.destroy();
  return json(response, status, { error: status >= 500 ? "An unexpected server error occurred." : error.message });
}

async function serveStatic(response, pathname) {
  const requested = pathname === "/" || pathname.startsWith("/share/") ? "/index.html" : pathname;
  const normalized = path.normalize(requested).replace(/^([/\\])+/, "");
  const target = path.join(publicDir, normalized);
  if (!target.startsWith(publicDir)) return text(response, 403, "Forbidden");
  try {
    const file = await fs.readFile(target);
    const extension = path.extname(target).toLowerCase();
    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".ico": "image/x-icon"
    };
    response.writeHead(200, {
      "Content-Type": types[extension] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' https://api.qrserver.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'"
    });
    response.end(file);
  } catch {
    text(response, 404, "Not found");
  }
}

const handlers = new Map();

function route(method, matcher, handler) {
  handlers.set(`${method} ${matcher}`, handler);
}

route("GET", "/api/me", async (_request, response, _url, user) => {
  json(response, 200, { user: user ? publicUser(user) : null });
});

route("POST", "/api/auth/register", async (request, response) => {
  const body = await parseJson(request);
  const name = safeText(body.name, 100);
  const address = email(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (name.length < 2) return json(response, 400, { error: "Enter a name with at least 2 characters." });
  if (!address) return json(response, 400, { error: "Enter a valid email address." });
  if (password.length < 10) return json(response, 400, { error: "Use a password with at least 10 characters." });
  const hashed = await hashPassword(password);
  const user = await updateDatabase((database) => {
    if (database.users.some((entry) => entry.email === address)) {
      const error = new Error("An account already exists for that email address.");
      error.status = 409;
      throw error;
    }
    const entry = { id: id("usr"), name, email: address, passwordHash: hashed.hash, passwordSalt: hashed.salt, createdAt: now() };
    database.users.push(entry);
    return entry;
  });
  const token = makeSession(user.id);
  json(response, 201, { user: publicUser(user) }, { "Set-Cookie": `relife_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200` });
});

route("POST", "/api/auth/login", async (request, response) => {
  const body = await parseJson(request);
  const address = email(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const database = await readDatabase();
  const user = database.users.find((entry) => entry.email === address);
  if (!user || !(await passwordMatches(password, user))) {
    return json(response, 401, { error: "Email or password is incorrect." });
  }
  const token = makeSession(user.id);
  json(response, 200, { user: publicUser(user) }, { "Set-Cookie": `relife_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200` });
});

route("POST", "/api/auth/logout", async (request, response) => {
  const token = parseCookies(request).relife_session;
  if (token) sessions.delete(token);
  json(response, 200, { success: true }, { "Set-Cookie": "relife_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" });
});

route("DELETE", "/api/me", requireUser(async (request, response, _url, user) => {
  const body = await parseJson(request);
  if (!(await passwordMatches(body.password, user))) {
    return json(response, 403, { error: "Confirm your password before deleting your local account." });
  }
  const removed = await updateDatabase((database) => {
    const productIds = database.products.filter((product) => product.userId === user.id).map((product) => product.id);
    const documentEntries = database.documents.filter((document) => document.userId === user.id);
    database.users = database.users.filter((entry) => entry.id !== user.id);
    database.products = database.products.filter((product) => product.userId !== user.id);
    database.events = database.events.filter((event) => event.userId !== user.id);
    database.documents = database.documents.filter((document) => document.userId !== user.id);
    database.shares = database.shares.filter((share) => share.ownerId !== user.id && !productIds.includes(share.productId));
    return documentEntries;
  });
  await Promise.all(removed.map((document) => fs.unlink(path.join(uploadDir, document.storedName)).catch(() => {})));
  const token = parseCookies(request).relife_session;
  if (token) sessions.delete(token);
  json(response, 200, { success: true }, { "Set-Cookie": "relife_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" });
}));

route("GET", "/api/dashboard", requireUser(async (_request, response, _url, user) => {
  const database = await readDatabase();
  const products = database.products.filter((product) => product.userId === user.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const productIds = new Set(products.map((product) => product.id));
  const events = database.events.filter((event) => productIds.has(event.productId)).sort(newestFirst);
  const endingSoon = products.filter((product) => warrantyStatus(product.warrantyExpiry) === "Ending soon");
  json(response, 200, {
    products: products.map((product) => productPayload(database, product, false)),
    recentEvents: events.slice(0, 6),
    metrics: { productCount: products.length, endingSoon: endingSoon.length, eventCount: events.length }
  });
}));

route("GET", "/api/products", requireUser(async (_request, response, _url, user) => {
  const database = await readDatabase();
  const products = database.products.filter((product) => product.userId === user.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  json(response, 200, { products: products.map((product) => productPayload(database, product, false)) });
}));

route("POST", "/api/products", requireUser(async (request, response, _url, user) => {
  const body = await parseJson(request);
  const checked = validateProduct(body);
  if (checked.error) return json(response, 400, { error: checked.error });
  const product = await updateDatabase((database) => {
    const createdAt = now();
    const entry = {
      id: id("prd"),
      userId: user.id,
      ...checked.value,
      createdAt,
      updatedAt: createdAt,
      fieldSources: {
        productName: sourceRecord(), brand: sourceRecord(), category: sourceRecord(), model: sourceRecord(),
        serialNumber: sourceRecord(), purchaseDate: sourceRecord(), warrantyExpiry: sourceRecord(), notes: sourceRecord()
      },
      repairability: { status: "unavailable", replaceableParts: "", toolsRequired: "", guidance: "", sourceReference: "", sourceUrl: "", updatedAt: createdAt }
    };
    database.products.push(entry);
    return entry;
  });
  const database = await readDatabase();
  json(response, 201, { product: productPayload(database, product) });
}));

route("GET", "/api/products/:id", requireUser(async (_request, response, url, user) => {
  const database = await readDatabase();
  const product = productForOwner(database, url.params.id, user.id);
  if (!product) return json(response, 404, { error: "Product not found." });
  json(response, 200, { product: productPayload(database, product) });
}));

route("PATCH", "/api/products/:id", requireUser(async (request, response, url, user) => {
  const body = await parseJson(request);
  const product = await updateDatabase((database) => {
    const existing = productForOwner(database, url.params.id, user.id);
    if (!existing) {
      const error = new Error("Product not found.");
      error.status = 404;
      throw error;
    }
    // Merge first so a partial update doesn't blank the fields it leaves out.
    const checked = validateProduct({ ...existing, ...body });
    if (checked.error) throw Object.assign(new Error(checked.error), { status: 400 });
    // Only fields that really changed get a new provenance timestamp.
    const changed = Object.keys(checked.value).filter((field) => checked.value[field] !== existing[field]);
    Object.assign(existing, checked.value);
    if (changed.length) existing.updatedAt = now();
    for (const field of changed) existing.fieldSources[field] = sourceRecord("User provided", existing.updatedAt);
    return existing;
  });
  const database = await readDatabase();
  json(response, 200, { product: productPayload(database, product) });
}));

route("DELETE", "/api/products/:id", requireUser(async (_request, response, url, user) => {
  const documents = await updateDatabase((database) => {
    const product = productForOwner(database, url.params.id, user.id);
    if (!product) {
      const error = new Error("Product not found.");
      error.status = 404;
      throw error;
    }
    const removed = database.documents.filter((document) => document.productId === product.id);
    database.products = database.products.filter((entry) => entry.id !== product.id);
    database.events = database.events.filter((event) => event.productId !== product.id);
    database.documents = database.documents.filter((document) => document.productId !== product.id);
    database.shares = database.shares.filter((share) => share.productId !== product.id);
    return removed;
  });
  await Promise.all(documents.map((document) => fs.unlink(path.join(uploadDir, document.storedName)).catch(() => {})));
  json(response, 200, { success: true });
}));

route("POST", "/api/products/:id/events", requireUser(async (request, response, url, user) => {
  const body = await parseJson(request);
  const eventType = safeText(body.eventType, 60);
  const eventDate = safeText(body.eventDate, 32);
  const description = safeText(body.description, 1400);
  const provider = safeText(body.provider, 160);
  // Number("") is 0, so a blank field has to be caught before converting.
  const rawCost = String(body.cost ?? "").trim();
  const cost = rawCost === "" ? null : Number(rawCost);
  if (!eventType || !eventDate || !description) return json(response, 400, { error: "Event type, date, and description are required." });
  if (!isCalendarDate(eventDate)) return json(response, 400, { error: "Enter a real event date." });
  if (cost !== null && !(Number.isFinite(cost) && cost >= 0)) return json(response, 400, { error: "Cost must be a number of 0 or more, or left blank." });
  const event = await updateDatabase((database) => {
    const product = productForOwner(database, url.params.id, user.id);
    if (!product) {
      const error = new Error("Product not found.");
      error.status = 404;
      throw error;
    }
    const entry = { id: id("evt"), productId: product.id, userId: user.id, eventType, eventDate, description, provider, cost, createdAt: now() };
    database.events.push(entry);
    product.updatedAt = now();
    return entry;
  });
  json(response, 201, { event });
}));

route("POST", "/api/products/:id/repairability", requireUser(async (request, response, url, user) => {
  const body = await parseJson(request);
  const product = await updateDatabase((database) => {
    const existing = productForOwner(database, url.params.id, user.id);
    if (!existing) {
      const error = new Error("Product not found.");
      error.status = 404;
      throw error;
    }
    const cleaned = cleanRepairability(body, existing.repairability);
    if (cleaned.error) {
      const error = new Error(cleaned.error);
      error.status = 400;
      throw error;
    }
    existing.repairability = cleaned.value;
    existing.updatedAt = now();
    return existing;
  });
  const database = await readDatabase();
  json(response, 200, { product: productPayload(database, product) });
}));

route("POST", "/api/products/:id/documents", requireUser(async (request, response, url, user) => {
  const body = await parseJson(request, Math.ceil(maxUploadBytes * 1.5));
  const documentType = safeText(body.documentType, 50);
  const filename = safeFilename(body.name);
  const mimeType = safeText(body.mimeType, 100);
  const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : "";
  const base64 = dataUrl.match(/^data:([^;,]+);base64,(.*)$/);
  if (!documentType || !filename || !base64 || !allowedMimeTypes.has(mimeType) || base64[1] !== mimeType) {
    return json(response, 400, { error: "Choose a permitted PDF, image, or plain-text document and classify it." });
  }
  const content = Buffer.from(base64[2], "base64");
  if (!content.length) return json(response, 400, { error: "That file is empty." });
  if (content.length > maxUploadBytes) return json(response, 413, { error: "Documents must be 2 MB or smaller." });
  // Store the file before its record, so a failed write can't leave a document that doesn't exist.
  const storedName = crypto.randomBytes(20).toString("hex");
  const file = path.join(uploadDir, storedName);
  await ensureStore();
  let document;
  try {
    await fs.writeFile(file, content, { flag: "wx" });
    document = await updateDatabase((database) => {
      const product = productForOwner(database, url.params.id, user.id);
      if (!product) {
        const error = new Error("Product not found.");
        error.status = 404;
        throw error;
      }
      const entry = { id: id("doc"), productId: product.id, userId: user.id, documentType, name: filename, mimeType, size: content.length, storedName, createdAt: now() };
      database.documents.push(entry);
      product.updatedAt = now();
      return entry;
    });
  } catch (error) {
    await fs.rm(file, { force: true }).catch(() => {});
    throw error;
  }
  json(response, 201, { document });
}));

route("GET", "/api/documents/:id/download", requireUser(async (_request, response, url, user) => {
  const database = await readDatabase();
  const document = database.documents.find((entry) => entry.id === url.params.id && entry.userId === user.id);
  if (!document) return json(response, 404, { error: "Document not found." });
  // Open before sending headers: a stream error nobody handles takes the whole server down.
  let handle;
  let stats;
  try {
    handle = await fs.open(path.join(uploadDir, document.storedName), "r");
    stats = await handle.stat();
    if (!stats.isFile()) throw new Error("Not a file");
  } catch {
    await handle?.close();
    return json(response, 404, { error: "The stored document could not be opened." });
  }
  const encodedName = encodeURIComponent(document.name).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  response.writeHead(200, {
    "Content-Type": document.mimeType,
    "Content-Length": stats.size,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodedName}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store"
  });
  await pipeline(handle.createReadStream(), response).catch((error) => {
    if (error.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(error);
  });
}));

route("DELETE", "/api/documents/:id", requireUser(async (_request, response, url, user) => {
  const document = await updateDatabase((database) => {
    const found = database.documents.find((entry) => entry.id === url.params.id && entry.userId === user.id);
    if (!found) {
      const error = new Error("Document not found.");
      error.status = 404;
      throw error;
    }
    database.documents = database.documents.filter((entry) => entry.id !== found.id);
    return found;
  });
  await fs.unlink(path.join(uploadDir, document.storedName)).catch(() => {});
  json(response, 200, { success: true });
}));

route("GET", "/api/providers", requireUser(async (_request, response) => {
  json(response, 200, {
    providers: [],
    note: "No provider records have been added to this self-hosted prototype. This directory intentionally does not invent repair listings.",
    updatedAt: now()
  });
}));

route("POST", "/api/products/:id/shares", requireUser(async (request, response, url, user) => {
  const body = await parseJson(request);
  const allowedFields = new Set(["identity", "warranty", "repairability", "timeline"]);
  const fields = Array.isArray(body.fields) ? body.fields.filter((field) => allowedFields.has(field)) : [];
  const expiry = safeText(body.expiresAt, 64);
  if (!fields.length) return json(response, 400, { error: "Select at least one safe passport section to share." });
  const expiryDate = expiry ? new Date(expiry) : null;
  if (expiry && Number.isNaN(expiryDate?.getTime())) return json(response, 400, { error: "Enter a valid expiry date and time." });
  if (expiryDate && expiryDate.getTime() <= Date.now()) return json(response, 400, { error: "The share expiry must be in the future." });
  const share = await updateDatabase((database) => {
    const product = productForOwner(database, url.params.id, user.id);
    if (!product) {
      const error = new Error("Product not found.");
      error.status = 404;
      throw error;
    }
    const entry = { id: id("shr"), token: crypto.randomBytes(18).toString("base64url"), productId: product.id, ownerId: user.id, fields, expiresAt: expiryDate?.toISOString() || null, createdAt: now(), revokedAt: null };
    database.shares.push(entry);
    return entry;
  });
  json(response, 201, { share: { ...share, token: undefined } });
}));

route("GET", "/api/products/:id/shares", requireUser(async (_request, response, url, user) => {
  const database = await readDatabase();
  const product = productForOwner(database, url.params.id, user.id);
  if (!product) return json(response, 404, { error: "Product not found." });
  const shares = database.shares.filter((share) => share.productId === product.id).reverse(); // newest first
  json(response, 200, { shares });
}));

route("POST", "/api/shares/:id/revoke", requireUser(async (_request, response, url, user) => {
  const share = await updateDatabase((database) => {
    const found = database.shares.find((entry) => entry.id === url.params.id && entry.ownerId === user.id);
    if (!found) {
      const error = new Error("Share link not found.");
      error.status = 404;
      throw error;
    }
    found.revokedAt = now();
    return found;
  });
  json(response, 200, { share: { ...share, token: undefined } });
}));

route("GET", "/api/public/:token", async (_request, response, url) => {
  const database = await readDatabase();
  const share = database.shares.find((entry) => entry.token === url.params.token);
  if (!share || share.revokedAt || (share.expiresAt && new Date(share.expiresAt).getTime() <= Date.now())) {
    return json(response, 404, { error: "This passport link is unavailable, expired, or revoked." });
  }
  const product = database.products.find((entry) => entry.id === share.productId);
  if (!product) return json(response, 404, { error: "This passport is unavailable." });
  const result = { sharedAt: share.createdAt, expiresAt: share.expiresAt, fields: share.fields, product: {} };
  if (share.fields.includes("identity")) result.product.identity = { productName: product.productName, brand: product.brand, model: product.model, category: product.category, sources: { productName: product.fieldSources.productName, brand: product.fieldSources.brand, model: product.fieldSources.model, category: product.fieldSources.category } };
  if (share.fields.includes("warranty")) result.product.warranty = { warrantyExpiry: product.warrantyExpiry, warrantyStatus: warrantyStatus(product.warrantyExpiry), source: product.fieldSources.warrantyExpiry };
  if (share.fields.includes("repairability")) {
    // Notes without a source stay private.
    result.product.repairability = product.repairability?.status === "available" ? product.repairability : { status: "unavailable" };
  }
  if (share.fields.includes("timeline")) result.product.events = database.events.filter((event) => event.productId === product.id).sort(newestFirst).map(({ eventType, eventDate, description, provider }) => ({ eventType, eventDate, description, provider }));
  json(response, 200, result);
});

function matchRoute(method, pathname) {
  for (const [key, handler] of handlers) {
    const [routeMethod, pattern] = key.split(" ");
    if (routeMethod !== method) continue;
    const names = [];
    const expression = pattern.replace(/:[^/]+/g, (segment) => {
      names.push(segment.slice(1));
      return "([^/]+)";
    });
    const match = pathname.match(new RegExp(`^${expression}$`));
    if (!match) continue;
    try {
      return { handler, params: Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])])) };
    } catch {
      return null;
    }
  }
  return null;
}

const server = createServer(async (request, response) => {
  try {
    // Plain concatenation: a path starting with "//" must not be read as a host name.
    const url = new URL(`http://localhost${request.url}`);
    const found = matchRoute(request.method, url.pathname);
    if (found) {
      const user = await currentUser(request);
      url.params = found.params;
      return await found.handler(request, response, url, user);
    }
    if (url.pathname.startsWith("/api/")) return json(response, 404, { error: "API route not found." });
    return serveStatic(response, url.pathname);
  } catch (error) {
    responseError(response, error);
  }
});

const port = Number(process.env.PORT || 4173);
await ensureStore();
server.on("error", (error) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} is already in use. ReLife may already be running: close it, or set a different PORT.` : error);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`ReLife is running at http://127.0.0.1:${port}`);
});
