"use strict";
// Cadastro de clientes para campanhas (Clube FINE).
// Só entra em campanhas quem marcou o consentimento (LGPD, art. 7º, I e art. 8º).
const crypto = require("crypto");
const { db } = require("./db");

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

function unsubscribe(token) {
  if (!/^[a-f0-9]{32}$/.test(String(token || ""))) return false;
  return db.prepare("UPDATE customers SET consent = 0, unsubscribed_at = datetime('now'), updated_at = datetime('now') WHERE token = ? AND consent = 1")
    .run(token).changes > 0 || !!db.prepare("SELECT 1 FROM customers WHERE token = ?").get(token);
}

// Lista para o painel. filter: "ativos" (aceitaram e não cancelaram), "todos".
function list({ q = "", filter = "ativos", interest = "", limit = 500 } = {}) {
  const where = [], args = [];
  if (filter === "ativos") where.push("consent = 1");
  if (INTERESTS.includes(interest)) { where.push("interest = ?"); args.push(interest); }
  const t = clip(q, 80).toLowerCase();
  if (t) { where.push("(lower(name) LIKE ? OR email LIKE ? OR phone LIKE ?)"); args.push(`%${t}%`, `%${t}%`, `%${t.replace(/\D/g, "") || t}%`); }
  const sql = `SELECT * FROM customers ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT ?`;
  return db.prepare(sql).all(...args, Math.min(Number(limit) || 500, 5000));
}
function stats() {
  const one = (w) => db.prepare(`SELECT COUNT(*) n FROM customers WHERE ${w}`).get().n;
  return {
    total: one("1 = 1"),
    active: one("consent = 1"),
    week: one("consent = 1 AND created_at > datetime('now','-7 days')"),
    birthdays: one(`consent = 1 AND birth_month = ${new Date().getMonth() + 1}`),
  };
}
function remove(id) {
  return db.prepare("DELETE FROM customers WHERE id = ?").run(Number(id)).changes > 0;
}

// Exportação para campanhas: só quem aceitou. Protege contra fórmulas no Excel/Planilhas.
function csv(rows) {
  const cell = (v) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["nome", "whatsapp", "email", "interesse", "mes_aniversario", "cidade", "origem", "cadastro_em", "aceite_em", "pedidos", "ultimo_pedido"];
  const body = rows.map((r) => [r.name, r.phone, r.email, r.interest, r.birth_month, r.city, r.source, r.created_at, r.consent_at, r.orders, r.last_order_at].map(cell).join(";"));
  return "\uFEFF" + [head.join(";"), ...body].join("\r\n") + "\r\n";
}

module.exports = { upsert, unsubscribe, list, stats, remove, csv, normPhone, CONSENT_TEXT, CONSENT_VERSION, INTERESTS };
