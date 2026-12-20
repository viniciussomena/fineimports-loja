"use strict";
// Banco de dados: Postgres (Supabase em produção). O endereço vem de DATABASE_URL, que é segredo
// (fica só no servidor, em /etc/fineimports.env; nunca no código nem no GitHub).
const fs = require("fs");
const path = require("path");
const { AsyncLocalStorage } = require("async_hooks");
const { Pool, types } = require("pg");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
fs.mkdirSync(path.join(DATA_DIR, "uploads"), { recursive: true });

// Números grandes (COUNT, ids) chegam como texto no driver; aqui viram número.
types.setTypeParser(20, (v) => Number(v));
types.setTypeParser(1700, (v) => Number(v));
// Datas: o painel e a exportação usam "AAAA-MM-DD HH:MM:SS" (UTC), como antes.
const parseTs = types.getTypeParser(1184);
const fmtTs = (d) => d.toISOString().replace("T", " ").slice(0, 19);
types.setTypeParser(1184, (v) => fmtTs(parseTs(v)));
// Colunas "date" (controle de vendas) ficam como texto "AAAA-MM-DD", sem fuso horário.
types.setTypeParser(1082, (v) => v);

function sslFor(url) {
  if (!url || /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url) || /host=\/|%2F/i.test(url)) return false;
  // Supabase exige conexão criptografada. Com DATABASE_CA_FILE (certificado do painel da Supabase),
  // o servidor também confere a identidade do banco.
  const ca = process.env.DATABASE_CA_FILE;
  return ca ? { ca: fs.readFileSync(ca, "utf8"), rejectUnauthorized: true } : { rejectUnauthorized: false };
}
const url = process.env.DATABASE_URL;
const pool = new Pool({
  connectionString: url,
  ssl: sslFor(url),
  max: Number(process.env.DATABASE_POOL) || 5,
  idleTimeoutMillis: 30e3,
  connectionTimeoutMillis: 10e3,
});
pool.on("error", (e) => console.error("banco (conexão ociosa):", e.message));

// Consultas com "?" (como antes) viram $1, $2... do Postgres.
const toPg = (sql) => { let i = 0; return sql.replace(/\?/g, () => "$" + ++i); };
const txClient = new AsyncLocalStorage();
async function query(sql, params = []) {
  if (!url) throw new Error("DATABASE_URL não configurado");
  return (txClient.getStore() || pool).query(toPg(sql), params);
}
const one = async (sql, ...p) => (await query(sql, p)).rows[0];
const all = async (sql, ...p) => (await query(sql, p)).rows;
const run = async (sql, ...p) => { const r = await query(sql, p); return { changes: r.rowCount, rows: r.rows }; };
// Transação: tudo o que roda dentro de fn usa a mesma conexão; erro desfaz tudo.
async function tx(fn) {
  if (txClient.getStore()) return fn();
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await txClient.run(c, fn);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { c.release(); }
}

// Configurações ficam em memória (um único servidor), então o cálculo de preço não espera o banco.
let SETTINGS = {};
const settings = () => ({ ...SETTINGS });
async function loadSettings() {
  const out = {};
  for (const r of await all("SELECT key, value FROM settings")) out[r.key] = JSON.parse(r.value);
  SETTINGS = out;
}
async function setSetting(key, value) {
  await run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
  SETTINGS[key] = value;
}

function rowToProduct(r) {
  return r && { ...r, extra: JSON.parse(r.extra || "{}"), active: !!r.active };
}

// Cria as tabelas (se ainda não existem) e carrega o catálogo inicial na primeira vez.
async function init() {
  await query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  const { n } = await one("SELECT COUNT(*) n FROM products");
  const seedFile = path.join(__dirname, "..", "data", "seed.json");
  if (n === 0 && fs.existsSync(seedFile)) {
    const seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
    await tx(async () => {
      for (const p of seed.products) {
        await run(`INSERT INTO products (code, category, gender, name, subtitle, brand, description, size, price, image, photo, extra, sort)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`,
          p.code, p.category, p.gender, p.name, p.subtitle, p.brand, p.description, p.size, p.price, p.image, p.photo, JSON.stringify(p.extra || {}), p.sort);
      }
      for (const [k, v] of Object.entries(seed.settings)) {
        await run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING", k, JSON.stringify(v));
      }
    });
    console.log(`Catálogo inicial carregado: ${seed.products.length} produtos.`);
  }
  await linkStudioPhotos();
  await syncPerfumeDescriptions();
  // Instagram da loja (@fine_imports_): entra se ainda não foi preenchido; depois vale o que estiver no painel.
  await run("INSERT INTO settings (key, value) VALUES ('instagram', ?) ON CONFLICT (key) DO NOTHING", JSON.stringify("fine_imports_"));
  await loadSettings();
}

// Descrições dos perfumes ("Inspirado em ..." com a história do original) vêm do data/seed.json.
// O seed só entra com o banco vazio, então na primeira inicialização de cada versão as descrições
// do seed substituem as do banco. Depois disso, o que for editado no painel é respeitado.
// Ao reescrever as descrições no seed, aumente a versão.
const PERFUME_DESCRIPTIONS_VERSION = "20261220a";
async function syncPerfumeDescriptions() {
  const seedFile = path.join(__dirname, "..", "data", "seed.json");
  if (!fs.existsSync(seedFile)) return;
  const aplicada = await one("SELECT value FROM settings WHERE key = 'perfume_descriptions_version'");
  if (aplicada && JSON.parse(aplicada.value) === PERFUME_DESCRIPTIONS_VERSION) return;
  const seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  let n = 0;
  await tx(async () => {
    for (const p of seed.products) {
      if (p.category !== "perfume" || !p.description) continue;
      n += (await run("UPDATE products SET description = ? WHERE code = ? AND category = 'perfume' AND description IS DISTINCT FROM ?",
        p.description, p.code, p.description)).changes;
    }
  });
  await setSetting("perfume_descriptions_version", PERFUME_DESCRIPTIONS_VERSION);
  if (n) console.log(`Descrições de ${n} perfume(s) atualizadas.`);
}

// Fotos de estúdio (public/perfumes/CODIGO.jpg, geradas por tools/estudio) entram sozinhas nos
// produtos sem foto e substituem a foto de estúdio antiga. Ao refazer as fotos, aumente a versão:
// o ?v= novo faz o navegador baixar a foto nova em vez da antiga do cache (30 dias).
// Na primeira inicialização de cada versão, a foto nova substitui também a enviada pelo painel
// (troca geral de modelo). Depois disso, foto enviada pelo painel (/uploads/...) é respeitada.
const STUDIO_PHOTOS_VERSION = "20261220f";
async function linkStudioPhotos() {
  const dir = path.join(__dirname, "..", "public", "perfumes");
  if (!fs.existsSync(dir)) return;
  const aplicada = await one("SELECT value FROM settings WHERE key = 'studio_photos_version'");
  const trocaGeral = !aplicada || JSON.parse(aplicada.value) !== STUDIO_PHOTOS_VERSION;
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    const m = /^([A-Z]\d+)\.jpg$/.exec(f);
    if (!m) continue;
    const url = `/perfumes/${f}?v=${STUDIO_PHOTOS_VERSION}`;
    n += trocaGeral
      ? (await run("UPDATE products SET photo = ? WHERE code = ? AND photo IS DISTINCT FROM ?", url, m[1], url)).changes
      : (await run("UPDATE products SET photo = ? WHERE code = ? AND (photo IS NULL OR photo = '' OR (photo LIKE ? AND photo <> ?))", url, m[1], `/perfumes/${f}%`, url)).changes;
  }
  // Fotos dos hidratantes labiais (public/img/gloss-CODIGO.jpg, tools/estudio/gloss.py): só troca
  // a imagem padrão do produto (nunca uma enviada pelo painel), com ?v= para furar o cache.
  const img = path.join(__dirname, "..", "public", "img");
  for (const f of fs.existsSync(img) ? fs.readdirSync(img) : []) {
    const m = /^gloss-(L\d+)\.jpg$/.exec(f);
    if (!m) continue;
    const url = `/img/${f}?v=${STUDIO_PHOTOS_VERSION}`;
    n += (await run("UPDATE products SET image = ? WHERE code = ? AND image LIKE ? AND image <> ?", url, m[1], `/img/${f}%`, url)).changes;
  }
  if (trocaGeral) await setSetting("studio_photos_version", STUDIO_PHOTOS_VERSION);
  if (n) console.log(`Fotos de estúdio ligadas a ${n} produto(s).`);
}

module.exports = { pool, query, one, all, run, tx, DATA_DIR, settings, setSetting, loadSettings, rowToProduct, init };
