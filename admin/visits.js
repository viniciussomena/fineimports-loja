"use strict";
// Aba "Visitas": quantas pessoas abriram a loja, por dia e de onde vieram (contador próprio, sem cookies).
const SOURCE_LABEL = { direto: "Link direto, WhatsApp ou digitado", instagram: "Instagram", facebook: "Facebook", google: "Google", whatsapp: "WhatsApp", tiktok: "TikTok", youtube: "YouTube", bing: "Bing" };
const PAGE_LABEL = { "/": "Página inicial", "/quiz": "Quiz (link dos stories/bio)" };
const DEVICE_LABEL = { celular: "Celular", computador: "Computador", tablet: "Tablet" };
const vPct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

function visitList(title, rows, labels, total) {
  return `<div class="panel"><h3>${title}</h3><p class="muted small">últimos 30 dias, em pessoas</p>
    ${rows.map((r) => `<div class="vrow"><span>${esc(labels[r.name] || r.name)}</span><span class="vbar"><i style="width:${vPct(r.n, total)}%"></i></span><b>${r.n}</b><span class="muted small">${vPct(r.n, total)}%</span></div>`).join("") || '<p class="muted small">Ainda sem visitas.</p>'}</div>`;
}

let visitDay = null;
// Dias com visitas na lista (hoje sempre aparece), com nome amigável.
function visitDays(recent, today) {
  const days = [...new Set([today, ...recent.map((r) => r.day)])].sort().reverse();
  const yest = new Date(Date.parse(today + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  return days.map((d) => [d, d === today ? "Hoje" : d === yest ? "Ontem" : d.slice(8, 10) + "/" + d.slice(5, 7)]);
}
function visitTimes(recent) {
  const rows = recent.filter((r) => r.day === visitDay);
  $("vTimes").innerHTML = rows.length ? `<table><thead><tr><th>Chegou</th><th>Páginas</th><th>De onde</th><th class="hide-sm">Entrou por</th><th class="hide-sm">Aparelho</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><b>${esc(r.arrived)}</b></td><td>${r.views}${r.views > 1 && r.left_at !== r.arrived ? ` <span class="muted small">até ${esc(r.left_at)}</span>` : ""}</td><td>${esc(SOURCE_LABEL[r.source] || r.source)}</td><td class="hide-sm">${esc(PAGE_LABEL[r.page] || r.page)}</td><td class="hide-sm">${esc(DEVICE_LABEL[r.device] || r.device)}</td></tr>`).join("")}</tbody></table>
    <p class="muted small">${rows.length} visitante(s) neste dia.</p>`
    : '<p class="muted small">Nenhuma visita com horário neste dia.</p>';
}

async function renderVisits() {
  const v = await api("/visits");
  const today = v.daily.at(-1).day;
  if (!visitDay || !visitDays(v.recent, today).some(([d]) => d === visitDay)) visitDay = today;
  const max = Math.max(1, ...v.daily.map((d) => d.n));
  const fmtDay = (s) => s.slice(8, 10) + "/" + s.slice(5, 7);
  $("tab-visits").innerHTML = `
    <div class="cards">
      <div class="card"><span class="muted">Visitantes hoje</span><b>${v.today}</b><span class="muted small">${v.today_views} página(s) aberta(s) · ontem ${v.yesterday}</span></div>
      <div class="card"><span class="muted">Últimos 7 dias</span><b>${v.week}</b><span class="muted small">${v.week_views} página(s) aberta(s)</span></div>
      <div class="card"><span class="muted">Últimos 30 dias</span><b>${v.month}</b><span class="muted small">${v.month_views} página(s) aberta(s)</span></div>
      <div class="card"><span class="muted">Conversão (30 dias)</span><b>${v.month ? ((100 * v.orders_month) / v.month).toFixed(1).replace(".", ",") + "%" : "—"}</b><span class="muted small">${v.orders_month} pedido(s) pago(s) ÷ visitantes</span></div>
    </div>
    <div class="panel"><h3>Visitantes por dia</h3><p class="muted small">últimos 30 dias</p>
      <div class="vchart">${v.daily.map((d) => `<div title="${fmtDay(d.day)}: ${d.n} visitante(s)"><i style="height:${Math.round((100 * d.n) / max)}%"></i><span>${d.n || ""}</span></div>`).join("")}</div>
      <div class="vaxis"><span>${fmtDay(v.daily[0].day)}</span><span>hoje</span></div>
    </div>
    <div class="panel"><h3>Horário de cada visita</h3><p class="muted small">uma linha por pessoa, no horário de Maceió · últimos 7 dias</p>
      <div class="bar" style="margin:10px 0"><select id="vDay" aria-label="Dia">${visitDays(v.recent, today).map(([d, l]) => `<option value="${d}"${d === visitDay ? " selected" : ""}>${l}</option>`).join("")}</select></div>
      <div id="vTimes"></div>
    </div>
    <div class="vgrid">
      ${visitList("De onde vieram", v.sources, SOURCE_LABEL, v.month)}
      ${visitList("Página de entrada", v.pages, PAGE_LABEL, v.month)}
      ${visitList("Aparelho", v.devices, DEVICE_LABEL, v.month)}
    </div>
    <p class="muted small">Cada pessoa conta uma vez por dia, mesmo abrindo várias páginas. Robôs, prévias de link e você (com o painel aberto neste navegador) não entram na conta. Não usamos cookies nem guardamos IP. Para saber de onde vem um link seu, acrescente <code>?utm_source=nome</code> no fim (ex.: <code>/quiz?utm_source=stories</code>).</p>`;
  visitTimes(v.recent);
  $("vDay").onchange = (e) => { visitDay = e.target.value; visitTimes(v.recent); };
}
