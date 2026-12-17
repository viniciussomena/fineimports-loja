"use strict";
// Backup diário do banco de dados em DATA_DIR/backups (mantém os últimos BACKUP_KEEP dias, padrão 14).
// Observação: as fotos enviadas pelo painel ficam em DATA_DIR/uploads; inclua a pasta DATA_DIR inteira
// no backup da hospedagem para guardar também as fotos.
const fs = require("fs");
const path = require("path");
const { db, DATA_DIR } = require("./db");

const DIR = path.join(DATA_DIR, "backups");
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);

async function backupNow() {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `loja-${new Date().toISOString().slice(0, 10)}.db`);
  await db.backup(file);
  const old = fs.readdirSync(DIR).filter((f) => /^loja-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) fs.rmSync(path.join(DIR, f), { force: true });
  return file;
}

/** Cópia do banco para download pelo painel (arquivo temporário apagado depois do envio). */
async function snapshot() {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `download-${Date.now()}.db`);
  await db.backup(file);
  return file;
}

function schedule() {
  const run = () => backupNow().catch((e) => console.error("backup falhou:", e.message));
  setTimeout(run, 60e3).unref();
  setInterval(run, 24 * 3600e3).unref();
}

module.exports = { backupNow, snapshot, schedule, DIR };
