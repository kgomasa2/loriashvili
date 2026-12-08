/* ============================================================
   LORIASHVILI — shop core (shared by the browser cart AND the
   server checkout, so the shipping price the customer sees is
   exactly the one Stripe charges).
   Browser: window.LorShop.   Server: import core from "../js/shop-core.js"
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LorShop = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* Countries Stripe Checkout can ship to (ISO 3166-1 alpha-2). */
  var COUNTRIES = (
    "AC AD AE AF AG AI AL AM AO AQ AR AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
    "CA CD CF CG CH CI CK CL CM CN CO CR CV CW CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FO FR GA GB GD " +
    "GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IS IT JE JM JO JP KE KG KH " +
    "KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MK ML MM MN MO MQ MR MS MT MU MV MW MX " +
    "MY MZ NA NC NE NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PY QA RE RO RS RU RW SA SB SC SE " +
    "SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ " +
    "VA VC VE VG VN VU WF WS XK YE YT ZA ZM ZW"
  ).split(" ");

  var ZERO_DECIMAL = ["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"];

  function currencyOf(settings) {
    return String((settings && settings.currency) || "EUR").toUpperCase();
  }

  /* 12.5 (major units) -> 1250 (what Stripe wants) */
  function toMinor(amount, currency) {
    var n = Number(amount) || 0;
    return ZERO_DECIMAL.indexOf(String(currency).toUpperCase()) >= 0 ? Math.round(n) : Math.round(n * 100);
  }

  function formatMoney(amount, currency) {
    var n = Number(amount) || 0;
    var whole = Math.abs(n - Math.round(n)) < 0.005;
    try {
      return new Intl.NumberFormat("en", {
        style: "currency", currency: String(currency || "EUR").toUpperCase(),
        minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2
      }).format(n);
    } catch (e) {
      return (whole ? String(Math.round(n)) : n.toFixed(2)) + " " + currency;
    }
  }

  function countryName(code, locale) {
    try {
      return new Intl.DisplayNames([locale || "en"], { type: "region" }).of(code) || code;
    } catch (e) { return code; }
  }

  /* stock: null/undefined = not tracked (unlimited) */
  function stockOf(item) {
    return item && typeof item.stock === "number" && isFinite(item.stock) ? item.stock : null;
  }
  function isSoldOut(item) {
    if (!item) return true;
    if (item.available === false) return true;
    var s = stockOf(item);
    return s !== null && s <= 0;
  }
  function isBuyable(item) {
    /* buyUrl = sold by the publisher on their own site, never through our cart */
    return !!item && !item.buyUrl && Number(item.amount) > 0 && !isSoldOut(item);
  }

  function excluded(settings) {
    return (settings && settings.excludedCountries) || [];
  }

  /* first zone listing the country wins; a zone with "*" is the catch-all */
  function zoneFor(settings, country) {
    var zones = (settings && settings.zones) || [], wild = null;
    if (!country || excluded(settings).indexOf(country) >= 0) return null;
    for (var i = 0; i < zones.length; i++) {
      var list = zones[i].countries || [];
      if (list.indexOf(country) >= 0) return zones[i];
      if (!wild && list.indexOf("*") >= 0) wild = zones[i];
    }
    return wild;
  }

  /* every country the shop ships to, for the cart's country picker */
  function shippableCountries(settings) {
    var zones = (settings && settings.zones) || [], out = {}, all = false;
    zones.forEach(function (z) {
      (z.countries || []).forEach(function (c) { if (c === "*") all = true; else out[c] = 1; });
    });
    var list = all ? COUNTRIES.slice() : Object.keys(out);
    var ex = excluded(settings);
    return list.filter(function (c) { return ex.indexOf(c) < 0 && COUNTRIES.indexOf(c) >= 0; });
  }

  /* lines: [{ item, qty }] -> grams, packaging included */
  function cartWeight(settings, lines) {
    var def = Number(settings && settings.defaultWeight) || 0;
    var w = Number(settings && settings.packagingWeight) || 0;
    lines.forEach(function (l) {
      var iw = Number(l.item.weight);
      w += (iw > 0 ? iw : def) * l.qty;
    });
    return w;
  }
  function cartSubtotal(lines) {
    return lines.reduce(function (s, l) { return s + (Number(l.item.amount) || 0) * l.qty; }, 0);
  }

  /* price of one method for a weight. Heavier than the last bracket =
     shipped as several parcels of the last bracket. */
  function methodPrice(method, grams) {
    var rates = (method.rates || []).filter(function (r) { return Number(r.upTo) > 0; })
      .sort(function (a, b) { return a.upTo - b.upTo; });
    if (!rates.length) return null;
    for (var i = 0; i < rates.length; i++) if (grams <= rates[i].upTo) return Number(rates[i].price) || 0;
    var last = rates[rates.length - 1];
    return (Number(last.price) || 0) * Math.ceil(grams / last.upTo);
  }

  /* -> { ok, zone, weight, subtotal, methods: [{ name, days, price }] } */
  function quote(settings, country, lines) {
    var zone = zoneFor(settings, country);
    var subtotal = cartSubtotal(lines), weight = cartWeight(settings, lines);
    if (!zone) return { ok: false, reason: "no_zone", subtotal: subtotal, weight: weight, methods: [] };
    var free = Number(settings.freeFrom) > 0 && subtotal >= Number(settings.freeFrom);
    var methods = [];
    (zone.methods || []).forEach(function (m) {
      var p = methodPrice(m, weight);
      if (p === null) return;
      methods.push({ name: m.name || "Shipping", days: m.days || null, price: free ? 0 : p });
    });
    methods.sort(function (a, b) { return a.price - b.price; });
    if (!methods.length) return { ok: false, reason: "no_method", zone: zone, subtotal: subtotal, weight: weight, methods: [] };
    return { ok: true, zone: zone, subtotal: subtotal, weight: weight, methods: methods.slice(0, 5), free: free };
  }

  return {
    COUNTRIES: COUNTRIES,
    currencyOf: currencyOf,
    toMinor: toMinor,
    formatMoney: formatMoney,
    countryName: countryName,
    stockOf: stockOf,
    isSoldOut: isSoldOut,
    isBuyable: isBuyable,
    zoneFor: zoneFor,
    shippableCountries: shippableCountries,
    cartWeight: cartWeight,
    cartSubtotal: cartSubtotal,
    methodPrice: methodPrice,
    quote: quote
  };
});
