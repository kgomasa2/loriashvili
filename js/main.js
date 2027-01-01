/* ============================================================
   LORIASHVILI — interactions
   - chaotic per-letter weight on SHOP headings
   - auto-cycling images (hero rectangle + about oval)
   - project heading hover: green x-height fill + preview photo
   - telegram band: image trail following the cursor
   ============================================================ */
(function () {
  "use strict";

  /* ---- image sets ---- */
  var CYCLE = {
    hero:  ["/assets/art/couch.jpg", "/assets/art/kingkong.jpg", "/assets/art/mune.jpg", "/assets/art/staffie.jpg", "/assets/art/whisper.jpg"],
    /* project photos cropped to the oval; none of them repeats the hero set */
    about: [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return "/assets/oval/o" + n + ".jpg"; })
  };
  var TG = [];
  for (var t = 1; t <= 18; t++) TG.push("/assets/tg/t" + t + ".jpg");

  function preload(list) { list.forEach(function (s) { var i = new Image(); i.src = s; }); }

  /* ---- 1. chaotic per-letter weights (Bitcount variable font) ---- */
  function initScramble(el) {
    var text = el.textContent;
    el.textContent = "";
    var letters = text.split("").map(function (ch) {
      var u = document.createElement("u");
      u.textContent = ch;
      el.appendChild(u);
      return u;
    });
    var phase = letters.map(function () { return Math.random() * Math.PI * 2; });
    var speed = letters.map(function () { return 0.5 + Math.random() * 1.6; });
    setInterval(function () {
      var now = Date.now() / 600;
      letters.forEach(function (u, k) {
        var w = 200 + Math.round((Math.sin(now * speed[k] + phase[k]) * 0.5 + 0.5) * 700);
        u.style.fontWeight = w;
        u.style.fontVariationSettings = '"wght" ' + w;
      });
    }, 110);
  }

  /* ---- 2. auto-cycling image layers ---- */
  function initCycle(el, offset) {
    var set = CYCLE[el.getAttribute("data-cycle")];
    if (!set || !set.length) return;
    preload(set);
    var layers = [document.createElement("img"), document.createElement("img")];
    layers.forEach(function (im) { im.alt = ""; el.appendChild(im); });
    var front = 0, i = 0;
    layers[0].src = set[0];
    layers[0].classList.add("on");
    setTimeout(function () {
      setInterval(function () {
        i = (i + 1) % set.length;
        var back = 1 - front;
        layers[back].src = set[i];
        layers[back].classList.add("on");
        layers[front].classList.remove("on");
        front = back;
      }, 1920);   /* 40% faster image change */
    }, offset);
  }

  /* ---- 3. project headings: plate + hit area fitted to the real letters,
             hover -> preview photo sitting right on top of the plate ---- */
  /* Measures each heading's ink box (canvas text metrics against the span's
     own baseline) and stores it in em, so it stays right at any width. */
  function fitInk(spans) {
    var ctx = document.createElement("canvas").getContext("2d");
    spans.forEach(function (s) {
      var cs = getComputedStyle(s);
      var fs = parseFloat(cs.fontSize);
      if (!fs) return;
      ctx.font = cs.fontStyle + " " + cs.fontWeight + " " + fs + "px " + cs.fontFamily;
      var txt = s.textContent;
      if (cs.textTransform === "uppercase") txt = txt.toUpperCase();
      var m = ctx.measureText(txt);
      if (!m.actualBoundingBoxAscent && !m.actualBoundingBoxDescent) return;
      var mk = document.createElement("b");
      mk.style.cssText = "display:inline-block;width:0;height:0;margin:0;padding:0;vertical-align:baseline";
      s.appendChild(mk);
      var base = mk.offsetTop;             /* baseline of the last line, from the span's top edge */
      s.removeChild(mk);
      /* a heading set on two lines: the plate runs from the first line's letters to the last's */
      var lh = parseFloat(cs.lineHeight) || fs;
      var extra = (Math.max(1, Math.round(s.offsetHeight / lh)) - 1) * lh;
      var top = base - extra - m.actualBoundingBoxAscent;
      var h = extra + m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      s.style.setProperty("--ink-t", (top / fs).toFixed(4) + "em");
      s.style.setProperty("--ink-h", (h / fs).toFixed(4) + "em");
    });
  }

  function initProjects() {
    var photo = document.querySelector(".d-proj-photo");
    if (!photo) return;
    var img = photo.querySelector("img");
    var heads = Array.prototype.slice.call(document.querySelectorAll(".d-p[data-img]"));
    var spans = heads.map(function (h) { return h.querySelector("span") || h; });
    preload(heads.map(function (h) { return h.getAttribute("data-img"); }));

    fitInk(spans);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fitInk(spans); });
    /* js/content.js renamed or resized a heading */
    document.addEventListener("lor:titles", function () { fitInk(spans); });

    heads.forEach(function (h, k) {
      var target = spans[k];
      target.addEventListener("mouseenter", function () {
        heads.forEach(function (o) { if (o !== h) o.classList.remove("active"); });
        img.src = h.getAttribute("data-img");
        /* top edge of the green plate (::before), relative to the canvas */
        var frame = photo.offsetParent || document.body;
        var plate = getComputedStyle(target, "::before");
        var plateTop = target.getBoundingClientRect().top - frame.getBoundingClientRect().top + (parseFloat(plate.top) || 0);
        photo.style.top = (plateTop - photo.offsetHeight) + "px";
        photo.classList.add("show");
        h.classList.add("active");
      });
      target.addEventListener("mouseleave", function () {
        photo.classList.remove("show");
        h.classList.remove("active");
      });
    });
  }

  /* ---- 4. telegram cursor trail ---- */
  /* the whole telegram band opens the Telegram link (the address comes from site settings) */
  function initTgLink(band) {
    band.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.target.closest("a")) return;
      var a = document.querySelector(band.classList.contains("m-telegram") ? ".m-tg-check" : ".d-tg-check");
      if (a && a.href) window.open(a.href, "_blank", "noopener");
    });
  }
  function initTrail(band) {
    /* mouse only: on a phone a tap or swipe must not throw pictures around */
    if (!window.matchMedia || matchMedia("(hover: hover)").matches) preload(TG);
    var idx = 0, last = 0;
    band.addEventListener("pointermove", function (e) {
      if (e.pointerType && e.pointerType !== "mouse") return;
      var now = e.timeStamp || Date.now();
      if (now - last < 85) return;
      last = now;
      var r = band.getBoundingClientRect();
      var img = document.createElement("img");
      img.className = "tg-trail";
      img.src = TG[idx % TG.length];
      idx++;
      img.style.left = (e.clientX - r.left) + "px";
      img.style.top = (e.clientY - r.top) + "px";
      img.style.setProperty("--r", (Math.random() * 24 - 12) + "deg");
      band.appendChild(img);
      setTimeout(function () { img.remove(); }, 1100);
    });
  }

  /* ---- 4b. garden carousel: arrows + grab-to-drag (mouse) + native touch swipe.
             No wheel hijack, so page scroll stays smooth when hovering. ---- */
  function initGarden() {
    document.querySelectorAll("[data-garden]").forEach(function (car) {
      var track = car.querySelector(".garden-track");
      if (!track) return;
      function step(dir) { track.scrollBy({ left: dir * track.clientWidth, behavior: "smooth" }); }
      var prev = car.querySelector(".garden-nav--prev");
      var next = car.querySelector(".garden-nav--next");
      if (prev) prev.addEventListener("click", function () { step(-1); });
      if (next) next.addEventListener("click", function () { step(1); });

      /* dots: show there is more to swipe, and where you are */
      if (car.classList.contains("m-garden")) {
        var n = track.children.length, dots = document.createElement("div");
        dots.className = "garden-dots";
        for (var d = 0; d < n; d++) dots.appendChild(document.createElement("i"));
        car.appendChild(dots);
        var mark = function () {
          var k = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
          Array.prototype.forEach.call(dots.children, function (dot, j) { dot.classList.toggle("on", j === k); });
        };
        track.addEventListener("scroll", mark, { passive: true });
        mark();
      }

      /* mouse: click-and-drag to pan (touch uses native scrolling) */
      var down = false, moved = false, startX = 0, startScroll = 0;
      track.querySelectorAll("img").forEach(function (im) { im.draggable = false; });
      track.addEventListener("pointerdown", function (e) {
        if (e.pointerType === "touch") return;   /* touch uses native scrolling */
        down = true; moved = false; startX = e.clientX; startScroll = track.scrollLeft;
        track.style.cursor = "grabbing"; track.style.scrollBehavior = "auto";
        track.style.scrollSnapType = "none";     /* free-drag without snapping fighting us */
      });
      track.addEventListener("pointermove", function (e) {
        if (!down) return;
        var dx = e.clientX - startX;
        if (Math.abs(dx) > 3) moved = true;
        track.scrollLeft = startScroll - dx;
      });
      function endDrag() { if (!down) return; down = false; track.style.cursor = ""; track.style.scrollBehavior = ""; track.style.scrollSnapType = ""; }
      track.addEventListener("pointerup", endDrag);
      track.addEventListener("pointerleave", endDrag);
      /* swallow the click that follows a drag so it doesn't trigger anything */
      track.addEventListener("click", function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); } }, true);
    });
  }

  /* ---- 5. mobile burger menu ---- */
  function initBurger() {
    var burger = document.querySelector(".m-burger");
    var overlay = document.querySelector(".m-menu-overlay");
    if (!burger || !overlay) return;
    function setOpen(open) {
      overlay.classList.toggle("open", open);
      overlay.setAttribute("aria-hidden", open ? "false" : "true");
      burger.setAttribute("aria-expanded", open ? "true" : "false");
      document.body.style.overflow = open ? "hidden" : "";
    }
    burger.addEventListener("click", function () { setOpen(!overlay.classList.contains("open")); });
    /* instagram / onlyfans / e-mail at the bottom, copied from the page footer */
    var src = document.querySelector('.mobile [class$="foot-links"]');
    if (src && !overlay.querySelector(".m-ov__social")) {
      var soc = src.cloneNode(true);
      soc.className = "m-ov__social";
      overlay.appendChild(soc);
    }
    var close = overlay.querySelector(".m-menu-overlay__close");
    if (close) close.addEventListener("click", function () { setOpen(false); });
    overlay.querySelectorAll("a").forEach(function (a) { a.addEventListener("click", function () { setOpen(false); }); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") setOpen(false); });
  }

  /* ---- 6. newsletter popup (first visit per session, all pages) ---- */
  /* the e-mail popup comes up a few seconds after the page opens, not at once;
     if the menu or the cart is open just then, it waits a little longer */
  var NL_DELAY = 3000;
  function initNewsletter() {
    try { if (sessionStorage.getItem("nl_seen")) return; } catch (e) {}
    setTimeout(showNewsletter, NL_DELAY);
  }
  function showNewsletter() {
    try { if (sessionStorage.getItem("nl_seen")) return; } catch (e) {}
    if (document.querySelector(".m-menu-overlay.open, .cart.open")) { setTimeout(showNewsletter, NL_DELAY); return; }
    var wrap = document.createElement("div");
    wrap.className = "nl-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Newsletter");
    wrap.innerHTML =
      '<div class="nl-pop">' +
        '<button class="nl-pop__close" type="button" aria-label="Close">' +
          '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M2 2l18 18M20 2L2 20" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"/></svg>' +
        '</button>' +
        '<img class="nl-pop__logo" src="/assets/logo-header.svg" alt="SL">' +
        '<h2 class="nl-pop__title">Can i have your <span>e-mail?</span></h2>' +
        '<p class="nl-pop__text">Since I keep getting banned from social media, leave me your email so I can still reach you — about new books, work, or upcoming shows.<br>XX</p>' +
        '<form class="nl-pop__form" novalidate>' +
          '<input class="nl-pop__input" type="email" placeholder="Your email" autocomplete="email" required>' +
          '<input class="nl-pop__hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
          '<button class="nl-pop__btn" type="submit">Continue</button>' +
        '</form>' +
        '<p class="nl-pop__msg" role="status"></p>' +
      '</div>';
    document.body.appendChild(wrap);
    document.body.style.overflow = "hidden";
    try { sessionStorage.setItem("nl_seen", "1"); } catch (e) {}
    requestAnimationFrame(function () { wrap.classList.add("open"); });

    function close() {
      wrap.classList.remove("open");
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      setTimeout(function () { if (wrap.parentNode) wrap.remove(); }, 320);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    wrap.querySelector(".nl-pop__close").addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    wrap.querySelector(".nl-pop__form").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = wrap.querySelector(".nl-pop__input");
      if (!input.value || input.validity.typeMismatch || !input.validity.valid) { input.focus(); return; }
      var btn = wrap.querySelector(".nl-pop__btn"), msg = wrap.querySelector(".nl-pop__msg");
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = "One moment…"; msg.textContent = "";
      var retry = function (text) { btn.disabled = false; btn.textContent = "Continue"; msg.textContent = text; };
      fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: input.value.trim(), website: wrap.querySelector(".nl-pop__hp").value })
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; });
      }).then(function (res) {
        if (res.ok) {
          wrap.querySelector(".nl-pop__form").style.display = "none";
          msg.textContent = "Thank you — you are on the list. XX";
          msg.classList.add("nl-pop__msg--done");
          setTimeout(close, 2200);
        } else if (res.data.error === "invalid_email") { retry("This e-mail does not look right."); input.focus(); }
        else retry("Could not save your e-mail right now. Please try again later.");
      }).catch(function () { retry("No connection. Please try again."); });
    });
  }

  /* ---- 7. homepage card carousel: dragged with the mouse or moved by its arrows ----
     - wheel / trackpad only scrolls the page, never the cards
     - mouse: grab-and-drag with momentum; a drag never fires a card click
     - touch screens keep the native swipe */
  function initHScroll() {
    document.querySelectorAll(".d-cards").forEach(function (row) {
      var target = row.scrollLeft, pos = target, raf = 0, drag = null, moved = false;
      function max() { return Math.max(0, row.scrollWidth - row.clientWidth); }
      function clamp(v) { return Math.max(0, Math.min(max(), v)); }
      /* the eased position is kept as a float of our own: scrollLeft rounds,
         and tiny steps would otherwise never arrive */
      function tick() {
        var d = target - pos;
        if (Math.abs(d) < 0.5) { pos = target; row.scrollLeft = pos; raf = 0; return; }
        pos += d * 0.16;
        row.scrollLeft = pos;
        raf = requestAnimationFrame(tick);
      }
      function go(v) {
        target = clamp(v);
        if (!raf) { pos = row.scrollLeft; raf = requestAnimationFrame(tick); }
      }
      /* the wheel never moves the cards (css: overflow hidden): up / down goes on
         scrolling the page; a sideways swipe does nothing, not even "back" */
      row.addEventListener("wheel", function (e) {
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && getComputedStyle(row).overflowX === "hidden") e.preventDefault();
      }, { passive: false });
      /* native swipes: keep the target in step when we're idle */
      row.addEventListener("scroll", function () { if (!raf && !drag) target = row.scrollLeft; }, { passive: true });

      /* no native picture / link dragging: it would cut ours short. On the row, so
         the cards js/content.js redraws are covered too */
      row.addEventListener("dragstart", function (e) { e.preventDefault(); });
      row.addEventListener("pointerdown", function (e) {
        if (e.pointerType !== "mouse" || e.button !== 0) return;
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        drag = { x: e.clientX, left: row.scrollLeft, lastX: e.clientX, lastT: e.timeStamp, v: 0 };
        moved = false;
      });
      window.addEventListener("pointermove", function (e) {
        if (!drag) return;
        var dx = e.clientX - drag.x;
        if (!moved && Math.abs(dx) > 5) { moved = true; row.classList.add("is-dragging"); }
        if (!moved) return;
        var dt = Math.max(1, e.timeStamp - drag.lastT);
        drag.v = 0.8 * ((drag.lastX - e.clientX) / dt) + 0.2 * drag.v;   /* px per ms */
        drag.lastX = e.clientX; drag.lastT = e.timeStamp;
        row.scrollLeft = clamp(drag.left - dx);
      });
      function release(e) {
        if (!drag) return;
        var v = e.timeStamp - drag.lastT > 80 ? 0 : drag.v; drag = null;   /* held still before letting go: stays put */
        row.classList.remove("is-dragging");
        target = row.scrollLeft;
        /* momentum, one card at most: a quick flick must not run through the whole row */
        if (moved) go(row.scrollLeft + Math.max(-step(), Math.min(step(), v * 260)));
      }
      window.addEventListener("pointerup", release);
      window.addEventListener("pointercancel", release);
      /* swallow the click that ends a drag */
      row.addEventListener("click", function (e) {
        if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
      }, true);

      /* arrows under the row, left and right (same glyphs as the garden
         carousel): one card per click, dimmed at either end */
      var PREV = '<svg viewBox="0 0 596 374" aria-hidden="true"><path d="M596 0Q561 76 518 120Q475 164 415 187Q475 209 518 253.5Q561 298 596 374H579Q545 298 494 253Q443 208 372 187Q443 166 494 121Q545 76 579 0ZM224 0Q181 92 181 187Q181 282 224 374H207Q173 298 122 253Q71 208 0 187Q71 166 122 121Q173 76 207 0ZM319 179V195H171V179ZM506 0Q471 76 428 120Q385 164 325 187Q385 209 428 253.5Q471 298 506 374H489Q455 298 404 253Q353 208 282 187Q353 166 404 121Q455 76 489 0Z"/></svg>';
      var NEXT = '<svg viewBox="0 0 596 374" aria-hidden="true"><path d="M0 0H17Q52 76 102.5 121Q153 166 224 187Q153 208 102.5 253Q52 298 17 374H0Q35 298 78 253.5Q121 209 181 187Q121 164 78 120Q35 76 0 0ZM372 0H389Q424 76 474.5 121Q525 166 596 187Q525 208 474.5 253Q424 298 389 374H372Q415 282 415 187Q415 92 372 0ZM277 179H425V195H277ZM90 0H107Q142 76 192.5 121Q243 166 314 187Q243 208 192.5 253Q142 298 107 374H90Q125 298 168 253.5Q211 209 271 187Q211 164 168 120Q125 76 90 0Z"/></svg>';
      function arrow(dir, label, svg) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "d-cards-nav d-cards-nav--" + dir;
        b.setAttribute("aria-label", label);
        b.innerHTML = svg;
        row.parentNode.insertBefore(b, row.nextSibling);
        return b;
      }
      var next = arrow("next", "Next books", NEXT), prev = arrow("prev", "Previous books", PREV);
      function step() {
        var c = row.querySelector(".d-card");
        if (!c) return row.clientWidth * 0.8;
        return c.offsetWidth + (parseFloat(getComputedStyle(row).columnGap) || 0);
      }
      prev.addEventListener("click", function () { go((raf ? target : row.scrollLeft) - step()); });
      next.addEventListener("click", function () { go((raf ? target : row.scrollLeft) + step()); });
      function paint() {
        var m = max(), x = raf ? target : row.scrollLeft;
        prev.hidden = next.hidden = m <= 1;
        prev.disabled = x <= 1;
        next.disabled = x >= m - 1;
      }
      row.addEventListener("scroll", paint, { passive: true });
      window.addEventListener("resize", paint);
      window.addEventListener("load", paint);
      paint();
    });
  }

  /* ---- 8. data-href: headings / cards navigate on click ---- */
  /* one listener for the whole page, so cards js/content.js redraws keep working */
  function initClickThrough() {
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.target.closest("a")) return;   // let real links win
      var el = e.target.closest("[data-href]");
      var href = el && el.getAttribute("data-href");
      if (href) location.href = href;
    });
  }

  /* (long card titles wrap to multiple lines at full size — handled in CSS) */

  /* ---- 11. footer overscroll: pulling past the bottom stretches LORIASHVILI
             upward (SOFIYA + links ride on top of it); letting go springs it
             back with a damped spring. One rAF loop drives everything, so the
             motion stays continuous whatever the wheel / trackpad sends. ---- */
  /* ---- full-screen viewer: a click on a photo or video of a project or a book
     opens it over the page; arrows / keys / swipe go through the rest of that
     page's pictures; Esc, the cross or a click beside it closes ---- */
  var LB_SEL = ".pd-hero .p-block__media img, .pd-gallery img, .pd-gallery video, " +
               ".si-media img, .si-gallery img, .si-gallery video, .si-m-gallery img, .si-m-gallery video";
  function lbUsable(el) {
    var src = el.currentSrc || el.getAttribute("src") || "";
    return src && src.indexOf("data:") !== 0 && el.getClientRects().length > 0;
  }
  function initLightbox() {
    var lb, stage, counter, items = [], idx = 0, lastFocus = null, paused = [];
    function build() {
      lb = document.createElement("div");
      lb.className = "lb";
      lb.setAttribute("role", "dialog");
      lb.setAttribute("aria-modal", "true");
      lb.setAttribute("aria-label", "Picture");
      lb.innerHTML =
        '<div class="lb__stage"></div>' +
        '<button class="lb__btn lb__close" type="button" aria-label="Close">' +
          '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M2 2l18 18M20 2L2 20" stroke="currentColor" stroke-width="2.2"/></svg></button>' +
        '<button class="lb__btn lb__prev" type="button" aria-label="Previous">' +
          '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M15 2L6 11l9 9" fill="none" stroke="currentColor" stroke-width="2.2"/></svg></button>' +
        '<button class="lb__btn lb__next" type="button" aria-label="Next">' +
          '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M7 2l9 9-9 9" fill="none" stroke="currentColor" stroke-width="2.2"/></svg></button>' +
        '<p class="lb__count" aria-live="polite"></p>';
      document.body.appendChild(lb);
      stage = lb.querySelector(".lb__stage");
      counter = lb.querySelector(".lb__count");
      lb.querySelector(".lb__close").addEventListener("click", close);
      lb.querySelector(".lb__prev").addEventListener("click", function () { go(-1); });
      lb.querySelector(".lb__next").addEventListener("click", function () { go(1); });
      lb.addEventListener("click", function (e) { if (e.target === lb || e.target === stage) close(); });
      /* swipe: sideways = next / previous, down = close */
      var x0 = null, y0 = 0;
      lb.addEventListener("touchstart", function (e) {
        if (e.touches.length !== 1) { x0 = null; return; }
        x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
      }, { passive: true });
      lb.addEventListener("touchend", function (e) {
        if (x0 === null) return;
        var t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
        x0 = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
        else if (dy > 90 && dy > Math.abs(dx)) close();
      }, { passive: true });
    }
    function show() {
      var src = items[idx], el;
      stage.innerHTML = "";
      if (/\.(mp4|webm|mov)(?:[?#]|$)/i.test(src)) {
        el = document.createElement("video");
        el.src = src;
        el.poster = src.replace(/\.(mp4|webm|mov)(?=[?#]|$)/i, ".jpg");
        el.controls = true; el.autoplay = true; el.loop = true;
        el.setAttribute("playsinline", "");
        var p = el.play && el.play(); if (p && p.catch) p.catch(function () {});
      } else {
        el = document.createElement("img");
        el.src = src; el.alt = "";
        /* the neighbours load in the background so the next swipe is instant */
        [idx - 1, idx + 1].forEach(function (k) {
          var s = items[(k + items.length) % items.length];
          if (s && !/\.(mp4|webm|mov)/i.test(s)) { var im = new Image(); im.src = s; }
        });
      }
      el.className = "lb__media";
      stage.appendChild(el);
      counter.textContent = items.length > 1 ? (idx + 1) + " / " + items.length : "";
      lb.classList.toggle("lb--single", items.length < 2);
    }
    function go(d) { if (items.length > 1) { idx = (idx + d + items.length) % items.length; show(); } }
    function onKey(e) {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    }
    function open(target) {
      var root = target.closest(".desktop, .mobile") || document;
      var els = Array.prototype.filter.call(root.querySelectorAll(LB_SEL), lbUsable);
      items = els.map(function (el) { return el.currentSrc || el.getAttribute("src"); });
      idx = Math.max(0, els.indexOf(target));
      if (!lb) build();
      /* the page's own clips rest while the viewer is open */
      paused = Array.prototype.filter.call(document.querySelectorAll("video"), function (v) { return !v.paused && !lb.contains(v); });
      paused.forEach(function (v) { v.pause(); });
      lastFocus = document.activeElement;
      show();
      document.body.style.overflow = "hidden";
      document.addEventListener("keydown", onKey);
      void lb.offsetWidth;            /* start the fade from the hidden state */
      lb.classList.add("open");
      lb.querySelector(".lb__close").focus({ preventScroll: true });
    }
    function close() {
      if (!lb || !lb.classList.contains("open")) return;
      lb.classList.remove("open");
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      setTimeout(function () { stage.innerHTML = ""; }, 220);
      paused.forEach(function (v) { var p = v.play(); if (p && p.catch) p.catch(function () {}); });
      paused = [];
      if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    }
    document.addEventListener("click", function (e) {
      var el = e.target.closest && e.target.closest("img, video");
      if (!el || !el.matches(LB_SEL) || !lbUsable(el)) return;
      e.preventDefault();
      open(el);
    });
  }

  /* the big SOFIYA / LORIASHVILI words at the foot of every page lead home
     (on the home page itself they scroll back to the top) */
  function initFooterHome() {
    document.querySelectorAll('img[class$="-foot-sofiya"], img[class$="-foot-word"]').forEach(function (img) {
      img.setAttribute("role", "link");
      img.setAttribute("tabindex", "0");
      img.style.cursor = "pointer";
      function go() {
        if (location.pathname === "/" || location.pathname === "/index.html") window.scrollTo({ top: 0, behavior: "smooth" });
        else location.href = "/";
      }
      img.addEventListener("click", go);
      img.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
    });
  }
  function initFooterStretch() {
    var word = document.querySelector('[class$="foot-word"]');       /* LORIASHVILI */
    var risers = document.querySelectorAll('[class$="foot-sofiya"], [class$="foot-links"]');
    if (!word) return;
    var MAX = 0.26;                       /* max extra height, as a share of the wordmark */
    var all = [word].concat(Array.prototype.slice.call(risers));
    all.forEach(function (el) { el.style.transformOrigin = "center bottom"; el.style.willChange = "transform"; });
    var baseH = 0, pull = 0, x = 0, v = 0, raf = 0, lastInput = 0, touchY = null;

    function atBottom() { return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2; }
    /* rubber band: the further you pull, the harder it gets */
    function goal() { return MAX * (1 - Math.exp(-pull / 420)); }
    function paint() {
      word.style.transform = "scaleY(" + (1 + x).toFixed(4) + ")";
      var rise = "translateY(" + (-baseH * x).toFixed(2) + "px)";
      risers.forEach(function (el) { el.style.transform = rise; });
    }
    function frame(now) {
      /* nothing new from the wheel for a moment = let go */
      if (touchY === null && now - lastInput > 110) pull = 0;
      var g = goal();
      var k = pull > 0 ? 0.22 : 0.08, c = pull > 0 ? 0.62 : 0.76;   /* follow fast, return with a small bounce */
      v = (v + (g - x) * k) * c;
      x += v;
      if (pull === 0 && Math.abs(x) < 0.0005 && Math.abs(v) < 0.0005) { x = 0; v = 0; paint(); raf = 0; return; }
      paint();
      raf = requestAnimationFrame(frame);
    }
    function kick() {
      if (!baseH) baseH = word.getBoundingClientRect().height;
      if (!raf) raf = requestAnimationFrame(frame);
    }
    window.addEventListener("resize", function () { if (!raf) baseH = word.getBoundingClientRect().height; });
    window.addEventListener("wheel", function (e) {
      if (e.deltaY > 0 && atBottom()) {
        pull = Math.min(pull + e.deltaY * (e.deltaMode === 1 ? 32 : 1), 2400);
        lastInput = e.timeStamp || performance.now();
        kick();
      } else if (e.deltaY < 0 && pull > 0) {
        pull = 0;
      }
    }, { passive: true });
    window.addEventListener("touchstart", function (e) { touchY = e.touches[0].clientY; }, { passive: true });
    window.addEventListener("touchmove", function (e) {
      if (touchY === null) return;
      var dy = touchY - e.touches[0].clientY;
      if (dy > 0 && atBottom()) { pull = dy * 1.6; kick(); }
    }, { passive: true });
    window.addEventListener("touchend", function () { touchY = null; pull = 0; }, { passive: true });
  }

  /* ---- 12. header colour: true red over the pink first screen,
             difference blend everywhere below it ---- */
  function initHeroHead() {
    var pairs = [[".d-head", ".d-band--hero"], [".m-nav", ".m-hero"]].map(function (p) {
      return [document.querySelector(p[0]), document.querySelector(p[1])];
    }).filter(function (p) { return p[0] && p[1]; });
    if (!pairs.length) return;
    function upd() {
      pairs.forEach(function (p) {
        p[0].classList.toggle("is-on-hero", p[1].getBoundingClientRect().bottom > p[0].offsetHeight * 0.6);
      });
    }
    upd();
    window.addEventListener("scroll", upd, { passive: true });
    window.addEventListener("resize", upd);
  }

  /* ---- 13. rubber-band colour: pulling past the top (or bottom) shows the
             root background, so keep <html> the colour of whatever is at that
             edge of the screen (pink hero on the homepage, green shop, …)
             instead of the body's yellow ---- */
  function initEdgeColour() {
    var root = document.documentElement, last = "", queued = false;
    function opaqueAt(y) {
      var els = document.elementsFromPoint(window.innerWidth / 2, y);
      for (var i = 0; i < els.length; i++) {
        var c = getComputedStyle(els[i]).backgroundColor;
        var m = c.match(/rgba?\(([^)]+)\)/);
        if (!m) continue;
        var a = m[1].split(",");
        if (a.length < 4 || parseFloat(a[3]) === 1) return c;
      }
      return "";
    }
    function upd() {
      queued = false;
      var max = root.scrollHeight - window.innerHeight;
      var nearTop = window.scrollY < max / 2;
      var c = opaqueAt(nearTop ? 1 : window.innerHeight - 1);
      if (c && c !== last) { root.style.backgroundColor = c; last = c; }
    }
    function q() { if (!queued) { queued = true; requestAnimationFrame(upd); } }
    upd();
    window.addEventListener("scroll", q, { passive: true });
    window.addEventListener("resize", q);
    window.addEventListener("load", q);
    document.addEventListener("transitionend", q);   // e.g. the mobile header fading to pink
  }

  /* ---- boot ---- */
  function boot() {
    document.querySelectorAll("[data-scramble]").forEach(initScramble);
    document.querySelectorAll("[data-cycle]").forEach(function (el, k) { initCycle(el, k * 800); });
    initProjects();
    initGarden();
    initBurger();
    initNewsletter();
    initHScroll();
    initClickThrough();
    initFooterStretch();
    initFooterHome();
    initLightbox();
    initHeroHead();
    initEdgeColour();
    document.querySelectorAll(".d-band--telegram, .m-telegram").forEach(function (b) { initTrail(b); initTgLink(b); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
