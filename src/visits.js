"use strict";
// Contador de visitas do próprio site (aba "Visitas" do painel). Sem cookies, sem script de terceiros e sem guardar IP.
// Cada pessoa vira, por dia, um código embaralhado (HMAC do IP + navegador com uma chave do dia). No dia seguinte o
// código é apagado e fica só a contagem: dá para saber quantas pessoas vieram, não quem são.
const crypto = require("crypto");
const { one, all, run } = require("./db");

const TZ = "America/Maceio";
const dayOf = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: TZ }); // AAAA-MM-DD no horário de Maceió

// Robôs, prévias de link (WhatsApp, Instagram, Facebook) e monitores não são visitas.
const BOT = /^node$|bot|crawl|spider|slurp|preview|facebookexternalhit|meta-externalagent|whatsapp\/|telegram|discord|skype|curl|wget|python|java\/|go-http|axios|node-fetch|undici|headless|lighthouse|pingdom|uptime|monitor|render\/|scan/i;

/** De onde a pessoa veio: ?utm_source=, o app (navegador do Instagram/Facebook) ou o site anterior. */
function sourceOf(req) {
  const utm = String(req.query?.utm_source ?? "").toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 30);
  if (utm) return utm;
  const ua = req.get("user-agent") || "";
  if (/Instagram/.test(ua)) return "instagram";
  if (/FBAN|FBAV|FB_IAB/.test(ua)) return "facebook";
  let host = "";
  try { host = new URL(req.get("referer") || "").hostname.replace(/^www\./, ""); } catch { /* sem origem */ }
  if (!host || host === req.hostname) return "direto";
  for (const [name, re] of [["instagram", /instagram\.com$/], ["facebook", /facebook\.com$|fb\.me$/], ["google", /(^|\.)google\./],
    ["whatsapp", /whatsapp\.(com|net)$|wa\.me$/], ["tiktok", /tiktok\.com$/], ["youtube", /youtube\.com$|youtu\.be$/], ["bing", /bing\.com$/]]) {
    if (re.test(host)) return name;
  }
  return host.slice(0, 60);
}
const deviceOf = (ua) => (/iPad|Tablet/i.test(ua) ? "tablet" : /Mobi|Android|iPhone/i.test(ua) ? "celular" : "computador");

/** Registra a abertura de uma página da loja. Nunca atrasa nem derruba a página: erro só vai para o log. */
function record(req, page) {
  const ua = req.get("user-agent") || "";
  if (!ua || BOT.test(ua) || req.method !== "GET") return;
  const day = dayOf();
  const key = crypto.createHmac("sha256", process.env.SESSION_SECRET || "fine").update("visitas:" + day).digest();
  const visitor = crypto.createHmac("sha256", key).update((req.ip || "") + "|" + ua).digest("hex").slice(0, 32);
  run(`INSERT INTO visits (day, visitor, page, source, device) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (day, visitor) DO UPDATE SET views = visits.views + 1, last_at = now()`, day, visitor, page, sourceOf(req), deviceOf(ua))
    .catch((e) => console.error("visitas:", e.message));
}

/** Apaga os códigos dos dias anteriores (só a contagem fica) e as visitas com mais de 400 dias. */
async function cleanup() {
  await run("UPDATE visits SET visitor = NULL WHERE visitor IS NOT NULL AND day < ?::date", dayOf());
  await run("DELETE FROM visits WHERE day < ?::date - 400", dayOf());
}

/** Números da aba "Visitas": hoje, 7 e 30 dias, gráfico por dia e de onde vêm (últimos 30 dias). */
async function stats() {
  await cleanup();
  const today = dayOf();
  const span = (n) => `day > ?::date - ${n}`;
  const t = await one(`SELECT
      COUNT(*) FILTER (WHERE day = ?::date)::int AS today, COALESCE(SUM(views) FILTER (WHERE day = ?::date), 0)::int AS today_views,
      COUNT(*) FILTER (WHERE day = ?::date - 1)::int AS yesterday,
      COUNT(*) FILTER (WHERE ${span(7)})::int AS week, COALESCE(SUM(views) FILTER (WHERE ${span(7)}), 0)::int AS week_views,
      COUNT(*)::int AS month, COALESCE(SUM(views), 0)::int AS month_views
    FROM visits WHERE ${span(30)}`, today, today, today, today, today, today);
  const group = (col) => all(`SELECT ${col} AS name, COUNT(*)::int AS n FROM visits WHERE ${span(30)} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`, today);
  const daily = await all(`SELECT to_char(d, 'YYYY-MM-DD') AS day, COUNT(v.day)::int AS n
    FROM generate_series(?::date - 29, ?::date, interval '1 day') d LEFT JOIN visits v ON v.day = d::date GROUP BY d ORDER BY d`, today, today);
  // Pedidos pagos no mesmo período, para a taxa de conversão (pedidos ÷ visitantes).
  const o = await one(`SELECT COUNT(*)::int AS n FROM orders WHERE status IN ('pago','enviado','entregue') AND channel <> 'teste'
    AND (created_at AT TIME ZONE '${TZ}')::date > ?::date - 30`, today);
  // Horário de cada visita (últimos 7 dias, as mais recentes primeiro), já no horário de Maceió.
  const recent = await all(`SELECT to_char(day, 'YYYY-MM-DD') AS day, to_char(first_at AT TIME ZONE '${TZ}', 'HH24:MI') AS arrived,
      to_char(last_at AT TIME ZONE '${TZ}', 'HH24:MI') AS left_at, views, page, source, device
    FROM visits WHERE first_at IS NOT NULL AND ${span(7)} ORDER BY first_at DESC LIMIT 200`, today);
  return { ...t, orders_month: o.n, daily, recent, sources: await group("source"), pages: await group("page"), devices: await group("device") };
}

const todayCount = async () => (await one("SELECT COUNT(*)::int AS n FROM visits WHERE day = ?::date", dayOf())).n;

module.exports = { record, stats, cleanup, todayCount, sourceOf, BOT };
