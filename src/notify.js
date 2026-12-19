"use strict";
// Avisos por e-mail via Resend (resend.com). Sem RESEND_API_KEY + EMAIL_FROM, nada é enviado.
// - Para a loja (NOTIFY_EMAIL): "novo pedido pago", "pedido aguardando Pix" e "novo pedido pelo WhatsApp".
// - Para o cliente: confirmação do pagamento com o número do pedido.
const { money } = require("./shop");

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
  const text = encodeURIComponent(`Oi, ${name || ""}! Aqui é da FINE Imports, sobre o seu pedido ${pid}.`);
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
      subject: `FINE Imports – pagamento aprovado (pedido ${o.public_id})`,
      replyTo: process.env.NOTIFY_EMAIL,
      html: `<p>Olá, ${esc(o.customer_name)}!</p><p>Recebemos o pagamento do seu pedido <b>${esc(o.public_id)}</b>. Obrigado por comprar com a FINE Imports!</p>
        ${itemsTable(o)}<p>Vamos separar seu pedido e falar com você pelo WhatsApp sobre a entrega.</p>`,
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
 * Pedido em Pix direto: avisa a loja (conferir o Pix no app do banco e confirmar no painel)
 * e manda ao cliente o código copia e cola, caso ele feche a tela antes de pagar. Nunca lança erro.
 */
async function orderPixPending(order, code, baseUrl) {
  try {
    const o = { ...order, items: typeof order.items === "string" ? JSON.parse(order.items) : order.items };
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
    await sendEmail({
      to: o.email,
      subject: `FINE Imports – Pix do pedido ${o.public_id} (${money(o.total)})`,
      replyTo: process.env.NOTIFY_EMAIL,
      html: `<div style="font:14px/1.6 Arial,sans-serif;max-width:520px"><p>Olá, ${esc(o.customer_name)}!</p>
        <p>Recebemos o seu pedido <b>${esc(o.public_id)}</b>. Para pagar, abra o app do seu banco, escolha <b>Pix copia e cola</b> e cole o código abaixo. O valor de <b>${money(o.total)}</b> já vem preenchido.</p>
        <p style="word-break:break-all;background:#f4ebd9;padding:12px;font:13px monospace">${esc(code)}</p>
        <p>Assim que o Pix for confirmado, avisamos você e separamos o pedido.</p>
        ${itemsTable(o)}
        <p>O código também fica disponível em <a href="${esc(baseUrl)}/?pedido=${esc(o.public_id)}">${esc(baseUrl)}/?pedido=${esc(o.public_id)}</a>.</p></div>`,
    });
  } catch (e) { console.error("aviso do pedido Pix falhou:", e.message); }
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

module.exports = { sendEmail, orderPaid, orderWhatsApp, orderPixPending, testEmail, enabled };
