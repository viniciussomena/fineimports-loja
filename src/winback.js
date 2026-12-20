"use strict";
// Chamar de volta (recompra): clientes que já compraram, aceitaram receber ofertas e estão há
// um tempo sem comprar. O painel lista essas pessoas com um botão de WhatsApp e mensagem pronta.
// Quem foi chamado (ou dispensado) sai da lista por 30 dias, para ninguém receber mensagem repetida.
const { one, all, run } = require("./db");

const DAYS = [30, 45, 60, 90];
const PAID = "o.customer_id = c.id AND o.status IN ('pago','enviado','entregue') AND o.channel <> 'teste'";
const days = (d) => (DAYS.includes(Number(d)) ? Number(d) : 45);

// Última compra entre N dias e 1 ano atrás, sem compra depois disso.
const WHERE = `c.consent = 1 AND c.unsubscribed_at IS NULL AND c.phone IS NOT NULL
  AND (c.winback_at IS NULL OR c.winback_at < now() - interval '30 days')
  AND lp.last_at < now() - make_interval(days => ?) AND lp.last_at > now() - interval '365 days'`;
const LAST = `JOIN LATERAL (SELECT MAX(o.created_at) AS last_at, COUNT(*)::int AS n, COALESCE(SUM(o.total), 0) AS spent
  FROM orders o WHERE ${PAID}) lp ON lp.last_at IS NOT NULL`;

async function count(d) { return (await one(`SELECT COUNT(*)::int AS n FROM customers c ${LAST} WHERE ${WHERE}`, days(d))).n; }

async function list(d) {
  const rows = await all(`SELECT c.id, c.name, c.phone, c.interest, lp.last_at, lp.n, lp.spent FROM customers c ${LAST}
    WHERE ${WHERE} ORDER BY lp.spent DESC, lp.last_at DESC LIMIT 100`, days(d));
  for (const r of rows) {
    // O que a pessoa levou na última compra (para a mensagem citar o perfume).
    const o = await one(`SELECT items FROM orders o, customers c WHERE c.id = ? AND ${PAID} ORDER BY o.created_at DESC LIMIT 1`, r.id);
    let items = [];
    try { items = JSON.parse(o?.items || "[]"); } catch { /* pedido antigo sem itens legíveis */ }
    r.last_items = (Array.isArray(items) ? items : []).slice(0, 5).map((i) => ({ name: String(i?.name ?? ""), size: String(i?.size ?? "") })).filter((i) => i.name);
  }
  return rows;
}

const mark = (id) => run("UPDATE customers SET winback_at = now() WHERE id = ?", id);

module.exports = { count, list, mark, DAYS };
