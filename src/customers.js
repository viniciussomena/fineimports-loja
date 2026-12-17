"use strict";
// Cadastro de clientes para campanhas (Clube FINE).
// Só entra em campanhas quem marcou o consentimento (LGPD, art. 7º, I e art. 8º).
const crypto = require("crypto");
const { db, addColumn } = require("./db");

const { CONSENT_VERSION, CONSENT_TEXT } = require("./consent");
const INTERESTS = ["feminino", "masculino", "ambos"];
const SOURCES = ["cadastro", "checkout", "admin", "planilha"];

db.exec(`
CREATE TABLE IF NOT EXISTS customers (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  name             TEXT NOT NULL,
  phone            TEXT UNIQUE,
  email            TEXT UNIQUE,
  interest         TEXT,
  birth_month      INTEGER,
  city             TEXT,
  source           TEXT NOT NULL,
  consent          INTEGER NOT NULL DEFAULT 0,
  consent_at       TEXT,
  consent_version  TEXT,
  unsubscribed_at  TEXT,
  orders           INTEGER NOT NULL DEFAULT 0,
  last_order_at    TEXT,
  token            TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS customers_created ON customers(created_at);
`);
// Cupom de boas-vindas: um código único por cliente, de uso único.
addColumn("customers", "coupon_code", "TEXT");
addColumn("customers", "coupon_used_at", "TEXT");
addColumn("customers", "coupon_order", "TEXT");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS customers_coupon ON customers(coupon_code)");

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
function upsert(input, { source = "cadastro", consent = false, order = false } = {}) {
  const name = normName(input.name);
  const phone = normPhone(input.phone);
  const email = normEmail(input.email);
  if (!phone && !email) throw new Error("Informe seu WhatsApp ou e-mail");
  const interest = INTERESTS.includes(input.interest) ? input.interest : null;
  const m = Number(input.birth_month);
  const birth_month = Number.isInteger(m) && m >= 1 && m <= 12 ? m : null;
  const city = clip(input.city, 60) || null;
  if (!SOURCES.includes(source)) source = "cadastro";

  return db.transaction(() => {
    const byPhone = phone && db.prepare("SELECT * FROM customers WHERE phone = ?").get(phone);
    const byEmail = email && db.prepare("SELECT * FROM customers WHERE email = ?").get(email);
    const cur = byPhone || byEmail;
    if (!cur) {
      const info = db.prepare(`INSERT INTO customers
        (name, phone, email, interest, birth_month, city, source, consent, consent_at, consent_version, orders, last_order_at, token)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        name, phone, email, interest, birth_month, city, source,
        consent ? 1 : 0, consent ? now() : null, consent ? CONSENT_VERSION : null,
        order ? 1 : 0, order ? now() : null, crypto.randomBytes(16).toString("hex"));
      return { id: info.lastInsertRowid, created: true };
    }
    // cur é o cadastro do telefone (se houver), então o telefone é sempre dele.
    // O e-mail só é gravado se não pertencer a outro cadastro.
    const phoneFree = !!phone;
    const emailFree = email && (!byEmail || byEmail.id === cur.id);
    db.prepare(`UPDATE customers SET name = ?, phone = ?, email = ?, interest = COALESCE(?, interest), birth_month = COALESCE(?, birth_month),
      city = COALESCE(?, city), consent = ?, consent_at = ?, consent_version = ?, unsubscribed_at = ?,
      orders = orders + ?, last_order_at = COALESCE(?, last_order_at), updated_at = datetime('now') WHERE id = ?`).run(
      name, phoneFree ? phone : cur.phone, emailFree ? email : cur.email, interest, birth_month, city,
      consent ? 1 : cur.consent, consent ? now() : cur.consent_at, consent ? CONSENT_VERSION : cur.consent_version,
      consent ? null : cur.unsubscribed_at, order ? 1 : 0, order ? now() : null, cur.id);
    return { id: cur.id, created: false };
  })();
}
const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);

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
function ensureCoupon(id) {
  const c = db.prepare("SELECT coupon_code, coupon_used_at, phone, email FROM customers WHERE id = ?").get(id);
  if (!c) throw new Error("Cliente não encontrado");
  if (c.coupon_code) return { code: c.coupon_code, used: !!c.coupon_used_at || hasPaidOrders({ customer_id: id, email: c.email, phone: c.phone }) };
  if (hasPaidOrders({ customer_id: id, email: c.email, phone: c.phone })) return { code: null, used: true, returning: true };
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    try { db.prepare("UPDATE customers SET coupon_code = ?, updated_at = datetime('now') WHERE id = ?").run(code, id); return { code, used: false }; }
    catch (e) { if (!/UNIQUE/.test(e.message)) throw e; }
  }
  throw new Error("Não foi possível gerar o cupom");
}
// Dono do código (para ligar pedidos ao cliente) e se ainda dá desconto.
function findCoupon(code) {
  const c = normCode(code);
  if (!c) return null;
  const row = db.prepare("SELECT id, name, coupon_code, coupon_used_at FROM customers WHERE coupon_code = ?").get(c);
  return row ? { customer_id: row.id, code: row.coupon_code, usable: !row.coupon_used_at } : null;
}
// "Primeira compra": já existe algum pedido pago deste cliente, ou deste e-mail/WhatsApp?
// Confere também pedidos antigos que não estavam ligados a um cadastro.
const PAID_STATUSES = "('pago','verificar_valor','enviado','entregue')";
const digitsSql = (col) => `replace(replace(replace(replace(replace(${col},' ',''),'-',''),'(',''),')',''),'+','')`;
function hasPaidOrders({ customer_id = null, email = null, phone = null } = {}) {
  const tail = phone ? String(phone).replace(/\D/g, "").slice(-9) : "";
  const e = email ? String(email).trim().toLowerCase() : "";
  const cond = [], args = [];
  if (customer_id) { cond.push("customer_id = ?"); args.push(customer_id); }
  if (e) { cond.push("lower(email) = ?"); args.push(e); }
  if (tail.length === 9) { cond.push(`${digitsSql("phone")} LIKE ?`); args.push("%" + tail); }
  if (!cond.length) return false;
  return !!db.prepare(`SELECT 1 FROM orders WHERE status IN ${PAID_STATUSES} AND (${cond.join(" OR ")}) LIMIT 1`).get(...args);
}
function owner(id) { return db.prepare("SELECT id, phone, email FROM customers WHERE id = ?").get(id); }
// O cupom é pessoal: quem compra precisa usar o mesmo WhatsApp ou e-mail do cadastro.
function sameBuyer(id, { email = null, phone = null } = {}) {
  const c = owner(id);
  if (!c) return false;
  let p = null; try { p = normPhone(phone); } catch { p = null; }
  const e = email ? String(email).trim().toLowerCase() : null;
  return (!!p && p === c.phone) || (!!e && e === c.email);
}

function markCouponUsed(code, orderPublicId) {
  return db.prepare("UPDATE customers SET coupon_used_at = datetime('now'), coupon_order = ?, updated_at = datetime('now') WHERE coupon_code = ? AND coupon_used_at IS NULL")
    .run(orderPublicId, normCode(code)).changes > 0;
}
function couponUsedByOther(code, orderPublicId) {
  const c = db.prepare("SELECT coupon_used_at, coupon_order FROM customers WHERE coupon_code = ?").get(normCode(code));
  return !!(c && c.coupon_used_at && c.coupon_order !== orderPublicId);
}
function releaseCoupon(code, orderPublicId) {
  db.prepare("UPDATE customers SET coupon_used_at = NULL, coupon_order = NULL WHERE coupon_code = ? AND coupon_order = ?").run(normCode(code), orderPublicId);
}

function unsubscribe(token) {
  if (!/^[a-f0-9]{32}$/.test(String(token || ""))) return false;
  return db.prepare("UPDATE customers SET consent = 0, unsubscribed_at = datetime('now'), updated_at = datetime('now') WHERE token = ? AND consent = 1")
    .run(token).changes > 0 || !!db.prepare("SELECT 1 FROM customers WHERE token = ?").get(token);
}

// Lista para o painel. filter: "ativos" (aceitaram e não cancelaram), "todos".
function list({ q = "", filter = "ativos", interest = "", limit = 500 } = {}) {
  const where = [], args = [];
  if (filter === "ativos") where.push("consent = 1");
  if (filter === "compradores") where.push(`EXISTS (SELECT 1 FROM orders o WHERE ${PAID})`);
  if (filter === "cupom") where.push("coupon_code IS NOT NULL AND coupon_used_at IS NULL");
  if (INTERESTS.includes(interest)) { where.push("interest = ?"); args.push(interest); }
  const t = clip(q, 80).toLowerCase();
  if (t) { where.push("(lower(name) LIKE ? OR email LIKE ? OR phone LIKE ?)"); args.push(`%${t}%`, `%${t}%`, `%${t.replace(/\D/g, "") || t}%`); }
  const sql = `SELECT c.*, ${PAID_STATS} FROM customers c ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY c.created_at DESC LIMIT ?`;
  return db.prepare(sql).all(...args, Math.min(Number(limit) || 500, 5000));
}
const PAID = "o.customer_id = c.id AND o.status IN ('pago','enviado','entregue')";
const PAID_STATS = `(SELECT COUNT(*) FROM orders o WHERE ${PAID}) AS paid_orders,
  (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE ${PAID}) AS spent,
  (SELECT MAX(o.created_at) FROM orders o WHERE ${PAID}) AS last_paid_at`;

// Ficha do cliente: dados, cupom e todos os pedidos ligados a ele.
function get(id) {
  const c = db.prepare(`SELECT c.*, ${PAID_STATS} FROM customers c WHERE c.id = ?`).get(Number(id));
  if (!c) return null;
  c.order_list = db.prepare("SELECT public_id, created_at, channel, status, total, discount, coupon FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 200").all(c.id);
  return c;
}

function stats() {
  const one = (w) => db.prepare(`SELECT COUNT(*) n FROM customers WHERE ${w}`).get().n;
  return {
    total: one("1 = 1"),
    active: one("consent = 1"),
    week: one("consent = 1 AND created_at > datetime('now','-7 days')"),
    birthdays: one(`consent = 1 AND birth_month = ${new Date().getMonth() + 1}`),
    coupons: one("coupon_code IS NOT NULL"),
    coupons_used: one("coupon_used_at IS NOT NULL"),
    buyers: db.prepare("SELECT COUNT(DISTINCT customer_id) n FROM orders WHERE customer_id IS NOT NULL AND status IN ('pago','enviado','entregue')").get().n,
  };
}
function remove(id) {
  // O pedido continua (obrigação fiscal), mas deixa de apontar para a pessoa.
  return db.transaction(() => {
    db.prepare("UPDATE orders SET customer_id = NULL WHERE customer_id = ?").run(Number(id));
    return db.prepare("DELETE FROM customers WHERE id = ?").run(Number(id)).changes > 0;
  })();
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
