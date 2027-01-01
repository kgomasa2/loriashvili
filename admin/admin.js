/* ============================================================
   LORIASHVILI — admin
   Edits content/*.json through /api/admin/*. Nothing is saved
   until "Опублікувати": then every change (texts + new photos)
   goes to the site as ONE update.
   ============================================================ */
(function () {
  "use strict";

  var core = window.LorShop;
  var app = document.getElementById("app");

  var S = {
    view: "shop",          // shop | projects | about | shipping | orders
    edit: null,            // index of the product / project being edited
    content: null,         // { site, projects, shop, shipping }
    original: {},          // file name -> JSON text as last published
    uploads: [],           // staged photos: [{ path, sha }]
    previews: {},          // "/assets/uploads/x.jpg" -> blob: URL (not on the site yet)
    meta: {},
    orders: null,
    ordersError: ""
  };

  var FILES = ["site", "projects", "shop", "shipping"];
  var FONTS = [
    { id: "boyz", label: "Panchang" }, { id: "only", label: "Bayon" }, { id: "japan", label: "Babylonica" },
    { id: "ukraine", label: "Quattrocento" }, { id: "strip", label: "Staatliches Dots" }, { id: "feet", label: "Beau Rivage" }
  ];
  /* hand-placed headings on the home collage (same list as HOME_SLOTS in js/content.js) */
  var HOME_SLOTS = ["boyz", "only", "japan", "ukraine", "strip"];
  var LAYOUTS_SHOP = [["stack", "Стрічка — фото одне під одним"], ["grid", "Сітка — дві колонки"], ["offset", "Колаж зі зсувом"], ["standard", "Авто — вертикальні по два в ряд"]];
  var CURRENCIES = ["EUR", "USD", "GBP", "CHF", "PLN", "UAH", "JPY"];

  /* ---------------- tiny DOM helper ---------------- */
  function h(tag, attrs) {
    var el = document.createElement(tag), i, k;
    attrs = attrs || {};
    for (k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked" || k === "disabled" || k === "selected") el[k] = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (i = 2; i < arguments.length; i++) append(el, arguments[i]);
    if (attrs.value != null && tag === "select") el.value = attrs.value;
    return el;
  }
  function append(el) {
    for (var i = 1; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      if (Array.isArray(c)) c.forEach(function (x) { append(el, x); });
      else el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
    }
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function move(arr, from, to) {
    if (to < 0 || to >= arr.length || from === to) return false;
    arr.splice(to, 0, arr.splice(from, 1)[0]);
    return true;
  }

  /* ---------------- API ---------------- */
  function api(path, opts) {
    opts = opts || {};
    return fetch("/api/admin/" + path, {
      method: opts.method || (opts.body ? "POST" : "GET"),
      credentials: "same-origin",
      headers: opts.body ? { "Content-Type": "application/json" } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.status === 401 && path !== "login") { showLogin(); throw new Error("unauthorized"); }
        if (!r.ok) { var e = new Error(d.message || d.error || ("HTTP " + r.status)); e.code = d.error; e.status = r.status; throw e; }
        return d;
      });
    });
  }

  /* ---------------- toasts ---------------- */
  function toast(text, kind) {
    var box = document.querySelector(".toasts") || document.body.appendChild(h("div", { class: "toasts" }));
    var t = h("div", { class: "toast" + (kind ? " toast--" + kind : "") }, text);
    box.appendChild(t);
    setTimeout(function () { t.classList.add("out"); setTimeout(function () { t.remove(); }, 300); }, kind === "err" ? 7000 : 4000);
  }

  /* ---------------- dirty tracking ---------------- */
  function snapshot(name) { return JSON.stringify(S.content[name]); }
  function changedFiles() {
    return FILES.filter(function (n) { return S.content[n] && snapshot(n) !== S.original[n]; });
  }
  function isDirty() { return !!S.content && (changedFiles().length > 0 || S.uploads.length > 0); }
  function touched() {
    var btn = document.querySelector(".pub"), note = document.querySelector(".bar__state");
    if (!btn) return;
    var d = isDirty();
    btn.disabled = !d;
    note.textContent = d ? "Є неопубліковані зміни" : "";
    note.classList.toggle("is-dirty", d);
  }
  window.addEventListener("beforeunload", function (e) { if (isDirty()) { e.preventDefault(); e.returnValue = ""; } });

  /* ---------------- form controls (bound straight to the data) ---------------- */
  function field(label, control, hint, cls) {
    return h("label", { class: "f" + (cls ? " " + cls : "") }, h("span", { class: "f__l" }, label), control, hint ? h("span", { class: "f__h" }, hint) : null);
  }
  function text(obj, key, o) {
    o = o || {};
    return h("input", {
      type: o.type || "text", class: "in", value: obj[key] == null ? "" : obj[key], placeholder: o.placeholder,
      disabled: o.disabled, oninput: function (e) { obj[key] = e.target.value; if (o.oninput) o.oninput(e.target.value); touched(); }
    });
  }
  function num(obj, key, o) {
    o = o || {};
    return h("input", {
      type: "number", class: "in in--num", value: obj[key] == null ? "" : obj[key], placeholder: o.placeholder,
      min: o.min == null ? 0 : o.min, step: o.step || "any", inputmode: "decimal",
      oninput: function (e) {
        var v = e.target.value.trim();
        obj[key] = v === "" ? (o.nullable ? null : 0) : Number(v);
        if (o.oninput) o.oninput(obj[key]);
        touched();
      }
    });
  }
  function area(obj, key, rows, o) {
    return h("textarea", { class: "in", rows: rows || 4, placeholder: o && o.placeholder, oninput: function (e) { obj[key] = e.target.value; touched(); } }, obj[key] == null ? "" : obj[key]);
  }
  function select(obj, key, options, o) {
    return h("select", {
      class: "in", value: obj[key] == null ? "" : obj[key],
      onchange: function (e) { obj[key] = e.target.value; if (o && o.onchange) o.onchange(e.target.value); touched(); }
    }, options.map(function (op) { return h("option", { value: op[0] }, op[1]); }));
  }
  function button(label, onclick, cls, attrs) {
    return h("button", Object.assign({ type: "button", class: "btn" + (cls ? " " + cls : ""), onclick: onclick }, attrs || {}), label);
  }

  /* ---------------- images ---------------- */
  function imgSrc(p) {
    if (!p) return "";
    var key = p.charAt(0) === "/" ? p : "/" + p;
    return S.previews[key] || key;
  }
  function thumb(p, cls) {
    if (/\.(mp4|webm|mov)$/i.test(p || "")) return h("video", { class: cls || "thumb", src: imgSrc(p), muted: true, preload: "metadata" });
    var img = h("img", { class: cls || "thumb", src: imgSrc(p), alt: "", loading: "lazy" });
    // just published and the site has not redeployed yet: read it from storage
    img.addEventListener("error", function once() {
      img.removeEventListener("error", once);
      if (p) img.src = "/api/admin/media?path=" + encodeURIComponent(p.replace(/^\//, ""));
    });
    return img;
  }
  function pickFiles(multiple) {
    return new Promise(function (ok) {
      var inp = h("input", { type: "file", accept: "image/*", multiple: multiple });
      inp.addEventListener("change", function () { ok(Array.prototype.slice.call(inp.files || [])); });
      inp.click();
    });
  }
  /* shrink to max 2200px on the long side, JPEG — keeps the site fast and uploads small */
  function prepareImage(file) {
    var MAX = 2200;
    return createImageBitmap(file).then(function (bmp) {
      var k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      var c = document.createElement("canvas");
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      var ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      // stay well under the host's request-size limit: step the quality down if needed
      return new Promise(function (ok) {
        (function attempt(q) {
          c.toBlob(function (blob) { if (blob.size > 2.7e6 && q > 0.5) attempt(q - 0.12); else ok(blob); }, "image/jpeg", q);
        })(0.86);
      });
    }).then(function (blob) {
      return new Promise(function (ok, no) {
        var fr = new FileReader();
        fr.onload = function () { ok({ blob: blob, base64: String(fr.result).split(",")[1] }); };
        fr.onerror = no;
        fr.readAsDataURL(blob);
      });
    });
  }
  function uploadImage(file) {
    return prepareImage(file).then(function (img) {
      return api("upload", { body: { name: file.name, type: "image/jpeg", data: img.base64 } }).then(function (res) {
        S.uploads.push({ path: res.path, sha: res.sha });
        S.previews["/" + res.path] = URL.createObjectURL(img.blob);
        return "/" + res.path;
      });
    });
  }
  function uploadMany(files, each) {
    var failed = 0, chain = Promise.resolve();
    busy(true, "Завантажую фото…");
    files.forEach(function (f, i) {
      chain = chain.then(function () {
        busy(true, "Завантажую фото " + (i + 1) + " з " + files.length + "…");
        return uploadImage(f).then(each).catch(function () { failed++; });
      });
    });
    return chain.then(function () {
      busy(false);
      if (failed) toast("Не вдалося завантажити " + failed + " фото. Спробуйте JPG або PNG.", "err");
      touched();
    });
  }
  function busy(on, label) {
    var el = document.querySelector(".busy");
    if (!on) { if (el) el.remove(); return; }
    if (!el) el = document.body.appendChild(h("div", { class: "busy" }, h("div", { class: "busy__box" })));
    el.firstChild.textContent = label || "Зачекайте…";
  }

  function imageField(obj, key, label, hint) {
    var box = h("div", { class: "imgf" });
    function draw() {
      box.innerHTML = "";
      append(box, [
        obj[key] ? thumb(obj[key], "imgf__img") : h("div", { class: "imgf__img imgf__img--empty" }, "немає фото"),
        h("div", { class: "imgf__side" },
          h("span", { class: "f__l" }, label),
          hint ? h("span", { class: "f__h" }, hint) : null,
          button(obj[key] ? "Замінити фото" : "Завантажити фото", function () {
            pickFiles(false).then(function (fs) {
              if (!fs.length) return;
              uploadMany(fs, function (p) { obj[key] = p; }).then(draw);
            });
          }))
      ]);
    }
    draw();
    return box;
  }

  function galleryField(obj, key) {
    if (!Array.isArray(obj[key])) obj[key] = [];
    var arr = obj[key], box = h("div", { class: "gal" }), dragFrom = null;
    function draw() {
      box.innerHTML = "";
      arr.forEach(function (p, i) {
        var cell = h("div", { class: "gal__cell", draggable: "true" },
          thumb(p, "gal__img"),
          h("div", { class: "gal__tools" },
            button("←", function () { if (move(arr, i, i - 1)) { touched(); draw(); } }, "btn--mini", { title: "Раніше", disabled: i === 0 }),
            button("→", function () { if (move(arr, i, i + 1)) { touched(); draw(); } }, "btn--mini", { title: "Пізніше", disabled: i === arr.length - 1 }),
            button("✕", function () { arr.splice(i, 1); touched(); draw(); }, "btn--mini btn--danger", { title: "Прибрати з галереї" })));
        cell.addEventListener("dragstart", function (e) { dragFrom = i; e.dataTransfer.effectAllowed = "move"; cell.classList.add("is-drag"); });
        cell.addEventListener("dragend", function () { dragFrom = null; cell.classList.remove("is-drag"); });
        cell.addEventListener("dragover", function (e) { if (dragFrom !== null) { e.preventDefault(); cell.classList.add("is-over"); } });
        cell.addEventListener("dragleave", function () { cell.classList.remove("is-over"); });
        cell.addEventListener("drop", function (e) {
          e.preventDefault();
          if (dragFrom !== null && move(arr, dragFrom, i)) { touched(); draw(); }
        });
        box.appendChild(cell);
      });
      box.appendChild(h("button", {
        type: "button", class: "gal__add", onclick: function () {
          pickFiles(true).then(function (fs) {
            if (!fs.length) return;
            uploadMany(fs, function (p) { arr.push(p); }).then(draw);
          });
        }
      }, h("b", null, "+"), "Додати фото"));
    }
    draw();
    return box;
  }

  /* ---------------- slugs ---------------- */
  var TR = { "а": "a", "б": "b", "в": "v", "г": "h", "ґ": "g", "д": "d", "е": "e", "є": "ie", "ж": "zh", "з": "z", "и": "y", "і": "i", "ї": "i", "й": "i", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch", "ь": "", "ю": "iu", "я": "ia", "ы": "y", "э": "e", "ё": "e", "ъ": "" };
  function slugify(s) {
    return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[а-яёєіїґ]/g, function (c) { return TR[c] == null ? "" : TR[c]; })
      .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50);
  }
  function uniqueSlug(base, list, self) {
    var taken = {}, s = base || "item", n = 2;
    list.forEach(function (x) { if (x !== self) taken[x.slug] = 1; });
    ["_item", "thanks", "index", "item"].forEach(function (r) { taken[r] = 1; });
    while (taken[s]) s = base + "_" + n++;
    return s;
  }

  /* ---------------- money ---------------- */
  function cur() { return core.currencyOf(S.content.shipping); }
  function money(n) { return core.formatMoney(n, cur()); }

  /* =========================================================
     LOGIN
     ========================================================= */
  function showLogin(configured) {
    document.body.className = "is-login";
    app.innerHTML = "";
    var pass = h("input", { type: "password", class: "in", placeholder: "Пароль", autocomplete: "current-password", autofocus: true });
    var err = h("p", { class: "login__err" });
    var form = h("form", { class: "login", onsubmit: function (e) {
      e.preventDefault();
      err.textContent = "";
      api("login", { body: { password: pass.value } }).then(start).catch(function (ex) {
        err.textContent = ex.code === "wrong_password" ? "Невірний пароль." :
          ex.code === "admin_not_configured" ? "Адмінку ще не налаштовано: на хостингу не задано ADMIN_PASSWORD." : "Не вдалося увійти. Спробуйте ще раз.";
      });
    } },
      h("img", { class: "login__logo", src: "/assets/logo-header.svg", alt: "" }),
      h("h1", { class: "login__title" }, "Адмінка сайту"),
      configured === false ? h("p", { class: "login__err" }, "Адмінку ще не налаштовано: на хостингу не задано ADMIN_PASSWORD.") : null,
      pass, h("button", { type: "submit", class: "btn btn--primary btn--wide" }, "Увійти"), err);
    app.appendChild(form);
  }

  /* =========================================================
     SHELL
     ========================================================= */
  var TABS = [["shop", "Товари"], ["projects", "Проєкти"], ["about", "Про мене"], ["shipping", "Доставка"], ["orders", "Замовлення"]];

  function go(view, edit) {
    S.view = view; S.edit = edit == null ? null : edit;
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    document.body.className = "";
    app.innerHTML = "";
    var stripeTag = !S.meta.payments ? ["Stripe не підключено", "tag--warn"] : S.meta.live ? ["Stripe: бойовий", "tag--ok"] : ["Stripe: тест", "tag--test"];
    app.appendChild(h("header", { class: "bar" },
      h("div", { class: "bar__in" },
        h("a", { class: "bar__brand", href: "/", target: "_blank", title: "Відкрити сайт" }, h("img", { src: "/assets/logo-header.svg", alt: "" }), h("span", null, "LORIASHVILI")),
        h("nav", { class: "tabs" }, TABS.map(function (t) {
          return h("button", { type: "button", class: "tab" + (S.view === t[0] ? " is-on" : ""), onclick: function () { go(t[0]); } }, t[1]);
        })),
        h("div", { class: "bar__right" },
          h("span", { class: "tag " + stripeTag[1] }, stripeTag[0]),
          h("span", { class: "bar__state" }),
          h("button", { type: "button", class: "btn btn--primary pub", onclick: publish }, "Опублікувати"),
          h("button", { type: "button", class: "btn btn--ghost", onclick: logout, title: "Вийти з адмінки" }, "Вийти")))));
    var main = h("main", { class: "main" });
    app.appendChild(main);
    var views = { shop: S.edit == null ? viewShopList : viewShopEdit, projects: S.edit == null ? viewProjectList : viewProjectEdit, about: viewAbout, shipping: viewShipping, orders: viewOrders };
    views[S.view](main);
    touched();
  }

  function logout() {
    if (isDirty() && !confirm("Є неопубліковані зміни — вони зникнуть. Вийти?")) return;
    S.content = null;
    api("logout", { method: "POST" }).then(function () { showLogin(); });
  }

  function pageHead(title, sub, action) {
    return h("div", { class: "head" }, h("div", null, h("h1", null, title), sub ? h("p", { class: "head__sub" }, sub) : null), action || null);
  }
  function card(title) {
    var c = h("section", { class: "card" }, title ? h("h2", { class: "card__t" }, title) : null);
    for (var i = 1; i < arguments.length; i++) append(c, arguments[i]);
    return c;
  }

  /* generic sortable list row (drag handle + arrows) */
  function listRows(arr, rowOf, redraw) {
    var dragFrom = null;
    return h("div", { class: "rows" }, arr.map(function (item, i) {
      var row = h("div", { class: "row", draggable: "true" },
        h("span", { class: "row__grip", title: "Перетягніть, щоб змінити порядок" }, "⠿"),
        rowOf(item, i),
        h("div", { class: "row__tools" },
          button("↑", function (e) { e.stopPropagation(); if (move(arr, i, i - 1)) { touched(); redraw(); } }, "btn--mini", { disabled: i === 0, title: "Вище" }),
          button("↓", function (e) { e.stopPropagation(); if (move(arr, i, i + 1)) { touched(); redraw(); } }, "btn--mini", { disabled: i === arr.length - 1, title: "Нижче" })));
      row.addEventListener("dragstart", function (e) { dragFrom = i; e.dataTransfer.effectAllowed = "move"; row.classList.add("is-drag"); });
      row.addEventListener("dragend", function () { dragFrom = null; row.classList.remove("is-drag"); });
      row.addEventListener("dragover", function (e) { if (dragFrom !== null) { e.preventDefault(); row.classList.add("is-over"); } });
      row.addEventListener("dragleave", function () { row.classList.remove("is-over"); });
      row.addEventListener("drop", function (e) { e.preventDefault(); if (dragFrom !== null && move(arr, dragFrom, i)) { touched(); redraw(); } });
      return row;
    }));
  }

  /* =========================================================
     SHOP
     ========================================================= */
  function stockBadge(it) {
    if (it.available === false) return h("span", { class: "tag tag--warn" }, "знято з продажу");
    var s = core.stockOf(it);
    if (s === null) return h("span", { class: "tag tag--ok" }, "в продажу");
    if (s <= 0) return h("span", { class: "tag tag--warn" }, "розпродано");
    return h("span", { class: "tag tag--ok" }, "лишилось " + s);
  }

  function viewShopList(main) {
    var items = S.content.shop.items;
    append(main, pageHead("Товари", "Порядок у списку — порядок на сторінці магазину. Натисніть на товар, щоб редагувати.",
      button("+ Додати товар", function () {
        items.unshift({ slug: "", name: "", amount: null, price: "", weight: null, stock: null, available: true, buyUrl: "", publisher: "", specs: "", description: "", cover: "", hero: "", url: "", galleryLayout: "stack", gallery: [], _new: true });
        touched(); go("shop", 0);
      }, "btn--primary")));
    if (!items.length) main.appendChild(h("p", { class: "empty" }, "Товарів ще немає."));
    main.appendChild(listRows(items, function (it, i) {
      return h("button", { type: "button", class: "row__main", onclick: function () { go("shop", i); } },
        it.cover ? thumb(it.cover) : h("span", { class: "thumb thumb--empty" }),
        h("span", { class: "row__text" },
          h("b", null, it.name || "Без назви"),
          h("small", null, (Number(it.amount) > 0 ? money(it.amount) : "ціну не вказано") + (it.weight ? " · " + it.weight + " г" : ""))),
        stockBadge(it));
    }, render));
  }

  function viewShopEdit(main) {
    var items = S.content.shop.items, it = items[S.edit];
    if (!it) return go("shop");
    var title = h("h1", null, it.name || "Новий товар");
    var slugIn;
    append(main, h("div", { class: "head" },
      h("div", null, button("← Усі товари", function () { go("shop"); }, "btn--ghost btn--back"), title),
      it.url && !it._new ? h("a", { class: "btn", href: it.url, target: "_blank" }, "Сторінка на сайті ↗") : null));

    var left = h("div", { class: "col" },
      card("Основне",
        field("Назва", text(it, "name", { placeholder: "CHIKEN WING", oninput: function (v) {
          title.textContent = v || "Новий товар";
          if (it._new) { it.slug = uniqueSlug(slugify(v), items, it); slugIn.value = it.slug; }
        } })),
        h("div", { class: "grid3" },
          field("Ціна, " + cur(), num(it, "amount", { nullable: true, placeholder: "60", step: "0.01" })),
          field("Вага, грамів", num(it, "weight", { nullable: true, placeholder: String(S.content.shipping.defaultWeight || 300), step: "1" }), "Від ваги залежить ціна доставки."),
          field("Залишок, шт.", num(it, "stock", { nullable: true, placeholder: "не рахувати", step: "1" }), "Порожньо — без обліку. 0 — «Sold out».")),
        h("label", { class: "chk" }, h("input", { type: "checkbox", checked: it.available !== false, onchange: function (e) { it.available = e.target.checked; touched(); } }), "Товар у продажу (зніміть галочку, щоб тимчасово прибрати кнопку BUY)"),
        field("Купити у видавця (посилання)", text(it, "buyUrl", { placeholder: "https://…" }), "Якщо книжку продає видавець: вставте посилання — кнопка BUY відкриє його сайт, а не корзину. Ціну можна вписати, як у видавця: вона лише показується.")),
      card("Опис",
        field("Видавець / підпис", text(it, "publisher", { placeholder: "published by PAPERWORK" })),
        field("Характеристики", area(it, "specs", 5, { placeholder: "100 pages\nPerfect Bound\n5.82 X 8.26\nEdition of 100 copies" }), "Кожна характеристика з нового рядка."),
        field("Текст про книжку", area(it, "description", 8), "Показується на сторінці товару під характеристиками. Порожній рядок — новий абзац. Можна лишити порожнім.")),
      card("Адреса сторінки",
        field("sofiyaloriashvili…/shop/…/", slugIn = text(it, "slug", { disabled: !it._new, oninput: function () {} }),
          it._new ? "Створюється з назви. Після публікації адресу краще не міняти — на неї вже можуть бути посилання." : "Адресу опублікованого товару змінити не можна.")));

    var right = h("div", { class: "col" },
      card("Фото",
        imageField(it, "cover", "Обкладинка в каталозі", "Картка на сторінці магазину й у корзині."),
        imageField(it, "hero", "Головне фото", "Велике фото вгорі сторінки товару."),
        imageField(it, "card", "Фото на головній", "Картка в каруселі SHOP на головній. Порожньо — береться обкладинка.")),
      card("Галерея",
        field("Розкладка", select(it, "galleryLayout", LAYOUTS_SHOP)),
        galleryField(it, "gallery"),
        h("p", { class: "f__h" }, "Перетягуйте фото, щоб змінити порядок.")));

    append(main, h("div", { class: "cols" }, left, right));
    append(main, h("div", { class: "danger" }, button("Видалити товар", function () {
      if (!confirm("Видалити «" + (it.name || "товар") + "» з магазину?")) return;
      items.splice(S.edit, 1); touched(); go("shop");
    }, "btn--danger")));
  }

  /* =========================================================
     PROJECTS
     ========================================================= */
  function viewProjectList(main) {
    var items = S.content.projects.items;
    append(main, pageHead("Проєкти", "Порядок у списку — порядок на сторінці Projects.",
      button("+ Додати проєкт", function () {
        items.unshift({ key: "", slug: "", title: "", font: "boyz", homeSlot: "", image: "", bio: "", specs: "", url: "", galleryLayout: "standard", gallery: [], _new: true });
        touched(); go("projects", 0);
      }, "btn--primary")));
    main.appendChild(listRows(items, function (p, i) {
      return h("button", { type: "button", class: "row__main", onclick: function () { go("projects", i); } },
        p.image ? thumb(p.image) : h("span", { class: "thumb thumb--empty" }),
        h("span", { class: "row__text" },
          h("b", null, p.title || "Без назви"),
          h("small", null, (p.gallery && p.gallery.length ? p.gallery.length + " фото в галереї" : "без окремої сторінки") + (p.homeSlot ? " · на головній" : ""))));
    }, render));
  }

  function viewProjectEdit(main) {
    var items = S.content.projects.items, p = items[S.edit];
    if (!p) return go("projects");
    if (p.homeSlot == null) p.homeSlot = p.key;
    if (!p.font) p.font = p.key;
    var title = h("h1", null, p.title || "Новий проєкт");
    var fontBox = h("div", { class: "fonts" });
    function drawFonts() {
      fontBox.innerHTML = "";
      FONTS.forEach(function (f) {
        fontBox.appendChild(h("button", { type: "button", class: "font font--" + f.id + (p.font === f.id ? " is-on" : ""), title: f.label,
          onclick: function () { p.font = f.id; touched(); drawFonts(); } }, h("span", null, p.title || "Назва"), h("small", null, f.label)));
      });
    }
    drawFonts();

    var slotOptions = [["", "Не показувати на головній"]].concat(FONTS.filter(function (f) { return HOME_SLOTS.indexOf(f.id) >= 0; }).map(function (f, i) {
      var holder = items.filter(function (x) { return x !== p && (x.homeSlot == null ? x.key : x.homeSlot) === f.id; })[0];
      return [f.id, "Місце " + (i + 1) + " — шрифт " + f.label + (holder ? " (зараз: " + holder.title + ")" : " (вільне)")];
    }));

    append(main, h("div", { class: "head" },
      h("div", null, button("← Усі проєкти", function () { go("projects"); }, "btn--ghost btn--back"), title),
      p.url && !p._new ? h("a", { class: "btn", href: p.url, target: "_blank" }, "Сторінка на сайті ↗") : null));

    var left = h("div", { class: "col" },
      card("Основне",
        field("Назва", text(p, "title", { placeholder: "japan", oninput: function (v) {
          title.textContent = v || "Новий проєкт";
          if (p._new) { p.slug = uniqueSlug(slugify(v), items, p); p.key = p.slug; }
          drawFonts();
        } })),
        h("div", { class: "f" }, h("span", { class: "f__l" }, "Шрифт заголовка"), fontBox),
        field("Опис", area(p, "bio", 6)),
        field("Характеристики", area(p, "specs", 4), "Кожна з нового рядка. Можна лишити порожнім.")),
      card("Головна сторінка",
        field("Заголовок у колажі проєктів", select(p, "homeSlot", slotOptions, { onchange: function (v) {
          // one project per place: whoever held it steps down
          if (v) items.forEach(function (x) { if (x !== p && (x.homeSlot == null ? x.key : x.homeSlot) === v) x.homeSlot = ""; });
        } }), "На головній п’ять намальованих місць для заголовків — кожне зі своїм шрифтом і позицією.")));

    var right = h("div", { class: "col" },
      card("Фото",
        imageField(p, "image", "Обкладинка", "Велике фото проєкту: у списку, на сторінці проєкту і при наведенні на головній.")),
      card("Галерея",
        field("Розкладка", select(p, "galleryLayout", LAYOUTS_SHOP)),
        galleryField(p, "gallery"),
        h("p", { class: "f__h" }, "Щойно в галереї є хоч одне фото, у проєкту з’являється власна сторінка.")));

    append(main, h("div", { class: "cols" }, left, right));
    append(main, h("div", { class: "danger" }, button("Видалити проєкт", function () {
      if (!confirm("Видалити проєкт «" + (p.title || "") + "»?")) return;
      items.splice(S.edit, 1); touched(); go("projects");
    }, "btn--danger")));
  }

  /* =========================================================
     ABOUT
     ========================================================= */
  function textList(arr, placeholder, withUrl) {
    var box = h("div", { class: "tl" });
    function draw() {
      box.innerHTML = "";
      arr.forEach(function (row, i) {
        if (typeof row !== "object" || !row) arr[i] = row = { text: String(row || "") };
        box.appendChild(h("div", { class: "tl__row" + (withUrl ? " tl__row--url" : "") },
          text(row, "text", { placeholder: placeholder }),
          withUrl ? text(row, "url", { placeholder: "https://… (посилання, необов'язково)" }) : null,
          button("↑", function () { if (move(arr, i, i - 1)) { touched(); draw(); } }, "btn--mini", { disabled: i === 0 }),
          button("↓", function () { if (move(arr, i, i + 1)) { touched(); draw(); } }, "btn--mini", { disabled: i === arr.length - 1 }),
          button("✕", function () { arr.splice(i, 1); touched(); draw(); }, "btn--mini btn--danger")));
      });
      box.appendChild(button("+ Додати рядок", function () { arr.unshift({ text: "" }); touched(); draw(); box.querySelector("input").focus(); }));
    }
    draw();
    return box;
  }

  function viewAbout(main) {
    var site = S.content.site;
    site.links = site.links || {};
    site.media = site.media || []; site.exhibitions = site.exhibitions || [];
    append(main, pageHead("Про мене", "Тексти, посилання та списки на головній і на сторінці About."));
    append(main, h("div", { class: "cols" },
      h("div", { class: "col" },
        card("Тексти",
          field("Короткий текст на першому екрані", area(site, "heroBio", 3)),
          field("Біографія (блок About)", area(site, "aboutBio", 9))),
        card("Контакти й посилання",
          field("E-mail", text(site.links, "email", { type: "email" }), "На нього ведуть кнопки CONTACT і e-mail."),
          field("Instagram", text(site.links, "instagram", { placeholder: "https://instagram.com/…" })),
          field("Telegram", text(site.links, "telegram", { placeholder: "https://t.me/…" })),
          field("OnlyFans", text(site.links, "onlyfans", { placeholder: "https://onlyfans.com/…" })))),
      h("div", { class: "col" },
        card("Media", h("p", { class: "f__h" }, "Найновіше — зверху."), textList(site.media, "Dazed — My Book", true)),
        card("Exhibitions", h("p", { class: "f__h" }, "Найновіше — зверху."), textList(site.exhibitions, "Назва виставки — місце, дата")))));
  }

  /* =========================================================
     SHIPPING
     ========================================================= */
  function cname(code) { return code === "*" ? "Усі інші країни" : core.countryName(code, "uk"); }
  function countryOptions() {
    return core.COUNTRIES.map(function (c) { return [c, cname(c)]; }).sort(function (a, b) { return a[1].localeCompare(b[1], "uk"); });
  }

  function countryPicker(title, selected, opts, done) {
    var set = {}, q = "";
    selected.forEach(function (c) { set[c] = 1; });
    var list = h("div", { class: "cp__list" });
    function draw() {
      list.innerHTML = "";
      if (opts.wildcard && !q) {
        list.appendChild(h("label", { class: "chk chk--strong" }, h("input", { type: "checkbox", checked: !!set["*"], onchange: function (e) { if (e.target.checked) set["*"] = 1; else delete set["*"]; } }),
          "Усі інші країни (решта світу, крім перелічених в інших зонах)"));
      }
      countryOptions().filter(function (o) { return !q || o[1].toLowerCase().indexOf(q) >= 0 || o[0].toLowerCase() === q; }).forEach(function (o) {
        var other = opts.usedIn && opts.usedIn[o[0]];
        list.appendChild(h("label", { class: "chk" }, h("input", { type: "checkbox", checked: !!set[o[0]], onchange: function (e) { if (e.target.checked) set[o[0]] = 1; else delete set[o[0]]; } }),
          o[1], other ? h("small", null, " — вже в зоні «" + other + "»") : null));
      });
    }
    draw();
    var modal = h("div", { class: "modal", onclick: function (e) { if (e.target === modal) close(); } },
      h("div", { class: "modal__box" },
        h("h2", null, title),
        h("input", { class: "in", type: "search", placeholder: "Пошук країни…", oninput: function (e) { q = e.target.value.trim().toLowerCase(); draw(); } }),
        list,
        h("div", { class: "modal__foot" }, button("Готово", close, "btn--primary"))));
    function close() {
      modal.remove();
      var out = Object.keys(set).sort(function (a, b) { return a === "*" ? 1 : b === "*" ? -1 : cname(a).localeCompare(cname(b), "uk"); });
      // nothing ticked or unticked: keep the list as it was (no phantom "unsaved changes")
      var same = out.length === selected.length && selected.every(function (c) { return set[c]; });
      if (!same) done(out);
    }
    document.body.appendChild(modal);
    modal.querySelector("input").focus();
  }

  function chips(codes) {
    if (!codes.length) return h("span", { class: "f__h" }, "країни не вибрано");
    var shown = codes.slice(0, 14).map(function (c) { return h("span", { class: "chip" }, cname(c)); });
    if (codes.length > 14) shown.push(h("span", { class: "chip chip--more" }, "ще " + (codes.length - 14)));
    return h("div", { class: "chips" }, shown);
  }

  function viewShipping(main) {
    var sh = S.content.shipping;
    sh.zones = sh.zones || []; sh.excludedCountries = sh.excludedCountries || [];
    append(main, pageHead("Доставка", "Ціна доставки рахується з країни покупця та ваги замовлення — за таблицями нижче."));

    var calcOut = h("div", { class: "calc__out" });
    var calc = { country: sh.shipsFrom || "FR", weight: sh.defaultWeight || 300 };
    function drawCalc() {
      var q = core.quote(sh, calc.country, [{ item: { weight: Number(calc.weight) || 0, amount: 0 }, qty: 1 }]);
      calcOut.innerHTML = "";
      if (!q.ok) return append(calcOut, h("b", null, "Сюди не відправляємо"), h("small", null, "Країни немає в жодній зоні (або вона у списку винятків)."));
      append(calcOut, h("small", null, "Зона «" + q.zone.name + "», вага з упаковкою " + q.weight + " г"),
        q.methods.map(function (m) { return h("div", { class: "calc__row" }, h("span", null, m.name), h("b", null, money(m.price))); }));
    }
    var retouch = function () { drawCalc(); };

    var general = card("Загальне",
      h("div", { class: "grid3" },
        field("Валюта магазину", select(sh, "currency", CURRENCIES.map(function (c) { return [c, c]; }), { onchange: function () { render(); } }), "У цій валюті ціни й виплати Stripe."),
        field("Звідки відправляєте", select(sh, "shipsFrom", [["", "—"]].concat(countryOptions()))),
        field("Безкоштовна доставка від, " + cur(), num(sh, "freeFrom", { nullable: true, placeholder: "немає", oninput: retouch }))),
      h("div", { class: "grid3" },
        field("Вага товару, якщо не вказана, г", num(sh, "defaultWeight", { step: "1", oninput: retouch })),
        field("Вага упаковки, г", num(sh, "packagingWeight", { step: "1", oninput: retouch }), "Додається до кожного замовлення.")),
      h("label", { class: "chk" }, h("input", { type: "checkbox", checked: !!sh.liveRates, onchange: function (e) { sh.liveRates = e.target.checked; touched(); } }),
        "Живі тарифи перевізника (Shippo): ціну доставки рахує Colissimo для країни й ваги замовлення. Таблиці нижче — запасний варіант, якщо Shippo не відповів, і список країн, куди відправляємо."),
      h("div", { class: "f" }, h("span", { class: "f__l" }, "Не відправляємо в"), chips(sh.excludedCountries),
        button("Змінити список", function () {
          countryPicker("Країни, куди не відправляємо", sh.excludedCountries, {}, function (out) { sh.excludedCountries = out; touched(); render(); });
        })));

    var zonesBox = h("div", { class: "zones" });
    sh.zones.forEach(function (z, zi) {
      z.countries = z.countries || []; z.methods = z.methods || [];
      var methods = z.methods.map(function (m, mi) {
        m.rates = m.rates || [];
        if (!Array.isArray(m.days)) m.days = [null, null];
        var days = { from: m.days[0], to: m.days[1] };
        var syncDays = function () { m.days = [days.from, days.to].filter(function (d) { return d > 0; }); };
        return h("div", { class: "method" },
          h("div", { class: "method__head" },
            field("Спосіб доставки (так побачить покупець)", text(m, "name", { placeholder: "La Poste — tracked letter" }), null, "f--grow"),
            field("Днів від", num(days, "from", { nullable: true, step: "1", oninput: syncDays }), null, "f--tiny"),
            field("до", num(days, "to", { nullable: true, step: "1", oninput: syncDays }), null, "f--tiny"),
            button("✕", function () { if (confirm("Видалити цей спосіб доставки?")) { z.methods.splice(mi, 1); touched(); render(); } }, "btn--mini btn--danger", { title: "Видалити спосіб" })),
          h("table", { class: "rates" },
            h("thead", null, h("tr", null, h("th", null, "Вага до, г"), h("th", null, "Ціна, " + cur()), h("th"))),
            h("tbody", null, m.rates.map(function (r, ri) {
              return h("tr", null,
                h("td", null, num(r, "upTo", { step: "1", oninput: retouch })),
                h("td", null, num(r, "price", { step: "0.01", oninput: retouch })),
                h("td", null, button("✕", function () { m.rates.splice(ri, 1); touched(); render(); }, "btn--mini btn--danger")));
            }))),
          button("+ Рядок ваги", function () {
            var last = m.rates[m.rates.length - 1];
            m.rates.push({ upTo: last ? last.upTo * 2 : 250, price: last ? last.price : 0 });
            touched(); render();
          }, "btn--small"));
      });
      var usedIn = {};
      sh.zones.forEach(function (o) { if (o !== z) (o.countries || []).forEach(function (c) { usedIn[c] = o.name; }); });
      zonesBox.appendChild(card(null,
        h("div", { class: "zone__head" },
          field("Назва зони", text(z, "name", { placeholder: "European Union" }), null, "f--grow"),
          button("↑", function () { if (move(sh.zones, zi, zi - 1)) { touched(); render(); } }, "btn--mini", { disabled: zi === 0 }),
          button("↓", function () { if (move(sh.zones, zi, zi + 1)) { touched(); render(); } }, "btn--mini", { disabled: zi === sh.zones.length - 1 }),
          button("Видалити зону", function () { if (confirm("Видалити зону «" + (z.name || "") + "»?")) { sh.zones.splice(zi, 1); touched(); render(); } }, "btn--small btn--danger")),
        h("div", { class: "f" }, h("span", { class: "f__l" }, "Країни"), chips(z.countries),
          button("Вибрати країни", function () {
            countryPicker("Країни зони «" + (z.name || "") + "»", z.countries, { wildcard: true, usedIn: usedIn }, function (out) { z.countries = out; touched(); render(); });
          })),
        methods,
        button("+ Спосіб доставки", function () { z.methods.push({ name: "", days: [], rates: [{ upTo: 250, price: 0 }] }); touched(); render(); }, "btn--small")));
    });

    var calcCard = card("Перевірка",
      h("p", { class: "f__h" }, "Скільки заплатить покупець за доставку:"),
      field("Країна", select(calc, "country", countryOptions(), { onchange: drawCalc })),
      field("Вага товарів, г", num(calc, "weight", { step: "1", oninput: drawCalc })),
      calcOut,
      h("p", { class: "f__h" }, "Якщо замовлення важче за останній рядок таблиці, воно рахується як кілька посилок."));
    drawCalc();

    append(main, h("div", { class: "cols cols--wide" },
      h("div", { class: "col" }, general, h("h2", { class: "sec" }, "Зони доставки"), zonesBox,
        button("+ Додати зону", function () { sh.zones.push({ name: "", countries: [], methods: [{ name: "", days: [], rates: [{ upTo: 250, price: 0 }] }] }); touched(); render(); })),
      h("div", { class: "col col--side" }, calcCard)));
  }

  /* =========================================================
     ORDERS (read from Stripe)
     ========================================================= */
  function fmtMinor(n, currency) {
    var zero = ["JPY", "KRW", "VND", "CLP"].indexOf(currency) >= 0;
    return core.formatMoney((Number(n) || 0) / (zero ? 1 : 100), currency);
  }
  function fmtDate(ts) {
    return new Date(ts * 1000).toLocaleString("uk-UA", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function addressLines(o) {
    var a = o.address || {};
    return [o.name, a.line1, a.line2, [a.postal_code, a.city].filter(Boolean).join(" "), a.state, a.country ? core.countryName(a.country, "uk") : ""].filter(Boolean);
  }

  function viewOrders(main) {
    append(main, pageHead("Замовлення", "Оплачені замовлення зі Stripe. Гроші, повернення і квитанції — у кабінеті Stripe.",
      h("div", { class: "head__btns" },
        button("Оновити", function () { S.orders = null; render(); }),
        h("a", { class: "btn", href: "https://dashboard.stripe.com/payments", target: "_blank", rel: "noopener" }, "Кабінет Stripe ↗"))));
    if (S.ordersError) return main.appendChild(h("p", { class: "empty" }, S.ordersError));
    if (!S.orders) {
      main.appendChild(h("p", { class: "empty" }, "Завантажую…"));
      api("orders").then(function (d) { S.orders = d.orders; S.ordersError = ""; }).catch(function (e) {
        S.orders = null;
        S.ordersError = e.code === "payments_not_configured" ? "Stripe ще не підключено — щойно з’являться ключі, замовлення будуть тут." : "Не вдалося отримати замовлення: " + e.message;
      }).then(function () { if (S.view === "orders") render(); S.ordersError = ""; });
      return;
    }
    var paid = S.orders.filter(function (o) { return o.paid; });
    if (!paid.length) return main.appendChild(h("p", { class: "empty" }, "Замовлень ще немає."));

    var monthAgo = Date.now() / 1000 - 30 * 86400, sums = {}, sums30 = {}, n30 = 0;
    paid.forEach(function (o) {
      sums[o.currency] = (sums[o.currency] || 0) + o.total;
      if (o.created >= monthAgo) { n30++; sums30[o.currency] = (sums30[o.currency] || 0) + o.total; }
    });
    var sumText = function (m) { var k = Object.keys(m); return k.length ? k.map(function (c) { return fmtMinor(m[c], c); }).join(" + ") : "—"; };
    var waiting = paid.filter(function (o) { return !o.shipped; }).length;
    append(main, h("div", { class: "stats" },
      h("div", { class: "stat" }, h("b", null, String(waiting)), h("span", null, "чекають відправки")),
      h("div", { class: "stat" }, h("b", null, String(n30)), h("span", null, "замовлень за 30 днів")),
      h("div", { class: "stat" }, h("b", null, sumText(sums30)), h("span", null, "виручка за 30 днів")),
      h("div", { class: "stat" }, h("b", null, sumText(sums)), h("span", null, "усього (останні " + paid.length + ")"))));

    paid.forEach(function (o) {
      var track = h("input", { class: "in", placeholder: "Трек-номер (необов’язково)", value: o.tracking || "" });
      var mail = "mailto:" + encodeURIComponent(o.email) + "?subject=" + encodeURIComponent("Your order is on its way") +
        "&body=" + encodeURIComponent("Hello" + (o.name ? " " + o.name.split(" ")[0] : "") + ",\n\nYour order has been posted today." + (o.tracking ? "\nTracking number: " + o.tracking : "") + "\n\nThank you!\nSofiya");
      main.appendChild(h("section", { class: "card order" + (o.shipped ? " is-shipped" : "") },
        h("div", { class: "order__top" },
          h("div", null, h("b", null, o.name || o.email || "Покупець"), h("small", null, fmtDate(o.created) + (o.live ? "" : " · ТЕСТОВЕ"))),
          h("div", { class: "order__sum" }, h("b", null, fmtMinor(o.total, o.currency)),
            o.shipped ? h("span", { class: "tag tag--ok" }, "відправлено " + o.shipped) : h("span", { class: "tag tag--warn" }, "чекає відправки"))),
        h("div", { class: "order__grid" },
          h("div", null, h("span", { class: "f__l" }, "Товари"),
            o.items.length ? o.items.map(function (li) { return h("div", null, li.qty + " × " + li.name); }) : h("div", null, o.itemsMeta),
            h("small", null, "Доставка: " + (o.shippingName ? o.shippingName + " — " : "") + (o.shipping != null ? fmtMinor(o.shipping, o.currency) : "—"))),
          h("div", null, h("span", { class: "f__l" }, "Адреса"), addressLines(o).map(function (l) { return h("div", null, l); })),
          h("div", null, h("span", { class: "f__l" }, "Контакти"), h("div", null, h("a", { href: "mailto:" + o.email }, o.email)), o.phone ? h("div", null, o.phone) : null)),
        h("div", { class: "order__foot" },
          track,
          button(o.shipped ? "Оновити трек" : "Позначити відправленим", function () {
            api("orders/ship", { body: { paymentIntent: o.paymentIntent, shipped: true, tracking: track.value.trim() } }).then(function () {
              o.shipped = new Date().toISOString().slice(0, 10); o.tracking = track.value.trim();
              toast("Позначено як відправлене"); render();
            }).catch(function (e) { toast("Не вдалося зберегти: " + e.message, "err"); });
          }, o.shipped ? "" : "btn--primary", { disabled: !o.paymentIntent }),
          o.shipped ? button("Скасувати позначку", function () {
            api("orders/ship", { body: { paymentIntent: o.paymentIntent, shipped: false, tracking: "" } }).then(function () { o.shipped = ""; o.tracking = ""; render(); });
          }, "btn--ghost") : null,
          o.email ? h("a", { class: "btn", href: mail }, "Написати покупцю") : null,
          o.paymentIntent ? h("a", { class: "btn btn--ghost", href: "https://dashboard.stripe.com/" + (o.live ? "" : "test/") + "payments/" + o.paymentIntent, target: "_blank", rel: "noopener" }, "У Stripe ↗") : null)));
    });
  }

  /* =========================================================
     PUBLISH
     ========================================================= */
  function normalize() {
    var c = S.content, errors = [], currency = cur();
    var seen = {};
    c.shop.items.forEach(function (it, i) {
      var label = "Товар «" + (it.name || "№" + (i + 1)) + "»";
      it.name = String(it.name || "").trim();
      if (!it.name) errors.push("Товар №" + (i + 1) + ": вкажіть назву.");
      if (!it.slug) it.slug = uniqueSlug(slugify(it.name), c.shop.items, it);
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(it.slug)) errors.push(label + ": адреса сторінки — лише латинські літери, цифри, _ і -.");
      if (seen[it.slug]) errors.push(label + ": адреса «" + it.slug + "» вже зайнята іншим товаром.");
      seen[it.slug] = 1;
      if (!it.cover && it.hero) it.cover = it.hero;
      if (!it.hero && it.cover) it.hero = it.cover;
      if (!it.cover) errors.push(label + ": додайте фото обкладинки.");
      it.amount = Number(it.amount) > 0 ? Number(it.amount) : null;
      it.price = it.amount ? core.formatMoney(it.amount, currency) : "";
      it.weight = Number(it.weight) > 0 ? Math.round(Number(it.weight)) : null;
      it.stock = it.stock === null || it.stock === "" || it.stock === undefined || isNaN(Number(it.stock)) ? null : Math.max(0, Math.floor(Number(it.stock)));
      it.available = it.available !== false;
      it.url = "/shop/" + it.slug + "/";
      it.gallery = (it.gallery || []).filter(Boolean);
    });
    seen = {};
    c.projects.items.forEach(function (p, i) {
      var label = "Проєкт «" + (p.title || "№" + (i + 1)) + "»";
      p.title = String(p.title || "").trim();
      if (!p.title) errors.push("Проєкт №" + (i + 1) + ": вкажіть назву.");
      if (!p.slug) p.slug = uniqueSlug(slugify(p.title), c.projects.items, p);
      if (!p.key) p.key = p.slug;
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(p.slug)) errors.push(label + ": некоректна адреса сторінки.");
      if (seen[p.slug]) errors.push(label + ": адреса «" + p.slug + "» вже зайнята.");
      seen[p.slug] = 1;
      if (!p.image) errors.push(label + ": додайте обкладинку.");
      if (p.homeSlot == null) p.homeSlot = p.key;
      if (!p.font) p.font = p.key;
      p.gallery = (p.gallery || []).filter(Boolean);
      p.url = p.gallery.length ? "/projects/" + p.slug + "/" : "";
    });
    var sh = c.shipping;
    sh.zones.forEach(function (z, i) {
      var label = "Зона «" + (z.name || "№" + (i + 1)) + "»";
      if (!z.countries.length) errors.push(label + ": виберіть країни.");
      z.methods.forEach(function (m) {
        m.name = String(m.name || "").trim();
        if (!m.name) errors.push(label + ": у способу доставки немає назви.");
        m.rates = m.rates.filter(function (r) { return Number(r.upTo) > 0; }).map(function (r) { return { upTo: Number(r.upTo), price: Math.max(0, Number(r.price) || 0) }; })
          .sort(function (a, b) { return a.upTo - b.upTo; });
        if (!m.rates.length) errors.push(label + ": у способу «" + (m.name || "без назви") + "» немає жодного рядка з вагою.");
      });
      if (!z.methods.length) errors.push(label + ": додайте спосіб доставки.");
    });
    return errors;
  }
  function stripPrivate(v) { return JSON.parse(JSON.stringify(v, function (k, x) { return k.charAt(0) === "_" ? undefined : x; })); }

  function publish() {
    var errors = normalize();
    if (errors.length) {
      var modal = h("div", { class: "modal" }, h("div", { class: "modal__box" },
        h("h2", null, "Спершу виправте"), h("ul", { class: "errs" }, errors.map(function (e) { return h("li", null, e); })),
        h("div", { class: "modal__foot" }, button("Зрозуміло", function () { modal.remove(); }, "btn--primary"))));
      document.body.appendChild(modal);
      return;
    }
    var body = { content: {}, uploads: S.uploads, message: "" };
    var names = { site: "про мене", projects: "проєкти", shop: "товари", shipping: "доставка" };
    var clean = {};
    FILES.forEach(function (n) { clean[n] = stripPrivate(S.content[n]); });
    var changed = FILES.filter(function (n) { return JSON.stringify(clean[n]) !== S.original[n]; });
    changed.forEach(function (n) { body.content[n] = clean[n]; });
    body.message = changed.map(function (n) { return names[n]; }).join(", ") || "фото";
    busy(true, "Публікую…");
    api("publish", { body: body }).then(function () {
      FILES.forEach(function (n) { S.content[n] = clean[n]; S.original[n] = JSON.stringify(clean[n]); });
      S.uploads = [];
      busy(false);
      toast(S.meta.storage === "local" ? "Збережено в локальну папку." : "Опубліковано. Сайт оновиться приблизно за хвилину.");
      render();
    }).catch(function (e) {
      busy(false);
      toast("Не вдалося опублікувати: " + e.message, "err");
    });
  }

  /* =========================================================
     BOOT
     ========================================================= */
  function start() {
    busy(true, "Завантажую…");
    return api("content").then(function (d) {
      busy(false);
      S.meta = d;
      S.content = d.content;
      FILES.forEach(function (n) {
        if (!S.content[n]) S.content[n] = n === "site" ? {} : n === "shipping" ? { zones: [] } : { items: [] };
        if (n !== "site" && n !== "shipping" && !Array.isArray(S.content[n].items)) S.content[n].items = [];
        S.original[n] = snapshot(n);
      });
      S.uploads = []; S.orders = null;
      render();
    }).catch(function (e) {
      busy(false);
      if (e.message === "unauthorized") return;
      document.body.className = "is-login";
      app.innerHTML = "";
      app.appendChild(h("div", { class: "login" }, h("h1", { class: "login__title" }, "Адмінка недоступна"),
        h("p", { class: "login__err" }, e.code === "storage_not_configured" ? "На хостингу не задано GITHUB_TOKEN — адмінці нікуди зберігати зміни." : "Помилка: " + e.message)));
    });
  }

  api("session").then(function (s) { return s.admin ? start() : showLogin(s.configured); })
    .catch(function () { showLogin(); });
})();
