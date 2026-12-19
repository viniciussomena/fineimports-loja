"use strict";
// Aba "Vendas" do painel: a planilha Controle de Vendas dentro do site.
// Sub-abas: Painel (indicadores, meta do mês, a receber), Vendas (registro), Mais vendidos e Parâmetros.
// Usa $, esc, brl, api, toast, openDrawer e holdButton de admin.js; as contas vêm de sales-calc.js.
const pct = (v) => (v === null || v === undefined || !isFinite(v) ? "—" : (v * 100).toFixed(1).replace(".", ",") + "%");
const dmy = (s) => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");
const todayIso = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // horário de Maceió
const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SRC = { planilha: "Planilha", site: "Site", painel: "Painel" };
let SD = null; // dados carregados: { sales, params, goal, pay_methods }
let salesView = "painel", salesQ = "";

async function renderSales(view) {
  if (view) salesView = view;
  const el = $("tab-sales");
  if (!SD || !view) SD = await api("/sales");
  if (SD.site_added) { toast(`${SD.site_added} item(ns) de pedidos pagos do site entraram no controle`); SD.site_added = 0; }
  const S = SalesCalc.summarize(SD.sales, SD.params, todayIso());
  el.innerHTML = `
    <div class="bar">
      <div class="chips" role="tablist">${[["painel", "Painel"], ["vendas", "Vendas"], ["ranking", "Mais vendidos"], ["params", "Parâmetros"]]
        .map(([k, l]) => `<button data-sv="${k}" aria-pressed="${salesView === k}">${l}</button>`).join("")}</div>
      <span style="flex:1"></span>
      <button class="btn primary" id="sNew">+ Nova venda</button>
    </div>
    <div id="sBody"></div>`;
  el.querySelectorAll("[data-sv]").forEach((b) => b.onclick = () => renderSales(b.dataset.sv));
  $("sNew").onclick = () => openSale(null);
  const body = $("sBody");
  ({ painel: salesPanel, vendas: salesTable, ranking: salesRanking, params: salesParams })[salesView](body, S);
}

// ---------- Painel ----------
function bars(items) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.v)));
  return `<div class="sbars">${items.map((i) => `<div class="sbar"><span>${esc(i.k)}</span><div><i style="width:${Math.max(0, (100 * i.v) / max)}%;background:${i.c}"></i></div><b>${i.f ? i.f(i.v) : brl(i.v)}</b></div>`).join("")}</div>`;
}
function salesPanel(body, S) {
  const T = S.totals, M = S.monthTotals, G = SD.goal;
  const mName = MONTH_NAMES[Number(M.month.slice(5, 7)) - 1];
  const prog = (v, goal) => goal ? `<div class="prog"><i style="width:${Math.min(100, (100 * v) / goal)}%"></i></div><span class="muted small">${Math.round((100 * v) / goal)}% da meta</span>` : "";
  const today = todayIso();
  body.innerHTML = `
    ${S.rows.some((x) => x.noParam) ? '<div class="alert">Há vendas com produto sem parâmetro (sem custo cadastrado), então o lucro delas aparece maior do que é. Cadastre o produto em <a href="#" data-sv2="params">Parâmetros</a> com o mesmo nome.</div>' : ""}
    ${SD.params.every((p) => !p.cost) ? '<div class="alert">Os custos de compra ainda estão zerados. Toque em <b>Importar planilha</b> (no fim desta página) para trazer suas vendas e seus custos, ou preencha em <a href="#" data-sv2="params">Parâmetros</a>.</div>' : ""}
    <div class="cards">
      <div class="card"><span class="muted">Faturamento</span><b>${brl(T.revenue)}</b></div>
      <div class="card"><span class="muted">Custo total</span><b>${brl(T.cost)}</b></div>
      <div class="card"><span class="muted">Lucro</span><b class="${T.profit < 0 ? "neg" : "ok"}">${brl(T.profit)}</b></div>
      <div class="card"><span class="muted">Margem de lucro</span><b>${pct(T.margin)}</b></div>
      <div class="card"><span class="muted">Nº de vendas</span><b>${T.count}</b><span class="muted small">${T.units} unidade(s)</span></div>
      <div class="card"><span class="muted">Ticket médio</span><b>${brl(T.ticket)}</b></div>
      <div class="card"><span class="muted">Lucro por unidade</span><b>${brl(T.profitPerUnit)}</b></div>
      <div class="card"><span class="muted">A receber</span><b class="${T.receivable ? "warn" : ""}">${brl(T.receivable)}</b><span class="muted small">${S.receivables.length} venda(s)</span></div>
    </div>
    <div class="panel">
      <h3>Meta de ${mName} <button class="link small" id="sGoal">editar</button></h3>
      ${G.count || G.revenue ? `<div class="grid2">
        <div><p class="muted small" style="margin:8px 0 4px">Vendas: <b>${M.count}</b>${G.count ? ` de ${G.count}` : ""}</p>${prog(M.count, G.count)}</div>
        <div><p class="muted small" style="margin:8px 0 4px">Faturamento: <b>${brl(M.revenue)}</b>${G.revenue ? ` de ${brl(G.revenue)}` : ""}</p>${prog(M.revenue, G.revenue)}</div>
      </div>` : `<p class="muted small">Sem meta definida. No mês: ${M.count} venda(s), ${brl(M.revenue)} de faturamento e ${brl(M.profit)} de lucro. Toque em editar para colocar uma meta.</p>`}
      <p class="muted small" style="margin-top:8px">Conta só as vendas com data neste mês.</p>
    </div>
    ${S.receivables.length ? `<div class="panel"><h3>A receber</h3>
      ${S.receivables.map((x) => { const late = x.due_on && x.due_on < today; return `<div class="line" data-id="${x.id}" style="cursor:pointer"><span>${esc(x.customer || "Sem nome")} · ${esc([x.code, x.product].filter(Boolean).join(" "))}<br><span class="small ${late ? "neg" : "muted"}">${x.due_on ? (late ? "venceu em " : "até ") + dmy(x.due_on) : "sem data combinada"} · recebido ${brl(x.received)} de ${brl(x.revenue)}</span></span><b class="warn">${brl(x.balance)}</b></div>`; }).join("")}
    </div>` : ""}
    <div class="panel"><h3>Faturamento x custo x lucro</h3>
      ${bars([{ k: "Faturamento", v: T.revenue, c: "var(--navy)" }, { k: "Custo", v: T.cost, c: "#9AA3B2" }, { k: "Lucro", v: T.profit, c: "var(--gold)" }])}
    </div>
    <div class="panel"><h3>Desempenho por produto</h3>
      <div class="scroll"><table class="flat"><thead><tr><th>Produto</th><th class="num">Unid.</th><th class="num">Faturamento</th><th class="num">Custo</th><th class="num">Lucro</th><th class="num">Margem</th></tr></thead>
      <tbody>${S.byProduct.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.units}</td><td class="num">${brl(p.revenue)}</td><td class="num">${brl(p.cost)}</td><td class="num">${brl(p.profit)}</td><td class="num">${pct(p.margin)}</td></tr>`).join("")}
      <tr class="tot"><td>TOTAL</td><td class="num">${T.units}</td><td class="num">${brl(T.revenue)}</td><td class="num">${brl(T.cost)}</td><td class="num">${brl(T.profit)}</td><td class="num">${pct(T.margin)}</td></tr></tbody></table></div>
    </div>
    <div class="panel"><h3>Top 3 mais vendidos</h3>
      ${S.ranking.slice(0, 3).map((g) => `<div class="line"><span><b>${g.pos}º</b> ${esc(g.code)} · ${g.units} unid.</span><span>${brl(g.revenue)} · lucro ${brl(g.profit)}</span></div>`).join("") || '<p class="muted small">Nenhuma venda com código de perfume ainda.</p>'}
    </div>
    <div class="panel"><h3>Planilha</h3>
      <p class="muted small">Baixe o controle atualizado em Excel, ou importe a sua planilha "Controle de Vendas" (.xlsx). A importação traz a aba Vendas e a aba Parâmetros e <b>substitui</b> as vendas de uma importação anterior; as lançadas aqui no painel e as do site continuam.</p>
      <div class="actions">
        <a class="btn" href="/api/admin/sales.xlsx">Baixar planilha (.xlsx)</a>
        <label class="btn" for="sFile">Importar planilha</label><input id="sFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>
      </div>
    </div>`;
  body.querySelectorAll("[data-sv2]").forEach((a) => a.onclick = (e) => { e.preventDefault(); renderSales(a.dataset.sv2); });
  body.querySelectorAll(".line[data-id]").forEach((l) => l.onclick = () => openSale(SD.sales.find((s) => s.id === Number(l.dataset.id))));
  $("sGoal").onclick = editGoal;
  $("sFile").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!confirm(`Importar "${f.name}"? As vendas de uma importação anterior serão substituídas pelas desta planilha.`)) { e.target.value = ""; return; }
    try {
      const r = await api("/sales/import", { method: "POST", body: f });
      toast(`${r.imported} venda(s) importada(s)${r.params ? " e parâmetros atualizados" : ""}`);
      SD = null; renderSales("painel");
    } catch (err) { alert(err.message); e.target.value = ""; }
  };
}

function editGoal() {
  const G = SD.goal;
  openDrawer("Meta do mês", `
    <p class="muted small">Vale para todos os meses até você mudar. Deixe em branco o que não quiser acompanhar.</p>
    <label class="f" for="gC">Meta de vendas (quantidade)</label><input id="gC" type="number" inputmode="numeric" min="0" value="${G.count ?? ""}">
    <label class="f" for="gR">Meta de faturamento (R$)</label><input id="gR" type="number" inputmode="decimal" min="0" step="0.01" value="${G.revenue ?? ""}">
    <p class="err" id="gErr"></p>
    <div class="actions"><button class="btn primary" id="gSave">Salvar</button></div>`);
  $("gSave").onclick = async () => {
    try { const r = await api("/sales-config", { method: "PUT", body: { goal: { count: $("gC").value, revenue: $("gR").value } } }); SD.goal = r.goal; $("drawer").close(); toast("Meta salva"); renderSales("painel"); }
    catch (e) { $("gErr").textContent = e.message; }
  };
}

// ---------- Vendas (registro) ----------
function salesTable(body, S) {
  const q = salesQ.trim().toLowerCase();
  const rows = S.rows.map((x, i) => ({ ...x, n: i + 1 })).filter((x) => !q || [x.customer, x.code, x.product, x.pay_method, x.notes].some((v) => String(v || "").toLowerCase().includes(q))).reverse();
  body.innerHTML = `
    <div class="bar"><input id="sQ" type="search" placeholder="Buscar cliente, código, produto ou pagamento" value="${esc(salesQ)}"></div>
    <p class="muted small">As vendas mais recentes aparecem primeiro. Toque numa venda para ver todos os detalhes ou corrigir. Pedidos pagos do site entram aqui sozinhos.</p>
    <div class="slist">${rows.map((x) => `<button class="srow" data-id="${x.id}"><span><b>${esc(x.customer || "Sem nome")}</b>${x.source === "site" ? ' <span class="badge s-enviado">site</span>' : ""}<br><span class="muted small">nº ${x.n}${x.sold_on ? " · " + dmy(x.sold_on).slice(0, 5) : ""} · ${esc([x.code, x.product].filter(Boolean).join(" "))}${x.qty > 1 ? " ×" + x.qty : ""} · ${esc(x.pay_method || "—")}</span>${x.noParam ? '<br><span class="neg small">sem custo cadastrado</span>' : ""}${x.balance > 0 ? `<br><span class="warn small">falta ${brl(x.balance)}${x.due_on ? " até " + dmy(x.due_on).slice(0, 5) : ""}</span>` : ""}</span>
      <span class="num"><b>${brl(x.revenue)}</b><br><span class="small ${x.profit < 0 ? "neg" : "ok"}">lucro ${brl(x.profit)}</span></span></button>`).join("") || '<p class="muted">Nenhuma venda encontrada.</p>'}
      ${!q && rows.length ? `<div class="srow tot"><span><b>TOTAL</b> · ${S.totals.count} venda(s)${S.totals.receivable ? `<br><span class="warn small">falta receber ${brl(S.totals.receivable)}</span>` : ""}</span><span class="num"><b>${brl(S.totals.revenue)}</b><br><span class="small ok">lucro ${brl(S.totals.profit)}</span></span></div>` : ""}</div>
    <div class="scroll stable"><table><thead><tr><th>Nº</th><th>Data</th><th>Cliente</th><th>Produto</th><th class="num">Faturamento</th><th class="num hide-sm">Custo</th><th class="num">Lucro</th><th class="num hide-sm">Margem</th><th>Pagamento</th></tr></thead>
    <tbody>${rows.map((x) => `<tr data-id="${x.id}"><td>${x.n}</td><td>${x.sold_on ? dmy(x.sold_on).slice(0, 5) : "—"}</td><td>${esc(x.customer || "—")}${x.source === "site" ? ' <span class="badge s-enviado">site</span>' : ""}</td>
      <td>${esc(x.code || "")} <span class="muted">${esc(x.product)}${x.qty > 1 ? " ×" + x.qty : ""}</span>${x.noParam ? ' <span class="neg small">sem custo</span>' : ""}</td>
      <td class="num">${brl(x.revenue)}</td><td class="num hide-sm">${brl(x.cost)}</td><td class="num ${x.profit < 0 ? "neg" : ""}">${brl(x.profit)}</td><td class="num hide-sm">${pct(x.margin)}</td>
      <td>${esc(x.pay_method || "—")}${x.balance > 0 ? `<br><span class="warn small">falta ${brl(x.balance)}${x.due_on ? " até " + dmy(x.due_on).slice(0, 5) : ""}</span>` : ""}</td></tr>`).join("") || '<tr><td colspan="9" class="muted">Nenhuma venda encontrada.</td></tr>'}
    ${!q && rows.length ? `<tr class="tot"><td colspan="4">TOTAL</td><td class="num">${brl(S.totals.revenue)}</td><td class="num hide-sm">${brl(S.totals.cost)}</td><td class="num">${brl(S.totals.profit)}</td><td class="num hide-sm">${pct(S.totals.margin)}</td><td>${S.totals.receivable ? `<span class="warn small">falta ${brl(S.totals.receivable)}</span>` : ""}</td></tr>` : ""}</tbody></table></div>`;
  $("sQ").oninput = (e) => { salesQ = e.target.value; const pos = e.target.selectionStart; salesTable(body, S); const i = $("sQ"); i.focus(); i.setSelectionRange(pos, pos); };
  body.querySelectorAll("tbody tr[data-id], .srow[data-id]").forEach((tr) => tr.onclick = () => openSale(SD.sales.find((s) => s.id === Number(tr.dataset.id))));
}

function openSale(s) {
  const v = (k) => esc(s?.[k] ?? "");
  const products = SD.params.map((p) => p.name);
  if (s?.product && !products.some((p) => p.toLowerCase() === s.product.toLowerCase())) products.push(s.product);
  const pays = [...SD.pay_methods];
  if (s?.pay_method && !pays.includes(s.pay_method)) pays.push(s.pay_method);
  const codes = [...new Set(SD.sales.map((x) => x.code).filter(Boolean))].sort();
  openDrawer(s ? `Venda de ${esc(s.customer || "cliente")}` : "Nova venda", `
    ${s?.source === "site" ? '<div class="alert">Venda do site, copiada do pedido pago. Corrigir aqui muda só o controle de vendas, não o pedido. Se o pedido for cancelado ou reembolsado, ela sai daqui sozinha. Era um teste? Pode apagar: ela não volta.</div>' : ""}
    <div class="grid2">
      <div><label class="f" for="vD">Data</label><input id="vD" class="w" type="date" value="${s ? v("sold_on") : todayIso()}"></div>
      <div><label class="f" for="vC">Cliente</label><input id="vC" class="w" value="${v("customer")}" maxlength="80"></div>
    </div>
    <div class="grid3">
      <div><label class="f" for="vK">Código</label><input id="vK" class="w" value="${v("code")}" maxlength="40" list="vKl" placeholder="ex.: M88" autocapitalize="characters"><datalist id="vKl">${codes.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div>
      <div><label class="f" for="vP">Produto</label><select id="vP" class="w">${products.map((p) => `<option${(s?.product || "").toLowerCase() === p.toLowerCase() ? " selected" : ""}>${esc(p)}</option>`).join("")}</select></div>
      <div><label class="f" for="vQ">Qtd</label><input id="vQ" class="w" type="number" inputmode="numeric" min="1" value="${s ? v("qty") : 1}"></div>
    </div>
    <div class="grid3">
      <div><label class="f" for="vU">Preço praticado (R$)</label><input id="vU" class="w" type="number" inputmode="decimal" min="0" step="0.01" value="${v("unit_price")}"></div>
      <div><label class="f" for="vE">Entrega real (R$)</label><input id="vE" class="w" type="number" inputmode="decimal" min="0" step="0.01" value="${v("delivery")}"></div>
      <div><label class="f" for="vO">Outros custos (R$)</label><input id="vO" class="w" type="number" inputmode="decimal" min="0" step="0.01" value="${s?.other_cost ? v("other_cost") : ""}" placeholder="taxa, brinde"></div>
    </div>
    <p class="muted small">Em branco, o preço e a entrega seguem a tabela de Parâmetros. Entregou em mãos? Ponha 0 na entrega.</p>
    <div class="grid3">
      <div><label class="f" for="vM">Pagamento</label><select id="vM" class="w"><option value="">—</option>${pays.map((p) => `<option${s?.pay_method === p ? " selected" : ""}>${esc(p)}</option>`).join("")}</select></div>
      <div><label class="f" for="vR">Já recebido (R$)</label><input id="vR" class="w" type="number" inputmode="decimal" min="0" step="0.01" value="${v("received")}"></div>
      <div><label class="f" for="vW">Receber até</label><input id="vW" class="w" type="date" value="${v("due_on")}"></div>
    </div>
    <p class="muted small">Pagou só uma parte? Ponha em "Já recebido" quanto já entrou e a data combinada para o resto. Em branco, conta como tudo pago (ou nada, se o pagamento for "A receber").</p>
    <label class="f" for="vN">Observação</label><input id="vN" class="w" value="${v("notes")}" maxlength="300">
    <div class="panel" id="vSum" style="margin-top:16px"></div>
    <p class="err" id="vErr"></p>
    <div class="actions">
      <button class="btn primary" id="vSave">Salvar</button>
      ${s ? '<button class="btn danger hold" id="vDel" type="button">Segure para apagar</button>' : ""}
    </div>`);
  const read = () => ({ sold_on: $("vD").value, customer: $("vC").value, code: $("vK").value, product: $("vP").value, qty: $("vQ").value, unit_price: $("vU").value,
    delivery: $("vE").value, other_cost: $("vO").value, pay_method: $("vM").value, received: $("vR").value, due_on: $("vW").value, notes: $("vN").value });
  const preview = () => {
    const b = read(), p = SalesCalc.paramOf(SD.params, b.product);
    $("vU").placeholder = p ? "tabela " + Number(p.price).toFixed(2).replace(".", ",") : "";
    $("vE").placeholder = p ? "padrão " + (Number(p.delivery) * (Number(b.qty) || 1)).toFixed(2).replace(".", ",") : "";
    $("vR").placeholder = "automático";
    const x = SalesCalc.row(b, SD.params);
    $("vSum").innerHTML = `<div class="line"><span>Faturamento</span><b>${brl(x.revenue)}</b></div><div class="line"><span>Custo (produto ${brl(x.productCost)} + entrega ${brl(x.delivery)}${x.other ? " + outros " + brl(x.other) : ""})</span><span>${brl(x.cost)}</span></div>
      <div class="line"><span>Lucro</span><b class="${x.profit < 0 ? "neg" : "ok"}">${brl(x.profit)} · ${pct(x.margin)}</b></div>
      ${x.balance > 0 ? `<div class="line"><span>Falta receber</span><b class="warn">${brl(x.balance)}</b></div>` : ""}
      ${x.noParam ? '<p class="neg small">Produto sem parâmetro: custo zero.</p>' : ""}`;
  };
  $("drawerBody").querySelectorAll("input,select").forEach((i) => { i.oninput = preview; i.onchange = preview; });
  preview();
  $("vSave").onclick = async () => {
    const btn = $("vSave"); btn.disabled = true;
    try {
      await api(s ? `/sales/${s.id}` : "/sales", { method: s ? "PUT" : "POST", body: read() });
      toast(s ? "Venda atualizada" : "Venda lançada"); $("drawer").close(); SD = null; renderSales(salesView === "params" ? "vendas" : salesView);
    } catch (e) { $("vErr").textContent = e.message; btn.disabled = false; }
  };
  const del = $("vDel");
  if (del) holdButton(del, 1200, async () => {
    try { await api(`/sales/${s.id}`, { method: "DELETE" }); toast("Venda apagada"); $("drawer").close(); SD = null; renderSales(salesView); }
    catch (e) { $("vErr").textContent = e.message; }
  });
}

// ---------- Mais vendidos ----------
function salesRanking(body, S) {
  const top = S.ranking.slice(0, 10);
  body.innerHTML = `
    <div class="panel"><h3>Mercadorias mais vendidas</h3><p class="muted small">Ranking por unidades vendidas (no empate, quem vendeu primeiro). Conta as vendas com o código do perfume preenchido (ex.: F72, M01).</p>
    <div class="scroll"><table class="flat"><thead><tr><th>Posição</th><th>Perfume</th><th class="num">Unid.</th><th class="num">Faturamento</th><th class="num hide-sm">Custo</th><th class="num">Lucro</th><th class="num">% do fat.</th></tr></thead>
    <tbody>${S.ranking.map((g) => `<tr><td>${g.pos}º</td><td><b>${esc(g.code)}</b></td><td class="num">${g.units}</td><td class="num">${brl(g.revenue)}</td><td class="num hide-sm">${brl(g.cost)}</td><td class="num">${brl(g.profit)}</td><td class="num">${pct(g.share)}</td></tr>`).join("") || '<tr><td colspan="7" class="muted">Nenhuma venda com código ainda.</td></tr>'}</tbody></table></div></div>
    ${top.length ? `<div class="panel"><h3>Unidades por perfume</h3>${bars(top.map((g) => ({ k: g.code, v: g.units, c: "var(--navy)", f: (n) => n + " un." })))}</div>
    <div class="panel"><h3>Lucro por perfume</h3>${bars(top.map((g) => ({ k: g.code, v: g.profit, c: "var(--gold)" })))}</div>` : ""}`;
}

// ---------- Parâmetros ----------
function salesParams(body) {
  const list = SD.params.map((p) => ({ ...p }));
  const draw = () => {
    body.innerHTML = `
      <div class="panel"><h3>Parâmetros de produtos: preços e custos</h3>
      <p class="muted small">Altere preços e custos aqui e todo o controle recalcula. O nome do produto precisa ser igual ao usado nas vendas (ex.: "100 ml"). Taxas de cartão e brindes vão em "Outros custos" de cada venda.</p>
      <div class="scroll"><table class="flat params"><thead><tr><th>Produto</th><th>Preço de venda</th><th>Custo de compra</th><th>Custo de entrega</th><th class="num">Custo total</th><th class="num">Margem na tabela</th><th>Margem mínima</th><th></th></tr></thead>
      <tbody>${list.map((p, i) => { const tot = (Number(p.cost) || 0) + (Number(p.delivery) || 0); const m = Number(p.price) ? (Number(p.price) - tot) / Number(p.price) : 0; return `<tr>
        <td><input data-i="${i}" data-k="name" value="${esc(p.name)}" maxlength="60"></td>
        <td><input data-i="${i}" data-k="price" type="number" inputmode="decimal" step="0.01" min="0" value="${p.price}"></td>
        <td><input data-i="${i}" data-k="cost" type="number" inputmode="decimal" step="0.01" min="0" value="${p.cost}"></td>
        <td><input data-i="${i}" data-k="delivery" type="number" inputmode="decimal" step="0.01" min="0" value="${p.delivery}"></td>
        <td class="num">${brl(tot)}</td><td class="num ${m < p.min_margin ? "neg" : "ok"}">${pct(m)}</td>
        <td><input data-i="${i}" data-k="min_margin" type="number" inputmode="numeric" step="1" min="0" max="100" value="${Math.round(p.min_margin * 100)}" aria-label="Margem mínima em %"> %</td>
        <td><button class="link" data-rm="${i}" aria-label="Remover ${esc(p.name)}">remover</button></td></tr>`; }).join("")}</tbody></table></div>
      <p class="err" id="ppErr"></p>
      <div class="actions"><button class="btn" id="ppAdd">+ Produto</button><button class="btn primary" id="ppSave">Salvar parâmetros</button></div></div>`;
    body.querySelectorAll("input[data-k]").forEach((inp) => inp.onchange = () => {
      const p = list[inp.dataset.i], k = inp.dataset.k;
      p[k] = k === "name" ? inp.value : k === "min_margin" ? Number(inp.value) / 100 : Number(inp.value);
      draw();
    });
    body.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { list.splice(Number(b.dataset.rm), 1); draw(); });
    $("ppAdd").onclick = () => { list.push({ name: "", price: 0, cost: 0, delivery: 5, min_margin: 0.5 }); draw(); };
    $("ppSave").onclick = async () => {
      try { const r = await api("/sales-config", { method: "PUT", body: { params: list } }); SD.params = r.params; toast("Parâmetros salvos"); renderSales("params"); }
      catch (e) { $("ppErr").textContent = e.message; }
    };
  };
  draw();
}
