"use strict";
// Regras da loja no servidor. O navegador só envia códigos, tamanhos e quantidades:
// preços, brinde e frete são sempre recalculados aqui, para ninguém alterar o valor a pagar.
const { one, settings, rowToProduct } = require("./db");

const round = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const getProduct = async (code) => rowToProduct(await one("SELECT * FROM products WHERE code = ?", code));

// Peso (kg) e caixa (cm) por categoria, usados na cotação de frete.
const WEIGHT = { perfume: 0.15, kit: 0.45, hidratante: 0.3, gloss: 0.05 };
const BOX = { width: 10, height: 8, length: 15 };

/** Valida a sacola e devolve itens com nome e preço oficiais. */
async function priceCart(rawItems, rawGift) {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 50) throw new Error("Sacola inválida");
  const s = settings();
  const items = [];
  for (const r of rawItems) {
    const code = String(r?.code ?? "").slice(0, 20);
    const q = Math.floor(Number(r?.q));
    if (!(q >= 1 && q <= 20)) throw new Error("Quantidade inválida");
    const p = await getProduct(code);
    if (!p || !p.active) throw new Error(`Produto indisponível: ${code}`);
    let size, price, name, variant = null;
    if (p.category === "perfume" || p.category === "kit") {
      const table = p.category === "perfume" ? s.perfume_prices : s.kit_prices;
      size = String(r?.size ?? "");
      if (!Object.prototype.hasOwnProperty.call(table, size)) throw new Error(`Tamanho inválido: ${size}`);
      price = Number(table[size]);
      name = p.category === "perfume" ? `${p.code} ${p.name}` : p.name;
      if (p.category === "kit") size += " + hidratante 250 g";
    } else {
      size = p.size || "";
      price = Number(p.price);
      name = p.category === "gloss" ? `${p.subtitle} ${p.name}` : p.name;
      const variants = p.extra.variants || [];
      if (variants.length) {
        variant = String(r?.variant ?? "");
        if (!variants.includes(variant)) throw new Error("Escolha a fragrância do hidratante");
        name += ` · ${variant}`;
      }
    }
    if (!(price > 0)) throw new Error(`Preço não configurado: ${code}`);
    items.push({ code, category: p.category, name, size, variant, q, unit: round(price), line: round(price * q) });
  }
  const subtotal = round(items.reduce((a, i) => a + i.line, 0));
  let gift = null;
  if (subtotal >= Number(s.gift_threshold || Infinity)) {
    const g = String(rawGift ?? "");
    const gp = g && await getProduct(g);
    gift = gp && gp.category === "perfume" ? gp.code : "";
  }
  return { items, subtotal, gift };
}

/** Cotação de frete pelo Melhor Envio (somente Correios), mais a opção de retirada. */
// Entrega própria em Maceió. Preço e texto ficam no painel (Configurações).
const isLocalCep = (cep) => /^570\d{5}$/.test(String(cep || "").replace(/\D/g, ""));
function localDelivery(s) {
  if (s.local_delivery_enabled === false) return null;
  const price = Number(s.local_delivery_price ?? 10);
  return { id: "local", name: s.local_delivery_text || "Entrega em Maceió (motoboy)", price: Math.round(price * 100) / 100, days: 2 };
}

async function quoteShipping(cep, items) {
  const s = settings();
  const options = [];
  if (s.pickup_enabled) options.push({ id: "pickup", name: s.pickup_text || "Retirada", price: 0, days: null });
  const to = String(cep || "").replace(/\D/g, "");
  // Entrega local (motoboy): só para CEPs de Maceió (57000-000 a 57099-999).
  const local = localDelivery(s);
  if (local && (!to || isLocalCep(to))) options.push(local);
  if (to.length !== 8) { if (options.length && !cep) return options; throw new Error("CEP inválido"); }
  const token = process.env.MELHOR_ENVIO_TOKEN;
  if (!token) return options; // sem token: só retirada (o restante combina pelo WhatsApp)
  const host = process.env.MELHOR_ENVIO_SANDBOX === "1" ? "https://sandbox.melhorenvio.com.br" : "https://melhorenvio.com.br";
  const res = await fetch(`${host}/api/v2/me/shipment/calculate`, {
    method: "POST",
    headers: {
      Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}`,
      "User-Agent": `FINE IMPORTS (${process.env.CONTACT_EMAIL || "contato@" + (process.env.DOMAIN || "localhost")})`,
    },
    body: JSON.stringify({
      from: { postal_code: String(s.origin_cep || "").replace(/\D/g, "") },
      to: { postal_code: to },
      products: items.map((i, idx) => ({ id: String(idx), ...BOX, weight: WEIGHT[i.category] || 0.2, insurance_value: i.unit, quantity: i.q })),
    }),
  });
  if (!res.ok) { console.error("melhor envio", res.status, await res.text()); return options; }
  const data = await res.json();
  if (Array.isArray(data)) {
    data.filter((o) => !o.error && o.price && o.company?.name === "Correios")
      .map((o) => ({ id: String(o.id), name: `Correios ${o.name}`, price: round(Number(o.custom_price ?? o.price)), days: o.custom_delivery_time ?? o.delivery_time ?? null }))
      .sort((a, b) => a.price - b.price)
      .forEach((o) => options.push(o));
  }
  return options;
}

const money = (v) => "R$ " + Number(v).toFixed(2).replace(".", ",");

module.exports = { priceCart, quoteShipping, round, money, isLocalCep, localDelivery };
