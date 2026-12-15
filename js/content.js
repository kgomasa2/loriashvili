/* ============================================================
   LORIASHVILI — content hydration
   Fills editable content from /content/*.json into the existing
   markup (matched by the page's own CSS classes). Non-destructive:
   if a fetch fails, the baked-in HTML stays as a fallback.
   Content is edited by the client through the CMS at /admin/.
   ============================================================ */
(function () {
  "use strict";

  var SITE_EMAIL = null;

  /* ---- helpers ---- */
  function getJSON(path) {
    return fetch(path, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(path);
      return r.json();
    });
  }
  function $(s, c) { return (c || document).querySelector(s); }
  function $all(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function abs(p) {
    if (!p) return p;
    return /^(https?:|\/|mailto:|data:)/.test(p) ? p : "/" + p.replace(/^\.?\//, "");
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function specsHTML(s) { return esc(s).replace(/\r?\n/g, "<br>"); }
  /* description: blank line = new paragraph, single newline = line break */
  function descHTML(s) {
    return String(s || "").split(/\r?\n\s*\r?\n/).filter(function (p) { return p.trim(); })
      .map(function (p) { return "<p>" + specsHTML(p.trim()) + "</p>"; }).join("");
  }
  function setText(el, t) { if (el && t != null) el.textContent = t; }
  /* Replace a list's markup without a flash between pages: leave it alone when
     the JSON says the same as the HTML already on the page, and otherwise move
     the <img> elements that are already loaded into the new markup, so the
     browser never paints empty photo boxes while it decodes fresh copies. */
  function swapHTML(el, html) {
    var tpl = document.createElement("template");
    tpl.innerHTML = html;
    function squash(s) { return s.replace(/>\s+</g, "><").trim(); }
    if (squash(tpl.innerHTML) === squash(el.innerHTML)) return;
    var pool = {};
    $all("img", el).forEach(function (im) { (pool[im.src] = pool[im.src] || []).push(im); });
    $all("img", tpl.content).forEach(function (n) {
      var list = pool[new URL(n.getAttribute("src") || "", location.href).href];
      var old = list && list.shift();
      if (!old) return;
      Array.prototype.slice.call(old.attributes).forEach(function (a) {
        if (!n.hasAttribute(a.name)) old.removeAttribute(a.name);
      });
      Array.prototype.slice.call(n.attributes).forEach(function (a) {
        if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
      });
      n.parentNode.replaceChild(old, n);
    });
    el.replaceChildren(tpl.content);
  }
  function itemText(t) {
    if (t && typeof t === "object") return t.text != null ? t.text : (t.item != null ? t.item : "");
    return t;
  }
  function fillListEl(ul, items) {
    if (!ul || !items) return;
    ul.innerHTML = "";
    items.forEach(function (t) {
      var li = document.createElement("li");
      var url = t && typeof t === "object" && /^https?:\/\//i.test(t.url || "") ? t.url : "";
      if (url) {
        var a = document.createElement("a");
        a.href = url; a.target = "_blank"; a.rel = "noopener";
        a.textContent = itemText(t);
        li.appendChild(a);
      } else li.textContent = itemText(t);
      ul.appendChild(li);
    });
  }
  function fillList(sel, items) { fillListEl($(sel), items); }

  /* ---- global: social + contact links (every page) ---- */
  function applyLinks(links) {
    if (!links) return;
    var byText = { instagram: links.instagram, onlyfans: links.onlyfans };
    $all("a").forEach(function (a) {
      var key = (a.textContent || "").trim().toLowerCase();
      if (byText[key]) a.setAttribute("href", byText[key]);
    });
    if (links.email) {
      // update every mailto: link, preserving any ?subject=… query
      $all('a[href^="mailto:"]').forEach(function (a) {
        var h = a.getAttribute("href"), q = h.indexOf("?");
        a.setAttribute("href", "mailto:" + links.email + (q >= 0 ? h.slice(q) : ""));
      });
    }
    if (links.telegram) {
      $all(".d-tg-check, .m-tg-check").forEach(function (a) {
        a.setAttribute("href", links.telegram);
      });
    }
  }

  /* ---- media / exhibitions lists (index + about, desktop + mobile) ---- */
  function fillTextBlocks(site) {
    if (!site) return;
    setText($(".d-hero-bio"), site.heroBio);
    setText($(".m-hero-bio"), site.heroBio);
    setText($(".d-bio"), site.aboutBio);
    setText($(".a-bio"), site.aboutBio);
    setText($(".m-bio"), site.aboutBio);
    fillList(".d-media-list", site.media);
    fillList(".a-media-list", site.media);
    fillList(".d-exh-list", site.exhibitions);
    fillList(".a-exh-list", site.exhibitions);
    // mobile: two generic .m-list (media first, exhibitions second)
    var m = $all(".mobile .m-list");
    if (m[0]) fillListEl(m[0], site.media);
    if (m[1]) fillListEl(m[1], site.exhibitions);
  }

  /* ---- homepage project headings (title + hover preview image) ----
     The home collage has six hand-placed headings ("slots"); a project
     claims one through its homeSlot. Unclaimed slots are hidden. */
  var HOME_SLOTS = ["boyz", "only", "japan", "ukraine", "strip", "feet"];
  function fillProjects(projects) {
    if (!projects || !projects.items) return;
    if (!$(".d-p") && !$(".m-p")) return;
    HOME_SLOTS.forEach(function (slot) {
      var p = projects.items.filter(function (x) {
        return (x.homeSlot == null ? x.key : x.homeSlot) === slot;
      })[0];
      var d = $(".d-p--" + slot), mob = $(".m-p--" + slot);
      if (!p) {
        if (d) d.style.display = "none";
        if (mob) mob.style.display = "none";
        return;
      }
      var href = p.url || "/projects/";
      if (d) {
        (d.querySelector("span") || d).textContent = p.title;
        if (p.image) d.setAttribute("data-img", abs(p.image));
        d.setAttribute("data-href", href);
      }
      if (mob) { mob.textContent = p.title; mob.setAttribute("data-href", href); }
    });
  }

  /* ---- projects listing (/projects/), desktop + mobile ---- */
  function fontOf(p) { return esc(p.font || p.key || "boyz"); }
  function projectBlockHTML(p) {
    /* cover photo; the title (in the project's own font) shows on hover */
    var inner = '<img class="p-item__img" src="' + esc(abs(p.image)) + '" alt="" loading="lazy">' +
      '<h2 class="p-item__name p-item__name--' + fontOf(p) + '">' + esc(p.title) + '</h2>';
    return '<article class="p-item">' +
      (p.url ? '<a class="p-item__in" href="' + esc(p.url) + '">' + inner + '</a>' : '<div class="p-item__in">' + inner + '</div>') +
      '</article>';
  }
  function fillProjectList(projects) {
    if (!projects || !projects.items) return;
    var html = projects.items.map(projectBlockHTML).join("");
    $all(".p-list").forEach(function (l) { swapHTML(l, html); });
  }

  /* ---- shop grid (/shop/), desktop + mobile ---- */
  function soldOut(it) { return it.available === false || (typeof it.stock === "number" && it.stock <= 0); }
  function shopCardHTML(it) {
    var url = esc(it.url || "#");
    return '<article class="s-card' + (soldOut(it) ? ' is-sold' : '') + '">' +
      '<a class="s-card__link" href="' + url + '">' +
        '<div class="s-card__media"><img src="' + esc(abs(it.cover)) + '" alt="' + esc(it.name) + '" loading="lazy"></div>' +
        '<div class="s-card__row"><h3 class="s-card__name">' + esc(it.name) + '</h3><span class="s-card__price">' + esc(it.price) + '</span></div>' +
      '</a>' +
      '<div class="s-card__foot"><div class="s-card__meta">' +
        '<span class="s-card__pub">' + esc(it.publisher) + '</span>' +
        '<span class="s-card__specs">' + specsHTML(it.specs) + '</span></div>' +
        '<a class="s-card__buy" href="' + url + '">' + (soldOut(it) ? 'SOLD' : 'BUY') + '</a></div>' +
    '</article>';
  }
  function fillShopGrid(shop) {
    if (!shop || !shop.items) return;
    // what can still be bought first, sold-out books at the end (each group keeps its order)
    var items = shop.items.filter(function (it) { return !soldOut(it); })
      .concat(shop.items.filter(soldOut));
    var html = items.map(shopCardHTML).join("");
    $all(".s-grid").forEach(function (g) { swapHTML(g, html); });
  }
  /* decorative shop cards on the homepage: keep name + price in sync */
  function fillHomeCards(shop) {
    if (!shop || !shop.items) return;
    $all(".d-card[data-href], .m-card[data-href]").forEach(function (card) {
      var slug = (card.getAttribute("data-href") || "").split("/").filter(Boolean).pop();
      var it = shop.items.filter(function (x) { return x.slug === slug; })[0];
      if (!it) return;
      setText($(".d-card__price, .m-card__price", card), it.price);
      setText($(".d-card__name, .m-card__name", card), it.name);
      setText($(".d-card__pub, .m-card__pub", card), it.publisher);
      var sp = $(".d-card__specs, .m-card__specs", card);
      if (sp && it.specs != null) sp.innerHTML = specsHTML(it.specs);
      setText($(".d-card__buy, .m-card__buy", card), soldOut(it) ? "SOLD" : "BUY");
    });
  }

  /* ---- galleries (preset layouts, filled from JSON) ---- */
  function imgPath(x) {
    if (x && typeof x === "object") return x.image || x.src || x.path || "";
    return x;
  }
  function renderDesktopGallery(el, images, layout) {
    if (!el) return;
    images = (images || []).map(imgPath).filter(Boolean);
    if (!images.length) { el.innerHTML = ""; el.style.display = "none"; return; }
    layout = layout || "standard";
    el.classList.add("cms-gallery");
    el.setAttribute("data-layout", layout);
    el.removeAttribute("style"); // drop any hand-tuned inline height
    el.innerHTML = images.map(function (src) {
      return '<div class="cms-g"><img src="' + esc(abs(src)) + '" alt="" loading="lazy"></div>';
    }).join("");
    if (layout === "standard") classifyStandard(el);
  }
  /* standard preset: tag each cell landscape/portrait once its image loads
     so CSS can lay portraits out 2-up and landscapes full-width */
  function classifyStandard(el) {
    $all(".cms-g img", el).forEach(function (img) {
      function mark() {
        var cell = img.parentNode;
        if (!cell) return;
        cell.classList.add(img.naturalHeight > img.naturalWidth * 1.05 ? "cms-g--port" : "cms-g--land");
      }
      if (img.complete && img.naturalWidth) mark();
      else img.addEventListener("load", mark);
    });
  }
  function renderMobileGallery(el, images) {
    if (!el) return;
    el.innerHTML = (images || []).map(imgPath).filter(Boolean).map(function (src) {
      return '<img src="' + esc(abs(src)) + '" alt="" loading="lazy">';
    }).join("");
  }

  /* ---- shop item detail (/shop/<slug>/) ---- */
  function slugFromPath() {
    var parts = location.pathname.split("/").filter(Boolean);
    return parts.length ? parts[parts.length - 1] : "";
  }
  function isTemplate(kind) { return document.body.getAttribute("data-template") === kind; }
  function fillShopItem(shop) {
    if (!shop || !shop.items) return;
    var slug = slugFromPath();
    var it = shop.items.filter(function (x) { return x.slug === slug; })[0];
    if (!it) { if (isTemplate("shop-item")) location.replace("/shop/"); return; }
    document.title = it.name + " — SOFIYA LORIASHVILI";
    $all(".si-name").forEach(function (e) { e.textContent = it.name; });
    $all(".si-price").forEach(function (e) { e.textContent = it.price; });
    $all(".si-specs").forEach(function (e) { e.innerHTML = specsHTML(it.specs); });
    $all(".si-pub").forEach(function (e) { e.textContent = it.publisher; });
    $all(".si-desc").forEach(function (e) { e.innerHTML = descHTML(it.description); });
    $all(".si-hero").forEach(function (e) { if (it.hero) { e.src = abs(it.hero); e.alt = it.name; } });
    $all(".si-buy").forEach(function (e) {
      if (soldOut(it)) {
        // sold out: a plain, non-clickable plate
        e.textContent = "SOLD OUT";
        e.classList.add("is-sold");
        e.removeAttribute("href");
        e.removeAttribute("data-cart-add");
      } else if (it.buyUrl) {
        // sold by the publisher: BUY opens their shop (the price shown is theirs)
        e.setAttribute("href", it.buyUrl);
        e.setAttribute("target", "_blank");
        e.setAttribute("rel", "noopener");
        e.removeAttribute("data-cart-add");
      } else if (Number(it.amount) > 0) {
        // BUY adds to the cart (js/cart.js listens for [data-cart-add])
        e.setAttribute("href", "#cart");
        e.setAttribute("data-cart-add", it.slug);
      } else if (SITE_EMAIL) {
        // no price set yet: order by e-mail, as before
        e.setAttribute("href", "mailto:" + SITE_EMAIL + "?subject=" + encodeURIComponent("Order: " + it.name));
      }
    });
    renderDesktopGallery($(".desktop .si-gallery"), it.gallery, it.galleryLayout);
    renderMobileGallery($(".mobile .si-m-gallery"), it.gallery);
    document.body.classList.add("is-ready");
  }

  /* ---- project detail (/projects/<slug>/) ---- */
  function samePath(a, b) {
    function n(x) { return (x || "").replace(/\/+$/, ""); }
    return n(a) === n(b);
  }
  function fillProjectItem(projects) {
    if (!projects || !projects.items) return;
    var slug = slugFromPath();
    var it = projects.items.filter(function (x) { return x.url && samePath(x.url, location.pathname); })[0] ||
             projects.items.filter(function (x) { return x.slug && x.slug === slug; })[0];
    if (!it) { if (isTemplate("project")) location.replace("/projects/"); return; }
    document.title = it.title + " — SOFIYA LORIASHVILI";
    $all(".pd-hero").forEach(function (hero) {
      var img = $(".p-block__media img", hero), name = $(".p-block__name", hero);
      if (img && it.image) { img.src = abs(it.image); img.alt = it.title; }
      if (name) { name.className = "p-block__name p-block__name--" + fontOf(it); name.textContent = it.title; }
      if (it.bio != null) setText($(".p-block__bio", hero), it.bio);
      var specs = $(".p-block__specs", hero);
      if (specs && it.specs != null) specs.innerHTML = specsHTML(it.specs);
    });
    renderDesktopGallery($(".desktop .pd-gallery"), it.gallery, it.galleryLayout);
    renderMobileGallery($(".mobile .pd-gallery"), it.gallery);
    document.body.classList.add("is-ready");
  }

  /* ---- boot ---- */
  var ready = Promise.all([
    getJSON("/content/site.json").catch(function () { return null; }),
    getJSON("/content/projects.json").catch(function () { return null; }),
    getJSON("/content/shop.json").catch(function () { return null; })
  ]).then(function (res) {
    var site = res[0], projects = res[1], shop = res[2];
    if (site) {
      SITE_EMAIL = site.links && site.links.email;
      applyLinks(site.links);
      fillTextBlocks(site);
    }
    fillProjects(projects);
    fillHomeCards(shop);
    if ($(".s-grid")) fillShopGrid(shop);
    if ($(".si-name")) fillShopItem(shop);
    if ($(".pd-gallery")) fillProjectItem(projects);
    else if ($(".p-list")) fillProjectList(projects);
    return { site: site, projects: projects, shop: shop };
  });
  /* the cart (js/cart.js) reuses the already-fetched catalogue */
  window.LorContent = ready;
})();
