"use strict";
// Avisos por e-mail via Resend (resend.com). Sem RESEND_API_KEY + EMAIL_FROM, nada é enviado.
// - Para a loja (NOTIFY_EMAIL): "novo pedido pago" e "novo pedido pelo WhatsApp".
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
    const addr = a ? `${esc(a.street)}, ${esc(a.number)} ${esc(a.complement)} – ${esc(a.district)}, ${esc(a.city)}/${esc(a.uf)} – CEP ${esc(o.cep)}` : "Retirada";
    await sendEmail({
      to: process.env.NOTIFY_EMAIL,
      subject: `Novo pedido pago ${o.public_id} – ${money(o.total)}`,
      replyTo: o.email,
      html: `<p><b>Pedido ${esc(o.public_id)}</b> foi pago.</p>${itemsTable(o)}
        <p>Cliente: ${esc(o.customer_name)} · ${esc(o.email)} · ${esc(o.phone)}<br>Entrega: ${addr}</p>
        <p><a href="${esc(baseUrl)}/admin/#orders">Abrir o painel</a></p>`,
    });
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

module.exports = { sendEmail, orderPaid, orderWhatsApp, enabled };
