"use strict";
// Integração com o Mercado Pago (Checkout Pro: cartão na página do Mercado Pago; Pix e boleto também,
// quando a loja não recebe o Pix direto na própria conta).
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

// ---------- Modo de teste (sem credenciais do Mercado Pago) ----------
// Enquanto não existe MERCADO_PAGO_ACCESS_TOKEN, o dono da loja (logado no painel) pode testar a compra
// inteira: o "pagamento" acontece numa página de teste da própria loja e passa pelo mesmo caminho
// do pagamento real (applyPayment). Nada é cobrado e os pedidos ficam marcados como "teste".
const simulated = new Map();
let simSeq = 0;
const simulation = () => !token();
function simulatePayment(order, result) {
  const status = { approved: "approved", rejected: "rejected", pending: "pending" }[result];
  if (!status) throw new Error("Resultado de teste inválido");
  const pay = {
    id: `sim-${Date.now()}-${++simSeq}`, status, external_reference: order.public_id,
    transaction_amount: order.total, payment_method_id: "pix", date_created: new Date().toISOString(), simulated: true,
  };
  simulated.set(String(pay.id), pay);
  return pay;
}

/**
 * Cria a preferência de pagamento de um pedido e devolve o link de pagamento.
 * cardOnly: a loja recebe Pix direto na própria conta; no Mercado Pago ficam só os cartões.
 */
async function createPreference(order, baseUrl, { cardOnly = false } = {}) {
  if (simulation()) return { id: `sim-${order.public_id}`, url: `${baseUrl}/pagamento-teste?pedido=${encodeURIComponent(order.public_id)}` };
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
      // Pix (bank_transfer) e boleto (ticket) ficam de fora quando o Pix é recebido direto pela loja.
      payment_methods: cardOnly ? { excluded_payment_types: [{ id: "bank_transfer" }, { id: "ticket" }] } : undefined,
      expires: true,
      expiration_date_to: new Date(Date.now() + 3 * 864e5).toISOString(),
    }),
  });
  // Credenciais de teste devolvem link sandbox; as de produção só init_point.
  const url = token().startsWith("TEST-") ? (pref.sandbox_init_point || pref.init_point) : pref.init_point;
  return { id: pref.id, url };
}

/**
 * Pix pelo Mercado Pago na própria tela da loja (sem sair do site): cria o pagamento e devolve
 * o copia e cola. Quando o cliente paga, o Mercado Pago avisa o site (webhook) e o pedido vira "pago" sozinho.
 */
async function createPixPayment(order, baseUrl) {
  const [first, ...rest] = String(order.customer_name || "").trim().split(/\s+/);
  const pay = await mp("/v1/payments", {
    method: "POST",
    headers: { "X-Idempotency-Key": `pix-${order.public_id}` },
    body: JSON.stringify({
      transaction_amount: order.total,
      description: `Pedido FINE ${order.public_id}`,
      payment_method_id: "pix",
      external_reference: order.public_id,
      payer: { email: order.email, first_name: first || undefined, last_name: rest.join(" ") || undefined },
      notification_url: baseUrl.startsWith("https://") ? `${baseUrl}/api/webhooks/mercadopago` : undefined,
      date_of_expiration: new Date(Date.now() + 864e5).toISOString().replace("Z", "-00:00"),
      statement_descriptor: "FINE IMPORTS",
    }),
  });
  return { id: String(pay.id), status: pay.status, code: pixCodeOf(pay) };
}
const pixCodeOf = (pay) => pay?.point_of_interaction?.transaction_data?.qr_code || "";

async function getPayment(id) {
  if (String(id).startsWith("sim-")) {
    const pay = simulated.get(String(id));
    if (!pay) throw new Error("Pagamento de teste não encontrado");
    return pay;
  }
  return mp(`/v1/payments/${encodeURIComponent(id)}`);
}

/** Pagamentos de um pedido (busca pela referência externa), do mais recente ao mais antigo. */
async function searchPayments(ref) {
  if (simulation()) return [...simulated.values()].filter((p) => p.external_reference === ref).reverse();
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
  createPreference, createPixPayment, pixCodeOf, getPayment, searchPayments, validSignature, simulatePayment, simulation,
  enabled: () => !!token(),
  sandbox: () => token().startsWith("TEST-"),
  webhookSecured: () => !!process.env.MERCADO_PAGO_WEBHOOK_SECRET,
};
