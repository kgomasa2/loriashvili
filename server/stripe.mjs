/* Minimal Stripe REST client — no SDK, so the site keeps having no build step. */

const API = "https://api.stripe.com";

/* { a: { b: [1, { c: 2 }] } } -> a[b][0]=1&a[b][1][c]=2 */
export function formEncode(obj) {
  const out = [];
  (function walk(value, key) {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${key}[${i}]`));
    else if (typeof value === "object") {
      for (const k of Object.keys(value)) walk(value[k], key ? `${key}[${k}]` : k);
    } else out.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
  })(obj, "");
  return out.join("&");
}

export class StripeError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

export async function stripe(env, method, path, params) {
  const key = env.STRIPE_SECRET_KEY;
  if (!key) throw new StripeError("Stripe is not configured (STRIPE_SECRET_KEY is missing)", 503, "not_configured");
  let url = API + path;
  const init = { method, headers: { Authorization: "Bearer " + key } };
  if (params && method === "GET") url += "?" + formEncode(params);
  else if (params) {
    init.headers["Content-Type"] = "application/x-www-form-urlencoded";
    init.body = formEncode(params);
  }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.error || {};
    throw new StripeError(e.message || "Stripe error " + res.status, res.status, e.code || e.type);
  }
  return data;
}

function hex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}
export function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* Verifies the Stripe-Signature header ("t=…,v1=…") against the raw body. */
export async function verifyWebhook(rawBody, header, secret, toleranceSec = 300) {
  if (!header || !secret) return false;
  let t = null;
  const sigs = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") sigs.push(v);
  }
  if (!t || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const expected = await hmacHex(secret, `${t}.${rawBody}`);
  return sigs.some((s) => safeEqual(s, expected));
}
