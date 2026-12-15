/* ============================================================
   LORIASHVILI — cart
   Cart lives in localStorage. Checkout is Stripe's hosted page:
   this script only sends { items, country } to /api/checkout,
   the server recomputes every price and returns the Stripe URL.
   Needs js/shop-core.js (loaded on demand) for shipping maths.
   ============================================================ */
(function () {
  "use strict";

  var KEY = "lor_cart", KEY_COUNTRY = "lor_country", MAX_QTY = 20;
  var shop = null, settings = null, core = null;
  var els = {}, busy = false, message = "";
  var BAG = '<svg viewBox="0 0 40 44" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true">' +
    '<path d="M4.5 14.5h31l-2.2 27H6.7z"/><path d="M13.5 19.5v-8a6.5 6.5 0 0 1 13 0v8"/></svg>';

  /* ---------- storage ---------- */
  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(v) ? v.filter(function (r) { return r && r.slug && r.qty > 0; }) : [];
    } catch (e) { return []; }
  }
  function write(rows) {
    try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch (e) {}
  }
  function count() { return read().reduce(function (n, r) { return n + r.qty; }, 0); }

  /* ---------- data ---------- */
  function loadScript(src) {
    return new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = src; s.onload = ok; s.onerror = no;
      document.head.appendChild(s);
    });
  }
  function getJSON(path) {
    return fetch(path, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(path);
      return r.json();
    });
  }
  var dataPromise = null;
  function loadData() {
    if (dataPromise) return dataPromise;
    var shopP = (window.LorContent || Promise.resolve(null)).then(function (c) {
      return c && c.shop ? c.shop : getJSON("/content/shop.json");
    });
    var coreP = window.LorShop ? Promise.resolve() : loadScript("/js/shop-core.js");
    dataPromise = Promise.all([shopP, getJSON("/content/shipping.json"), coreP]).then(function (r) {
      shop = r[0]; settings = r[1]; core = window.LorShop;
    }).catch(function (e) { dataPromise = null; throw e; });
    return dataPromise;
  }
  function itemOf(slug) {
    return ((shop && shop.items) || []).filter(function (x) { return x.slug === slug; })[0] || null;
  }
  /* cart rows joined with the catalogue; rows that vanished are dropped */
  function lines() {
    var out = [], rows = read(), kept = [];
    rows.forEach(function (r) {
      var it = itemOf(r.slug);
      if (!it) return;
      kept.push(r);
      out.push({ item: it, qty: r.qty });
    });
    if (kept.length !== rows.length) write(kept);
    return out;
  }
  function maxFor(item) {
    var s = core.stockOf(item);
    return s === null ? MAX_QTY : Math.max(0, Math.min(MAX_QTY, s));
  }

  /* ---------- country ---------- */
  function country() {
    var list = core.shippableCountries(settings), c = null;
    try { c = localStorage.getItem(KEY_COUNTRY); } catch (e) {}
    if (c && list.indexOf(c) >= 0) return c;
    var m = (navigator.language || "").match(/[-_]([A-Za-z]{2})$/);
    if (m && list.indexOf(m[1].toUpperCase()) >= 0) return m[1].toUpperCase();
    if (settings.shipsFrom && list.indexOf(settings.shipsFrom) >= 0) return settings.shipsFrom;
    return list[0] || "";
  }

  /* ---------- actions ---------- */
  function add(slug) {
    return loadData().then(function () {
      var it = itemOf(slug);
      if (!it || !core.isBuyable(it)) return;
      var rows = read(), row = rows.filter(function (r) { return r.slug === slug; })[0];
      var max = maxFor(it);
      if (row) row.qty = Math.min(max, row.qty + 1);
      else rows.push({ slug: slug, qty: 1 });
      write(rows);
      message = row && row.qty >= max && core.stockOf(it) !== null ? "Only " + max + " left of " + it.name + "." : "";
      open();
    });
  }
  function setQty(slug, qty) {
    var rows = read().map(function (r) { return r.slug === slug ? { slug: slug, qty: qty } : r; })
      .filter(function (r) { return r.qty > 0; });
    write(rows);
    message = "";
    render();
  }

  /* ---------- DOM ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function build() {
    if (els.cart) return;
    var css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "/css/cart.css";
    document.head.appendChild(css);

    /* bag icon in the header's top-right corner (desktop header + mobile bar);
       a floating button only on a page without either header */
    els.btns = [];
    [[".d-head", "d-head__cart"], [".m-nav", "m-nav__cart"]].forEach(function (pair) {
      var host = document.querySelector(pair[0]);
      if (!host) return;
      var b = document.createElement("button");
      b.type = "button";
      b.className = pair[1];
      b.setAttribute("aria-label", "Open cart");
      b.innerHTML = BAG + "<b></b>";
      b.addEventListener("click", open);
      var burger = host.querySelector(".m-burger");
      if (burger) host.insertBefore(b, burger); else host.appendChild(b);
      els.btns.push(b);
    });
    if (!els.btns.length) {
      els.fab = document.createElement("button");
      els.fab.type = "button";
      els.fab.className = "cart-fab";
      els.fab.setAttribute("aria-label", "Open cart");
      els.fab.innerHTML = 'Cart <span class="cart-fab__count">0</span>';
      els.fab.addEventListener("click", open);
    }

    els.backdrop = document.createElement("div");
    els.backdrop.className = "cart-backdrop";
    els.backdrop.addEventListener("click", close);

    els.cart = document.createElement("aside");
    els.cart.className = "cart";
    els.cart.setAttribute("role", "dialog");
    els.cart.setAttribute("aria-label", "Cart");
    els.cart.setAttribute("aria-hidden", "true");
    els.cart.innerHTML =
      '<div class="cart__head"><h2 class="cart__title">Cart</h2><button type="button" class="cart__close" aria-label="Close cart">&#10005;</button></div>' +
      '<div class="cart__body"></div><div class="cart__foot"></div>';
    els.body = els.cart.querySelector(".cart__body");
    els.foot = els.cart.querySelector(".cart__foot");
    els.cart.querySelector(".cart__close").addEventListener("click", close);

    els.cart.addEventListener("click", function (e) {
      var b = e.target.closest("[data-act]");
      if (!b) return;
      var slug = b.getAttribute("data-slug"), act = b.getAttribute("data-act");
      var row = read().filter(function (r) { return r.slug === slug; })[0];
      if (act === "inc" && row) setQty(slug, row.qty + 1);
      if (act === "dec" && row) setQty(slug, row.qty - 1);
      if (act === "rm") setQty(slug, 0);
      if (act === "checkout") checkout();
    });
    els.cart.addEventListener("change", function (e) {
      if (!e.target.matches(".cart-select")) return;
      try { localStorage.setItem(KEY_COUNTRY, e.target.value); } catch (err) {}
      message = "";
      render();
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });

    /* only once cart.css is in: before that the backdrop has no opacity: 0, so the
       stylesheet arriving would fade a dark veil out over the whole page */
    function attach() {
      if (els.backdrop.parentNode) return;
      if (els.fab) document.body.appendChild(els.fab);
      document.body.appendChild(els.backdrop);
      document.body.appendChild(els.cart);
    }
    if (css.sheet) attach();
    else { css.addEventListener("load", attach); css.addEventListener("error", attach); }
  }

  function updateFab(bump) {
    var n = count();
    (els.btns || []).forEach(function (b) {
      b.querySelector("b").textContent = n > 0 ? n : "";
      b.setAttribute("aria-label", n > 0 ? "Open cart, " + n + (n === 1 ? " item" : " items") : "Open cart");
      if (bump) { b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); }
    });
    if (!els.fab) return;
    els.fab.querySelector(".cart-fab__count").textContent = n;
    els.fab.classList.toggle("show", n > 0);
    if (bump) {
      els.fab.classList.remove("bump");
      void els.fab.offsetWidth;
      els.fab.classList.add("bump");
    }
  }

  /* ---------- live shipping price (POST /api/quote) ----------
     One request per cart + country; while it is on its way the drawer shows
     "calculating…", and if it fails the table price stays. */
  var live = { key: "", done: false, methods: null, timer: 0 };
  function liveQuote(c) {
    var key = c + "|" + JSON.stringify(read());
    if (live.key === key) return live;
    clearTimeout(live.timer);
    live = { key: key, done: false, methods: null, timer: 0 };
    var mine = live;
    var finish = function (methods) {
      if (live !== mine) return;          // the cart changed meanwhile
      mine.done = true; mine.methods = methods;
      render();
    };
    // a short pause so that tapping + + + asks once
    mine.timer = setTimeout(function () {
      fetch("/api/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: read(), country: c })
      }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { finish(d && d.ok && d.methods && d.methods.length ? d.methods : null); })
        .catch(function () { finish(null); });
    }, 250);
    return mine;
  }

  function daysText(d) {
    if (!Array.isArray(d) || !d.length) return "";
    var a = Math.min.apply(null, d), b = Math.max.apply(null, d);
    return (a === b ? a : a + "–" + b) + " business days";
  }

  function render() {
    updateFab();
    if (!els.cart || !core) return;
    var ls = lines(), cur = core.currencyOf(settings);
    var money = function (n) { return core.formatMoney(n, cur); };

    if (!ls.length) {
      els.body.innerHTML = '<div class="cart__empty">Your cart is empty.<br><a href="/shop/">Go to the shop</a></div>';
      els.foot.innerHTML = "";
      els.foot.style.display = "none";
      return;
    }
    els.foot.style.display = "";

    els.body.innerHTML = ls.map(function (l) {
      var it = l.item, max = maxFor(it), stock = core.stockOf(it);
      var note = !core.isBuyable(it) ? "Sold out — please remove" : (stock !== null && l.qty > stock ? "Only " + stock + " left" : "");
      return '<div class="cart-line">' +
        '<a href="' + esc(it.url || "/shop/") + '"><img class="cart-line__img" src="' + esc(it.cover || it.hero || "") + '" alt=""></a>' +
        '<div class="cart-line__main">' +
          '<div class="cart-line__top"><a class="cart-line__name" href="' + esc(it.url || "/shop/") + '">' + esc(it.name) + '</a>' +
          '<span class="cart-line__price">' + esc(money((Number(it.amount) || 0) * l.qty)) + '</span></div>' +
          (note ? '<div class="cart-line__note">' + esc(note) + '</div>' : '') +
          '<div class="cart-line__ctl"><div class="cart-qty">' +
            '<button type="button" data-act="dec" data-slug="' + esc(it.slug) + '" aria-label="One less">&minus;</button>' +
            '<span>' + l.qty + '</span>' +
            '<button type="button" data-act="inc" data-slug="' + esc(it.slug) + '" aria-label="One more"' + (l.qty >= max ? ' disabled' : '') + '>+</button>' +
          '</div><button type="button" class="cart-line__rm" data-act="rm" data-slug="' + esc(it.slug) + '">remove</button></div>' +
        '</div></div>';
    }).join("");

    var c = country(), q = core.quote(settings, c, ls);
    var valid = ls.every(function (l) {
      var s = core.stockOf(l.item);
      return core.isBuyable(l.item) && (s === null || l.qty <= s);
    });
    var options = core.shippableCountries(settings)
      .map(function (code) { return { code: code, name: core.countryName(code) }; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); })
      .map(function (o) { return '<option value="' + o.code + '"' + (o.code === c ? ' selected' : '') + '>' + esc(o.name) + '</option>'; })
      .join("");
    /* live carrier rates: the table gives the estimate, the server the real price */
    var pending = false;
    if (settings.liveRates && q.ok && !q.free && valid) {
      var lq = liveQuote(c);
      if (lq.methods) q.methods = lq.methods;
      else pending = !lq.done;
    }
    var best = q.ok ? q.methods[0] : null;
    var shipLabel = pending ? 'Shipping <small>calculating…</small>' : best
      ? esc(best.name) + (daysText(best.days) ? ' <small>' + esc(daysText(best.days)) + (q.methods.length > 1 ? " · more options at checkout" : "") + '</small>' : '')
      : 'We do not ship there yet';

    els.foot.innerHTML =
      '<div class="cart-row"><span>Subtotal</span><span>' + esc(money(q.subtotal)) + '</span></div>' +
      '<div class="cart-row cart-row--ship"><span>Ship to</span><span class="cart-ship"><select class="cart-select" aria-label="Shipping country">' + options + '</select></span></div>' +
      '<div class="cart-row"><span class="cart-row__label">' + shipLabel + '</span><span>' + (pending ? "…" : best ? (best.price > 0 ? esc(money(best.price)) : "Free") : "—") + '</span></div>' +
      '<div class="cart-row cart-row--total"><span>Total</span><span>' + (pending ? "…" : esc(money(q.subtotal + (best ? best.price : 0)))) + '</span></div>' +
      '<p class="cart__msg" role="status">' + esc(message) + '</p>' +
      '<button type="button" class="cart__checkout" data-act="checkout"' + (best && valid && !busy && !pending ? '' : ' disabled') + '>' + (busy ? 'One moment…' : 'Checkout') + '</button>' +
      '<p class="cart__fine">Secure payment by Stripe — card, Apple Pay, Google Pay.<br>Address is entered on the next step.</p>';
  }

  function open() {
    build();
    return loadData().then(function () {
      render();
      els.backdrop.classList.add("open");
      els.cart.classList.add("open");
      els.cart.setAttribute("aria-hidden", "false");
      updateFab(true);
    }).catch(function () {
      message = "The shop could not be loaded. Please refresh the page.";
    });
  }
  function close() {
    if (!els.cart) return;
    els.backdrop.classList.remove("open");
    els.cart.classList.remove("open");
    els.cart.setAttribute("aria-hidden", "true");
  }

  var ERRORS = {
    sold_out: function (d) { return (d.name || "An item") + " is sold out — please remove it."; },
    not_enough_stock: function (d) { return "Only " + d.left + " left of " + (d.name || "this item") + "."; },
    unknown_item: function () { return "An item in your cart is no longer available."; },
    no_shipping: function () { return "Sorry, we do not ship to this country yet. Write to us and we will find a way."; },
    empty_cart: function () { return "Your cart is empty."; },
    payments_not_configured: function () { return "Online payment is not switched on yet. Please order by e-mail."; }
  };
  function checkout() {
    if (busy) return;
    busy = true; message = ""; render();
    fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: read(), country: country() })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; });
    }).then(function (res) {
      if (res.ok && res.data.url) { location.href = res.data.url; return; }
      var f = ERRORS[res.data.error];
      message = f ? f(res.data) : "Something went wrong starting the payment. Please try again.";
      busy = false; render();
    }).catch(function () {
      message = "No connection to the payment service. Please try again.";
      busy = false; render();
    });
  }

  /* ---------- boot ---------- */
  function boot() {
    // order paid: the thank-you page empties the cart
    if (document.body.hasAttribute("data-cart-clear")) write([]);

    document.addEventListener("click", function (e) {
      var b = e.target.closest("[data-cart-add]");
      if (!b) return;
      e.preventDefault();
      add(b.getAttribute("data-cart-add"));
    });

    // the header bag icon is always there; the drawer is built with it
    build();
    updateFab();
    if (/[?&]cart=open/.test(location.search)) open();
    // another tab changed the cart
    window.addEventListener("storage", function (e) { if (e.key === KEY) { build(); render(); } });
    // back from Stripe via the browser's Back button: re-enable the button
    window.addEventListener("pageshow", function () { if (busy) { busy = false; render(); } });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.LorCart = { add: add, open: open, close: close, count: count };
})();
