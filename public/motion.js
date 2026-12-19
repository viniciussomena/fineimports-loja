// Microanimações da loja FINE Imports.
// 1 botão elástico (só CSS) · 2 segurar para confirmar · 3 botão ímã · 4 aba deslizante
// 5 carregar e revelar · 6 botão vira progresso · 7 menu que nasce do botão · 8 busca que abre
// 9 balão com peso · 10 coração líquido (favoritos)
// Quem pediu "reduzir movimento" no celular recebe a loja sem as animações, com as mesmas funções.
(function () {
  "use strict";
  var RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var FINE = matchMedia("(hover: hover) and (pointer: fine)").matches;
  var $ = function (i) { return document.getElementById(i); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };

  // ---------- 2. Segurar para confirmar ----------
  // Qualquer elemento com data-hold dispara o evento "hold" depois de ficar pressionado (dedo, mouse ou Enter/Espaço).
  var H = null;
  function holdStart(el) {
    if (H) return;
    var ms = Number(el.dataset.holdMs) || 1000;
    el.style.setProperty("--hold", ms + "ms");
    el.classList.add("holding");
    H = { el: el, t: setTimeout(function () {
      el.classList.remove("holding"); el.classList.add("held"); H = null;
      try { navigator.vibrate && navigator.vibrate(30); } catch (e) {}
      el.dispatchEvent(new CustomEvent("hold", { bubbles: true }));
      setTimeout(function () { el.classList.remove("held"); }, 700);
    }, ms) };
  }
  function holdStop() { if (!H) return; clearTimeout(H.t); H.el.classList.remove("holding"); H = null; }
  document.addEventListener("pointerdown", function (e) { var el = e.target.closest("[data-hold]"); if (el && e.button === 0) holdStart(el); });
  document.addEventListener("pointerup", holdStop);
  document.addEventListener("pointercancel", holdStop);
  document.addEventListener("pointerout", function (e) { if (H && e.target.closest("[data-hold]") === H.el && !H.el.contains(e.relatedTarget)) holdStop(); });
  document.addEventListener("keydown", function (e) { var el = e.target.closest && e.target.closest("[data-hold]"); if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); if (!e.repeat) holdStart(el); } });
  document.addEventListener("keyup", function (e) { if (e.key === "Enter" || e.key === " ") holdStop(); });
  document.addEventListener("contextmenu", function (e) { if (e.target.closest("[data-hold]")) e.preventDefault(); });

  // ---------- 3. Botão ímã (só com mouse) ----------
  var MAG = ".cta > *, #payOnline, #finishWhatsApp, #v_btn, .mag";
  if (FINE && !RM) {
    document.addEventListener("pointermove", function (e) {
      var el = e.target.closest(MAG); if (!el) return;
      var r = el.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      el.style.translate = Math.max(-10, Math.min(10, dx * 0.22)).toFixed(1) + "px " + Math.max(-8, Math.min(8, dy * 0.35)).toFixed(1) + "px";
    });
    document.addEventListener("pointerout", function (e) {
      var el = e.target.closest(MAG); if (el && !el.contains(e.relatedTarget)) el.style.translate = "";
    });
  }

  // ---------- 4. Aba deslizante ----------
  function tabInd() {
    var t = document.querySelector("#cat .tabs"); if (!t) return;
    var ind = t.querySelector(".ind");
    if (!ind) { ind = document.createElement("span"); ind.className = "ind"; ind.setAttribute("aria-hidden", "true"); t.appendChild(ind); t.classList.add("has-ind"); }
    var b = t.querySelector('button[aria-pressed="true"]');
    if (!b || !b.offsetWidth) { ind.style.opacity = 0; return; }
    ind.style.opacity = 1; ind.style.width = b.offsetWidth + "px"; ind.style.transform = "translateX(" + b.offsetLeft + "px)";
    if (b.scrollIntoView && t.scrollWidth > t.clientWidth) b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: RM ? "auto" : "smooth" });
  }
  var tabs = document.querySelector("#cat .tabs");
  if (tabs) new MutationObserver(tabInd).observe(tabs, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
  addEventListener("resize", tabInd);

  // ---------- 5. Carregar e revelar ----------
  function reveal(root) {
    var favs = window.favList ? favList() : [];
    root.querySelectorAll(".it").forEach(function (it, n) {
      it.style.setProperty("--i", Math.min(n, 14));
      if (it.dataset.c) it.classList.toggle("fav", favs.indexOf(it.dataset.c) >= 0);
    });
    root.querySelectorAll(".sq").forEach(function (sq) {
      var imgs = sq.querySelectorAll("img");
      if (!imgs.length) { sq.classList.add("ld"); return; }
      imgs.forEach(function (im) {
        var done = function () { im.classList.add("ld"); sq.classList.add("ld"); };
        if (im.complete && im.naturalWidth) done();
        else { im.addEventListener("load", done, { once: true }); im.addEventListener("error", function () { sq.classList.add("ld"); }, { once: true }); }
      });
    });
    // Rede lenta: depois de 6 s mostra o que tiver, sem ficar piscando para sempre.
    setTimeout(function () { root.querySelectorAll(".sq:not(.ld)").forEach(function (sq) { sq.classList.add("ld"); sq.querySelectorAll("img").forEach(function (im) { im.classList.add("ld"); }); }); }, 6000);
  }
  ["grid", "db"].forEach(function (id) { var el = $(id); if (el) new MutationObserver(function () { reveal(el); if (id === "db") favMount(); }).observe(el, { childList: true }); });

  // ---------- 6. Botão vira progresso ----------
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-add],[data-addh],[data-addk],[data-addl]"); if (!b) return;
    if (window.needAcc && needAcc()) return; // sem conta: abre o cadastro em vez de adicionar
    b.classList.remove("prog"); void b.offsetWidth; b.classList.add("prog");
    clearTimeout(b._pt); b._pt = setTimeout(function () { b.classList.remove("prog"); }, 1500);
    setTimeout(function () { balloon("Adicionado à sacola ✓", true); }, 60);
  }, true);

  // ---------- 7. Menu que nasce do botão ----------
  var last = { x: 0, y: 0, t: 0 };
  document.addEventListener("pointerdown", function (e) { last = { x: e.clientX, y: e.clientY, t: Date.now() }; }, true);
  ["menu", "bag", "pay"].forEach(function (id) {
    var d = $(id); if (!d || RM) return;
    new MutationObserver(function () {
      if (!d.open) return;
      var x = innerWidth - 40, y = 30, a = document.activeElement;
      if (Date.now() - last.t < 1200) { x = last.x; y = last.y; }
      else if (a && a !== document.body && a.getBoundingClientRect) { var r = a.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; }
      d.style.setProperty("--ox", x + "px"); d.style.setProperty("--oy", y + "px");
      d.classList.remove("grow"); void d.offsetWidth; d.classList.add("grow");
      setTimeout(function () { d.classList.remove("grow"); }, 900);
    }).observe(d, { attributes: true, attributeFilter: ["open"] });
  });

  // ---------- 8. Busca que abre ----------
  var sb = $("sb"), bar = document.querySelector("header.bar");
  if (sb && bar && window.openCat) {
    var wrap = document.createElement("div");
    wrap.className = "hsrch";
    wrap.innerHTML = '<input id="hq" type="search" placeholder="Nome, marca ou código" aria-label="Buscar perfume" enterkeyhint="search" autocomplete="off">';
    sb.parentNode.insertBefore(wrap, sb);
    var hq = $("hq");
    var close = function () { bar.classList.remove("srch"); hq.value = ""; sb.setAttribute("aria-expanded", "false"); };
    var go = function () {
      var v = hq.value; close(); openCat();
      var q = $("q"); q.value = v; q.dispatchEvent(new Event("input", { bubbles: true }));
      q.focus(); try { q.setSelectionRange(v.length, v.length); } catch (e) {}
    };
    sb.setAttribute("aria-expanded", "false");
    sb.onclick = function () {
      if (bar.classList.contains("srch")) { go(); return; }
      bar.classList.add("srch"); sb.setAttribute("aria-expanded", "true"); hq.focus();
    };
    hq.addEventListener("input", function () { if (hq.value.trim().length >= 2) go(); });
    hq.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } if (e.key === "Escape") { close(); sb.focus(); } });
    hq.addEventListener("blur", function () { setTimeout(function () { if (document.activeElement !== hq && !hq.value) close(); }, 150); });
  }

  // ---------- 9. Balão com peso ----------
  var bln = document.createElement("div");
  bln.id = "bln"; bln.setAttribute("role", "status");
  var POP = typeof bln.showPopover === "function";
  if (POP) bln.setAttribute("popover", "manual");
  document.body.appendChild(bln);
  var blnT;
  function balloon(text, withCount) {
    var n = window.bagQty ? bagQty() : 0;
    bln.innerHTML = '<span class="str" aria-hidden="true"></span><span class="bx">' + esc(text) + (withCount && n ? "<small>" + n + (n === 1 ? " item" : " itens") + " na sacola</small>" : "") + "</span>";
    // Fica por cima até de uma janela aberta (camada superior do navegador).
    if (POP) { try { bln.hidePopover(); } catch (e) {} bln.showPopover(); }
    else { var top = [].slice.call(document.querySelectorAll("dialog[open]")).pop(); (top || document.body).appendChild(bln); }
    bln.classList.remove("in", "out"); void bln.offsetWidth; bln.classList.add("in");
    clearTimeout(blnT);
    blnT = setTimeout(function () {
      bln.classList.add("out");
      setTimeout(function () { bln.classList.remove("in", "out"); if (POP) { try { bln.hidePopover(); } catch (e) {} } }, 350);
    }, 2200);
  }
  window.balloon = balloon;
  // O número da sacola dá um pulinho quando aumenta.
  if (typeof window.upd === "function" && typeof window.bagQty === "function") {
    var prevQ = bagQty(), oldUpd = window.upd;
    window.upd = function () {
      oldUpd.apply(this, arguments);
      var n = bagQty();
      if (n > prevQ) document.querySelectorAll(".bc").forEach(function (b) { b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); });
      prevQ = n;
    };
  }

  // ---------- 10. Coração líquido (favoritos) ----------
  var HEART = "M16 28C16 28 2 19.5 2 10.2 2 5.6 5.6 2 10 2c2.6 0 4.8 1.3 6 3.3C17.2 3.3 19.4 2 22 2c4.4 0 8 3.6 8 8.2C30 19.5 16 28 16 28z";
  function favMount() {
    var det = $("det"), slot = det && det.querySelector(".ph > span"); if (!slot) return;
    var code = det.dataset.code, perfume = /\bdet (m|f)\b/.test(det.className) && code;
    if (!perfume) { slot.innerHTML = ""; return; }
    var on = favList().indexOf(code) >= 0;
    slot.innerHTML = '<button class="lh' + (on ? " on" : "") + '" type="button" aria-pressed="' + on + '" aria-label="Salvar ' + esc(code) + ' nos favoritos">'
      + '<svg viewBox="0 0 32 30" width="30" height="28" aria-hidden="true"><defs><clipPath id="lhc"><path d="' + HEART + '"/></clipPath></defs>'
      + '<g clip-path="url(#lhc)"><g class="lq"><path class="wv" d="M0 3Q8 -1 16 3T32 3T48 3T64 3V40H0Z"/></g></g>'
      + '<path class="ol" d="' + HEART + '" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button>';
    slot.querySelector(".lh").onclick = function () {
      var now = favToggle(code), b = this;
      if (now === null) return; // sem conta: abriu o cadastro
      b.classList.toggle("on", now); b.setAttribute("aria-pressed", String(now));
      b.classList.remove("pop"); void b.offsetWidth; if (now) b.classList.add("pop");
      balloon(now ? "Salvo nos favoritos ♥" : "Removido dos favoritos");
      var it = document.querySelector('#grid .it[data-c="' + code + '"]'); if (it) it.classList.toggle("fav", now);
    };
  }
  window.favMount = favMount;

  new MutationObserver(function () { if ($("cat").open) requestAnimationFrame(tabInd); }).observe($("cat"), { attributes: true, attributeFilter: ["open"] });
  if ($("grid")) reveal($("grid"));
})();
