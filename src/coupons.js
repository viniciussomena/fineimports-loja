"use strict";
// Cupons promocionais criados no painel (aba "Cupons"): código livre (ex.: NATAL30), desconto em % ou em R$,
// compra mínima, validade, limite de usos e "1 por cliente". O desconto é sempre calculado aqui no servidor.
// O voucher de boas-vindas (FINE-XXXXXX, um por cliente) continua em customers.js.
const { one, all, run } = require("./db");

const PAID = "('pago','verificar_valor','enviado','entregue')";
const round = (n) => Math.round(n * 100) / 100;
const norm = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
const today = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // dia em Maceió
const money = (n) => "R$ " + Number(n).toFixed(2).replace(".", ",");
const num = (v) => (v === "" || v === null || v === undefined ? null : Number(String(v).replace(",", ".")));
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const suggest = () => { let s = ""; for (let i = 0; i < 5; i++) s += ALPHA[Math.floor(Math.random() * ALPHA.length)]; return "PROMO-" + s; };

function parseDate(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) { m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (m) m = [null, m[3], m[2].padStart(2, "0"), m[1].padStart(2, "0")]; }
  if (!m || isNaN(Date.parse(`${m[1]}-${m[2]}-${m[3]}T12:00:00Z`))) throw new Error("Validade: use dd/mm/aaaa");
  return `${m[1]}-${m[2]}-${m[3]}`;
}

async function clean(b, id = null) {
  const code = norm(b.code);
  if (code.length < 3) throw new Error("Código: use de 3 a 20 letras ou números (ex.: NATAL30)");
  if (/^FINE-[A-Z0-9]{6}$/.test(code)) throw new Error("Códigos FINE-XXXXXX são reservados para o voucher de boas-vindas");
  if (await one("SELECT 1 FROM customers WHERE coupon_code = ?", code)) throw new Error("Esse código já é o voucher de um cliente");
  const dup = await one("SELECT id FROM promo_coupons WHERE code = ?", code);
  if (dup && dup.id !== id) throw new Error("Já existe um cupom com esse código");
  const test_only = b.test_only === true;
  if (test_only) return { code, kind: "pct", value: 100, min_subtotal: 0, max_uses: null, once_per_customer: false, expires_on: parseDate(b.expires_on), active: b.active !== false, note: String(b.note || "").trim().slice(0, 200) || null, test_only };
  const kind = b.kind === "brl" ? "brl" : "pct";
  const value = num(b.value);
  if (kind === "pct" && !(value >= 1 && value <= 90)) throw new Error(value > 90 ? "Desconto em %: até 90%. Para um pedido grátis de teste, marque \"Cupom de teste\" (logo abaixo do código)." : "Desconto em %: use de 1 a 90");
  if (kind === "brl" && !(value > 0 && value <= 5000)) throw new Error("Desconto em R$: informe um valor maior que zero");
  const min = num(b.min_subtotal) ?? 0;
  if (!(min >= 0 && min <= 100000)) throw new Error("Compra mínima inválida");
  const max = num(b.max_uses);
  if (max !== null && !(Number.isInteger(max) && max >= 1 && max <= 100000)) throw new Error("Limite de usos: número inteiro a partir de 1 (ou deixe vazio para sem limite)");
  return {
    code, kind, value: round(value), min_subtotal: round(min), max_uses: max,
    once_per_customer: b.once_per_customer !== false, expires_on: parseDate(b.expires_on),
    active: b.active !== false, note: String(b.note || "").trim().slice(0, 200) || null, test_only: false,
  };
}

const COLS = ["code", "kind", "value", "min_subtotal", "max_uses", "once_per_customer", "expires_on", "active", "note", "test_only"];
async function create(b) {
  const c = await clean(b);
  const r = await one(`INSERT INTO promo_coupons (${COLS.join(", ")}) VALUES (${COLS.map(() => "?").join(", ")}) RETURNING id`, ...COLS.map((k) => c[k]));
  return r.id;
}
async function update(id, b) {
  const cur = await one("SELECT * FROM promo_coupons WHERE id = ?", Number(id));
  if (!cur) throw new Error("Cupom não encontrado");
  const c = await clean({ ...cur, ...b }, cur.id);
  await run(`UPDATE promo_coupons SET ${COLS.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...COLS.map((k) => c[k]), cur.id);
}
async function remove(id) { await run("DELETE FROM promo_coupons WHERE id = ?", Number(id)); }

// Lista para o painel, com usos (pedidos pagos), pedidos esperando pagamento, desconto dado e vendido com o cupom.
async function list() {
  const rows = await all(`SELECT p.*,
      (SELECT COUNT(*) FROM orders o WHERE o.coupon = p.code AND o.channel <> 'teste' AND o.status IN ${PAID})::int AS uses,
      (SELECT COUNT(*) FROM orders o WHERE o.coupon = p.code AND o.channel <> 'teste' AND o.status = 'aguardando_pagamento')::int AS pending,
      (SELECT coalesce(SUM(o.discount), 0) FROM orders o WHERE o.coupon = p.code AND o.channel <> 'teste' AND o.status IN ${PAID}) AS discount_total,
      (SELECT coalesce(SUM(o.total), 0) FROM orders o WHERE o.coupon = p.code AND o.channel <> 'teste' AND o.status IN ${PAID}) AS sold_total
    FROM promo_coupons p ORDER BY p.active DESC, p.id DESC`);
  return { coupons: rows.map((r) => ({ ...r, value: Number(r.value), min_subtotal: Number(r.min_subtotal), discount_total: Number(r.discount_total), sold_total: Number(r.sold_total), expired: !!(r.expires_on && r.expires_on < today()) })), suggestion: suggest(), today: today() };
}

const find = (code) => { const c = norm(code); return c ? one("SELECT * FROM promo_coupons WHERE code = ?", c) : null; };

// Pedidos pagos com o cupom (fora `except`), no total e deste comprador.
async function usage(code, buyer = {}, except = null) {
  const total = (await one(`SELECT COUNT(*)::int AS n FROM orders WHERE coupon = ? AND channel <> 'teste' AND status IN ${PAID} AND public_id IS DISTINCT FROM ?`, code, except)).n;
  const who = [], args = [];
  if (buyer.customer_id) { who.push("customer_id = ?"); args.push(buyer.customer_id); }
  if (buyer.email) { who.push("lower(email) = lower(?)"); args.push(buyer.email); }
  const digits = String(buyer.phone || "").replace(/\D/g, "").slice(-11);
  if (digits.length >= 10) { who.push("right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 11) = ?"); args.push(digits); }
  const mine = who.length ? (await one(`SELECT COUNT(*)::int AS n FROM orders WHERE coupon = ? AND channel <> 'teste' AND status IN ${PAID} AND public_id IS DISTINCT FROM ? AND (${who.join(" OR ")})`, code, except, ...args)).n : 0;
  return { total, mine };
}

// Confere o cupom para esta compra. Devolve { discount, error } (error = motivo para mostrar ao cliente).
async function check(p, subtotal, buyer = {}, { admin = false } = {}) {
  // Cupom de teste: só existe para quem está logado no painel neste navegador. Para os outros, é um código inválido.
  if (p.test_only) {
    if (!admin) return { discount: 0, error: "Cupom inválido" };
    if (!p.active) return { discount: 0, error: "Esse cupom não está ativo" };
    if (p.expires_on && p.expires_on < today()) return { discount: 0, error: "Esse cupom expirou" };
    return { discount: subtotal === null ? 0 : round(subtotal), error: null, test: true };
  }
  if (!p.active) return { discount: 0, error: "Esse cupom não está ativo" };
  if (p.expires_on && p.expires_on < today()) return { discount: 0, error: "Esse cupom expirou" };
  const u = await usage(p.code, buyer);
  if (p.max_uses && u.total >= p.max_uses) return { discount: 0, error: "Esse cupom esgotou" };
  if (p.once_per_customer && u.mine) return { discount: 0, error: "Você já usou esse cupom" };
  const min = Number(p.min_subtotal);
  if (subtotal !== null && min > 0 && subtotal < min) return { discount: 0, error: `Esse cupom vale para compras a partir de ${money(min)}` };
  const v = Number(p.value);
  const discount = subtotal === null ? 0 : round(Math.min(subtotal, p.kind === "pct" ? subtotal * v / 100 : v));
  return { discount, error: null };
}

// Na hora do pagamento: outro pedido pago esgotou o cupom (ou o mesmo cliente já usou)? Então vai para conferência.
async function overLimit(order) {
  const p = await find(order.coupon);
  if (!p) return false;
  const u = await usage(p.code, { customer_id: order.customer_id, email: order.email, phone: order.phone }, order.public_id);
  return !!((p.max_uses && u.total >= p.max_uses) || (p.once_per_customer && u.mine));
}

// O que a loja mostra ao cliente (sem limites internos nem anotações).
const view = (p) => ({ code: p.code, kind: p.kind, value: Number(p.value), min: Number(p.min_subtotal) });

module.exports = { list, create, update, remove, find, check, overLimit, view, norm };
