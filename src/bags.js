"use strict";
// Sacolas esquecidas: a sacola de quem está logado fica guardada na conta (customers.bag).
// O painel lista quem deixou produtos na sacola há mais de 1 hora e não fez pedido depois, com um botão de WhatsApp.
const { one, all, run } = require("./db");
const { priceCart } = require("./shop");

const clean = (items) => (Array.isArray(items) ? items : []).slice(0, 50).map((r) => ({
  code: String(r?.code ?? "").slice(0, 20), size: r?.size == null ? undefined : String(r.size).slice(0, 40),
  variant: r?.variant == null ? undefined : String(r.variant).slice(0, 60), q: Math.floor(Number(r?.q)),
}));

/** Guarda a sacola do cliente logado (vazia = apaga). Só guarda o que a loja consegue precificar. */
async function save(customerId, items) {
  const list = clean(items);
  if (!list.length) { await run("UPDATE customers SET bag = NULL, bag_at = NULL WHERE id = ? AND bag IS NOT NULL", customerId); return { saved: false }; }
  try { await priceCart(list); } catch { return { saved: false }; }
  const json = JSON.stringify(list);
  // bag_at só muda quando a sacola muda (abrir o site de novo não "rejuvenesce" a sacola).
  await run("UPDATE customers SET bag = ?, bag_at = CASE WHEN bag IS DISTINCT FROM ? THEN now() ELSE bag_at END WHERE id = ?", json, json, customerId);
  return { saved: true };
}
const clear = (customerId) => run("UPDATE customers SET bag = NULL, bag_at = NULL WHERE id = ?", customerId);

const ABANDONED = `c.bag IS NOT NULL AND c.bag_at < now() - interval '1 hour' AND c.bag_at > now() - interval '30 days'
  AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id AND o.created_at >= c.bag_at)`;

async function count() { return (await one(`SELECT COUNT(*)::int AS n FROM customers c WHERE ${ABANDONED}`)).n; }

async function list() {
  const rows = await all(`SELECT c.id, c.name, c.phone, c.consent, c.bag, c.bag_at FROM customers c WHERE ${ABANDONED} ORDER BY c.bag_at DESC LIMIT 100`);
  const out = [];
  for (const r of rows) {
    try {
      const { items, subtotal } = await priceCart(JSON.parse(r.bag));
      out.push({ id: r.id, name: r.name, phone: r.phone, offers: !!r.consent, bag_at: r.bag_at, subtotal, items: items.map((i) => ({ name: i.name, size: i.size, q: i.q, line: i.line })) });
    } catch { /* produto saiu do catálogo: não lista */ }
  }
  return out;
}

module.exports = { save, clear, count, list };
