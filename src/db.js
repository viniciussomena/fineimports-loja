"use strict";
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
fs.mkdirSync(path.join(DATA_DIR, "uploads"), { recursive: true });

const db = new Database(process.env.DB_FILE || path.join(DATA_DIR, "loja.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS products (
  code        TEXT PRIMARY KEY,
  category    TEXT NOT NULL CHECK (category IN ('perfume','hidratante','gloss','kit')),
  gender      TEXT,
  name        TEXT NOT NULL,
  subtitle    TEXT,
  brand       TEXT,
  description TEXT,
  size        TEXT,
  price       REAL,
  image       TEXT,
  photo       TEXT,
  extra       TEXT NOT NULL DEFAULT '{}',
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id      TEXT NOT NULL UNIQUE,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  channel        TEXT NOT NULL CHECK (channel IN ('online','whatsapp')),
  status         TEXT NOT NULL,
  customer_name  TEXT,
  email          TEXT,
  phone          TEXT,
  cep            TEXT,
  address        TEXT,
  shipping_name  TEXT,
  shipping_price REAL NOT NULL DEFAULT 0,
  subtotal       REAL NOT NULL,
  total          REAL NOT NULL,
  gift_code      TEXT,
  items          TEXT NOT NULL,
  mp_preference  TEXT,
  mp_payment_id  TEXT,
  mp_status      TEXT,
  notes          TEXT
);
CREATE INDEX IF NOT EXISTS orders_created ON orders(created_at);
`);

// Migrações simples: adiciona colunas novas em bancos que já existem.
function addColumn(table, column, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
addColumn("orders", "customer_id", "INTEGER");
addColumn("orders", "coupon", "TEXT");
addColumn("orders", "discount", "REAL NOT NULL DEFAULT 0");
db.exec("CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id)");

const getSetting = db.prepare("SELECT value FROM settings WHERE key = ?");
const putSetting = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");

function settings() {
  const out = {};
  for (const r of db.prepare("SELECT key, value FROM settings").all()) out[r.key] = JSON.parse(r.value);
  return out;
}
function setSetting(key, value) { putSetting.run(key, JSON.stringify(value)); }

function rowToProduct(r) {
  return r && { ...r, extra: JSON.parse(r.extra || "{}"), active: !!r.active };
}

// Primeira execução: carrega o catálogo migrado do Lovable (data/seed.json).
function seedIfEmpty() {
  const count = db.prepare("SELECT COUNT(*) n FROM products").get().n;
  if (count > 0) return;
  const seedFile = path.join(__dirname, "..", "data", "seed.json");
  if (!fs.existsSync(seedFile)) return;
  const seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  const ins = db.prepare(`INSERT INTO products (code, category, gender, name, subtitle, brand, description, size, price, image, photo, extra, sort)
    VALUES (@code, @category, @gender, @name, @subtitle, @brand, @description, @size, @price, @image, @photo, @extra, @sort)`);
  db.transaction(() => {
    for (const p of seed.products) ins.run({ ...p, extra: JSON.stringify(p.extra || {}) });
    for (const [k, v] of Object.entries(seed.settings)) if (getSetting.get(k) === undefined) setSetting(k, v);
  })();
  console.log(`Catálogo inicial carregado: ${seed.products.length} produtos.`);
}

module.exports = { db, DATA_DIR, settings, setSetting, rowToProduct, seedIfEmpty, addColumn };
