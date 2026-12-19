"use strict";
// Cópia de segurança diária de todas as tabelas (produtos, configurações, clientes e pedidos)
// em DATA_DIR/backups, num arquivo .json.gz. Mantém os últimos BACKUP_KEEP dias (padrão 14).
// É uma segunda cópia, no servidor da loja, além dos backups automáticos da própria Supabase.
// As fotos enviadas pelo painel ficam na tabela uploads do banco (Supabase), fora deste backup em JSON.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { all, DATA_DIR } = require("./db");

const DIR = path.join(DATA_DIR, "backups");
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);
const TABLES = ["products", "settings", "customers", "orders", "sales", "promo_coupons"];

async function dump(file) {
  const data = { format: "fineimports-backup-1", created_at: new Date().toISOString(), tables: {} };
  for (const t of TABLES) data.tables[t] = await all(`SELECT * FROM ${t} ORDER BY 1`);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(data)), { mode: 0o600 });
  return file;
}

async function backupNow() {
  const file = await dump(path.join(DIR, `loja-${new Date().toISOString().slice(0, 10)}.json.gz`));
  const old = fs.readdirSync(DIR).filter((f) => /^loja-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) fs.rmSync(path.join(DIR, f), { force: true });
  return file;
}

/** Cópia para download pelo painel (arquivo temporário apagado depois do envio). */
const snapshot = () => dump(path.join(DIR, `download-${Date.now()}.json.gz`));

function schedule() {
  const run = () => backupNow().catch((e) => console.error("backup falhou:", e.message));
  setTimeout(run, 60e3).unref();
  setInterval(run, 24 * 3600e3).unref();
}

module.exports = { backupNow, snapshot, schedule, DIR };
