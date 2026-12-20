"use strict";
// Aba "Cupons" do painel: cupons promocionais (desconto em % ou R$, compra mínima, validade, limite de usos).
// Usa $, esc, brl, api, toast, openDrawer e holdButton de admin.js.
let CD = null; // { coupons, suggestion, today }
const cdate = (s) => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
const offText = (c) => (c.test_only ? "TESTE · 100% grátis" : c.kind === "pct" ? `${String(c.value).replace(".", ",")}% OFF` : `${brl(c.value)} OFF`);
const couponLink = (c) => `${location.origin}/?cupom=${encodeURIComponent(c.code)}`;

function couponState(c) {
  if (!c.active) return ["s-cancelado", "Pausado"];
  if (c.expired) return ["s-cancelado", "Expirado"];
  if (c.max_uses && c.uses >= c.max_uses) return ["s-cancelado", "Esgotado"];
  return ["s-pago", "Ativo"];
}
function couponRules(c) {
  const r = [];
  if (c.min_subtotal > 0) r.push(`compras a partir de ${brl(c.min_subtotal)}`);
  r.push(c.expires_on ? `até ${cdate(c.expires_on)}` : "sem prazo");
  r.push(c.max_uses ? `${c.uses} de ${c.max_uses} usos` : `${c.uses} uso(s), sem limite`);
  if (c.once_per_customer) r.push("1 por cliente");
  return r.join(" · ");
}

async function renderCoupons() {
  const el = $("tab-coupons");
  CD = await api("/coupons");
  const list = CD.coupons;
  el.innerHTML = `
    <div class="bar"><h2 style="margin:0">Cupons de desconto</h2><span style="flex:1"></span><button class="btn primary" id="cNew">+ Novo cupom</button></div>
    <p class="muted small">Crie um código (ex.: NATAL30) e mande para os clientes. Eles digitam na sacola, em "Tenho um cupom de desconto", ou abrem o link do cupom, que já aplica o desconto. O desconto é conferido pelo servidor em toda compra. O voucher de boas-vindas continua em Configurações.</p>
    <div class="clist">${list.map((c) => {
      const [cls, st] = couponState(c);
      return `<button class="ccard" data-cid="${c.id}"><div class="ctop"><b class="ccode">${esc(c.code)}</b><span class="badge ${cls}">${st}</span></div>
        <div class="coff">${offText(c)}</div><div class="muted small">${esc(couponRules(c))}</div>
        ${c.uses ? `<div class="small">Vendeu ${brl(c.sold_total)} com ${brl(c.discount_total)} de desconto</div>` : ""}
        ${c.pending ? `<div class="small muted">${c.pending} pedido(s) esperando pagamento com este cupom</div>` : ""}
        ${c.note ? `<div class="small muted">${esc(c.note)}</div>` : ""}</button>`;
    }).join("") || '<p class="muted">Nenhum cupom ainda. Toque em "+ Novo cupom".</p>'}</div>`;
  $("cNew").onclick = () => openCoupon(null);
  el.querySelectorAll("[data-cid]").forEach((b) => b.onclick = () => openCoupon(list.find((c) => c.id === Number(b.dataset.cid))));
}

function openCoupon(c) {
  const isNew = !c;
  const v = c || { code: CD.suggestion, kind: "pct", value: 20, min_subtotal: 0, max_uses: null, once_per_customer: true, expires_on: null, active: true, note: "" };
  openDrawer(isNew ? "Novo cupom" : "Cupom " + esc(v.code), `
    <form id="cForm">
      <label class="f" for="cCode">Código</label>
      <input id="cCode" class="w" value="${esc(v.code)}" maxlength="20" autocapitalize="characters" autocomplete="off" required style="text-transform:uppercase">
      <p class="muted small">Só letras, números e hífen. Ex.: NATAL30, VIP50, MAE-2027.</p>
      <label class="check"><input type="checkbox" id="cTest" ${v.test_only ? "checked" : ""}> <span><b>Cupom de teste:</b> deixa o pedido 100% grátis para você testar a loja. Só funciona neste navegador com o painel logado, o pedido aparece como "Teste" e não conta como venda.</span></label>
      <div id="cRules">
      <label class="f">Tipo de desconto</label>
      <div class="chips"><button type="button" data-kind="pct" aria-pressed="${v.kind === "pct"}">Porcentagem (%)</button><button type="button" data-kind="brl" aria-pressed="${v.kind === "brl"}">Valor fixo (R$)</button></div>
      <label class="f" for="cVal" id="cValL"></label>
      <input id="cVal" class="w" type="number" step="0.01" min="0" value="${v.value}" required inputmode="decimal">
      <label class="f" for="cMin">Compra mínima (R$)</label>
      <input id="cMin" class="w" type="number" step="0.01" min="0" value="${v.min_subtotal || ""}" placeholder="Sem mínimo" inputmode="decimal">
      <label class="f" for="cMax">Limite de usos (total)</label>
      <input id="cMax" class="w" type="number" step="1" min="1" value="${v.max_uses ?? ""}" placeholder="Sem limite" inputmode="numeric">
      <label class="f" for="cExp">Válido até (inclusive)</label>
      <input id="cExp" class="w" type="date" value="${v.expires_on || ""}" min="${isNew ? CD.today : ""}">
      <label class="check"><input type="checkbox" id="cOnce" ${v.once_per_customer ? "checked" : ""}> Cada cliente usa só 1 vez</label>
      </div>
      <label class="check"><input type="checkbox" id="cAct" ${v.active ? "checked" : ""}> Ativo (desmarque para pausar)</label>
      <label class="f" for="cNote">Anotação (só a loja vê)</label>
      <input id="cNote" class="w" value="${esc(v.note || "")}" maxlength="200" placeholder="Ex.: campanha de Natal no Instagram">
      <p id="cPrev" class="muted small"></p>
      <button class="btn primary w" type="submit">${isNew ? "Criar cupom" : "Salvar"}</button>
    </form>
    ${isNew ? "" : `
    <div class="panel"><h3>Divulgar</h3>
      <p class="muted small">Quem abre este link entra na loja com o cupom já aplicado:</p>
      <p><code style="word-break:break-all">${esc(couponLink(v))}</code></p>
      <button class="btn" id="cCopy" type="button">Copiar link</button>
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Presente da FINE Imports: ${offText(v)} com o cupom ${v.code}${v.min_subtotal > 0 ? ` (compras a partir de ${brl(v.min_subtotal)})` : ""}${v.expires_on ? `, válido até ${cdate(v.expires_on)}` : ""}. Já entra aplicado por aqui: ${couponLink(v)}`)}">Mandar no WhatsApp</a>
    </div>
    <div class="panel"><h3>Apagar cupom</h3><p class="muted small">Para parar de aceitar, é melhor desmarcar "Ativo". Apagar tira o cupom da lista; os pedidos antigos continuam com o código.</p>
      <button class="btn danger" id="cDel" type="button">Segure para apagar</button></div>`}`);
  let kind = v.kind;
  const prev = () => {
    $("cValL").textContent = kind === "pct" ? "Desconto (%)" : "Desconto (R$)";
    $("cVal").max = kind === "pct" ? 90 : 5000;
    const val = Number($("cVal").value) || 0, min = Number($("cMin").value) || 0;
    const ex = Math.max(min, 200);
    const off = kind === "pct" ? Math.round(ex * val) / 100 : Math.min(val, ex);
    $("cPrev").textContent = val ? `Exemplo: numa compra de ${brl(ex)}, o cliente paga ${brl(ex - off)} (−${brl(off)}).` : "";
  };
  document.querySelectorAll("[data-kind]").forEach((b) => b.onclick = () => {
    kind = b.dataset.kind;
    document.querySelectorAll("[data-kind]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    prev();
  });
  ["cVal", "cMin"].forEach((id) => $(id).addEventListener("input", prev));
  const testUi = () => { const t = $("cTest").checked; $("cRules").hidden = t; $("cVal").required = !t; $("cPrev").hidden = t; };
  $("cTest").onchange = testUi; testUi();
  prev();
  $("cForm").onsubmit = async (e) => {
    e.preventDefault();
    const body = { code: $("cCode").value, kind, value: $("cVal").value, min_subtotal: $("cMin").value, max_uses: $("cMax").value, expires_on: $("cExp").value, once_per_customer: $("cOnce").checked, active: $("cAct").checked, note: $("cNote").value, test_only: $("cTest").checked };
    try {
      if (isNew) await api("/coupons", { method: "POST", body }); else await api("/coupons/" + c.id, { method: "PUT", body });
      $("drawer").close(); toast(isNew ? "Cupom criado" : "Cupom salvo"); renderCoupons();
    } catch (err) { toast(err.message); }
  };
  if (!isNew) {
    $("cCopy").onclick = () => navigator.clipboard.writeText(couponLink(v)).then(() => toast("Link copiado"), () => toast("Selecione o link acima e copie"));
    holdButton($("cDel"), 1200, async () => {
      try { await api("/coupons/" + c.id, { method: "DELETE" }); $("drawer").close(); toast("Cupom apagado"); renderCoupons(); } catch (err) { toast(err.message); }
    });
  }
}
