"use strict";
// Fim do frasco: avisa a loja por e-mail quando um cliente deve estar terminando o perfume que comprou,
// para oferecer outro na hora certa (pelo WhatsApp, com mensagem pronta no próprio e-mail).
//
// Quanto dura cada tamanho (uso diário, 3 a 4 borrifadas de ~0,1 ml):
//   100 ml ≈ 1.000 borrifadas → cerca de 8 meses (240 dias)
//    50 ml ≈   500 borrifadas → cerca de 4 meses (120 dias)
//    15 ml ≈   150 borrifadas → cerca de 1,5 mês (45 dias)
// O aviso sai 1/8 do prazo antes do fim (30 dias antes no 100 ml, 15 no 50 ml, 6 no 15 ml).
// Dá para trocar os prazos pela configuração "refill_days" (ex.: {"100 ml": 210}).
//
// Base: o controle de vendas (aba Vendas), que junta as vendas do site e as lançadas à mão
// (WhatsApp, em mãos, planilha). Vale a compra mais recente de cada cliente em cada tamanho:
// quem já recomprou o mesmo tamanho não é avisado pela compra antiga. Cada venda gera um aviso só.
const { all, run, settings } = require("./db");
const notify = require("./notify");
const sales = require("./sales");

const DEFAULT_DAYS = { "100 ml": 240, "50 ml": 120, "15 ml": 45 };
// Venda cujo prazo acabou há mais que isso não entra (ex.: vendas antigas importadas da planilha).
const MAX_LATE_DAYS = 45;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

function durations() {
  const out = { ...DEFAULT_DAYS };
  const custom = settings().refill_days;
  if (custom && typeof custom === "object") {
    for (const [k, v] of Object.entries(custom)) { const n = Math.round(Number(v)); if (n >= 7 && n <= 1000) out[norm(k)] = n; }
  }
  return out;
}
const leadDays = (days) => Math.max(3, Math.round(days / 8));

/** Clientes no fim do frasco que ainda não geraram aviso. `today` (aaaa-mm-dd) só nos testes. */
async function due(today) {
  const dur = durations();
  const sizes = Object.keys(dur);
  // Compra mais recente de cada cliente em cada tamanho (nome do cliente sem diferença de maiúsculas/espaços).
  const rows = await all(`SELECT DISTINCT ON (lower(regexp_replace(trim(s.customer), '\\s+', ' ', 'g')), lower(trim(s.product)))
      s.id, s.sold_on::text AS sold_on, s.customer, s.code, lower(trim(s.product)) AS size, s.order_ref,
      p.name AS perfume, o.phone AS order_phone, o.customer_id AS order_customer
    FROM sales s
    LEFT JOIN products p ON p.code = s.code
    LEFT JOIN orders o ON s.order_ref IS NOT NULL AND o.public_id = split_part(s.order_ref, '#', 1)
    WHERE NOT s.hidden AND s.sold_on IS NOT NULL AND coalesce(trim(s.customer), '') <> ''
      AND lower(trim(s.product)) IN (${sizes.map(() => "?").join(",")})
    ORDER BY lower(regexp_replace(trim(s.customer), '\\s+', ' ', 'g')), lower(trim(s.product)), s.sold_on DESC, s.id DESC`, ...sizes);
  if (!rows.length) return [];
  const sent = new Set((await all("SELECT sale_id FROM refill_alerts")).map((r) => Number(r.sale_id)));
  const now = new Date((today || localToday()) + "T12:00:00Z");
  const out = [];
  for (const r of rows) {
    if (sent.has(Number(r.id))) continue;
    const days = dur[r.size];
    const end = new Date(r.sold_on + "T12:00:00Z"); end.setUTCDate(end.getUTCDate() + days);
    const left = Math.round((end - now) / 864e5);
    if (left > leadDays(days) || left < -MAX_LATE_DAYS) continue;
    out.push({ ...r, days, end: end.toISOString().slice(0, 10), left });
  }
  if (!out.length) return out;
  // Contato do cliente: o do pedido (vendas do site) ou o cadastro com o mesmo nome (vendas à mão, se só houver um).
  const custs = await all("SELECT id, name, phone, email, consent, unsubscribed_at FROM customers");
  const byId = new Map(custs.map((c) => [Number(c.id), c]));
  const byName = new Map();
  for (const c of custs) { const k = norm(c.name); byName.set(k, byName.has(k) ? null : c); }
  const list = [];
  for (const r of out) {
    const c = (r.order_customer && byId.get(Number(r.order_customer))) || byName.get(norm(r.customer)) || null;
    if (c?.unsubscribed_at) { await markSent([r.id]); continue; } // pediu para não receber mais mensagens
    list.push({ ...r, phone: r.order_phone || c?.phone || null, email: c?.email || null, offers: c ? !!c.consent : null });
  }
  return list.sort((a, b) => a.left - b.left);
}

function localToday() {
  // Data de hoje no horário de Maceió (a loja), para o aviso não virar o dia às 21h.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Maceio" }).format(new Date());
}
const br = (iso) => iso.split("-").reverse().join("/");

function message(r) {
  const first = String(r.customer).trim().split(/\s+/)[0];
  const what = r.perfume ? `o seu ${r.perfume}` : "o seu perfume";
  return `Oi, ${first}! Aqui é da FINE Imports. ${what[0].toUpperCase() + what.slice(1)} de ${r.size} já deve estar no finalzinho, né? `
    + "Se quiser repetir ou experimentar outro, separo para você. Se não quiser receber mensagens, é só responder SAIR.";
}

function waHref(phone, text) {
  const d = String(phone || "").replace(/\D/g, "");
  if (d.length < 10) return null;
  return `https://wa.me/${d.length >= 12 ? d : "55" + d}?text=${encodeURIComponent(text)}`;
}

function emailHtml(list, baseUrl) {
  const items = list.map((r) => {
    const when = r.left > 0 ? `deve acabar em ~${r.left} dia(s) (${br(r.end)})` : r.left === 0 ? "deve acabar hoje" : `deveria ter acabado há ${-r.left} dia(s)`;
    const href = waHref(r.phone, message(r));
    const contact = href ? `<a href="${esc(href)}" style="display:inline-block;background:#0B1A33;color:#F4EBD9;text-decoration:none;padding:8px 14px;font:600 12px Arial,sans-serif">Chamar no WhatsApp</a> <span style="color:#5B6472">${esc(r.phone)}</span>`
      : `<span style="color:#9A5B00">Sem WhatsApp no cadastro: procure "${esc(r.customer)}" nas suas conversas.</span>`;
    const consent = r.offers === false ? `<br><span style="color:#9A5B00;font-size:12px">Não marcou que aceita ofertas: fale com cuidado.</span>` : "";
    return `<tr><td style="padding:12px 0;border-bottom:1px solid #ECE6DA">
      <b>${esc(r.customer)}</b> · ${esc(r.perfume ? `${r.code} ${r.perfume}` : r.code || "perfume")} ${esc(r.size)}<br>
      <span style="color:#5B6472">Comprou em ${br(r.sold_on)} · ${when}</span><br>
      <div style="margin-top:6px">${contact}</div>${consent}</td></tr>`;
  }).join("");
  return `<div style="font:14px/1.6 Arial,sans-serif;max-width:560px;color:#1B2433">
    <p style="font-size:16px"><b>${list.length === 1 ? "1 cliente está" : `${list.length} clientes estão`} no fim do frasco</b>. Boa hora para oferecer outro perfume.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${items}</table>
    <p style="color:#5B6472;font-size:12px">Prazo usado: 100 ml ≈ 8 meses, 50 ml ≈ 4 meses, 15 ml ≈ 1,5 mês de uso diário. Cada compra gera um aviso só.
    O botão do WhatsApp já abre com a mensagem pronta (dá para editar antes de enviar).</p>
    ${baseUrl ? `<p><a href="${esc(baseUrl)}/admin/#sales">Abrir o controle de vendas</a></p>` : ""}</div>`;
}

async function markSent(ids) {
  for (const id of ids) await run("INSERT INTO refill_alerts (sale_id) VALUES (?) ON CONFLICT (sale_id) DO NOTHING", id);
}

/** Confere e manda um e-mail com todos os clientes no fim do frasco. Nunca lança erro. */
async function check({ today } = {}) {
  try {
    if (!notify.enabled() || !process.env.NOTIFY_EMAIL) return 0;
    await sales.syncSite().catch((e) => console.error("fim do frasco (vendas do site):", e.message));
    const list = await due(today);
    if (!list.length) return 0;
    const ok = await notify.sendEmail({
      to: process.env.NOTIFY_EMAIL,
      subject: list.length === 1 ? `Fim do frasco: ${String(list[0].customer).trim()} pode querer outro perfume` : `Fim do frasco: ${list.length} clientes para oferecer outro perfume`,
      html: emailHtml(list, (process.env.PUBLIC_URL || "").replace(/\/$/, "")),
    });
    if (ok) await markSent(list.map((r) => r.id)); // e-mail falhou: tenta de novo na próxima conferência
    return ok ? list.length : 0;
  } catch (e) { console.error("fim do frasco:", e.message); return 0; }
}

/** Confere ao ligar o servidor (o plano grátis dorme e acorda) e depois a cada 6 horas. */
function schedule() {
  setTimeout(() => check(), 90e3).unref();
  setInterval(() => check(), 6 * 3600e3).unref();
}

module.exports = { check, due, schedule, durations, message, DEFAULT_DAYS };
