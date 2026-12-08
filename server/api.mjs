/* ============================================================
   LORIASHVILI — backend (shop checkout + admin).
   One web-standard handler: handle(Request, env) -> Response.
   Runs as a Netlify Function (netlify/functions/api.mjs) and in
   the local dev server (dev-server.mjs).

   Environment variables
     STRIPE_SECRET_KEY      sk_test_… / sk_live_… (or a restricted key)
     STRIPE_WEBHOOK_SECRET  whsec_…   (optional: stock countdown)
     SHIPPO_API_KEY         shippo_live_…  (optional: live carrier rates, see shippo.mjs)
     KIT_API_KEY            Kit v4 API key (newsletter sign-up, see newsletter.mjs)
     ADMIN_PASSWORD         password for /admin/
     GITHUB_TOKEN           fine-grained token, Contents: read & write
     GITHUB_REPO            owner/name   (default kgomasa2/loriashvili)
     GITHUB_BRANCH          default master
   ============================================================ */
import core from "../js/shop-core.js";
import { stripe, StripeError, verifyWebhook, hmacHex, safeEqual } from "./stripe.mjs";
import { getStorage, CONTENT_FILES, isUploadPath } from "./storage.mjs";
import { liveRates, shippoConfigured } from "./shippo.mjs";
import { subscribe } from "./newsletter.mjs";

const COOKIE = "lor_admin";
const SESSION_DAYS = 30;
const MAX_QTY = 20;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}
const fail = (status, error, extra) => json({ error, ...(extra || {}) }, status);

async function readJSON(request) {
  try { return await request.json(); } catch (e) { return null; }
}

/* ------------------------------------------------------------
   public content, as the live site serves it
   ------------------------------------------------------------ */
async function siteJSON(request, env, name) {
  const origin = env.CONTENT_ORIGIN || new URL(request.url).origin;
  const res = await fetch(`${origin}/${CONTENT_FILES[name]}`, { headers: { "Cache-Control": "no-cache" } });
  if (!res.ok) throw new Error(`cannot load ${name}.json (${res.status})`);
  return res.json();
}

/* ------------------------------------------------------------
   POST /api/checkout  { items: [{ slug, qty }], country }
   Prices, weights and shipping are recomputed here from the
   site's own content — nothing the browser sends is trusted.
   `quote` replaces the table's shipping quote (live carrier rates).
   ------------------------------------------------------------ */
export function buildCheckoutParams({ shop, settings, items, country, origin, quote }) {
  const currency = core.currencyOf(settings);
  const bySlug = {};
  (shop.items || []).forEach((it) => { bySlug[it.slug] = it; });

  const merged = {};
  for (const row of items || []) {
    const slug = String((row && row.slug) || "");
    const qty = Math.floor(Number(row && row.qty));
    if (!slug || !(qty > 0)) continue;
    merged[slug] = Math.min(MAX_QTY, (merged[slug] || 0) + qty);
  }
  const lines = [];
  for (const slug of Object.keys(merged)) {
    const item = bySlug[slug];
    if (!item) return { error: "unknown_item", slug };
    if (!core.isBuyable(item)) return { error: "sold_out", slug, name: item.name };
    const stock = core.stockOf(item);
    if (stock !== null && merged[slug] > stock) return { error: "not_enough_stock", slug, name: item.name, left: stock };
    lines.push({ item, qty: merged[slug] });
  }
  if (!lines.length) return { error: "empty_cart" };

  country = String(country || "").toUpperCase();
  if (core.shippableCountries(settings).indexOf(country) < 0) return { error: "no_shipping", country };
  const q = quote || core.quote(settings, country, lines);
  if (!q.ok) return { error: "no_shipping", country };

  const https = /^https:/.test(origin);
  const itemsMeta = lines.map((l) => `${l.item.slug}:${l.qty}`).join(",").slice(0, 480);
  const summary = lines.map((l) => `${l.item.name} ×${l.qty}`).join(", ").slice(0, 480);

  const params = {
    mode: "payment",
    locale: "auto",
    line_items: lines.map((l) => {
      const img = l.item.cover || l.item.hero;
      return {
        quantity: l.qty,
        price_data: {
          currency: currency.toLowerCase(),
          unit_amount: core.toMinor(l.item.amount, currency),
          product_data: {
            name: String(l.item.name).slice(0, 240),
            ...(https && img ? { images: [origin + (img.startsWith("/") ? img : "/" + img)] } : {}),
            metadata: { slug: l.item.slug }
          }
        }
      };
    }),
    shipping_address_collection: { allowed_countries: [country] },
    shipping_options: q.methods.map((m) => {
      const d = Array.isArray(m.days) ? m.days.map(Number).filter((n) => n > 0) : [];
      return {
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: String(m.name).slice(0, 100),
          fixed_amount: { amount: core.toMinor(m.price, currency), currency: currency.toLowerCase() },
          ...(d.length ? {
            delivery_estimate: {
              minimum: { unit: "business_day", value: Math.min(...d) },
              maximum: { unit: "business_day", value: Math.max(...d) }
            }
          } : {})
        }
      };
    }),
    phone_number_collection: { enabled: true },
    allow_promotion_codes: true,
    success_url: `${origin}/shop/thanks/?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/shop/?cart=open`,
    metadata: { items: itemsMeta, country, weight_g: String(Math.round(q.weight)), shipping_source: q.source || "table" },
    payment_intent_data: { description: summary, metadata: { items: itemsMeta, country } }
  };
  return { params, quote: q, lines };
}

/* The table in shipping.json decides WHERE we ship and is always the
   fallback; with "liveRates" on and a Shippo key, the price comes from the
   carrier instead. Free shipping (freeFrom) wins over both. */
async function withLiveRates(env, settings, built) {
  const q = built.quote;
  if (!settings.liveRates || !shippoConfigured(env) || q.free) return { ...q, source: "table" };
  const tableDays = q.methods[0] && q.methods[0].days;
  const live = await liveRates(env, {
    country: built.country, countryName: core.countryName(built.country), grams: q.weight, lines: built.lines,
    currency: core.currencyOf(settings), fallbackDays: tableDays
  });
  if (live.methods) return { ...q, methods: live.methods, source: "shippo" };
  console.error("shippo:", built.country, q.weight + "g", live.error, live.detail || "");
  return { ...q, source: "table", liveError: live.error };
}

async function loadCart(request, env) {
  const body = await readJSON(request);
  if (!body) return { response: fail(400, "bad_request") };
  let shop, settings;
  try {
    [shop, settings] = await Promise.all([siteJSON(request, env, "shop"), siteJSON(request, env, "shipping")]);
  } catch (e) { return { response: fail(502, "content_unavailable") }; }

  const origin = env.SITE_URL || new URL(request.url).origin;
  const args = { shop, settings, items: body.items, country: body.country, origin };
  const built = buildCheckoutParams(args);
  if (built.error) return { response: fail(400, built.error, built) };
  built.country = String(body.country || "").toUpperCase();
  const quote = await withLiveRates(env, settings, built);
  return { args, quote };
}

/* POST /api/quote { items, country } -> what shipping will cost at checkout */
async function quoteRoute(request, env) {
  const cart = await loadCart(request, env);
  if (cart.response) return cart.response;
  const q = cart.quote;
  return json({ ok: true, source: q.source, weight: q.weight, subtotal: q.subtotal, methods: q.methods });
}

async function checkout(request, env) {
  const cart = await loadCart(request, env);
  if (cart.response) return cart.response;
  const built = buildCheckoutParams({ ...cart.args, quote: cart.quote });
  if (built.error) return fail(400, built.error, built);
  try {
    const session = await stripe(env, "POST", "/v1/checkout/sessions", built.params);
    return json({ url: session.url });
  } catch (e) {
    if (e instanceof StripeError && e.code === "not_configured") return fail(503, "payments_not_configured");
    console.error("checkout:", e.message);
    return fail(502, "stripe_error", { message: e.message });
  }
}

/* ------------------------------------------------------------
   POST /api/subscribe  { email }   newsletter pop-up -> Kit
   "website" is a field no person sees: whoever fills it in is a bot,
   and gets the same answer as everybody else.
   ------------------------------------------------------------ */
async function subscribeRoute(request, env) {
  if (!sameOrigin(request)) return fail(403, "bad_origin");
  const body = await readJSON(request);
  if (!body) return fail(400, "bad_request");
  if (body.website) return json({ ok: true });
  const out = await subscribe(env, body.email, env.SITE_URL || new URL(request.url).origin);
  if (out.ok) return json({ ok: true });
  if (out.error === "invalid_email") return fail(400, "invalid_email");
  if (out.error === "not_configured") return fail(503, "newsletter_not_configured");
  console.error("newsletter:", out.error, out.status || "", out.detail || "");
  return fail(502, "newsletter_error");
}

/* ------------------------------------------------------------
   POST /api/stripe-webhook   (optional)
   On a paid order, counts stock down for items that track it.
   ------------------------------------------------------------ */
function parseItemsMeta(s) {
  const out = {};
  String(s || "").split(",").forEach((pair) => {
    const i = pair.lastIndexOf(":");
    const slug = pair.slice(0, i), qty = parseInt(pair.slice(i + 1), 10);
    if (i > 0 && slug && qty > 0) out[slug] = (out[slug] || 0) + qty;
  });
  return out;
}

async function webhook(request, env) {
  const raw = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET) return fail(503, "webhook_not_configured");
  if (!(await verifyWebhook(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET))) {
    return fail(400, "bad_signature");
  }
  let event;
  try { event = JSON.parse(raw); } catch (e) { return fail(400, "bad_json"); }
  if (event.type !== "checkout.session.completed") return json({ ok: true, ignored: event.type });

  const session = event.data.object;
  if (session.payment_status !== "paid") return json({ ok: true, ignored: "unpaid" });
  const bought = parseItemsMeta(session.metadata && session.metadata.items);
  const storage = getStorage(env);
  if (!storage || !Object.keys(bought).length) return json({ ok: true, stock: "skipped" });

  // Stripe may deliver an event more than once: remember on the payment that stock was applied
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : null;
  if (piId) {
    const pi = await stripe(env, "GET", `/v1/payment_intents/${piId}`);
    if (pi.metadata && pi.metadata.stock_applied) return json({ ok: true, stock: "already" });
  }
  const text = await storage.readText(CONTENT_FILES.shop);
  const shop = JSON.parse(text);
  let changed = false;
  (shop.items || []).forEach((it) => {
    if (bought[it.slug] && core.stockOf(it) !== null) {
      it.stock = Math.max(0, it.stock - bought[it.slug]);
      changed = true;
    }
  });
  if (changed) {
    await storage.publish({ [CONTENT_FILES.shop]: JSON.stringify(shop, null, 2) + "\n" }, [], "Shop: stock after order");
  }
  if (piId) await stripe(env, "POST", `/v1/payment_intents/${piId}`, { metadata: { stock_applied: "1" } });
  return json({ ok: true, stock: changed ? "updated" : "untracked" });
}

/* ------------------------------------------------------------
   admin session (single password -> signed, HttpOnly cookie)
   ------------------------------------------------------------ */
const sessionSecret = (env) => env.SESSION_SECRET || "lor-session:" + env.ADMIN_PASSWORD;

async function makeToken(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  return `${exp}.${await hmacHex(sessionSecret(env), "admin." + exp)}`;
}
async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([^;]+)"));
  if (!m) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split(".");
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, await hmacHex(sessionSecret(env), "admin." + exp));
}
function cookie(request, value, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}
function sameOrigin(request) {
  const o = request.headers.get("origin");
  return !o || o === new URL(request.url).origin;
}

async function login(request, env) {
  if (!env.ADMIN_PASSWORD) return fail(503, "admin_not_configured");
  const body = await readJSON(request);
  const given = String((body && body.password) || "");
  // compare digests so timing does not leak the password length
  const ok = safeEqual(await hmacHex("lor-login", given), await hmacHex("lor-login", env.ADMIN_PASSWORD));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 700));
    return fail(401, "wrong_password");
  }
  return json({ ok: true }, 200, { "Set-Cookie": cookie(request, await makeToken(env), SESSION_DAYS * 86400) });
}

/* ------------------------------------------------------------
   admin: content
   ------------------------------------------------------------ */
const DEFAULT_SHIPPING = { currency: "EUR", shipsFrom: "", defaultWeight: 300, packagingWeight: 50, freeFrom: null, excludedCountries: [], zones: [] };

async function adminContent(env) {
  const storage = getStorage(env);
  if (!storage) return fail(503, "storage_not_configured");
  const out = {};
  await Promise.all(Object.keys(CONTENT_FILES).map(async (name) => {
    const text = await storage.readText(CONTENT_FILES[name]);
    try { out[name] = text ? JSON.parse(text) : null; } catch (e) { out[name] = null; }
  }));
  if (!out.shipping) out.shipping = DEFAULT_SHIPPING;
  return json({ content: out, storage: storage.kind, payments: !!env.STRIPE_SECRET_KEY, live: /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || "") });
}

async function adminUpload(request, env) {
  const storage = getStorage(env);
  if (!storage) return fail(503, "storage_not_configured");
  const body = await readJSON(request);
  if (!body || typeof body.data !== "string") return fail(400, "bad_request");
  const clean = String(body.name || "image").toLowerCase().replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "image";
  const ext = body.type === "image/png" ? "png" : body.type === "image/webp" ? "webp" : "jpg";
  const path = `assets/uploads/${Date.now().toString(36)}-${clean}.${ext}`;
  if (!isUploadPath(path)) return fail(400, "bad_name");
  if (body.data.length > 4e6) return fail(413, "too_large");   // base64; hosts cap a request at 4.5-6 MB
  return json(await storage.upload(path, body.data));
}

async function adminPublish(request, env) {
  const storage = getStorage(env);
  if (!storage) return fail(503, "storage_not_configured");
  const body = await readJSON(request);
  if (!body || !body.content || typeof body.content !== "object") return fail(400, "bad_request");
  const files = {};
  for (const name of Object.keys(body.content)) {
    if (!CONTENT_FILES[name]) return fail(400, "unknown_file", { name });
    const value = body.content[name];
    if (!value || typeof value !== "object") return fail(400, "bad_content", { name });
    files[CONTENT_FILES[name]] = JSON.stringify(value, null, 2) + "\n";
  }
  const uploads = [];
  for (const u of body.uploads || []) {
    if (!u || !isUploadPath(u.path) || !/^[0-9a-f]{40}$/.test(String(u.sha))) {
      if (u && u.sha === "local") continue;
      return fail(400, "bad_upload");
    }
    uploads.push({ path: u.path, sha: u.sha });
  }
  if (!Object.keys(files).length && !uploads.length) return json({ ok: true, unchanged: true });
  const message = "Admin: " + (String(body.message || "").slice(0, 120) || "content update");
  const result = await storage.publish(files, uploads, message);
  return json({ ok: true, ...result });
}

async function adminMedia(request, env) {
  const storage = getStorage(env);
  if (!storage) return fail(503, "storage_not_configured");
  const path = (new URL(request.url).searchParams.get("path") || "").replace(/^\/+/, "");
  const file = await storage.readMedia(path);
  if (!file) return fail(404, "not_found");
  return new Response(file.body, { headers: { "Content-Type": file.type, "Cache-Control": "private, max-age=600" } });
}

/* ------------------------------------------------------------
   admin: orders (read straight from Stripe — no own database)
   ------------------------------------------------------------ */
function orderOf(s) {
  const ship = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || null;
  const cust = s.customer_details || {};
  const pi = s.payment_intent && typeof s.payment_intent === "object" ? s.payment_intent : null;
  const rate = s.shipping_cost && s.shipping_cost.shipping_rate;
  return {
    id: s.id,
    created: s.created,
    paid: s.payment_status === "paid",
    live: !!s.livemode,
    email: cust.email || "",
    name: (ship && ship.name) || cust.name || "",
    phone: cust.phone || "",
    address: (ship && ship.address) || cust.address || null,
    total: s.amount_total,
    shipping: s.shipping_cost ? s.shipping_cost.amount_total : null,
    shippingName: rate && typeof rate === "object" ? rate.display_name : "",
    currency: String(s.currency || "").toUpperCase(),
    items: ((s.line_items && s.line_items.data) || []).map((li) => ({ name: li.description, qty: li.quantity, total: li.amount_total })),
    itemsMeta: (s.metadata && s.metadata.items) || "",
    paymentIntent: pi ? pi.id : (typeof s.payment_intent === "string" ? s.payment_intent : ""),
    shipped: (pi && pi.metadata && pi.metadata.shipped) || "",
    tracking: (pi && pi.metadata && pi.metadata.tracking) || ""
  };
}

async function adminOrders(env) {
  const base = { limit: 100, status: "complete" };
  let list;
  try {
    list = await stripe(env, "GET", "/v1/checkout/sessions", {
      ...base, expand: ["data.line_items", "data.payment_intent", "data.shipping_cost.shipping_rate"]
    });
  } catch (e) {
    if (e instanceof StripeError && e.code === "not_configured") return fail(503, "payments_not_configured");
    try { list = await stripe(env, "GET", "/v1/checkout/sessions", { ...base, expand: ["data.payment_intent"] }); }
    catch (e2) { return fail(502, "stripe_error", { message: e2.message }); }
  }
  return json({ orders: (list.data || []).map(orderOf), more: !!list.has_more });
}

async function adminShip(request, env) {
  const body = await readJSON(request);
  const id = String((body && body.paymentIntent) || "");
  if (!/^pi_[A-Za-z0-9_]+$/.test(id)) return fail(400, "bad_request");
  try {
    await stripe(env, "POST", `/v1/payment_intents/${id}`, {
      metadata: {
        shipped: body.shipped ? new Date().toISOString().slice(0, 10) : "",
        tracking: String(body.tracking || "").slice(0, 200)
      }
    });
  } catch (e) { return fail(502, "stripe_error", { message: e.message }); }
  return json({ ok: true });
}

/* ------------------------------------------------------------
   router
   ------------------------------------------------------------ */
export async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  try {
    if (path === "/api/checkout" && method === "POST") return await checkout(request, env);
    if (path === "/api/quote" && method === "POST") return await quoteRoute(request, env);
    if (path === "/api/subscribe" && method === "POST") return await subscribeRoute(request, env);
    if (path === "/api/stripe-webhook" && method === "POST") return await webhook(request, env);

    if (path.startsWith("/api/admin")) {
      if (method !== "GET" && !sameOrigin(request)) return fail(403, "bad_origin");
      if (path === "/api/admin/login" && method === "POST") return await login(request, env);
      if (path === "/api/admin/logout" && method === "POST") return json({ ok: true }, 200, { "Set-Cookie": cookie(request, "", 0) });
      if (path === "/api/admin/session" && method === "GET") {
        return json({ admin: await isAdmin(request, env), configured: !!env.ADMIN_PASSWORD });
      }
      if (!(await isAdmin(request, env))) return fail(401, "unauthorized");
      if (path === "/api/admin/content" && method === "GET") return await adminContent(env);
      if (path === "/api/admin/upload" && method === "POST") return await adminUpload(request, env);
      if (path === "/api/admin/publish" && method === "POST") return await adminPublish(request, env);
      if (path === "/api/admin/media" && method === "GET") return await adminMedia(request, env);
      if (path === "/api/admin/orders" && method === "GET") return await adminOrders(env);
      if (path === "/api/admin/orders/ship" && method === "POST") return await adminShip(request, env);
    }
    return fail(404, "not_found");
  } catch (e) {
    console.error("api:", e && e.stack ? e.stack : e);
    return fail(500, "server_error", { message: String((e && e.message) || e).slice(0, 300) });
  }
}
