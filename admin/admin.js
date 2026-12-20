"use strict";
// Painel da FINE Imports: pedidos, controle de vendas (admin/sales.js), clientes, produtos e configurações.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Foto quebrada some da tela (sem onerror/onload no HTML: o painel roda com CSP que bloqueia scripts embutidos).
document.addEventListener("error", (e) => { const t = e.target; if (t instanceof HTMLImageElement && (t.classList.contains("thumb") || t.id === "pImg")) t.style.visibility = "hidden"; }, true);
document.addEventListener("load", (e) => { const t = e.target; if (t instanceof HTMLImageElement && t.id === "pImg") t.style.visibility = "visible"; }, true);
const brl = (v) => "R$ " + Number(v || 0).toFixed(2).replace(".", ",");
const when = (s) => new Date(s.replace(" ", "T") + "Z").toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

const CHANNEL = { online: "Site", whatsapp: "WhatsApp", teste: "Teste" };
async function api(path, opts = {}) {
  const r = await fetch("/api/admin" + path, {
    ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { "Content-Type": "application/json" } : opts.headers,
    body: opts.body && !(opts.body instanceof Blob) ? JSON.stringify(opts.body) : opts.body,
  });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "/login") { showLogin(); throw new Error("Faça login"); }
  if (!r.ok) throw new Error(d.error || "Erro");
  return d;
}
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600); }
function openDrawer(title, html) {
  $("drawerBody").innerHTML = `<div class="head"><b>${title}</b><button class="x" data-close aria-label="Fechar">×</button></div><div class="body">${html}</div>`;
  $("drawerBody").querySelector("[data-close]").onclick = () => $("drawer").close();
  if (!$("drawer").open) $("drawer").showModal();
  $("drawer").scrollTop = 0;
}
$("drawer").addEventListener("click", (e) => { if (e.target === $("drawer")) $("drawer").close(); });

// ---------- Login ----------
function showLogin() { $("app").hidden = true; $("login").hidden = false; $("pw").focus(); }
$("loginForm").onsubmit = async (e) => {
  e.preventDefault(); $("loginErr").textContent = "";
  try { await api("/login", { method: "POST", body: { password: $("pw").value } }); $("pw").value = ""; start(); }
  catch (err) { $("loginErr").textContent = err.message; }
};
$("logout").onclick = async () => { await api("/logout", { method: "POST" }); showLogin(); };

// ---------- Abas ----------
const TABS = { orders: renderOrders, sales: () => renderSales(), coupons: () => renderCoupons(), customers: renderCustomers, visits: () => renderVisits(), products: renderProducts, settings: renderSettings };
document.querySelectorAll("[data-tab]").forEach((b) => b.onclick = () => go(b.dataset.tab));
function go(tab) {
  document.querySelectorAll("[data-tab]").forEach((b) => b.dataset.tab === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  for (const t of Object.keys(TABS)) $("tab-" + t).hidden = t !== tab;
  location.hash = tab;
  TABS[tab]();
}

// ---------- Pedidos ----------
const STATUS = {
  whatsapp: "Pedido via WhatsApp (a confirmar)", aguardando_pagamento: "Aguardando pagamento", pago: "Pago · separar e enviar",
  verificar_valor: "Pago com valor divergente", enviado: "Enviado", entregue: "Entregue", cancelado: "Cancelado", reembolsado: "Reembolsado",
};
const badge = (s) => `<span class="badge s-${esc(s)}">${esc(STATUS[s] || s)}</span>`;
let orderFilter = { status: "", q: "" };

async function renderOrders() {
  const el = $("tab-orders");
  const [sum, orders] = await Promise.all([api("/summary"), api(`/orders?status=${encodeURIComponent(orderFilter.status)}&q=${encodeURIComponent(orderFilter.q)}`)]);
  el.innerHTML = `
    ${sum.abandoned ? `<div class="alert"><b>${sum.abandoned} sacola(s) esquecida(s):</b> clientes com conta deixaram produtos na sacola e não finalizaram. <a href="#" data-abandoned>Ver e chamar no WhatsApp</a></div>` : ""}
    ${sum.winback ? `<div class="alert"><b>${sum.winback} cliente(s) para chamar de volta:</b> já compraram, aceitaram ofertas e estão há mais de 45 dias sem comprar. <a href="#" data-winback>Ver e chamar no WhatsApp</a></div>` : ""}
    ${sum.pix_waiting ? `<div class="alert"><b>${sum.pix_waiting} pedido(s) aguardando Pix.</b> Quando o dinheiro cair no app do banco, abra o pedido e toque em <b>Confirmar Pix recebido</b>. <a href="#" data-pixwait>Ver pedidos</a></div>` : ""}
    ${!sum.online_payment && !sum.pix_enabled ? '<div class="alert"><b>Pagamento pelo site desligado.</b> Cadastre a chave Pix da loja em <a href="#settings" data-go="settings">Configurações</a> e/ou configure MERCADO_PAGO_ACCESS_TOKEN no servidor (cartão). Até lá, os pedidos chegam pelo WhatsApp.</div>' : ""}
    ${!sum.online_payment && sum.pix_enabled ? '<div class="alert">Mercado Pago desligado (falta MERCADO_PAGO_ACCESS_TOKEN no servidor): sem cartão, e o Pix usa a chave da loja, com confirmação manual no painel. Com o token, o Pix passa a confirmar sozinho.</div>' : ""}

    ${sum.legal_missing ? '<div class="alert"><b>Faltam os dados da loja</b> (nome, CPF/CNPJ, endereço e e-mail) exigidos por lei para venda online. Preencha em <a href="#settings" data-go="settings">Configurações</a>.</div>' : ""}
    ${sum.online_payment && !sum.webhook_secured ? '<div class="alert"><b>Webhook do Mercado Pago sem assinatura.</b> Defina MERCADO_PAGO_WEBHOOK_SECRET. Enquanto isso, os pagamentos são confirmados pela conciliação automática (a cada 10 minutos).</div>' : ""}
    ${!sum.email_notifications ? '<div class="alert">Aviso por e-mail de pedido pago desligado (defina RESEND_API_KEY, EMAIL_FROM e NOTIFY_EMAIL). Confira os pedidos aqui no painel.</div>' : ""}
    ${!sum.shipping_quotes ? '<div class="alert">Frete automático dos Correios desligado (sem MELHOR_ENVIO_TOKEN): no site aparecem a retirada e a entrega em Maceió (se ligadas em Configurações); entregas para outras cidades são combinadas pelo WhatsApp.</div>' : ""}
    <div class="cards">
      <div class="card"><span class="muted">Vendas hoje</span><b>${brl(sum.today.total)}</b><span class="muted small">${sum.today.n} pedido(s)</span></div>
      <div class="card"><span class="muted">Vendas no mês</span><b>${brl(sum.month.total)}</b><span class="muted small">${sum.month.n} pedido(s) pagos</span></div>
      <div class="card"><span class="muted">Para enviar</span><b>${sum.to_ship}</b><span class="muted small">pagos aguardando envio</span></div>
      <div class="card"><span class="muted">Pedidos pelo WhatsApp</span><b>${sum.whatsapp_open}</b><span class="muted small">últimos 7 dias</span></div>
      <div class="card"><span class="muted">Visitantes hoje</span><b>${sum.visits_today}</b><span class="muted small"><a href="#visits" data-go="visits">ver visitas</a></span></div>
    </div>
    <div class="bar">
      <select id="fStatus" aria-label="Filtrar por status"><option value="">Todos os status</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${orderFilter.status === k ? " selected" : ""}>${v}</option>`).join("")}</select>
      <input id="fQ" type="search" placeholder="Buscar nº, nome, e-mail ou telefone" value="${esc(orderFilter.q)}">
      <button class="btn" id="fRefresh">Atualizar</button>
    </div>
    <div class="scroll"><table><thead><tr><th>Nº</th><th>Data</th><th class="hide-sm">Cliente</th><th class="hide-sm">Canal</th><th>Total</th><th>Status</th></tr></thead>
    <tbody>${orders.map((o) => `<tr data-id="${o.id}"><td><b>${esc(o.public_id)}</b></td><td>${when(o.created_at)}</td><td class="hide-sm">${esc(o.customer_name || "—")}</td><td class="hide-sm">${CHANNEL[o.channel] || "WhatsApp"}</td><td class="num">${brl(o.total)}</td><td>${badge(o.status)}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">Nenhum pedido ainda.</td></tr>'}</tbody></table></div>`;
  $("fStatus").onchange = (e) => { orderFilter.status = e.target.value; renderOrders(); };
  $("fQ").onchange = (e) => { orderFilter.q = e.target.value; renderOrders(); };
  $("fRefresh").onclick = renderOrders;
  el.querySelectorAll("[data-go]").forEach((a) => a.onclick = (e) => { e.preventDefault(); go(a.dataset.go); });
  const ab = el.querySelector("[data-abandoned]");
  if (ab) ab.onclick = (e) => { e.preventDefault(); openAbandoned(); };
  const wb = el.querySelector("[data-winback]");
  if (wb) wb.onclick = (e) => { e.preventDefault(); openWinback(); };
  const pw = el.querySelector("[data-pixwait]");
  if (pw) pw.onclick = (e) => { e.preventDefault(); orderFilter.status = "aguardando_pagamento"; renderOrders(); };
  el.querySelectorAll("tbody tr[data-id]").forEach((tr) => tr.onclick = () => openOrder(orders.find((o) => o.id === Number(tr.dataset.id))));
}

function openOrder(o) {
  const a = o.address;
  const phone = String(o.phone || "").replace(/\D/g, "");
  const waNum = phone.length >= 12 ? phone : phone ? "55" + phone : "";
  openDrawer(`Pedido ${esc(o.public_id)}`, `
    <p>${badge(o.status)} <span class="muted small">· ${o.channel === "online" ? (o.pay_method === "pix" ? "Pix direto pelo site (confirmação manual)" : o.pay_method === "pix_mp" ? "Pix pelo site (Mercado Pago, automático)" : "cartão pelo site (Mercado Pago)") : o.channel === "teste" ? "TESTE (pagamento simulado, não é venda)" : "enviado pelo WhatsApp"} · ${when(o.created_at)}</span></p>
    ${o.pay_method === "pix" && o.status === "aguardando_pagamento" ? `<div class="alert"><b>Aguardando Pix de ${brl(o.total)}.</b> Confira no app do banco se caiu um Pix com <b>exatamente esse valor</b> (a identificação ${esc(o.public_id)} costuma aparecer no extrato). Depois toque em Confirmar Pix recebido.</div>` : ""}
    <h3>Itens</h3>
    ${o.items.map((i) => `<div class="line"><span>${i.q}× ${esc(i.name)} <span class="muted">(${esc(i.size)})</span></span><span>${brl(i.line)}</span></div>`).join("")}
    ${o.gift_code !== null ? `<div class="line"><span>Brinde: perfume 15 ml ${esc(o.gift_code || "(fragrância não escolhida)")}</span><span>—</span></div>` : ""}
    ${o.discount > 0 ? `<div class="line"><span>Cupom ${esc(o.coupon || "")}</span><span>−${brl(o.discount)}</span></div>` : ""}
    ${o.shipping_name ? `<div class="line"><span>Entrega: ${esc(o.shipping_name)}</span><span>${brl(o.shipping_price)}</span></div>` : ""}
    <div class="line"><b>Total</b><b>${brl(o.total)}</b></div>
    ${o.channel !== "whatsapp" ? `<h3 style="margin-top:20px">Cliente</h3><dl class="kv">
      <dt>Nome</dt><dd>${esc(o.customer_name)}</dd><dt>E-mail</dt><dd>${esc(o.email)}</dd><dt>Telefone</dt><dd>${esc(o.phone)}</dd>
      ${a ? `<dt>Endereço</dt><dd>${esc(a.street)}, ${esc(a.number)}${a.complement ? " – " + esc(a.complement) : ""}<br>${esc(a.district)} · ${esc(a.city)}/${esc(a.uf)} · CEP ${esc(o.cep)}</dd>` : ""}
      ${o.pay_method === "pix" ? `<dt>Pagamento</dt><dd>Pix direto na conta da loja${o.mp_status === "pix_confirmado" ? " · confirmado no painel" : ""}</dd>` : `<dt>Mercado Pago${o.pay_method === "pix_mp" ? " (Pix)" : ""}</dt><dd>${esc(o.mp_status || "sem pagamento ainda")}${o.mp_payment_id ? ` · nº ${esc(o.mp_payment_id)}` : ""}</dd>`}</dl>`
    : '<p class="muted small">Pedido montado no site e enviado pelo WhatsApp. Confira a conversa para confirmar pagamento e entrega.</p>'}
    <label class="f" for="oStatus">Status</label>
    <select id="oStatus">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${o.status === k ? " selected" : ""}>${v}</option>`).join("")}</select>
    <label class="f" for="oNotes">Anotações internas (código de rastreio, combinados…)</label>
    <textarea id="oNotes">${esc(o.notes || "")}</textarea>
    <p class="err" id="oErr"></p>
    <div class="actions">
      <button class="btn primary" id="oSave">Salvar</button>
      ${o.pay_method === "pix" && o.status === "aguardando_pagamento" ? `<button class="btn primary" id="oPix">Confirmar Pix recebido (${brl(o.total)})</button>` : ""}
      ${o.channel !== "whatsapp" && o.pay_method !== "pix" ? '<button class="btn" id="oSync">Reconsultar pagamento</button>' : ""}
      ${waNum ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${waNum}?text=${encodeURIComponent(`Oi, ${o.customer_name || ""}! Aqui é da FINE Imports, sobre o seu pedido ${o.public_id}.`)}">WhatsApp do cliente ↗</a>` : ""}
    </div>`);
  $("oSave").onclick = async () => {
    try { await api(`/orders/${o.id}`, { method: "PATCH", body: { status: $("oStatus").value, notes: $("oNotes").value } }); toast("Pedido salvo"); $("drawer").close(); renderOrders(); }
    catch (e) { $("oErr").textContent = e.message; }
  };
  const px = $("oPix");
  if (px) px.onclick = async () => {
    if (!confirm(`Confirma que o Pix de ${brl(o.total)} do pedido ${o.public_id} caiu na conta? O pedido vira "Pago" e o cliente recebe o e-mail de confirmação.`)) return;
    px.disabled = true;
    try { const n = await api(`/orders/${o.id}/confirm-pix`, { method: "POST" }); toast("Pix confirmado: " + (STATUS[n.status] || n.status)); openOrder(n); renderOrders(); }
    catch (e) { $("oErr").textContent = e.message; px.disabled = false; }
  };
  const sync = $("oSync");
  if (sync) sync.onclick = async () => {
    sync.disabled = true;
    try { const n = await api(`/orders/${o.id}/sync`, { method: "POST" }); toast("Status: " + (STATUS[n.status] || n.status)); openOrder(n); renderOrders(); }
    catch (e) { $("oErr").textContent = e.message; sync.disabled = false; }
  };
}

// ---------- Clientes (Clube FINE) ----------
const INTEREST = { feminino: "Femininos", masculino: "Masculinos", ambos: "Os dois" };
const MONTHS = ["", "janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SOURCE = { cadastro: "Site", checkout: "Compra no site", admin: "Painel", planilha: "Planilha" };
const fmtWa = (d) => { const m = String(d || "").match(/^55(\d{2})(\d{4,5})(\d{4})$/); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : (d || "—"); };
let custFilter = { filter: "ativos", interest: "", q: "" };

async function renderCustomers() {
  const qs = new URLSearchParams(custFilter).toString();
  const { stats, customers } = await api("/customers?" + qs);
  const el = $("tab-customers");
  el.innerHTML = `
    <div class="cards">
      <div class="card"><span class="muted">Cadastros ativos</span><b>${stats.active}</b><span class="muted small">aceitaram receber ofertas</span></div>
      <div class="card"><span class="muted">Novos na semana</span><b>${stats.week}</b><span class="muted small">últimos 7 dias</span></div>
      <div class="card"><span class="muted">Aniversariantes do mês</span><b>${stats.birthdays}</b><span class="muted small">${MONTHS[new Date().getMonth() + 1]}</span></div>
      <div class="card"><span class="muted">Total na base</span><b>${stats.total}</b><span class="muted small">inclui quem não aceitou ou cancelou</span></div>
      <div class="card"><span class="muted">Vouchers resgatados</span><b>${stats.coupons}</b><span class="muted small">${stats.coupons_used} já usados em compras</span></div>
      <div class="card"><span class="muted">Clientes que compraram</span><b>${stats.buyers}</b><span class="muted small">com pedido pago ligado ao cadastro</span></div>
      <div class="card"><span class="muted">Compraram mais de uma vez</span><b>${stats.repeat ?? 0}</b><span class="muted small">${stats.buyers ? Math.round(100 * (stats.repeat || 0) / stats.buyers) + "% dos compradores voltaram" : "&nbsp;"}</span></div>
    </div>
    <div class="alert">Envie ofertas <b>só para quem está como "Ativo"</b>: são as pessoas que aceitaram (LGPD). Se alguém pedir para sair (por exemplo, respondendo SAIR), abra o cadastro e toque em <b>Cancelar ofertas</b>.</div>
    <div class="bar">
      <select id="cF" aria-label="Situação">${[["ativos", "Ativos (aceitaram)"], ["compradores", "Já compraram (quem gasta mais primeiro)"], ["recorrentes", "Compraram mais de uma vez"], ["cupom", "Voucher ainda não usado"], ["todos", "Todos"]].map(([k, l]) => `<option value="${k}"${custFilter.filter === k ? " selected" : ""}>${l}</option>`).join("")}</select>
      <select id="cI" aria-label="Preferência"><option value="">Todas as preferências</option>${Object.entries(INTEREST).map(([k, v]) => `<option value="${k}"${custFilter.interest === k ? " selected" : ""}>${v}</option>`).join("")}</select>
      <input id="cQ" type="search" placeholder="Buscar nome, e-mail ou WhatsApp" value="${esc(custFilter.q)}">
      <a class="btn" id="cCsv" href="/api/admin/customers.csv?${new URLSearchParams({ interest: custFilter.interest, q: custFilter.q })}">Exportar planilha (ativos)</a>
      <button class="btn primary" id="cNew">Novo cadastro</button>
    </div>
    <div class="scroll"><table><thead><tr><th>Nome</th><th>WhatsApp</th><th class="hide-sm">E-mail</th><th class="hide-sm">Prefere</th><th class="hide-sm">Aniversário</th><th class="hide-sm">Voucher</th><th>Compras</th><th>Situação</th></tr></thead>
    <tbody>${customers.map((c) => `<tr data-id="${c.id}"><td><b>${esc(c.name)}</b><br><span class="muted small">${when(c.created_at)}</span></td><td>${esc(fmtWa(c.phone))}</td><td class="hide-sm">${esc(c.email || "—")}</td><td class="hide-sm">${esc(INTEREST[c.interest] || "—")}</td><td class="hide-sm">${c.birth_month ? esc(MONTHS[c.birth_month]) : "—"}</td><td class="hide-sm">${c.coupon_code ? `${esc(c.coupon_code)}<br><span class="muted small">${c.coupon_used_at ? "usado" : "não usado"}</span>` : "—"}</td><td>${c.paid_orders ? `<b>${c.paid_orders}</b> · ${brl(c.spent)}` : '<span class="muted">—</span>'}</td><td>${c.consent ? '<span class="badge s-pago">Ativo</span>' : `<span class="badge s-cancelado">${c.unsubscribed_at ? "Cancelou" : "Sem aceite"}</span>`}</td></tr>`).join("") || '<tr><td colspan="8" class="muted">Nenhum cadastro ainda. O formulário "Clube FINE" fica na página inicial da loja.</td></tr>'}</tbody></table></div>`;
  $("cF").onchange = (e) => { custFilter.filter = e.target.value; renderCustomers(); };
  $("cI").onchange = (e) => { custFilter.interest = e.target.value; renderCustomers(); };
  $("cQ").onchange = (e) => { custFilter.q = e.target.value; renderCustomers(); };
  $("cNew").onclick = () => openCustomer(null);
  el.querySelectorAll("tbody tr[data-id]").forEach((tr) => tr.onclick = async () => openCustomer(await api("/customers/" + tr.dataset.id)));
}

function openCustomer(c) {
  const v = (k) => esc(c?.[k] ?? "");
  const phone = c?.phone ? fmtWa(c.phone) : "";
  openDrawer(c ? esc(c.name) : "Novo cadastro", `
    ${c ? `<p class="muted small">Cadastro em ${when(c.created_at)} · origem: ${esc(SOURCE[c.source] || c.source)} · ${c.has_account ? "<b>tem conta no site</b>" : "sem conta no site"}${c.consent ? ` · aceite em ${esc(c.consent_at)} (versão ${esc(c.consent_version)})` : c.unsubscribed_at ? ` · cancelou em ${esc(c.unsubscribed_at)}` : " · sem aceite para ofertas"}${c.orders ? ` · ${c.orders} pedido(s), último em ${esc(c.last_order_at)}` : ""}</p>` : ""}
    ${c ? `<div class="cards" style="margin:4px 0 14px">
      <div class="card"><span class="muted">Compras pagas</span><b>${c.paid_orders}</b><span class="muted small">${c.last_paid_at ? "última em " + when(c.last_paid_at) : "nenhuma ainda"}</span></div>
      <div class="card"><span class="muted">Total gasto</span><b>${brl(c.spent)}</b><span class="muted small">${c.paid_orders ? "média " + brl(c.spent / c.paid_orders) : "&nbsp;"}</span></div>
    </div>
    ${c.coupon_code ? `<p>Voucher <b>${esc(c.coupon_code)}</b> · ${c.coupon_used_at ? `usado em ${when(c.coupon_used_at)}${c.coupon_order ? ` (pedido ${esc(c.coupon_order)})` : ""}` : "ainda não usado"}</p>` : ""}
    <h3>Pedidos</h3>
    ${(c.order_list || []).map((o) => `<div class="line"><span>${esc(o.public_id)} · ${when(o.created_at)} · ${CHANNEL[o.channel] || "WhatsApp"}${o.coupon ? ` · cupom −${brl(o.discount)}` : ""}</span><span>${brl(o.total)} ${badge(o.status)}</span></div>`).join("") || '<p class="muted small">Nenhum pedido ligado a este cadastro ainda. Pedidos pelo site e pelo WhatsApp (de quem resgatou o voucher) aparecem aqui.</p>'}
    <h3 style="margin-top:20px">Dados</h3>` : ""}
    <label class="f" for="kN">Nome</label><input id="kN" value="${v("name")}" maxlength="80">
    <label class="f" for="kP">WhatsApp com DDD</label><input id="kP" type="tel" value="${esc(phone)}" maxlength="20">
    <label class="f" for="kE">E-mail</label><input id="kE" type="email" value="${v("email")}" maxlength="120">
    <label class="f" for="kI">Prefere</label><select id="kI"><option value="">—</option>${Object.entries(INTEREST).map(([k, l]) => `<option value="${k}"${c?.interest === k ? " selected" : ""}>${l}</option>`).join("")}</select>
    <label class="f" for="kM">Mês do aniversário</label><select id="kM"><option value="">—</option>${MONTHS.slice(1).map((m, i) => `<option value="${i + 1}"${c?.birth_month === i + 1 ? " selected" : ""}>${m}</option>`).join("")}</select>
    <label class="f" for="kC">Cidade</label><input id="kC" value="${v("city")}" maxlength="60">
    <label class="check"><input type="checkbox" id="kOk"${c?.consent ? " checked disabled" : ""}> A pessoa autorizou receber ofertas por WhatsApp e e-mail</label>
    <p class="err" id="kErr"></p>
    <div class="actions">
      <button class="btn primary" id="kSave">Salvar</button>
      ${c?.phone ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${esc(c.phone)}">WhatsApp ↗</a>` : ""}
      ${c?.consent ? '<button class="btn" id="kOut">Cancelar ofertas</button>' : ""}
      ${c?.has_account ? '<button class="btn" id="kPw" type="button">Gerar senha provisória</button>' : ""}
      ${c ? '<button class="btn danger hold" id="kDel" type="button">Segure para apagar o cadastro</button>' : ""}
    </div>`);
  $("kSave").onclick = async () => {
    try {
      await api("/customers", { method: "POST", body: { name: $("kN").value, phone: $("kP").value, email: $("kE").value, interest: $("kI").value, birth_month: $("kM").value, city: $("kC").value, consent: $("kOk").checked && !$("kOk").disabled } });
      toast("Cadastro salvo"); $("drawer").close(); renderCustomers();
    } catch (e) { $("kErr").textContent = e.message; }
  };
  const pw = $("kPw");
  if (pw) pw.onclick = async () => {
    if (!confirm(`Gerar uma senha provisória para ${c.name}? A senha atual deixa de valer.`)) return;
    try {
      const r = await api(`/customers/${c.id}/password`, { method: "POST" });
      const msg = `Oi, ${c.name.split(" ")[0]}! Sua senha provisória no site da FINE Imports é: ${r.password}\nEntre em fineimports.onrender.com e, se quiser, troque em Minha conta > Trocar senha.`;
      pw.insertAdjacentHTML("afterend", `<div class="alert" style="width:100%">Senha provisória: <b style="font-size:18px;letter-spacing:.06em">${esc(r.password)}</b><br>Ela aparece só agora. Mande para o cliente pelo WhatsApp.${c.phone ? ` <a target="_blank" rel="noopener" href="https://wa.me/${esc(c.phone)}?text=${encodeURIComponent(msg)}">Enviar pelo WhatsApp ↗</a>` : ""}</div>`);
      pw.remove();
    } catch (e) { $("kErr").textContent = e.message; }
  };
  const out = $("kOut");
  if (out) out.onclick = async () => {
    try { await fetch("/descadastrar?t=" + encodeURIComponent(c.token)); toast("Ofertas canceladas para " + c.name); $("drawer").close(); renderCustomers(); }
    catch (e) { $("kErr").textContent = e.message; }
  };
  const del = $("kDel");
  // Apagar é definitivo: o botão só dispara depois de ficar pressionado por 1,2 s.
  if (del) holdButton(del, 1200, async () => {
    try { await api(`/customers/${c.id}`, { method: "DELETE" }); toast("Cadastro apagado"); $("drawer").close(); renderCustomers(); }
    catch (e) { $("kErr").textContent = e.message; }
  });
}

// ---------- Produtos ----------
const CATS = { perfume: "Perfumes", hidratante: "Hidratantes", kit: "Kits", gloss: "Gloss" };
let prodFilter = { cat: "perfume", q: "" }, products = [], cfg = null;

async function renderProducts() {
  [products, cfg] = await Promise.all([api("/products"), api("/settings")]);
  const el = $("tab-products");
  const q = prodFilter.q.toLowerCase();
  const list = products.filter((p) => p.category === prodFilter.cat && (!q || (p.code + " " + p.name + " " + (p.brand || "")).toLowerCase().includes(q)));
  const priceOf = (p) => p.category === "perfume" ? `tabela (${brl(cfg.perfume_prices["15 ML"])}–${brl(cfg.perfume_prices["100 ML"])})` : p.category === "kit" ? `tabela de kits` : brl(p.price);
  el.innerHTML = `
    <div class="bar">
      <div class="chips">${Object.entries(CATS).map(([k, v]) => `<button data-cat="${k}" aria-pressed="${prodFilter.cat === k}">${v}</button>`).join("")}</div>
      <input id="pQ" type="search" placeholder="Buscar código ou nome" value="${esc(prodFilter.q)}">
      <button class="btn primary" id="pNew">+ Novo produto</button>
    </div>
    <p class="muted small">Os preços de perfumes e kits ficam em Configurações (valem para todos). Clique num produto para editar, trocar a foto ou marcar como esgotado.</p>
    <div class="scroll"><table><thead><tr><th></th><th>Código</th><th>Nome</th><th class="hide-sm">Preço</th><th>Situação</th></tr></thead>
    <tbody>${list.map((p) => `<tr data-code="${esc(p.code)}" class="${p.active ? "" : "off"}"><td><img class="thumb" alt="" src="${esc(p.photo || p.image || "")}"></td><td><b>${esc(p.code)}</b></td><td>${esc(p.name)}${p.brand ? ` <span class="muted small">· ${esc(p.brand)}</span>` : ""}</td><td class="hide-sm">${priceOf(p)}</td><td>${p.active ? "À venda" : "Esgotado / oculto"}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Nada encontrado.</td></tr>'}</tbody></table></div>`;
  el.querySelectorAll("[data-cat]").forEach((b) => b.onclick = () => { prodFilter.cat = b.dataset.cat; renderProducts(); });
  $("pQ").oninput = (e) => { prodFilter.q = e.target.value; renderProducts.typing = true; clearTimeout(renderProducts.t); renderProducts.t = setTimeout(renderProducts, 250); };
  $("pNew").onclick = () => openProduct(null);
  el.querySelectorAll("tbody tr[data-code]").forEach((tr) => tr.onclick = () => openProduct(products.find((p) => p.code === tr.dataset.code)));
  if (renderProducts.typing) { const i = $("pQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); renderProducts.typing = false; }
}

function openProduct(p) {
  const isNew = !p;
  p = p || { code: "", category: prodFilter.cat, gender: "M", name: "", subtitle: "", brand: "", description: "", size: "", price: "", image: "", photo: "", extra: {}, active: true, sort: 999 };
  const cat = p.category, e = p.extra || {};
  const imgField = cat === "perfume" ? "photo" : "image";
  openDrawer(isNew ? "Novo produto" : `Editar ${esc(p.code)}`, `
    <div class="grid2">
      <div><label class="f" for="pCode">Código</label><input id="pCode" value="${esc(p.code)}" ${isNew ? "" : "disabled"} placeholder="${cat === "perfume" ? "ex.: M90 ou F90" : cat === "kit" ? "ex.: K-F44" : cat === "hidratante" ? "ex.: H-novo" : "ex.: L07"}"></div>
      <div><label class="f" for="pCat">Categoria</label><select id="pCat" ${isNew ? "" : "disabled"}>${Object.entries(CATS).map(([k, v]) => `<option value="${k}"${cat === k ? " selected" : ""}>${v}</option>`).join("")}</select></div>
    </div>
    <label class="f" for="pName">Nome</label><input id="pName" value="${esc(p.name)}">
    ${cat === "perfume" ? `<div class="grid2"><div><label class="f" for="pGender">Linha</label><select id="pGender"><option value="M"${p.gender === "M" ? " selected" : ""}>Masculino</option><option value="F"${p.gender === "F" ? " selected" : ""}>Feminino</option></select></div>
      <div><label class="f" for="pBrand">Marca de referência</label><input id="pBrand" value="${esc(p.brand)}"></div></div>
      <label class="f" for="pSub">Família olfativa</label><input id="pSub" value="${esc(p.subtitle)}">` : ""}
    ${cat === "hidratante" || cat === "gloss" ? `<label class="f" for="pSub">Subtítulo</label><input id="pSub" value="${esc(p.subtitle)}">
      <div class="grid2"><div><label class="f" for="pSize">Tamanho</label><input id="pSize" value="${esc(p.size)}" placeholder="ex.: 250 G"></div>
      <div><label class="f" for="pPrice">Preço (R$)</label><input id="pPrice" type="number" step="0.01" min="0" value="${esc(p.price)}"></div></div>` : ""}
    ${cat === "hidratante" ? `<label class="f" for="pVar">Fragrâncias (códigos dos perfumes, separados por vírgula; vazio = sem escolha)</label><input id="pVar" value="${esc((e.variants || []).join(", "))}">` : ""}
    ${cat === "gloss" ? `<label class="check"><input type="checkbox" id="pTint"${e.tint ? " checked" : ""}> Foto de lip tint (sem bordas arredondadas)</label>` : ""}
    ${cat === "kit" ? `<div class="grid2"><div><label class="f" for="pKP">Perfume do kit (código)</label><input id="pKP" value="${esc(e.perfume || "")}"></div>
      <div><label class="f" for="pKL">Hidratante do kit (código)</label><input id="pKL" value="${esc(e.lotion || "")}" placeholder="H-gold"></div></div>` : ""}
    <label class="f" for="pDesc">Descrição</label><textarea id="pDesc">${esc(p.description)}</textarea>
    <label class="f">Foto${cat === "perfume" ? " (foto real; se vazia, usa a ilustração do frasco)" : ""}</label>
    <div class="imgbox"><img id="pImg" alt="" src="${esc(p[imgField] || p.image || "")}">
      <div><input type="file" id="pFile" accept="image/jpeg,image/png,image/webp"><p class="muted small">JPG, PNG ou WEBP até 5 MB. Formato retrato 3:4 fica melhor.</p></div></div>
    <div class="grid2"><div><label class="f" for="pSort">Ordem na vitrine</label><input id="pSort" type="number" value="${esc(p.sort)}"></div></div>
    <label class="check"><input type="checkbox" id="pActive"${p.active ? " checked" : ""}> À venda (desmarque para esgotado / esconder da loja)</label>
    <p class="err" id="pErr"></p>
    <div class="actions"><button class="btn primary" id="pSave">Salvar</button>${isNew ? "" : '<button class="btn danger" id="pDel">Excluir</button>'}</div>`);

  let uploaded = p[imgField] || null;
  $("pFile").onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try { const r = await api("/upload", { method: "POST", headers: { "Content-Type": f.type }, body: f }); uploaded = r.url; $("pImg").src = r.url; toast("Foto enviada — clique em Salvar"); }
    catch (err) { $("pErr").textContent = err.message; }
  };
  const val = (id) => ($(id) ? $(id).value.trim() : undefined);
  $("pSave").onclick = async () => {
    const category = isNew ? $("pCat").value : p.category;
    const extra = { ...e };
    if (category === "hidratante") extra.variants = val("pVar").split(/[\s,;]+/).filter(Boolean).map((s) => s.toUpperCase());
    if (category === "gloss") extra.tint = $("pTint").checked;
    if (category === "kit") { extra.perfume = val("pKP").toUpperCase(); extra.lotion = val("pKL"); }
    const body = {
      code: isNew ? val("pCode") : p.code, category, name: val("pName"), gender: val("pGender"), brand: val("pBrand"), subtitle: val("pSub"),
      size: val("pSize"), price: val("pPrice"), description: val("pDesc"), extra, active: $("pActive").checked, sort: val("pSort"),
      [imgField]: uploaded || "",
    };
    try {
      await api(isNew ? "/products" : `/products/${encodeURIComponent(p.code)}`, { method: isNew ? "POST" : "PUT", body });
      toast("Produto salvo"); $("drawer").close(); prodFilter.cat = category; renderProducts();
    } catch (err) { $("pErr").textContent = err.message; }
  };
  if (isNew) $("pCat").onchange = () => { prodFilter.cat = $("pCat").value; openProduct(null); };
  const del = $("pDel");
  if (del) del.onclick = async () => {
    if (!confirm(`Excluir ${p.code} definitivamente? Para só esconder da loja, desmarque "À venda".`)) return;
    await api(`/products/${encodeURIComponent(p.code)}`, { method: "DELETE" }); toast("Produto excluído"); $("drawer").close(); renderProducts();
  };
}

// ---------- Configurações ----------
async function renderSettings() {
  const s = await api("/settings");
  const sizes = ["15 ML", "50 ML", "100 ML"];
  const priceRow = (prefix, table) => `<div class="grid3">${sizes.map((z) => `<div><label class="f" for="${prefix}${z}">${z}</label><input id="${prefix}${z}" type="number" step="0.01" min="0" value="${table[z]}"></div>`).join("")}</div>`;
  $("tab-settings").innerHTML = `
    <div class="panel"><h3>Preços dos perfumes</h3><p class="muted small">Valem para todos os perfumes da loja.</p>${priceRow("pp", s.perfume_prices)}</div>
    <div class="panel"><h3>Preços dos kits (perfume + hidratante 250 g)</h3>${priceRow("kp", s.kit_prices)}</div>
    <div class="panel"><h3>Brinde</h3><label class="f" for="gift">Compras a partir de (R$) ganham 1 perfume de 15 ml</label><input id="gift" class="w" type="number" step="0.01" min="0" value="${s.gift_threshold}"></div>
    <div class="panel"><h3>Cadastro na loja</h3><p class="muted small">Ligado: o cliente precisa criar uma conta (com senha) para favoritar, pôr na sacola e finalizar a compra. O catálogo continua aberto para todos. Se as vendas caírem, dá para desligar aqui.</p>
      <label class="check"><input type="checkbox" id="reqAcc"${s.require_account !== false ? " checked" : ""}> Exigir cadastro para comprar</label></div>
    <div class="panel"><h3>Voucher de boas-vindas</h3><p class="muted small">Desconto que o cliente ganha ao se cadastrar (pop-up da loja). Um código por cliente, válido para 1 compra. Use 0 para desligar.</p><label class="f" for="vPct">Desconto (%)</label><input id="vPct" class="w" type="number" step="1" min="0" max="50" value="${s.welcome_coupon_percent ?? 10}"></div>
    <div class="panel"><h3>Atendimento e entrega</h3>
      <label class="f" for="wa">WhatsApp da loja (com 55 e DDD)</label><input id="wa" class="w" value="${esc(s.whatsapp)}">
      <label class="f" for="cep">CEP de onde saem os envios</label><input id="cep" class="w" value="${esc(s.origin_cep)}">
      <label class="check"><input type="checkbox" id="pick"${s.pickup_enabled ? " checked" : ""}> Oferecer retirada / entrega local</label>
      <label class="f" for="pickT">Texto da retirada</label><input id="pickT" class="w" value="${esc(s.pickup_text)}">
      <label class="check"><input type="checkbox" id="locOn"${s.local_delivery_enabled !== false ? " checked" : ""}> Entrega em Maceió (só CEPs 57000-000 a 57099-999)</label>
      <label class="f" for="locP">Preço da entrega em Maceió (R$)</label><input id="locP" class="w" type="number" step="0.01" min="0" value="${s.local_delivery_price ?? 7}">
      <label class="f" for="locT">Nome da entrega na loja</label><input id="locT" class="w" value="${esc(s.local_delivery_text || "Entrega")}"></div>
    <div class="panel"><h3>Pix direto na conta da loja</h3>
      <p class="muted small">Com a chave preenchida, o cliente escolhe Pix no site e recebe o código copia e cola e o QR Code com o valor exato do pedido. O dinheiro cai direto na conta (ex.: Nubank PJ), sem taxa, e o cartão continua pelo Mercado Pago. O banco não avisa o site: confira o Pix no app e toque em <b>Confirmar Pix recebido</b> no pedido. Deixe a chave vazia para desligar.</p>
      <label class="f" for="pixK">Chave Pix (CNPJ, CPF, e-mail, telefone com +55 ou chave aleatória)</label><input id="pixK" class="w" value="${esc(s.pix_key || "")}" autocomplete="off">
      <label class="f" for="pixN">Nome do recebedor (como aparece no banco do cliente; até 25 letras)</label><input id="pixN" class="w" value="${esc(s.pix_name || "")}" placeholder="FINE IMPORTS">
      <label class="f" for="pixC">Cidade do recebedor</label><input id="pixC" class="w" value="${esc(s.pix_city || "")}" placeholder="MACEIO"></div>
    <div class="panel"><h3>Dados da loja (aparecem no rodapé e nas páginas legais)</h3>
      <p class="muted small">Exigidos para venda online (Decreto 7.962/2013). Veja as páginas <a href="/privacidade" target="_blank">Privacidade</a> e <a href="/trocas" target="_blank">Trocas</a>.</p>
      <label class="f" for="lName">Nome ou razão social</label><input id="lName" class="w" value="${esc(s.legal_name || "")}" placeholder="ex.: FINE Imports Comércio de Perfumes Ltda">
      <label class="f" for="lDoc">CPF ou CNPJ</label><input id="lDoc" class="w" value="${esc(s.legal_doc || "")}" inputmode="numeric">
      <label class="f" for="lAddr">Endereço</label><input id="lAddr" class="w" value="${esc(s.legal_address || "")}" placeholder="Rua, número, bairro, Maceió/AL, CEP">
      <label class="f" for="lMail">E-mail de contato</label><input id="lMail" class="w" type="email" value="${esc(s.contact_email || "")}">
      <label class="f" for="lIg">Instagram da loja (aparece no menu e na tela de pedido concluído)</label><input id="lIg" class="w" value="${esc(s.instagram ? "@" + s.instagram : "")}" placeholder="@fineimports" autocomplete="off"></div>
    <div class="panel"><h3>Filtros do catálogo</h3><p class="muted small">Códigos dos perfumes em cada filtro, separados por vírgula.</p>
      ${Object.entries(s.profiles || {}).map(([k, v]) => `<label class="f">${esc(k)}</label><input class="w" data-prof="${esc(k)}" value="${esc(v.join(", "))}">`).join("")}</div>
    <p class="err" id="sErr"></p>
    <button class="btn primary" id="sSave">Salvar configurações</button>
    <div class="panel" style="margin-top:24px"><h3>Backup</h3><p class="muted small">O servidor guarda uma cópia automática por dia (últimos 14 dias). Você também pode baixar uma cópia agora e guardar no seu computador.</p>
      <a class="btn" href="/api/admin/backup" download>Baixar cópia dos dados (pedidos, clientes, produtos)</a></div>
    <div class="panel"><h3>Pagamento pelo site</h3><div id="payInfo" class="small muted">Carregando…</div></div>
    <div class="panel"><h3>Aviso de pedidos por e-mail</h3><p class="muted small">A cada pedido você recebe um e-mail. Se não estiver chegando, toque no botão: ele mostra o que falta configurar.</p>
      <button class="btn" id="tMail">Enviar e-mail de teste</button><p class="small" id="tMailMsg"></p></div>`;
  api("/payments").then((p) => {
    const mode = { teste: "<b>Modo teste</b> — o Mercado Pago ainda não está ligado. Os clientes finalizam pelo WhatsApp. Você (logado aqui) pode testar a compra pelo site: abra a loja neste mesmo navegador.",
      sandbox: "<b>Mercado Pago de teste (sandbox)</b> — use cartões de teste do Mercado Pago. Nada é cobrado de verdade.",
      producao: "<b>Mercado Pago ligado</b> — Pix automático na tela da loja (confirma sozinho) e cartão pela página do Mercado Pago." }[p.mode];
    const pixLine = p.mode !== "teste" ? (p.pix ? "A chave Pix acima fica guardada, mas não é usada enquanto o Mercado Pago estiver ligado (o Pix automático tem prioridade)." : "")
      : p.pix ? `<b>Pix direto ligado</b> — chave <code>${esc(p.pix.key)}</code>, recebedor ${esc(p.pix.name)} (${esc(p.pix.city)}). Confirmação manual no painel, até o Mercado Pago ser ligado.` : "Pix desligado: ligue o Mercado Pago (Pix automático) ou cadastre a chave Pix acima (confirmação manual).";
    $("payInfo").innerHTML = `<p>${mode}</p>${pixLine ? `<p>${pixLine}</p>` : ""}`
      + (p.mode !== "teste" ? `<p>Aviso automático de pagamento (webhook): ${p.webhook_secured ? "✅ protegido" : "⚠️ falta MERCADO_PAGO_WEBHOOK_SECRET (os pagamentos ainda são confirmados a cada 10 minutos)"}</p><p>Endereço do aviso no Mercado Pago: <code>${esc(p.public_url)}/api/webhooks/mercadopago</code></p>` : "")
      + `<p>Pedidos de teste guardados: <b>${p.test_orders}</b> ${p.test_orders ? '<button class="btn" id="delTests">Apagar pedidos de teste</button>' : ""}</p>`;
    const d = $("delTests");
    if (d) d.onclick = async () => { const r = await api("/test-orders", { method: "DELETE" }); toast(`${r.removed} pedido(s) de teste apagado(s)`); go("settings"); };
  }).catch((e) => { $("payInfo").textContent = e.message; });
  $("tMail").onclick = async () => {
    const b = $("tMail"), m = $("tMailMsg"); b.disabled = true; m.textContent = "Enviando…"; m.className = "small";
    try { const r = await api("/test-email", { method: "POST" }); m.textContent = r.message; m.className = "small " + (r.ok ? "ok" : "err"); }
    catch (e) { m.textContent = e.message; m.className = "small err"; }
    b.disabled = false;
  };
  const table = (prefix) => Object.fromEntries(sizes.map((z) => [z, $(prefix + z).value]));
  $("sSave").onclick = async () => {
    const profiles = {};
    document.querySelectorAll("[data-prof]").forEach((i) => profiles[i.dataset.prof] = i.value.split(/[\s,;]+/).filter(Boolean));
    try {
      await api("/settings", { method: "PUT", body: { perfume_prices: table("pp"), kit_prices: table("kp"), gift_threshold: $("gift").value, welcome_coupon_percent: $("vPct").value, whatsapp: $("wa").value, origin_cep: $("cep").value, pickup_enabled: $("pick").checked, pickup_text: $("pickT").value, profiles,
        require_account: $("reqAcc").checked, local_delivery_enabled: $("locOn").checked, local_delivery_price: $("locP").value, local_delivery_text: $("locT").value,
        legal_name: $("lName").value, legal_doc: $("lDoc").value, legal_address: $("lAddr").value, contact_email: $("lMail").value, instagram: $("lIg").value,
        pix_key: $("pixK").value, pix_name: $("pixN").value, pix_city: $("pixC").value } });
      toast("Configurações salvas"); $("sErr").textContent = "";
    } catch (e) { $("sErr").textContent = e.message; }
  };
}

// ---------- Início ----------
async function start() {
  $("login").hidden = true; $("app").hidden = false;
  go(TABS[location.hash.slice(1)] ? location.hash.slice(1) : "orders");
}
fetch("/api/admin/me").then((r) => r.json()).then((d) => d.admin ? start() : showLogin());

// "Segurar para confirmar": usado em ações que não têm volta.
function holdButton(el, ms, action) {
  let timer = null;
  el.style.setProperty("--hold", ms + "ms");
  const start = (e) => { if (timer || (e.button !== undefined && e.button !== 0)) return; el.classList.add("holding"); timer = setTimeout(() => { timer = null; el.classList.remove("holding"); action(); }, ms); };
  const stop = () => { if (!timer) return; clearTimeout(timer); timer = null; el.classList.remove("holding"); };
  el.addEventListener("pointerdown", start);
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => el.addEventListener(ev, stop));
  el.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); start(e); } });
  el.addEventListener("keyup", (e) => { if (e.key === "Enter" || e.key === " ") stop(); });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

// ---------- Chamar de volta (clientes que pararam de comprar) ----------
async function openWinback(days = 45) {
  const [list, cp] = await Promise.all([api("/winback?days=" + days), api("/coupons").catch(() => ({ coupons: [] }))]);
  const usable = cp.coupons.filter((c) => c.active && !c.expired && !(c.max_uses && c.uses >= c.max_uses));
  const ago = (s) => Math.max(1, Math.round((Date.now() - new Date(String(s).replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? "" : "Z")).getTime()) / 864e5));
  openDrawer("Chamar de volta", `
    <p class="muted small">Clientes que já compraram, aceitaram receber ofertas e estão sem comprar. Uma mensagem lembrando o perfume que a pessoa levou costuma trazer a recompra. Ao tocar em WhatsApp ou Dispensar, a pessoa sai da lista por 30 dias.</p>
    <label class="f" for="wbDays">Sem comprar há mais de</label><select id="wbDays" class="w">${[30, 45, 60, 90].map((d) => `<option value="${d}"${d === days ? " selected" : ""}>${d} dias</option>`).join("")}</select>
    ${usable.length ? `<label class="f" for="wbCup">Oferecer um cupom na mensagem (opcional)</label><select id="wbCup" class="w"><option value="">Sem cupom</option>${usable.map((c) => `<option value="${esc(c.code)}">${esc(c.code)} · ${c.kind === "pct" ? c.value + "% OFF" : brl(c.value) + " OFF"}</option>`).join("")}</select>` : '<p class="muted small">Dica: crie um cupom na aba Cupons para oferecer na mensagem.</p>'}
    <div id="wbList">${list.map((c) => `<div class="panel" data-wb="${c.id}"><b>${esc(c.name)}</b> <span class="muted small">· última compra há ${ago(c.last_at)} dias · ${c.n} pedido(s) · ${brl(c.spent)}</span>
      ${c.last_items.length ? `<div class="small">Levou: ${c.last_items.map((i) => `${esc(i.name)}${i.size ? " (" + esc(i.size) + ")" : ""}`).join(", ")}</div>` : ""}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><a class="btn primary" target="_blank" rel="noopener" data-wbwa="${c.id}" href="#">Chamar no WhatsApp</a><button class="btn" data-wbx="${c.id}" type="button">Dispensar</button></div></div>`).join("") || '<p class="muted">Ninguém para chamar agora.</p>'}</div>`);
  $("wbDays").onchange = (e) => openWinback(Number(e.target.value));
  const msg = (c) => {
    const first = String(c.name || "").split(" ")[0];
    const last = c.last_items[0] ? c.last_items[0].name.replace(/^[A-Z]\d{2} /, "") : "";
    const code = $("wbCup") ? $("wbCup").value : "";
    const cup = usable.find((x) => x.code === code);
    return `Oi, ${first}! Tudo bem? Aqui é da FINE Imports. ` +
      (last ? `Faz um tempinho que você levou o ${last}. Como está sendo com ele? Se estiver acabando, posso separar outro pra você, ou te indicar uma fragrância nova no mesmo estilo.` : "Faz um tempinho que você não passa por aqui. Chegaram fragrâncias novas e posso te indicar uma no seu estilo.") +
      (cup ? `\n\nPara a sua recompra, use o cupom ${cup.code} (${cup.kind === "pct" ? cup.value + "% OFF" : brl(cup.value) + " OFF"}): ${location.origin}/?cupom=${encodeURIComponent(cup.code)}` : `\n\nVeja a loja: ${location.origin}`) +
      "\n\nSe não quiser mais receber mensagens, é só responder SAIR.";
  };
  const done = async (id, text) => { await api("/winback/" + id, { method: "POST" }); document.querySelector(`[data-wb="${id}"]`)?.remove(); if (text) toast(text); };
  list.forEach((c) => {
    const a = document.querySelector(`[data-wbwa="${c.id}"]`);
    const upd = () => { a.href = `https://wa.me/${c.phone}?text=${encodeURIComponent(msg(c))}`; };
    upd(); if ($("wbCup")) $("wbCup").addEventListener("change", upd);
    a.addEventListener("click", () => setTimeout(() => done(c.id, "Marcado como chamado"), 300));
    document.querySelector(`[data-wbx="${c.id}"]`).onclick = () => done(c.id, "Cliente dispensado por 30 dias");
  });
}

// ---------- Sacolas esquecidas ----------
async function openAbandoned() {
  const [list, cp] = await Promise.all([api("/abandoned"), api("/coupons").catch(() => ({ coupons: [] }))]);
  const usable = cp.coupons.filter((c) => c.active && !c.expired && !(c.max_uses && c.uses >= c.max_uses));
  const ago = (s) => { const h = Math.round((Date.now() - new Date(s.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? "" : "Z")).getTime()) / 36e5); return h < 24 ? `há ${h} h` : `há ${Math.round(h / 24)} dia(s)`; };
  openDrawer("Sacolas esquecidas", `
    <p class="muted small">Clientes com conta que deixaram produtos na sacola há mais de 1 hora e não fizeram pedido. Uma mensagem simples, oferecendo ajuda, costuma recuperar parte dessas vendas. Mande só uma vez por sacola.</p>
    ${usable.length ? `<label class="f" for="abCup">Oferecer um cupom na mensagem (opcional)</label><select id="abCup" class="w"><option value="">Sem cupom</option>${usable.map((c) => `<option value="${esc(c.code)}">${esc(c.code)} · ${c.kind === "pct" ? c.value + "% OFF" : brl(c.value) + " OFF"}</option>`).join("")}</select>` : '<p class="muted small">Dica: crie um cupom na aba Cupons para oferecer na mensagem.</p>'}
    <div id="abList">${list.map((b) => `<div class="panel" data-ab="${b.id}"><b>${esc(b.name)}</b> <span class="muted small">· ${ago(b.bag_at)} · ${brl(b.subtotal)}</span>
      <div class="small">${b.items.map((i) => `${i.q}x ${esc(i.name)} (${esc(i.size)})`).join("<br>")}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><a class="btn primary" target="_blank" rel="noopener" data-abwa="${b.id}" href="#">Chamar no WhatsApp</a><button class="btn" data-abx="${b.id}" type="button">Dispensar</button></div></div>`).join("") || '<p class="muted">Nenhuma sacola esquecida agora.</p>'}</div>`);
  const msg = (b) => {
    const first = String(b.name || "").split(" ")[0];
    const what = b.items.length === 1 ? b.items[0].name.replace(/^[A-Z]\d{2} /, "") : `${b.items.length} produtos`;
    const code = $("abCup") ? $("abCup").value : "";
    const c = usable.find((x) => x.code === code);
    return `Oi, ${first}! Tudo bem? Aqui é da FINE Imports. Vi que você deixou ${what} na sacola do site. Ficou alguma dúvida sobre fragrância, tamanho ou entrega? Posso te ajudar por aqui.` +
      (c ? `\n\nPara fechar hoje, use o cupom ${c.code} (${c.kind === "pct" ? c.value + "% OFF" : brl(c.value) + " OFF"}): ${location.origin}/?cupom=${encodeURIComponent(c.code)}` : "");
  };
  list.forEach((b) => {
    const a = document.querySelector(`[data-abwa="${b.id}"]`);
    const upd = () => { a.href = `https://wa.me/${b.phone}?text=${encodeURIComponent(msg(b))}`; };
    upd(); if ($("abCup")) $("abCup").addEventListener("change", upd);
    document.querySelector(`[data-abx="${b.id}"]`).onclick = async () => { await api("/abandoned/" + b.id, { method: "DELETE" }); document.querySelector(`[data-ab="${b.id}"]`).remove(); toast("Sacola dispensada"); };
  });
}
