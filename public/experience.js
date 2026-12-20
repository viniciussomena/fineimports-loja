// Experiência do cliente: perfumes parecidos, link para compartilhar um perfume, fotos na sacola
// e dica de como chegar ao brinde. Usa as variáveis da loja (index.html): M, F, IMG, PHOTO, PRICE, BAG...
(function () {
  "use strict";
  var $ = function (i) { return document.getElementById(i); };

  // ---- Perfumes parecidos (mesma família olfativa e notas em comum, mesmo público) ----
  function words(s) {
    return ShopRules.normalize(s || "").split(/[^a-z]+/).filter(function (w) { return w.length > 3 && ["notas", "frutas", "flores", "madeiras", "claras", "suaves"].indexOf(w) < 0; });
  }
  function similar(code, n) {
    var me = window.PerfumeNotes && PerfumeNotes.get(code);
    if (!me) return [];
    var fam = ShopRules.normalize(me.family), famW = words(me.family), noteW = words([me.top, me.heart, me.base].join(" "));
    var pool = code.charAt(0) === "F" ? F : M;
    return pool.filter(function (i) { return i[0] !== code; }).map(function (i) {
      var o = PerfumeNotes.get(i[0]); if (!o) return [0, i];
      var sc = ShopRules.normalize(o.family) === fam ? 6 : 0;
      words(o.family).forEach(function (w) { if (famW.indexOf(w) >= 0) sc += 2; });
      words([o.top, o.heart, o.base].join(" ")).forEach(function (w) { if (noteW.indexOf(w) >= 0) sc += 1; });
      return [sc, i];
    }).filter(function (x) { return x[0] >= 3; })
      .sort(function (a, b) { return b[0] - a[0]; })
      .slice(0, n || 4).map(function (x) { return x[1]; });
  }
  // Listas pequenas (parecidos, sacola) usam a miniatura da foto (smPhoto, no index.html).
  function thumb(code) { return PHOTO[code] ? (window.smPhoto ? smPhoto(PHOTO[code]) : PHOTO[code]) : IMG[code] || ""; }
  function similarBlock(code) {
    var list = similar(code, 4);
    if (!list.length) return "";
    return '<div class="sim"><div class="l">PARECIDOS COM ESTE</div><div class="simg">' + list.map(function (i) {
      var src = thumb(i[0]);
      return '<button type="button" class="simc" data-sim="' + i[0] + '">' + (src ? '<img src="' + src + '" alt="" loading="lazy" decoding="async">' : '<span class="simn"></span>') +
        '<span><i>' + i[0] + '</i>' + esc(i[1]) + '</span></button>';
    }).join("") + '</div></div>';
  }

  // ---- Brinde, entrega e compartilhar, logo abaixo dos tamanhos ----
  function buyInfo() {
    var t = [];
    if (ShopRules.giftThreshold > 0) t.push("Compras a partir de " + ShopRules.money(ShopRules.giftThreshold) + " ganham 1 perfume de 15 ml de brinde.");
    var ship = [];
    if (CFG.local_delivery_enabled) ship.push("entrega em Maceió" + (CFG.local_delivery_price > 0 ? " por " + ShopRules.money(CFG.local_delivery_price) : " grátis"));
    if (CFG.pickup_enabled) ship.push("retirada sem custo");
    if (CFG.shipping_quotes) ship.push("envio para todo o Brasil");
    if (ship.length) t.push(ship.join(", ").replace(/^./, function (c) { return c.toUpperCase(); }) + ".");
    return t.length ? '<p class="binfo">' + t.map(esc).join("<br>") + '</p>' : "";
  }
  function shareRow(code) {
    return '<button class="ord" type="button" data-share="' + code + '" style="width:100%;text-align:left"><span>COMPARTILHAR</span><span>ENVIAR LINK →</span></button>';
  }
  function shareURL(code) { return location.origin + "/?p=" + encodeURIComponent(code); }
  function share(code) {
    var p = perf(code); if (!p) return;
    var url = shareURL(code), text = "Olha esse perfume da FINE Imports: " + code + " " + p[1];
    if (navigator.share) { navigator.share({ title: code + " " + p[1], text: text, url: url }).catch(function () {}); return; }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(function () { if (window.balloon) balloon("Link copiado ✓"); }, function () { window.open(waText(text + " " + url), "_blank", "noopener"); });
      return;
    }
    window.open(waText(text + " " + url), "_blank", "noopener");
  }
  function waText(t) { return "https://wa.me/?text=" + encodeURIComponent(t); }

  // Abre um perfume pelo link (/?p=M01): catálogo da categoria certa e o perfume por cima.
  function openFromURL() {
    var q = new URLSearchParams(location.search), c = (q.get("p") || "").toUpperCase();
    if (!/^[FM]\d{2}$/.test(c) || !perf(c)) return false;
    history.replaceState(null, "", location.pathname);
    openP(c);
    return true;
  }

  // ---- Sacola: foto de cada item e dica para chegar ao brinde ----
  function bagThumb(x) {
    var c = x.api && x.api.code || "";
    if (perf(c)) return thumb(c);
    if (/^K-/.test(c)) return KIMG[c.slice(2)] || "";
    if (/^H-/.test(c)) return HIMG[c.slice(2)] || "";
    return LIMG[c] || "";
  }
  function bagImg(x) {
    var s = bagThumb(x);
    return s ? '<img class="bth" src="' + s + '" alt="" loading="lazy" decoding="async">' : "";
  }
  function giftTip(amount) {
    var left = ShopRules.giftRemaining(amount), up = (PRICE["50 ML"] || 0) - (PRICE["15 ML"] || 0);
    if (!(left > 0) || !BAG.length) return "";
    // Mostra o caminho mais barato: mais um 15 ml ou trocar um 15 ml por 50 ml.
    if (PRICE["15 ML"] && left <= PRICE["15 ML"])
      return '<div class="gtip"><p>Mais um perfume de 15 ml (' + ShopRules.money(PRICE["15 ML"]) + ') já garante o brinde.</p><button class="btn2" type="button" data-moreone>Escolher mais um</button></div>';
    for (var i = 0; i < BAG.length; i++) {
      var x = BAG[i];
      if (perf(x.c) && x.s === "15 ML" && up > 0 && up >= left)
        return '<div class="gtip"><p>Trocando o <b>' + x.c + '</b> de 15 ml para 50 ml (+' + ShopRules.money(up) + ') você ganha o brinde.</p><button class="btn2" type="button" data-upsize="' + i + '">Trocar para 50 ml</button></div>';
    }
    return "";
  }

  document.addEventListener("click", function (e) {
    var a;
    if ((a = e.target.closest("[data-sim]"))) { openP(a.dataset.sim); return; }
    if ((a = e.target.closest("[data-share]"))) { share(a.dataset.share); return; }
    if ((a = e.target.closest("[data-upsize]"))) {
      var sel = document.querySelector('#bag select[data-size="' + a.dataset.upsize + '"]');
      if (sel) { sel.value = "50 ML"; sel.dispatchEvent(new Event("change")); if (window.balloon) balloon("Trocado para 50 ml ✓"); }
      return;
    }
    if (e.target.closest("[data-moreone]")) { $("bag").close(); openCat(); }
  });

  window.FX = { similarBlock: similarBlock, buyInfo: buyInfo, shareRow: shareRow, openFromURL: openFromURL, bagImg: bagImg, giftTip: giftTip, similar: similar };
})();
