/* Newsletter sign-up -> Kit (kit.com, formerly ConvertKit). No SDK.

   Environment variables
     KIT_API_KEY   v4 API key: Kit -> Settings -> Developer -> "Add a new key"
     KIT_FORM_ID   optional: also add the subscriber to this form (its number
                   from GET /v4/forms), e.g. to send the form's welcome e-mail */

const API = "https://api.kit.com/v4";
const TIMEOUT_MS = 8000;
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

export function validEmail(s) {
  return typeof s === "string" && s.length <= 254 && EMAIL.test(s);
}

async function kit(env, path, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(API + path, {
      method: "POST",
      headers: { "X-Kit-Api-Key": env.KIT_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  } finally { clearTimeout(timer); }
}

/* -> { ok: true } or { error, status?, detail? } */
export async function subscribe(env, email, referrer) {
  email = String(email || "").trim();
  if (!validEmail(email)) return { error: "invalid_email" };
  if (!env.KIT_API_KEY) return { error: "not_configured" };
  try {
    // an upsert: 201 new, 200 already on the list
    const made = await kit(env, "/subscribers", { email_address: email });
    if (made.status === 422) return { error: "invalid_email" };
    if (!made.ok) return { error: "kit_error", status: made.status, detail: JSON.stringify(made.data).slice(0, 300) };

    const form = String(env.KIT_FORM_ID || "").trim();
    if (/^\d+$/.test(form)) {
      const added = await kit(env, `/forms/${form}/subscribers`, { email_address: email, ...(referrer ? { referrer } : {}) });
      // the address is saved either way; a wrong form id must not lose it
      if (!added.ok) console.error("newsletter: form", form, added.status, JSON.stringify(added.data).slice(0, 300));
    }
    return { ok: true };
  } catch (e) {
    return { error: e && e.name === "AbortError" ? "timeout" : "network", detail: String((e && e.message) || e).slice(0, 200) };
  }
}
