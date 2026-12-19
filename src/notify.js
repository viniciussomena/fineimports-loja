"use strict";
// Avisos por e-mail via Resend (resend.com). Sem RESEND_API_KEY + EMAIL_FROM, nada é enviado.
// - Para a loja (NOTIFY_EMAIL): "novo pedido pago", "pedido aguardando Pix" e "novo pedido pelo WhatsApp".
// - Para o cliente: "recebemos seu pedido" e "pagamento confirmado" (o código Pix nunca vai por e-mail).
const { money } = require("./shop");
const { settings } = require("./db");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const enabled = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

async function sendEmail({ to, subject, html, replyTo }) {
  if (!enabled() || !to) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!res.ok) { console.error("e-mail não enviado", res.status, await res.text().catch(() => "")); return false; }
  return true;
}

// Link para abrir a conversa com o cliente direto do e-mail.
function waLink(phone, name, pid) {
  const d = String(phone || "").replace(/\D/g, "");
  if (d.length < 10) return esc(phone);
  const num = d.length >= 12 ? d : "55" + d;
  const text = encodeURIComponent(pid ? `Oi, ${name || ""}! Aqui é da FINE Imports, sobre o seu pedido ${pid}.` : `Oi, ${name || ""}! Aqui é da FINE Imports. Seja bem-vindo(a)!`);
  return `<a href="https://wa.me/${num}?text=${text}">${esc(phone)}</a>`;
}

function itemsTable(o) {
  const rows = o.items.map((i) => `<tr><td>${i.q}× ${esc(i.name)} (${esc(i.size)})</td><td align="right">${money(i.line)}</td></tr>`);
  if (o.gift_code) rows.push(`<tr><td>Brinde: perfume 15 ml ${esc(o.gift_code)}</td><td align="right">—</td></tr>`);
  if (o.discount > 0) rows.push(`<tr><td>Cupom ${esc(o.coupon || "")}</td><td align="right">−${money(o.discount)}</td></tr>`);
  if (o.shipping_name) rows.push(`<tr><td>Entrega: ${esc(o.shipping_name)}</td><td align="right">${money(o.shipping_price)}</td></tr>`);
  rows.push(`<tr><td><b>Total</b></td><td align="right"><b>${money(o.total)}</b></td></tr>`);
  return `<table cellpadding="6" style="border-collapse:collapse;width:100%;max-width:520px;font:14px Arial,sans-serif">${rows.join("")}</table>`;
}

// ---------- E-mails para o cliente (visual da marca) ----------
const NAVY = "#0B1A33", GOLD = "#B8955A", CREAM = "#F4EBD9";
const parse = (order) => ({ ...order, items: typeof order.items === "string" ? JSON.parse(order.items) : order.items,
  address: order.address && typeof order.address === "string" ? JSON.parse(order.address) : order.address || null });
function storeWa() { const d = String(settings().whatsapp || "").replace(/\D/g, ""); return d.length >= 12 ? d : ""; }

/** Moldura dos e-mails ao cliente: cabeçalho FINE IMPORTS, conteúdo e rodapé com contato. */
function layout({ preheader, title, body, baseUrl, pid }) {
  const s = settings(), wa = storeWa();
  const waBtn = wa ? `<a href="https://wa.me/${wa}?text=${encodeURIComponent(`Oi! Sobre o meu pedido ${pid || ""} na FINE Imports.`)}" style="display:inline-block;background:${NAVY};color:${CREAM};text-decoration:none;padding:12px 22px;font:600 12px Arial,sans-serif;letter-spacing:.14em">FALAR NO WHATSAPP</a>` : "";
  const legal = [s.legal_name || "FINE Imports", s.legal_doc ? (s.legal_doc.length > 14 ? "CNPJ " : "CPF ") + s.legal_doc : "", s.legal_address || ""].filter(Boolean).map(esc).join(" · ");
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#EFE9DD">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || "")}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EFE9DD;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF">
<tr><td style="background:${NAVY};padding:26px 28px;text-align:center"><div style="font:400 26px Georgia,'Times New Roman',serif;letter-spacing:.32em;color:${CREAM}">FINE</div><div style="font:600 10px Arial,sans-serif;letter-spacing:.42em;color:${GOLD};margin-top:4px">IMPORTS</div></td></tr>
<tr><td style="padding:30px 28px 8px;font:15px/1.6 Arial,sans-serif;color:#1B2433">
<h1 style="font:400 24px/1.3 Georgia,'Times New Roman',serif;color:${NAVY};margin:0 0 16px">${title}</h1>${body}</td></tr>
<tr><td style="padding:8px 28px 30px;text-align:center">${waBtn}</td></tr>
<tr><td style="background:${CREAM};padding:18px 28px;font:12px/1.6 Arial,sans-serif;color:#5B6472;text-align:center">
${legal}<br><a href="${esc(baseUrl)}" style="color:${NAVY}">${esc(String(baseUrl || "").replace(/^https?:\/\//, ""))}</a> · <a href="${esc(baseUrl)}/trocas" style="color:${NAVY}">Trocas e devoluções</a></td></tr>
</table></td></tr></table></body></html>`;
}

/** Resumo do pedido para o cliente: itens, brinde, cupom, entrega e total. */
function summary(o) {
  const row = (l, r, bold) => `<tr><td style="padding:8px 0;border-bottom:1px solid #ECE6DA">${bold ? `<b>${l}</b>` : l}</td><td align="right" style="padding:8px 0;border-bottom:1px solid #ECE6DA;white-space:nowrap">${bold ? `<b>${r}</b>` : r}</td></tr>`;
  const rows = o.items.map((i) => row(`${i.q}× ${esc(i.name)} <span style="color:#7A8290">(${esc(String(i.size || "").toLowerCase())})</span>`, money(i.line)));
  if (o.gift_code) rows.push(row(`Brinde: perfume FINE 15 ml ${esc(o.gift_code)}`, "R$ 0,00"));
  if (o.discount > 0) rows.push(row(`Cupom ${esc(o.coupon || "")}`, "−" + money(o.discount)));
  if (o.shipping_name) rows.push(row(esc(o.shipping_name), o.shipping_price ? money(o.shipping_price) : "Grátis"));
  rows.push(row("Total", money(o.total), true));
  const a = o.address;
  const where = a ? `${esc(a.street)}, ${esc(a.number)}${a.complement ? " – " + esc(a.complement) : ""} · ${esc(a.district)} · ${esc(a.city)}/${esc(a.uf)}` : "Retirada: combinamos com você pelo WhatsApp.";
  return `<p style="font:600 11px Arial,sans-serif;letter-spacing:.18em;color:${GOLD};margin:24px 0 4px">PEDIDO ${esc(o.public_id)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font:14px/1.5 Arial,sans-serif;color:#1B2433">${rows.join("")}</table>
<p style="font-size:13px;color:#5B6472;margin:12px 0 0"><b>Entrega:</b> ${where}</p>`;
}

/** "Recebemos seu pedido": só o aviso e o resumo. O código Pix aparece apenas na tela do site, nunca no e-mail. */
function receivedEmail(o, baseUrl, pix) {
  const first = esc(String(o.customer_name || "").split(" ")[0]);
  const body = `<p>Olá, ${first}! Recebemos o seu pedido e ele já está reservado para você.</p>
<p>${pix ? "Assim que o seu Pix for confirmado" : "Assim que o Mercado Pago aprovar o pagamento com cartão"}, você recebe outro e-mail com a confirmação do pagamento.</p>`;
  return layout({ preheader: "Recebemos seu pedido. Aguardando a confirmação do pagamento.", title: "Recebemos seu pedido", body: body + summary(o), baseUrl, pid: o.public_id });
}

function paidEmail(o, baseUrl) {
  const first = esc(String(o.customer_name || "").split(" ")[0]);
  const next = o.address ? "Vamos separar seus produtos e falar com você pelo WhatsApp para combinar a entrega." : "Vamos separar seus produtos e avisar pelo WhatsApp quando estiver pronto para retirada.";
  return layout({ preheader: `Pagamento de ${money(o.total)} confirmado. Obrigado por comprar com a FINE Imports!`, title: "Pagamento confirmado ✓",
    body: `<p>Olá, ${first}! Recebemos o pagamento de <b>${money(o.total)}</b> do seu pedido. Obrigado por comprar com a FINE Imports!</p><p>${next}</p>` + summary(o),
    baseUrl, pid: o.public_id });
}

/** Envia os avisos de pedido pago. Nunca lança erro: falha de e-mail não pode travar o pagamento. */
async function orderPaid(order, baseUrl) {
  try {
    const o = { ...order, items: typeof order.items === "string" ? JSON.parse(order.items) : order.items };
    const a = o.address ? (typeof o.address === "string" ? JSON.parse(o.address) : o.address) : null;
    const addr = a ? `${esc(a.street)}, ${esc(a.number)}${a.complement ? " – " + esc(a.complement) : ""}<br>${esc(a.district)} – ${esc(a.city)}/${esc(a.uf)}<br>CEP ${esc(o.cep)}` : "Cliente vai retirar (combinar pelo WhatsApp)";
    const test = o.channel === "teste";
    await sendEmail({
      to: process.env.NOTIFY_EMAIL,
      subject: `${test ? "[TESTE] " : ""}Novo pedido pago ${o.public_id} – ${money(o.total)}`,
      replyTo: o.email,
      html: `<div style="font:14px/1.6 Arial,sans-serif;max-width:520px">
        <p style="font-size:16px"><b>Pedido ${esc(o.public_id)} pago</b> – separar e ${a ? "entregar" : "deixar pronto para retirada"}.</p>
        <p><b>Cliente:</b> ${esc(o.customer_name)}<br><b>WhatsApp:</b> ${waLink(o.phone, o.customer_name, o.public_id)}<br><b>E-mail:</b> ${esc(o.email)}</p>
        <p><b>${esc(o.shipping_name || "Entrega")}:</b><br>${addr}</p>
        ${o.notes ? `<p><b>Observações do cliente:</b> ${esc(o.notes)}</p>` : ""}
        ${itemsTable(o)}
        <p><a href="${esc(baseUrl)}/admin/#orders">Abrir o painel</a></p></div>`,
    });
    if (test) return; // teste: o cliente é você mesmo; só o aviso da loja
    await sendEmail({
      to: o.email,
      subject: `Pagamento confirmado – pedido ${o.public_id} | FINE Imports`,
      replyTo: process.env.NOTIFY_EMAIL,
      html: paidEmail(parse(order), baseUrl),
    });
  } catch (e) { console.error("aviso de pedido pago falhou:", e.message); }
}

/** Pedido enviado pelo WhatsApp: avisa só a loja (o cliente ainda vai combinar pelo WhatsApp). Nunca lança erro. */
async function orderWhatsApp(order, buyer, baseUrl) {
  try {
    const o = { ...order, items: typeof order.items === "string" ? JSON.parse(order.items) : order.items };
    const who = buyer ? `${esc(buyer.name)} · ${esc(buyer.phone)}${buyer.email ? " · " + esc(buyer.email) : ""}` : "Cliente sem cadastro (os dados chegam na conversa do WhatsApp)";
    await sendEmail({
      to: process.env.NOTIFY_EMAIL,
      subject: `Novo pedido pelo WhatsApp ${o.public_id} – ${money(o.total)}`,
      ...(buyer && buyer.email ? { replyTo: buyer.email } : {}),
      html: `<p><b>Novo pedido ${esc(o.public_id)}</b> enviado pelo WhatsApp (a confirmar com o cliente).</p>${itemsTable(o)}
        <p>Cliente: ${who}</p><p><a href="${esc(baseUrl)}/admin/#orders">Abrir o painel</a></p>`,
    });
  } catch (e) { console.error("aviso de pedido pelo WhatsApp falhou:", e.message); }
}

/**
 * Pedido feito no site: o cliente recebe "Recebemos seu pedido" (sem código de pagamento: o Pix fica só na tela do site).
 * No Pix com a chave da loja (manual), a loja também é avisada para conferir no app do banco. Nunca lança erro.
 */
async function orderReceived(order, baseUrl, { pix = false, manual = false } = {}) {
  try {
    const o = parse(order);
    if (o.channel === "teste") return; // modo teste: sem e-mail para o "cliente"
    if (manual) { // Pix na chave da loja: a loja precisa conferir no banco e confirmar no painel
      await sendEmail({
        to: process.env.NOTIFY_EMAIL,
        subject: `Pedido ${o.public_id} aguardando Pix – ${money(o.total)}`,
        replyTo: o.email,
        html: `<div style="font:14px/1.6 Arial,sans-serif;max-width:520px">
          <p style="font-size:16px"><b>Pedido ${esc(o.public_id)}: cliente vai pagar por Pix (${money(o.total)}).</b></p>
          <p>Quando o Pix cair no app do banco, confira o valor e toque em <b>Confirmar Pix recebido</b> no pedido, no painel.</p>
          <p><b>Cliente:</b> ${esc(o.customer_name)}<br><b>WhatsApp:</b> ${waLink(o.phone, o.customer_name, o.public_id)}<br><b>E-mail:</b> ${esc(o.email)}</p>
          ${itemsTable(o)}
          <p><a href="${esc(baseUrl)}/admin/#orders">Abrir o painel</a></p></div>`,
      });
    }
    await sendEmail({
      to: o.email,
      subject: `Recebemos seu pedido ${o.public_id} | FINE Imports`,
      replyTo: process.env.NOTIFY_EMAIL,
      html: receivedEmail(o, baseUrl, pix),
    });
  } catch (e) { console.error("aviso de pedido recebido falhou:", e.message); }
}

/** Botão "Enviar e-mail de teste" do painel: tenta enviar e explica o problema, se houver. */
async function testEmail() {
  const to = process.env.NOTIFY_EMAIL || "";
  const key = process.env.RESEND_API_KEY || "";
  if (!key || !/^re_/.test(key)) return { ok: false, message: "A chave do Resend não está configurada. No Render, em Environment, coloque em RESEND_API_KEY a chave que começa com re_." };
  if (!process.env.EMAIL_FROM) return { ok: false, message: "Falta o remetente (EMAIL_FROM). No Render, em Environment, coloque: FINE Imports <onboarding@resend.dev>" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, message: "O e-mail que recebe os avisos (NOTIFY_EMAIL) está vazio ou inválido. Coloque no Render o mesmo e-mail da sua conta Resend." };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject: "FINE Imports – e-mail de teste", html: "<p>Funcionou! Os avisos de novos pedidos vão chegar neste e-mail.</p>" }),
    });
    if (res.ok) return { ok: true, message: `E-mail de teste enviado para ${to}. Confira a caixa de entrada e o Spam.` };
    const body = await res.json().catch(() => ({}));
    const detail = String(body.message || body.error || "").slice(0, 300);
    if (res.status === 401 || res.status === 400 && /api key/i.test(detail)) return { ok: false, message: "A chave do Resend está errada ou foi apagada. Crie outra em resend.com > API Keys e troque RESEND_API_KEY no Render." };
    if (res.status === 403) return { ok: false, message: `O Resend só entrega no e-mail da própria conta enquanto não há domínio próprio. Coloque em NOTIFY_EMAIL exatamente o e-mail da conta Resend. (Resend: ${detail})` };
    return { ok: false, message: `O Resend recusou (código ${res.status}): ${detail}` };
  } catch (e) { return { ok: false, message: "Não foi possível falar com o Resend: " + e.message }; }
}

/** Novo cadastro na loja (conta com senha ou Clube FINE): avisa a loja por e-mail. Nunca lança erro. */
async function newSignup(c, baseUrl, { kind = "conta" } = {}) {
  try {
    const what = kind === "clube" ? "cadastro no Clube FINE" : "conta criada no site";
    await sendEmail({
      to: process.env.NOTIFY_EMAIL,
      subject: `Novo cadastro: ${String(c.name || "").slice(0, 60)} (${kind === "clube" ? "Clube FINE" : "conta no site"})`,
      ...(c.email ? { replyTo: c.email } : {}),
      html: `<p><b>Novo ${what}.</b></p>
        <p>Nome: ${esc(c.name)}<br>WhatsApp: ${waLink(c.phone, String(c.name || "").split(" ")[0], "")}<br>E-mail: ${esc(c.email || "—")}<br>
        Aceitou receber ofertas: <b>${c.offers ? "sim" : "não"}</b></p>
        <p><a href="${esc(baseUrl)}/admin/#customers">Ver no painel (Clientes)</a></p>`,
    });
  } catch (e) { console.error("aviso de novo cadastro falhou:", e.message); }
}

module.exports = { sendEmail, orderPaid, orderWhatsApp, orderReceived, newSignup, testEmail, enabled, receivedEmail, paidEmail };
