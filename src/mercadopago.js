"use strict";
// Integração com o Mercado Pago (Checkout Pro: Pix, cartão e boleto na página do Mercado Pago).
// O dinheiro cai na conta Mercado Pago da loja e de lá é transferido para a conta bancária cadastrada lá.
const crypto = require("crypto");

const API = "https://api.mercadopago.com";
const token = () => process.env.MERCADO_PAGO_ACCESS_TOKEN || "";

async function mp(pathname, init = {}) {
  if (!token()) throw new Error("Pagamento online ainda não configurado");
  const res = await fetch(API + pathname, {
    ...init,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { console.error("mercado pago", pathname, res.status, body); throw new Error("Não foi possível falar com o Mercado Pago"); }
  return body;
}

/** Cria a preferência de pagamento de um pedido e devolve o link de pagamento. */
async function createPreference(order, baseUrl) {
  // Com cupom, vai um item só com o valor dos produtos já com desconto (o Mercado Pago não aceita item negativo).
  const items = order.discount > 0
    ? [{ id: "pedido", title: `Pedido FINE ${order.public_id} (cupom ${order.coupon})`, quantity: 1, unit_price: Math.round((order.subtotal - order.discount) * 100) / 100, currency_id: "BRL" }]
    : order.items.map((i) => ({
      id: i.code, title: `${i.name} (${i.size})`.slice(0, 250), quantity: i.q, unit_price: i.unit, currency_id: "BRL",
    }));
  if (order.shipping_price > 0) items.push({ id: "frete", title: `Frete ${order.shipping_name}`, quantity: 1, unit_price: order.shipping_price, currency_id: "BRL" });
  const pref = await mp("/checkout/preferences", {
    method: "POST",
    headers: { "X-Idempotency-Key": `pref-${order.public_id}` },
    body: JSON.stringify({
      items,
      external_reference: order.public_id,
      payer: { name: order.customer_name || undefined, email: order.email || undefined },
      back_urls: {
        success: `${baseUrl}/?pedido=${order.public_id}`,
        pending: `${baseUrl}/?pedido=${order.public_id}`,
        failure: `${baseUrl}/?pedido=${order.public_id}`,
      },
      auto_return: "approved",
      notification_url: baseUrl.startsWith("https://") ? `${baseUrl}/api/webhooks/mercadopago` : undefined,
      statement_descriptor: "FINE IMPORTS",
      expires: true,
      expiration_date_to: new Date(Date.now() + 3 * 864e5).toISOString(),
    }),
  });
  // Credenciais de teste devolvem link sandbox; as de produção só init_point.
  const url = token().startsWith("TEST-") ? (pref.sandbox_init_point || pref.init_point) : pref.init_point;
  return { id: pref.id, url };
}

const getPayment = (id) => mp(`/v1/payments/${encodeURIComponent(id)}`);

/** Pagamentos de um pedido (busca pela referência externa), do mais recente ao mais antigo. */
async function searchPayments(ref) {
  const d = await mp(`/v1/payments/search?external_reference=${encodeURIComponent(ref)}&sort=date_created&criteria=desc`);
  return d.results || [];
}

const isProd = () => process.env.NODE_ENV === "production";

/**
 * Confere a assinatura x-signature do webhook com MERCADO_PAGO_WEBHOOK_SECRET.
 * Em produção a assinatura é obrigatória: sem o segredo configurado, todo aviso é recusado
 * (a conciliação automática continua confirmando os pagamentos a cada poucos minutos).
 * Além disso, o pagamento é sempre reconsultado direto na API do Mercado Pago antes de mudar o pedido.
 */
function validSignature(req, dataId) {
  const secret = process.env.MERCADO_PAGO_WEBHOOK_SECRET;
  if (!secret) return !isProd();
  const parts = Object.fromEntries(String(req.get("x-signature") || "").split(",").map((p) => p.trim().split("=")));
  if (!parts.ts || !parts.v1) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${req.get("x-request-id") || ""};ts:${parts.ts};`;
  const expected = crypto.createHmac("sha256", secret).update(manifest).digest("hex");
  return expected.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}

module.exports = {
  createPreference, getPayment, searchPayments, validSignature,
  enabled: () => !!token(),
  webhookSecured: () => !!process.env.MERCADO_PAGO_WEBHOOK_SECRET,
};
