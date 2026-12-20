"use strict";
// Cadastro de clientes para campanhas (Clube FINE).
// Só entra em campanhas quem marcou o consentimento (LGPD, art. 7º, I e art. 8º).
const crypto = require("crypto");
const { one, all, run, tx } = require("./db");

const { CONSENT_VERSION, CONSENT_TEXT } = require("./consent");
const INTERESTS = ["feminino", "masculino", "ambos"];
const SOURCES = ["cadastro", "checkout", "admin", "planilha"];
// As tabelas ficam em db/schema.sql.

const clip = (v, n) => String(v ?? "").trim().slice(0, n);

// Telefone brasileiro em formato internacional só com dígitos: 55 + DDD + número (ex.: 5582999998888).
function normPhone(v) {
  let d = String(v ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("0")) d = d.replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  if (!/^55\d{10,11}$/.test(d)) throw new Error("Informe um WhatsApp com DDD");
  return d;
}
function normEmail(v) {
  const e = clip(v, 120).toLowerCase();
  if (!e) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("Informe um e-mail válido");
  return e;
}
function normName(v) {
  const n = clip(v, 80).replace(/\s+/g, " ");
  if (n.length < 2) throw new Error("Informe seu nome");
  return n;
}

// Cria ou atualiza o cliente (encontrado pelo WhatsApp ou pelo e-mail).
// consent=true registra o aceite; consent=false nunca apaga um aceite que já existe.
async function upsert(input, { source = "cadastro", consent = false, order = false } = {}) {
  const name = normName(input.name);
  const phone = normPhone(input.phone);
  const email = normEmail(input.email);
  if (!phone && !email) throw new Error("Informe seu WhatsApp ou e-mail");
  const interest = INTERESTS.includes(input.interest) ? input.interest : null;
  const m = Number(input.birth_month);
  const birth_month = Number.isInteger(m) && m >= 1 && m <= 12 ? m : null;
  const city = clip(input.city, 60) || null;
  if (!SOURCES.includes(source)) source = "cadastro";

  return tx(async () => {
    const byPhone = phone && await one("SELECT * FROM customers WHERE phone = ? FOR UPDATE", phone);
    const byEmail = email && await one("SELECT * FROM customers WHERE email = ? FOR UPDATE", email);
    const cur = byPhone || byEmail;
    if (!cur) {
      const row = await one(`INSERT INTO customers
        (name, phone, email, interest, birth_month, city, source, consent, consent_at, consent_version, orders, last_order_at, token)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        name, phone, email, interest, birth_month, city, source,
        consent ? 1 : 0, consent ? now() : null, consent ? CONSENT_VERSION : null,
        order ? 1 : 0, order ? now() : null, crypto.randomBytes(16).toString("hex"));
      return { id: row.id, created: true };
    }
    // cur é o cadastro do telefone (se houver), então o telefone é sempre dele.
    // O e-mail só é gravado se não pertencer a outro cadastro.
    // Cadastro com conta (senha): formulários públicos (Clube FINE, checkout sem login) não trocam nome, WhatsApp
    // nem e-mail dele. Sem isso, quem soubesse o WhatsApp de um cliente poderia trocar o nome e o e-mail da conta dele.
    const locked = !!cur.password_hash && source !== "admin";
    const phoneFree = !!phone && !locked;
    const emailFree = email && !locked && (!byEmail || byEmail.id === cur.id);
    await run(`UPDATE customers SET name = ?, phone = ?, email = ?, interest = COALESCE(?, interest), birth_month = COALESCE(?, birth_month),
      city = COALESCE(?, city), consent = ?, consent_at = ?, consent_version = ?, unsubscribed_at = ?,
      orders = orders + ?, last_order_at = COALESCE(?, last_order_at), updated_at = now() WHERE id = ?`,
      locked ? cur.name : name, phoneFree ? phone : cur.phone, emailFree ? email : cur.email, interest, birth_month, city,
      consent ? 1 : cur.consent, consent ? now() : cur.consent_at, consent ? CONSENT_VERSION : cur.consent_version,
      consent ? null : cur.unsubscribed_at, order ? 1 : 0, order ? now() : null, cur.id);
    // sameContact: quem preencheu informou o mesmo WhatsApp e o mesmo e-mail do cadastro (usado para decidir se mostra o voucher).
    const sameContact = !!(phone && email && cur.phone === phone && String(cur.email || "").toLowerCase() === email);
    return { id: cur.id, created: false, account: !!cur.password_hash, sameContact };
  });
}
// Hora atual em UTC (o banco guarda com fuso; o Postgres entende "AAAA-MM-DD HH:MM:SSZ").
const now = () => new Date().toISOString();

// ---------- Cupom de boas-vindas ----------
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem 0/O e 1/I, para não confundir ao digitar
function newCode() {
  let s = "";
  for (const b of crypto.randomBytes(6)) s += ALPHA[b % ALPHA.length];
  return "FINE-" + s;
}
const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);

// Devolve o cupom do cliente, criando na primeira vez.
// Quem já comprou não ganha voucher de boas-vindas (é só para a primeira compra).
async function ensureCoupon(id) {
  const c = await one("SELECT coupon_code, coupon_used_at, phone, email FROM customers WHERE id = ?", id);
  if (!c) throw new Error("Cliente não encontrado");
  const bought = await hasPaidOrders({ customer_id: id, email: c.email, phone: c.phone });
  if (c.coupon_code) return { code: c.coupon_code, used: !!c.coupon_used_at || bought };
  if (bought) return { code: null, used: true, returning: true };
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    // "AND coupon_code IS NULL": dois cadastros ao mesmo tempo não geram dois códigos para a mesma pessoa.
    try {
      const r = await run("UPDATE customers SET coupon_code = ?, updated_at = now() WHERE id = ? AND coupon_code IS NULL", code, id);
      if (r.changes) return { code, used: false };
      const again = await one("SELECT coupon_code, coupon_used_at FROM customers WHERE id = ?", id);
      return { code: again.coupon_code, used: !!again.coupon_used_at };
    } catch (e) { if (e.code !== "23505") throw e; } // 23505 = código repetido (raríssimo): tenta outro
  }
  throw new Error("Não foi possível gerar o cupom");
}
// Dono do código (para ligar pedidos ao cliente) e se ainda dá desconto.
async function findCoupon(code) {
  const c = normCode(code);
  if (!c) return null;
  const row = await one("SELECT id, name, coupon_code, coupon_used_at FROM customers WHERE coupon_code = ?", c);
  return row ? { customer_id: row.id, code: row.coupon_code, usable: !row.coupon_used_at } : null;
}
// "Primeira compra": já existe algum pedido pago deste cliente, ou deste e-mail/WhatsApp?
// Confere também pedidos antigos que não estavam ligados a um cadastro.
const PAID_STATUSES = "('pago','verificar_valor','enviado','entregue')";
const digitsSql = (col) => `regexp_replace(coalesce(${col}, ''), '\\D', '', 'g')`;
async function hasPaidOrders({ customer_id = null, email = null, phone = null } = {}) {
  const tail = phone ? String(phone).replace(/\D/g, "").slice(-9) : "";
  const e = email ? String(email).trim().toLowerCase() : "";
  const cond = [], args = [];
  if (customer_id) { cond.push("customer_id = ?"); args.push(customer_id); }
  if (e) { cond.push("lower(email) = ?"); args.push(e); }
  if (tail.length === 9) { cond.push(`${digitsSql("phone")} LIKE ?`); args.push("%" + tail); }
  if (!cond.length) return false;
  return !!(await one(`SELECT 1 FROM orders WHERE status IN ${PAID_STATUSES} AND channel <> 'teste' AND (${cond.join(" OR ")}) LIMIT 1`, ...args));
}
const owner = (id) => one("SELECT id, phone, email FROM customers WHERE id = ?", id);
// O cupom é pessoal: quem compra precisa usar o mesmo WhatsApp ou e-mail do cadastro.
async function sameBuyer(id, { email = null, phone = null } = {}) {
  const c = await owner(id);
  if (!c) return false;
  let p = null; try { p = normPhone(phone); } catch { p = null; }
  const e = email ? String(email).trim().toLowerCase() : null;
  return (!!p && p === c.phone) || (!!e && e === c.email);
}

async function markCouponUsed(code, orderPublicId) {
  return (await run("UPDATE customers SET coupon_used_at = now(), coupon_order = ?, updated_at = now() WHERE coupon_code = ? AND coupon_used_at IS NULL",
    orderPublicId, normCode(code))).changes > 0;
}
async function couponUsedByOther(code, orderPublicId) {
  const c = await one("SELECT coupon_used_at, coupon_order FROM customers WHERE coupon_code = ?", normCode(code));
  return !!(c && c.coupon_used_at && c.coupon_order !== orderPublicId);
}
async function releaseCoupon(code, orderPublicId) {
  await run("UPDATE customers SET coupon_used_at = NULL, coupon_order = NULL WHERE coupon_code = ? AND coupon_order = ?", normCode(code), orderPublicId);
}

async function unsubscribe(token) {
  if (!/^[a-f0-9]{32}$/.test(String(token || ""))) return false;
  return (await run("UPDATE customers SET consent = 0, unsubscribed_at = now(), updated_at = now() WHERE token = ? AND consent = 1", token)).changes > 0
    || !!(await one("SELECT 1 FROM customers WHERE token = ?", token));
}

// Para o painel: nunca manda a senha (nem o resumo dela); só diz se a pessoa tem conta.
const pub = (r) => { if (!r) return r; const { password_hash, favorites, bag, bag_at, ...x } = r; x.has_account = !!password_hash; return x; };

// Lista para o painel. filter: "ativos" (aceitaram e não cancelaram), "todos".
async function list({ q = "", filter = "ativos", interest = "", limit = 500 } = {}) {
  const where = [], args = [];
  if (filter === "ativos") where.push("consent = 1");
  if (filter === "compradores") where.push(`EXISTS (SELECT 1 FROM orders o WHERE ${PAID})`);
  if (filter === "recorrentes") where.push(`(SELECT COUNT(*) FROM orders o WHERE ${PAID}) >= 2`);
  if (filter === "cupom") where.push("coupon_code IS NOT NULL AND coupon_used_at IS NULL");
  if (INTERESTS.includes(interest)) { where.push("interest = ?"); args.push(interest); }
  const t = clip(q, 80).toLowerCase();
  if (t) { where.push("(name ILIKE ? OR email ILIKE ? OR phone LIKE ?)"); args.push(`%${t}%`, `%${t}%`, `%${t.replace(/\D/g, "") || t}%`); }
  const sql = `SELECT c.*, ${PAID_STATS} FROM customers c ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY ${["compradores", "recorrentes"].includes(filter) ? "spent DESC, paid_orders DESC," : ""} c.created_at DESC LIMIT ?`;
  return (await all(sql, ...args, Math.min(Number(limit) || 500, 5000))).map(pub);
}
const PAID = "o.customer_id = c.id AND o.status IN ('pago','enviado','entregue') AND o.channel <> 'teste'";
const PAID_STATS = `(SELECT COUNT(*) FROM orders o WHERE ${PAID}) AS paid_orders,
  (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE ${PAID}) AS spent,
  (SELECT MAX(o.created_at) FROM orders o WHERE ${PAID}) AS last_paid_at`;

// Ficha do cliente: dados, cupom e todos os pedidos ligados a ele.
async function get(id) {
  const n = Number(id);
  if (!Number.isSafeInteger(n)) return null;
  const c = await one(`SELECT c.*, ${PAID_STATS} FROM customers c WHERE c.id = ?`, n);
  if (!c) return null;
  c.order_list = await all("SELECT public_id, created_at, channel, status, total, discount, coupon FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 200", c.id);
  return pub(c);
}

async function stats() {
  // Uma consulta só (FILTER conta cada grupo), para o painel abrir rápido.
  const r = await one(`SELECT COUNT(*) AS total,
      COUNT(*) FILTER (WHERE consent = 1) AS active,
      COUNT(*) FILTER (WHERE consent = 1 AND created_at > now() - interval '7 days') AS week,
      COUNT(*) FILTER (WHERE consent = 1 AND birth_month = ?) AS birthdays,
      COUNT(*) FILTER (WHERE coupon_code IS NOT NULL) AS coupons,
      COUNT(*) FILTER (WHERE coupon_used_at IS NOT NULL) AS coupons_used
    FROM customers`, new Date().getMonth() + 1);
  const b = await one(`SELECT COUNT(*) AS buyers, COUNT(*) FILTER (WHERE n >= 2) AS repeat FROM (SELECT customer_id, COUNT(*) n FROM orders
    WHERE customer_id IS NOT NULL AND status IN ('pago','enviado','entregue') AND channel <> 'teste' GROUP BY customer_id) t`);
  r.buyers = b.buyers; r.repeat = b.repeat;
  return r;
}
async function remove(id) {
  const n = Number(id);
  if (!Number.isSafeInteger(n)) return false;
  // O pedido continua (obrigação fiscal), mas deixa de apontar para a pessoa.
  return tx(async () => {
    await run("UPDATE orders SET customer_id = NULL WHERE customer_id = ?", n);
    return (await run("DELETE FROM customers WHERE id = ?", n)).changes > 0;
  });
}

// Exportação para campanhas: só quem aceitou. Protege contra fórmulas no Excel/Planilhas.
function csv(rows) {
  const cell = (v) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["nome", "whatsapp", "email", "interesse", "mes_aniversario", "cidade", "origem", "cadastro_em", "aceite_em", "cupom", "cupom_usado_em", "compras_pagas", "total_gasto", "ultima_compra"];
  const body = rows.map((r) => [r.name, r.phone, r.email, r.interest, r.birth_month, r.city, r.source, r.created_at, r.consent_at,
    r.coupon_code, r.coupon_used_at, r.paid_orders, r.spent != null ? String(r.spent).replace(".", ",") : "", r.last_paid_at].map(cell).join(";"));
  return "\uFEFF" + [head.join(";"), ...body].join("\r\n") + "\r\n";
}

module.exports = { upsert, unsubscribe, list, get, stats, remove, csv, normPhone, ensureCoupon, findCoupon, markCouponUsed, releaseCoupon, hasPaidOrders, sameBuyer, couponUsedByOther, CONSENT_TEXT, CONSENT_VERSION, INTERESTS };
