(function (root) {
  "use strict";
  var regular = { "15 ML": 40, "50 ML": 120, "100 ML": 160 };
  function round(amount) { return Math.round((amount + Number.EPSILON) * 100) / 100; }
  function price(amount, kit) { return round(amount); }

  var giftThreshold = 140;
  function itemPrice(item) { return price(item.p, item.c === "KIT"); }
  var profiles = {
    Doces: ["F22", "F36", "F44", "F63", "F82", "F39", "M09", "M13", "M08", "M19", "M65", "M68"],
    Frescos: ["F61", "F62", "F66", "F42", "F54", "F56", "M05", "M48", "M55", "M59", "M80", "M01"]
  };
  function normalize(value) {
    return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  }
  function matches(item, query, filters) {
    if (normalize([item[0], item[1], item[2], item[3]].join(" ")).indexOf(normalize(query)) < 0) return false;
    return filters.every(function (filter) {
      if (filter === "Feminino") return item[0].charAt(0) === "F";
      if (filter === "Masculino") return item[0].charAt(0) === "M";
      return (profiles[filter] || []).indexOf(item[0]) >= 0;
    });
  }
  function total(items) {
    return round(items.reduce(function (sum, item) { return sum + item.q * itemPrice(item); }, 0));
  }
  function gift(amount) { return amount >= giftThreshold; }
  function giftRemaining(amount) { return round(Math.max(0, giftThreshold - amount)); }
  function money(amount) { return "R$ " + amount.toFixed(2).replace(".", ","); }
  // Desconto do cupom (o servidor recalcula; aqui é só para mostrar).
  // Voucher de boas-vindas: { code, pct }. Cupom promocional: { code, pct } ou { code, val } (R$), com compra mínima opcional (min).
  function discount(amount, coupon) {
    if (!coupon || !coupon.code || coupon.used || (coupon.min && amount < coupon.min)) return 0;
    if (coupon.val > 0) return round(Math.min(amount, coupon.val));
    return coupon.pct > 0 ? round(amount * coupon.pct / 100) : 0;
  }
  function label(coupon) { return coupon.val > 0 ? money(coupon.val) + " off" : coupon.pct + "% off"; }
  function message(items, giftCode, coupon) {
    var lines = ["Olá! Quero fazer um pedido na FINE Imports:"];
    items.forEach(function (item) {
      var code = /^[FM]\d{2}$/.test(item.c) || /^L\d{2}$/.test(item.c) ? item.c + " " : "";
      lines.push("- " + item.q + "x " + code + item.n + " (" + item.s.toLowerCase() + ") - " + money(round(item.q * itemPrice(item))));
    });
    var amount = total(items), off = discount(amount, coupon);
    if (off) {
      lines.push("Subtotal: " + money(amount));
      lines.push("Cupom " + coupon.code + " (" + label(coupon) + "): -" + money(off));
    }
    lines.push("Total: " + money(round(amount - off)));
    if (coupon && coupon.code && !off && !coupon.promo) lines.push("Meu código de cliente: " + coupon.code);
    if (gift(amount)) lines.push("Brinde: 1 perfume FINE 15 ml" + (giftCode ? " (" + giftCode + ")" : ""));
    return lines.join("\n");
  }
  // Preços, brinde e perfis vêm do servidor (painel administrativo) via /api/catalog.
  function configure(cfg) {
    if (cfg.perfume_prices) { Object.keys(regular).forEach(function (k) { delete regular[k]; }); Object.assign(regular, cfg.perfume_prices); }
    if (cfg.gift_threshold != null) { giftThreshold = Number(cfg.gift_threshold); root.ShopRules.giftThreshold = giftThreshold; }
    if (cfg.profiles) profiles = cfg.profiles;
  }
  root.ShopRules = { regular: regular, price: price, itemPrice: itemPrice, giftThreshold: giftThreshold, giftRemaining: giftRemaining, profiles: profiles, normalize: normalize, matches: matches, total: total, discount: discount, label: label, gift: gift, money: money, message: message, configure: configure };
})(globalThis);