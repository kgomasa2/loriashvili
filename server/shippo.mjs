/* Live carrier rates from Shippo (https://goshippo.com) — the same source the
   old Cargo shop used. No SDK, one REST call per quote.

   Colissimo prices depend on the destination country and the weight, not on
   the street, so the rate is asked for a representative address in the
   buyer's country: the cart only knows the country, the real address is typed
   on Stripe's page afterwards.

   Anything that goes wrong here (no key, carrier not enabled, timeout, a
   country the carrier does not serve) returns an error and the caller falls
   back to the table in content/shipping.json.

   Environment variables
     SHIPPO_API_KEY    shippo_live_…
     SHIPPO_CARRIERS   optional, comma-separated, default "colissimo"
     SHIPPO_FROM       optional JSON with the sender's address
                       ({"name","street1","city","zip","country","phone"}) */

const API = "https://api.goshippo.com";
const TIMEOUT_MS = 8000;
const CACHE_MS = 6 * 60 * 60 * 1000;
const FAIL_CACHE_MS = 20 * 60 * 1000;        // do not ask again at once for a country the carrier refused
const MAX_PARCEL_G = 30000;

const DEFAULT_FROM = { name: "Sofiya Loriashvili", street1: "1 rue de Rivoli", city: "Paris", zip: "75001", country: "FR", phone: "+33140000000" };

/* no customs paperwork inside the EU customs territory */
const EU = "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE MC".split(" ");

/* country -> [city, postcode, state] : a central address in each country */
const DEST = {
  FR: ["Paris", "75003"], MC: ["Monaco", "98000"],
  DE: ["Berlin", "10115"], ES: ["Madrid", "28001"], IT: ["Roma", "00184"], PT: ["Lisboa", "1100-148"],
  BE: ["Bruxelles", "1000"], NL: ["Amsterdam", "1012 JS"], LU: ["Luxembourg", "1136"], AT: ["Wien", "1010"],
  IE: ["Dublin", "D02 X285"], DK: ["København", "1050"], SE: ["Stockholm", "111 20"], FI: ["Helsinki", "00100"],
  PL: ["Warszawa", "00-001"], CZ: ["Praha", "110 00"], SK: ["Bratislava", "811 01"], HU: ["Budapest", "1051"],
  RO: ["București", "010011"], BG: ["Sofia", "1000"], GR: ["Athina", "105 57"], HR: ["Zagreb", "10000"],
  SI: ["Ljubljana", "1000"], EE: ["Tallinn", "10111"], LV: ["Riga", "LV-1050"], LT: ["Vilnius", "01103"],
  CY: ["Nicosia", "1010"], MT: ["Valletta", "VLT 1117"],

  GB: ["London", "WC2N 5DU"], CH: ["Bern", "3011"], NO: ["Oslo", "0154"], IS: ["Reykjavik", "101"], LI: ["Vaduz", "9490"],
  UA: ["Kyiv", "01001"], MD: ["Chisinau", "2012"], RS: ["Beograd", "11000"], BA: ["Sarajevo", "71000"],
  ME: ["Podgorica", "81000"], MK: ["Skopje", "1000"], AL: ["Tirana", "1001"], TR: ["Istanbul", "34122"],
  GE: ["Tbilisi", "0105"], AM: ["Yerevan", "0010"], AZ: ["Baku", "1000"], AD: ["Andorra la Vella", "AD500"],
  SM: ["San Marino", "47890"], KZ: ["Almaty", "050000"],

  MA: ["Rabat", "10000"], TN: ["Tunis", "1000"], DZ: ["Alger", "16000"], EG: ["Cairo", "11511"], ZA: ["Cape Town", "8001"],
  IL: ["Tel Aviv", "6100000"], AE: ["Dubai", "00000"], IN: ["New Delhi", "110001"], TH: ["Bangkok", "10200"],
  SG: ["Singapore", "018956"], HK: ["Hong Kong", "999077"], TW: ["Taipei", "100"], CN: ["Beijing", "100000"],
  KR: ["Seoul", "04524"], JP: ["Tokyo", "100-0005"],
  AU: ["Sydney", "2000", "NSW"], NZ: ["Auckland", "1010"],
  CA: ["Toronto", "M5H 2N2", "ON"], MX: ["Ciudad de México", "06000", "CDMX"], BR: ["São Paulo", "01310-100", "SP"],
  AR: ["Buenos Aires", "C1002"], CL: ["Santiago", "8320000"], CO: ["Bogotá", "110111"]
};

const cache = new Map();

export function shippoConfigured(env) {
  return !!(env && env.SHIPPO_API_KEY);
}

function sender(env) {
  try {
    const f = env.SHIPPO_FROM ? JSON.parse(env.SHIPPO_FROM) : null;
    if (f && f.city && f.zip && f.country) return { ...DEFAULT_FROM, ...f };
  } catch (e) { /* fall through to the default */ }
  return DEFAULT_FROM;
}

function shipmentBody(env, { country, countryName, grams, lines, currency }) {
  /* no sample address: the country's own name as the city and a dummy
     postcode (Colissimo insists on one) — the carrier prices by country,
     and if it refuses, the table is used */
  const d = DEST[country] || [countryName || country, "00000"];
  const from = sender(env);
  const body = {
    address_from: { ...from, state: from.state || "" },
    address_to: { name: "Rate estimate", street1: "1 Main Street", city: d[0], zip: d[1], state: d[2] || "", country, phone: "+33140000001" },
    parcels: [{
      length: "25", width: "18", height: String(Math.min(30, Math.max(2, Math.ceil(grams / 150)))),
      distance_unit: "cm", weight: String(Math.max(1, Math.round(grams))), mass_unit: "g"
    }],
    async: false
  };
  if (EU.indexOf(country) < 0) {
    const pieces = lines.reduce((n, l) => n + l.qty, 0) || 1;
    body.customs_declaration = {
      contents_type: "MERCHANDISE",
      non_delivery_option: "RETURN",
      certify: true,
      certify_signer: from.name,
      incoterm: "DDU",
      invoiced_charges: { currency: "EUR", total_shipping: "0", total_taxes: "0", total_duties: "0", other_fees: "0" },
      items: lines.map((l) => ({
        description: "Book",
        quantity: l.qty,
        net_weight: String(Math.max(1, Math.round(grams / pieces * l.qty))),
        mass_unit: "g",
        value_amount: String(((Number(l.item.amount) || 0) * l.qty).toFixed(2)),
        value_currency: currency,
        origin_country: from.country,
        tariff_number: "490199"
      }))
    };
  }
  return body;
}

/* -> { methods: [{ name, days, price }] } or { error, detail } */
export async function liveRates(env, { country, countryName, grams, lines, currency, fallbackDays }) {
  if (!shippoConfigured(env)) return { error: "not_configured" };
  if (!(grams > 0) || grams > MAX_PARCEL_G) return { error: "weight_out_of_range" };

  const key = [country, Math.round(grams), currency].join("|");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.methods ? CACHE_MS : FAIL_CACHE_MS)) {
    return hit.methods ? { methods: hit.methods, cached: true } : { error: "no_rate", detail: "(cached)" };
  }

  const carriers = String(env.SHIPPO_CARRIERS || "colissimo").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let res, data;
  try {
    res = await fetch(API + "/shipments/", {
      method: "POST",
      headers: { Authorization: "ShippoToken " + env.SHIPPO_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(shipmentBody(env, { country, countryName, grams, lines, currency })),
      signal: ctl.signal
    });
    data = await res.json().catch(() => ({}));
  } catch (e) {
    return { error: e && e.name === "AbortError" ? "timeout" : "network", detail: String((e && e.message) || e).slice(0, 200) };
  } finally { clearTimeout(timer); }

  if (!res.ok) return { error: "http_" + res.status, detail: JSON.stringify(data).slice(0, 600) };

  const seen = {};
  const methods = (data.rates || [])
    .filter((r) => {
      const provider = String(r.provider || "").toLowerCase();
      const token = String((r.servicelevel && r.servicelevel.token) || "");
      if (!carriers.some((c) => provider.indexOf(c) >= 0)) return false;
      if (/pick_?up|relay|retrait|locker/i.test(token)) return false;   // needs a pick-up point the buyer has not chosen
      if (String(r.currency || "").toUpperCase() !== currency) return false;
      if (!(Number(r.amount) > 0) || seen[token]) return false;
      seen[token] = 1;
      return true;
    })
    .map((r) => {
      const level = (r.servicelevel && r.servicelevel.name) || "";
      const days = Number(r.estimated_days);
      return {
        name: (r.provider || "Shipping") + (level ? " — " + (/^domicile$/i.test(level) ? "home delivery" : level) : ""),
        days: days > 0 ? [days, days + 2] : (fallbackDays || null),
        price: Math.round(Number(r.amount) * 100) / 100
      };
    })
    .sort((a, b) => a.price - b.price)
    .slice(0, 3);

  if (!methods.length) {
    /* only what our own carriers said: Shippo also reports every carrier that does not apply */
    const msgs = (data.messages || [])
      .filter((m) => carriers.some((c) => String(m.source || "").toLowerCase().indexOf(c) >= 0))
      .map((m) => `${m.source}: ${m.text || ""}`).filter((v, i, a) => a.indexOf(v) === i).join(" | ");
    const others = (data.rates || []).map((r) => r.provider).filter((v, i, a) => a.indexOf(v) === i).join(",");
    cache.set(key, { at: Date.now(), methods: null });
    return { error: "no_rate", detail: (`status=${data.status || "?"} rates from [${others}] ${msgs}`).slice(0, 400) };
  }
  cache.set(key, { at: Date.now(), methods });
  return { methods };
}
