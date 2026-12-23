"use strict";
try { process.loadEnvFile?.(".env"); } catch { /* sem .env: usa as variáveis do ambiente */ }

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const { one, all, run, tx, init, DATA_DIR, settings, setSetting, rowToProduct } = require("./src/db");
const { priceCart, quoteShipping, round, isLocalCep } = require("./src/shop");
const mp = require("./src/mercadopago");
const pix = require("./src/pix");
const auth = require("./src/auth");
const legal = require("./src/legal");
const backup = require("./src/backup");
const notify = require("./src/notify");
const customers = require("./src/customers");
const sales = require("./src/sales");
const coupons = require("./src/coupons");
const bags = require("./src/bags");
const winback = require("./src/winback");
const refill = require("./src/refill");
const accounts = require("./src/accounts");
const visits = require("./src/visits");
const similar = require("./src/similar");

// Em produção, o servidor se recusa a subir com configuração insegura.
// Render informa o endereço público sozinho; vale como PUBLIC_URL se ela não foi preenchida.
if (!process.env.PUBLIC_URL && process.env.RENDER_EXTERNAL_URL) process.env.PUBLIC_URL = process.env.RENDER_EXTERNAL_URL;
const IS_PROD = process.env.NODE_ENV === "production";
if (IS_PROD) {
  const problems = [];
  if ((process.env.SESSION_SECRET || "").length < 32) problems.push("SESSION_SECRET precisa ter pelo menos 32 caracteres aleatórios");
  if ((process.env.ADMIN_PASSWORD || "").length < 12) problems.push("ADMIN_PASSWORD precisa ter pelo menos 12 caracteres");
  if (!/^https:\/\//.test(process.env.PUBLIC_URL || "")) problems.push("PUBLIC_URL precisa começar com https://");
  if (!/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL || "")) problems.push("DATABASE_URL precisa ser o endereço do banco (Supabase > Connect)");
  if (problems.length) { console.error("Configuração insegura:\n - " + problems.join("\n - ")); process.exit(1); }
  if (mp.enabled() && !mp.webhookSecured()) console.warn("MERCADO_PAGO_WEBHOOK_SECRET ausente: avisos do Mercado Pago serão recusados; a conciliação automática confirma os pagamentos.");
}

// Content-Security-Policy: diz ao navegador de onde a página pode carregar scripts, imagens e conexões.
// Se alguém conseguir injetar um código na página, o navegador não deixa ele mandar dados para fora nem carregar scripts de outro site.
// Painel: só scripts dos próprios arquivos (nenhum script embutido roda). Loja: ainda tem script embutido no index.html.
const CSP_BASE = ["default-src 'self'", "img-src 'self' data: blob:", "font-src 'self'", "style-src 'self' 'unsafe-inline'",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"];
const CSP_ADMIN = [...CSP_BASE, "script-src 'self'", "connect-src 'self'"].join("; ");
const CSP_SHOP = [...CSP_BASE, "script-src 'self' 'unsafe-inline'", "connect-src 'self' https://viacep.com.br"].join("; ");
const cspFor = (req) => (/^\/(admin|api\/admin)(\/|$)/.test(req.path) ? CSP_ADMIN : CSP_SHOP) + (req.secure ? "; upgrade-insecure-requests" : "");

const app = express();
// Quantos proxies confiáveis ficam na frente do app (a hospedagem normalmente tem 1). Use 0 sem proxy.
app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY || "") ? Number(process.env.TRUST_PROXY) : 1);
app.disable("x-powered-by");
app.use(express.json({ limit: "200kb" }));
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (_req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("Content-Security-Policy", cspFor(_req));
  next();
});

const baseUrl = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  // Erros de validação (Error simples) são respostas normais ao cliente; só falhas inesperadas vão para o log.
  if (e.constructor !== Error || (e.status || 400) >= 500) console.error(e);
  if (res.headersSent) return console.error(e); // já respondeu: só registra (responder de novo derrubaria o processo)
  // Falha inesperada (banco, rede, bug): o detalhe fica só no log, o cliente vê uma mensagem genérica.
  const internal = e.constructor !== Error || (e.status || 400) >= 500;
  res.status(e.status || (internal ? 500 : 400)).json({ error: internal ? "Erro no servidor. Tente de novo em instantes." : e.message || "Erro" });
});
const clip = (v, n) => String(v ?? "").trim().slice(0, n);

// Limite simples por IP para rotas públicas que gravam no banco.
const hits = new Map();
function throttle(max, windowMs) {
  return (req, res, next) => {
    // Chave pela rota (ex.: /api/pagamento-teste/:pid), não pelo caminho: trocar o id não zera o limite.
    const route = req.route ? req.baseUrl + req.route.path : req.path;
    const k = route + "|" + req.ip, now = Date.now();
    const h = (hits.get(k) || []).filter((t) => now - t < windowMs);
    if (h.length >= max) return res.status(429).json({ error: "Muitas tentativas. Tente de novo em instantes." });
    h.push(now); hits.set(k, h); next();
  };
}
// Limpa registros antigos do limitador para a memória não crescer sem limite.
setInterval(() => {
  const now = Date.now();
  for (const [k, h] of hits) if (!h.length || now - h[h.length - 1] > 3600e3) hits.delete(k);
}, 10 * 60e3).unref();

// ---------- Loja (público) ----------
const PUBLIC_SETTINGS = ["welcome_coupon_percent", "whatsapp", "perfume_prices", "kit_prices", "gift_threshold", "profiles", "pickup_enabled", "pickup_text", "local_delivery_enabled", "local_delivery_price", "local_delivery_text", "legal_name", "legal_doc", "legal_address", "contact_email", "instagram"];

// Pix no site: automático pelo Mercado Pago (o pagamento é confirmado sozinho) quando há credenciais;
// senão, direto na chave Pix da loja (a loja confirma no painel).
const pixMode = () => (mp.enabled() ? "mp" : pix.enabled() ? "manual" : null);
const storeName = () => (settings().legal_name || "FINE IMPORTS").toUpperCase().slice(0, 40);
// Código e QR Code de um pedido em Pix (busca no Mercado Pago ou monta com a chave da loja).
async function pixOfOrder(o) {
  if (o.pay_method === "pix_mp") {
    const code = mp.pixCodeOf(await mp.getPayment(o.mp_payment_id));
    if (!code) throw new Error("Não foi possível recuperar o Pix deste pedido");
    return { code, svg: await pix.qrSvg(code), name: storeName(), amount: o.total, auto: true };
  }
  return { ...(await pix.forOrder(o)), auto: false };
}

// Resposta leve para o "despertador" da loja (ver keepAwake abaixo): não toca no banco.
app.get("/api/ping", (req, res) => res.set("Cache-Control", "no-store").status(204).end());

app.get("/api/catalog", wrap(async (req, res) => {
  const s = settings();
  const products = (await all("SELECT * FROM products WHERE active = 1 ORDER BY sort, code")).map(rowToProduct);
  // Modo de teste: sem credenciais do Mercado Pago, só o dono logado no painel vê o pagamento pelo site.
  const testing = mp.simulation() && auth.isAdmin(req);
  const card = mp.enabled() || testing, pixOn = !!pixMode();
  res.setHeader("Cache-Control", testing ? "private, no-store" : "no-cache");
  res.json({
    settings: { ...Object.fromEntries(PUBLIC_SETTINGS.map((k) => [k, s[k]])), online_payment: card || pixOn, pay_card: card, pay_pix: pixOn, pix_auto: pixMode() === "mp", payment_test: testing && card, require_account: s.require_account !== false, local_delivery_enabled: s.local_delivery_enabled !== false, local_delivery_price: Number(s.local_delivery_price ?? 7), shipping_quotes: !!process.env.MELHOR_ENVIO_TOKEN, similar_ai: similar.enabled(), welcome_coupon_percent: couponPercent(), leads_api: true, consent_text: customers.CONSENT_TEXT, consent_version: customers.CONSENT_VERSION },
    products: products.map(({ active, sort, ...p }) => p),
  });
}));

// Quiz: perfume que não está na nossa lista (public/perfume-match.js) é identificado pela IA, se estiver ligada.
app.get("/api/similar", throttle(12, 60 * 60e3), wrap(async (req, res) => {
  res.set("Cache-Control", "no-store").json(await similar.lookup(clip(req.query.q, 60)));
}));

app.post("/api/shipping", throttle(40, 60e3), wrap(async (req, res) => {
  const { items } = await priceCart(req.body?.items);
  res.json({ options: await quoteShipping(req.body?.cep, items) });
}));

function newPublicId() {
  return crypto.randomBytes(5).toString("hex").toUpperCase(); // ex.: 9F3A1C07B2
}
const ORDER_COLS = ["public_id", "channel", "status", "customer_name", "email", "phone", "cep", "address", "shipping_name", "shipping_price", "subtotal", "total", "gift_code", "items", "notes", "customer_id", "coupon", "discount", "pay_method"];
const insertOrder = (o) => run(`INSERT INTO orders (${ORDER_COLS.join(", ")}) VALUES (${ORDER_COLS.map(() => "?").join(", ")})`, ...ORDER_COLS.map((k) => o[k] ?? null));

// Cupom de boas-vindas: o desconto é sempre calculado aqui, nunca vem do navegador.
const couponPercent = () => {
  const v = settings().welcome_coupon_percent;
  const n = v === undefined ? 10 : Number(v); // padrão: 10% (lojas criadas antes desta opção)
  return n > 0 && n <= 50 ? n : 0;
};
async function couponDiscount(code, subtotal, { required = false, buyer = null, admin = false } = {}) {
  // Cupom promocional (aba "Cupons" do painel): vale para qualquer cliente, dentro das regras do cupom.
  const promo = code ? await coupons.find(code) : null;
  if (promo) {
    const r = await coupons.check(promo, subtotal, buyer || {}, { admin });
    if (r.error && required) throw new Error(r.error);
    return { customer_id: null, coupon: promo.code, discount: r.discount, test: !!r.test && !r.error };
  }
  const pct = couponPercent();
  const c = code ? await customers.findCoupon(code) : null;
  // Só vale na primeira compra: o banco confere se o dono do cupom (ou este e-mail/WhatsApp) já tem pedido pago.
  const firstBuy = c && !(await customers.hasPaidOrders({ customer_id: c.customer_id, ...(buyer || {}) }));
  if (code && required) {
    if (!c || !pct) throw new Error("Cupom inválido");
    if (!c.usable) throw new Error("Esse cupom já foi usado");
    if (buyer && !(await customers.sameBuyer(c.customer_id, buyer))) throw new Error("Esse cupom é pessoal: use o mesmo WhatsApp ou e-mail do cadastro");
    if (!firstBuy) throw new Error("O cupom de boas-vindas vale só na primeira compra");
  }
  if (!c) return { customer_id: null, coupon: null, discount: 0 };
  return { customer_id: c.customer_id, coupon: c.code, discount: c.usable && firstBuy && pct ? round(subtotal * pct / 100) : 0 };
}

app.post("/api/checkout", throttle(10, 60e3), wrap(async (req, res) => {
  const testing = mp.simulation() && auth.isAdmin(req);
  const b = req.body || {};
  const me = await accounts.current(req);
  if (!me && accounts.required()) return res.status(401).json({ error: "Entre ou crie sua conta para finalizar a compra.", account: true });
  // Pix: copia e cola na própria tela (Mercado Pago automático ou chave da loja). Cartão: página do Mercado Pago.
  const mode = pixMode();
  const method = b.method === "pix" ? (mode === "mp" ? "pix_mp" : "pix") : "card";
  // Cupom de teste (100% grátis, só com o painel logado): não passa pelo pagamento, então não depende do Pix ou cartão estar ligado.
  const freeTest = !!(b.coupon && auth.isAdmin(req) && (await coupons.find(b.coupon))?.test_only);
  if (!freeTest && b.method === "pix" && !mode) throw new Error("Pix pelo site ainda não está disponível. Escolha cartão ou finalize pelo WhatsApp.");
  if (!freeTest && method === "card" && !mp.enabled() && !testing) throw new Error(mode ? "Pagamento com cartão ainda não está disponível. Escolha Pix ou finalize pelo WhatsApp." : "Pagamento online ainda não está disponível. Finalize pelo WhatsApp.");
  const { items, subtotal, gift } = await priceCart(b.items, b.gift);
  const name = clip(b.name, 80), email = clip(b.email, 120), phone = clip(b.phone, 30).replace(/[^\d+() -]/g, "");
  if (name.length < 3) throw new Error("Informe seu nome completo");
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Informe um e-mail válido");
  if (phone.replace(/\D/g, "").length < 10) throw new Error("Informe um telefone com DDD");

  const options = await quoteShipping(b.cep, items);
  const ship = options.find((o) => o.id === String(b.shipping));
  if (!ship) throw new Error("Escolha a forma de entrega");
  if (ship.id === "local" && !isLocalCep(b.cep)) throw new Error("A entrega é só para Maceió. Confira o CEP ou finalize pelo WhatsApp para combinar o frete.");
  const a = b.address || {};
  const address = ship.id === "pickup" ? null : {
    street: clip(a.street, 120), number: clip(a.number, 20), complement: clip(a.complement, 60),
    district: clip(a.district, 60), city: clip(a.city, 60), uf: clip(a.uf, 2).toUpperCase(),
  };
  if (address && (!address.street || !address.number || !address.city || !address.uf)) throw new Error("Preencha o endereço de entrega");

  const cup = await couponDiscount(b.coupon, subtotal, { required: !!b.coupon, buyer: { email, phone, ...(me ? { customer_id: me.id } : {}) }, admin: auth.isAdmin(req) });
  // Cliente entra no cadastro (a "conta" dele na loja); só recebe campanhas se marcou o aceite.
  let customerId = cup.customer_id;
  if (me) {
    // Logado: o pedido fica na conta dele (o telefone/e-mail digitados no pedido podem ser outros, ex.: presente).
    customerId = me.id;
    await bags.clear(me.id);
    await run("UPDATE customers SET orders = orders + 1, last_order_at = now(), consent = CASE WHEN ? THEN 1 ELSE consent END, consent_at = CASE WHEN ? AND consent = 0 THEN now() ELSE consent_at END, updated_at = now() WHERE id = ?", b.marketing === true, b.marketing === true, me.id);
  } else {
    try { customerId = (await customers.upsert({ name, phone, email, city: address?.city }, { source: "checkout", consent: b.marketing === true, order: true })).id; }
    catch (e) { console.error("cadastro no checkout:", e.message); }
  }
  const order = {
    public_id: newPublicId(), channel: testing && method === "card" ? "teste" : "online", status: "aguardando_pagamento", pay_method: method,
    customer_name: name, email, phone, cep: String(b.cep || "").replace(/\D/g, "") || null,
    address: address && JSON.stringify(address), shipping_name: ship.name, shipping_price: ship.price,
    subtotal, total: round(subtotal - cup.discount + ship.price), gift_code: gift, items: JSON.stringify(items), notes: clip(b.notes, 500) || null,
    customer_id: customerId, coupon: cup.discount ? cup.coupon : null, discount: cup.discount,
  };
  if (cup.test) {
    // Pedido de teste grátis: já sai "pago" (canal teste, não conta como venda nem no controle) e dispara os e-mails, para conferir o fluxo.
    Object.assign(order, { channel: "teste", status: "pago", pay_method: "teste", discount: round(subtotal + ship.price), total: 0, notes: `Pedido de teste (cupom ${cup.coupon})${order.notes ? " · " + order.notes : ""}` });
    await insertOrder(order);
    res.json({ order: order.public_id, total: 0, free: true });
    notify.orderReceived({ ...order, items }, baseUrl(req));
    notify.orderPaid({ ...order, items }, baseUrl(req));
    return;
  }
  await insertOrder(order);
  if (method === "pix_mp") {
    // Pix automático: o Mercado Pago gera o código; quando o cliente paga, o aviso (webhook) confirma o pedido.
    let pay;
    try { pay = await mp.createPixPayment(order, baseUrl(req)); }
    catch (e) { await run("UPDATE orders SET status = 'cancelado', updated_at = now() WHERE public_id = ?", order.public_id); throw e; }
    // Grava o pagamento antes de conferir o código: se o Pix vier sem código, o pedido sai como cancelado
    // (em vez de ficar "aguardando pagamento" para sempre no painel).
    await run("UPDATE orders SET mp_payment_id = ?, mp_status = ? WHERE public_id = ?", pay.id, pay.status, order.public_id);
    if (!pay.code) {
      await run("UPDATE orders SET status = 'cancelado', updated_at = now() WHERE public_id = ?", order.public_id);
      throw new Error("O Mercado Pago não gerou o Pix. Tente de novo ou escolha outra forma de pagamento.");
    }
    res.json({ order: order.public_id, total: order.total, pix: { code: pay.code, svg: await pix.qrSvg(pay.code), name: storeName(), amount: order.total, auto: true } });
    notify.orderReceived({ ...order, items }, baseUrl(req), { pix: true });
    return;
  }
  if (method === "pix") {
    const p = await pix.forOrder(order);
    res.json({ order: order.public_id, total: order.total, pix: { ...p, auto: false } });
    // Avisos por e-mail (loja: conferir o Pix; cliente: "recebemos seu pedido", sem o código). Nunca derrubam a resposta.
    notify.orderReceived({ ...order, items }, baseUrl(req), { pix: true, manual: true });
    return;
  }
  const pref = await mp.createPreference({ ...order, items }, baseUrl(req), { cardOnly: !!pixMode() });
  await run("UPDATE orders SET mp_preference = ? WHERE public_id = ?", pref.id, order.public_id);
  res.json({ url: pref.url, order: order.public_id, total: order.total });
  notify.orderReceived({ ...order, items }, baseUrl(req)); // "Recebemos seu pedido" (depois de responder)
}));

// Pedido enviado pelo WhatsApp: fica registrado no painel como "a confirmar".
app.post("/api/orders/whatsapp", throttle(20, 60 * 60e3), wrap(async (req, res) => {
  const me = await accounts.current(req);
  if (!me && accounts.required()) return res.status(401).json({ error: "Entre ou crie sua conta para finalizar a compra.", account: true });
  const { items, subtotal, gift } = await priceCart(req.body?.items, req.body?.gift);
  const id = newPublicId();
  // Cliente com cupom: o pedido fica ligado à conta dele (o desconto só vale se o cupom ainda não foi usado).
  const cup = await couponDiscount(req.body?.coupon, subtotal, { buyer: me ? { customer_id: me.id, email: me.email, phone: me.phone } : null, admin: auth.isAdmin(req) });
  const order = {
    public_id: id, channel: cup.test ? "teste" : "whatsapp", status: "whatsapp", customer_name: me?.name || null, email: me?.email || null, phone: me?.phone || null, cep: null,
    address: null, shipping_name: null, shipping_price: 0, subtotal, total: round(subtotal - cup.discount), gift_code: gift, items: JSON.stringify(items), notes: null,
    customer_id: me?.id || cup.customer_id, coupon: cup.discount ? cup.coupon : null, discount: cup.discount,
  };
  await insertOrder(order);
  if (me) await bags.clear(me.id);
  res.json({ order: id });
  // Aviso por e-mail para a loja (depois de responder: o cliente não espera pelo e-mail).
  // Já respondemos: qualquer erro daqui em diante só vai para o log (não pode derrubar o servidor).
  try {
    const buyer = order.customer_id ? await one("SELECT name, phone, email FROM customers WHERE id = ?", order.customer_id) : null;
    notify.orderWhatsApp(order, buyer, baseUrl(req));
  } catch (e) { console.error("aviso do pedido pelo WhatsApp falhou:", e.message); }
}));

// ---------- Conta do cliente (cadastro com senha) ----------
const noStore = (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); };
// Voucher de boas-vindas para quem aceitou receber ofertas (o mesmo do Clube FINE).
async function welcomeCoupon(id) {
  const pct = couponPercent();
  if (!pct) return {};
  const c = await customers.ensureCoupon(id);
  return c.returning ? { returning: true } : { coupon: c.code, percent: pct, used: c.used };
}
app.get("/api/account", noStore, wrap(async (req, res) => res.json({ customer: accounts.view(await accounts.current(req)) })));
app.post("/api/account/signup", noStore, throttle(10, 60 * 60e3), wrap(async (req, res) => {
  const c = await accounts.signup(req.body || {});
  accounts.setSession(req, res, c);
  res.json({ customer: accounts.view(c), ...(c.consent ? await welcomeCoupon(c.id) : {}) });
  notify.newSignup({ name: c.name, phone: c.phone, email: c.email, offers: !!c.consent }, baseUrl(req)); // depois de responder
}));
app.post("/api/account/login", noStore, throttle(15, 10 * 60e3), wrap(async (req, res) => {
  const c = await accounts.login(req.body || {});
  accounts.setSession(req, res, c);
  res.json({ customer: accounts.view(c) });
}));
app.post("/api/account/logout", noStore, (_req, res) => { accounts.clearSession(res); res.json({ ok: true }); });
const signedIn = wrap(async (req, res, next) => {
  req.customer = await accounts.current(req);
  if (!req.customer) return res.status(401).json({ error: "Entre na sua conta", account: true });
  next();
});
app.put("/api/account/bag", noStore, throttle(120, 60e3), signedIn, wrap(async (req, res) => res.json(await bags.save(req.customer.id, req.body?.items))));
app.put("/api/account/favorites", noStore, throttle(120, 60e3), signedIn, wrap(async (req, res) => res.json({ favorites: await accounts.saveFavorites(req.customer, req.body?.favorites) })));
app.post("/api/account/offers", noStore, throttle(10, 60 * 60e3), signedIn, wrap(async (req, res) => {
  // Aceite para receber ofertas, dado depois do cadastro (ex.: na seção Clube FINE). Libera o voucher.
  await customers.upsert({ name: req.customer.name, phone: req.customer.phone, email: req.customer.email }, { source: "cadastro", consent: true });
  res.json({ ok: true, ...(await welcomeCoupon(req.customer.id)) });
}));
app.post("/api/account/password", noStore, throttle(10, 60 * 60e3), signedIn, wrap(async (req, res) => {
  const c = await accounts.changePassword(req.customer, req.body || {});
  accounts.setSession(req, res, c);
  res.json({ ok: true });
}));

// Cadastro do Clube FINE (formulário da loja). Exige o aceite explícito.
app.post("/api/leads", throttle(8, 60 * 60e3), wrap(async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // campo invisível: preenchido só por robôs
  if (b.consent !== true) throw new Error("Marque o aceite para receber as ofertas");
  const { id, created, account, sameContact } = await customers.upsert(b, { source: "cadastro", consent: true });
  if (created) { const n = await one("SELECT name, phone, email FROM customers WHERE id = ?", id); notify.newSignup({ ...n, offers: true }, baseUrl(req), { kind: "clube" }); }
  const pct = couponPercent();
  if (!pct) return res.json({ ok: true });
  // Cadastro que já existia: o voucher (pessoal) só aparece para quem informou o mesmo WhatsApp e e-mail,
  // e nunca para uma conta com senha (o dono vê o voucher entrando na conta). Assim ninguém pega o código de outra pessoa só pelo WhatsApp.
  if (!created && (account || !sameContact)) return res.json({ ok: true });
  const c = await customers.ensureCoupon(id);
  // Cliente que já comprou: sem voucher novo (o de boas-vindas é só para a primeira compra).
  if (c.returning) return res.json({ ok: true, returning: true });
  res.json({ ok: true, coupon: c.code, percent: pct, used: c.used });
}));

// O navegador pergunta se o voucher guardado ainda vale (só sim/não; não revela de quem é o código).
app.get("/api/coupon", throttle(60, 60 * 60e3), wrap(async (req, res) => {
  const promo = await coupons.find(String(req.query.code || "").slice(0, 20));
  if (promo) {
    const me = await accounts.current(req);
    const r = await coupons.check(promo, null, me ? { customer_id: me.id, email: me.email, phone: me.phone } : {}, { admin: auth.isAdmin(req) });
    // Cupom de teste para quem não é do painel: responde como código inexistente.
    if (promo.test_only && !auth.isAdmin(req)) return res.set("Cache-Control", "no-store").json({ usable: false });
    return res.set("Cache-Control", "no-store").json({ usable: !r.error, reason: r.error || undefined, promo: { ...coupons.view(promo), test: promo.test_only || undefined } });
  }
  const c = await customers.findCoupon(String(req.query.code || "").slice(0, 20));
  const usable = !!(c && c.usable && couponPercent() && !(await customers.hasPaidOrders({ customer_id: c.customer_id })));
  res.set("Cache-Control", "no-store").json({ usable });
}));

// Pix automático esperando pagamento: enquanto a tela do cliente consulta o pedido, o site também confere
// no Mercado Pago (no máximo a cada 15 s por pedido), para confirmar mesmo se o aviso automático atrasar.
const lastPixCheck = new Map();
app.get("/api/orders/:pid", throttle(120, 60e3), wrap(async (req, res) => {
  const pid = String(req.params.pid).toUpperCase().slice(0, 20);
  const q = () => one("SELECT public_id, status, total, created_at, shipping_name, pay_method, channel FROM orders WHERE public_id = ?", pid);
  let o = await q();
  if (!o) return res.status(404).json({ error: "Pedido não encontrado" });
  // Vale também para o cartão: quando o cliente volta do Mercado Pago, o pedido já aparece pago (e os e-mails saem) sem esperar o aviso.
  if ((o.pay_method === "pix_mp" || (o.pay_method === "card" && o.channel === "online")) && o.status === "aguardando_pagamento" && mp.enabled() && Date.now() - (lastPixCheck.get(pid) || 0) > 15e3) {
    lastPixCheck.set(pid, Date.now());
    if (lastPixCheck.size > 5000) lastPixCheck.clear();
    // Cartão: o Mercado Pago devolve o cliente com o número do pagamento (payment_id). Consultar esse pagamento direto
    // é instantâneo; a busca por pedido pode demorar alguns segundos para achar o pagamento novo.
    const payId = /^\d{6,20}$/.test(String(req.query.payment_id || "")) ? String(req.query.payment_id) : null;
    try {
      const r = payId ? await applyPayment(payId).catch(() => null) : null;
      if (r && r.order === pid) o = await q(); else if (await syncOrder(pid)) o = await q();
    } catch (e) { console.error("consulta do pagamento", pid, e.message); }
  }
  delete o.channel;
  res.set("Cache-Control", "no-store").json(o);
}));

// Pix de um pedido que ainda espera pagamento (para o cliente que fechou a tela poder pagar depois).
app.get("/api/orders/:pid/pix", throttle(60, 60e3), wrap(async (req, res) => {
  const o = await one("SELECT public_id, status, total, pay_method, mp_payment_id FROM orders WHERE public_id = ?", String(req.params.pid).toUpperCase().slice(0, 20));
  if (!o || !["pix", "pix_mp"].includes(o.pay_method)) return res.status(404).json({ error: "Pedido não encontrado" });
  if (o.status !== "aguardando_pagamento") return res.status(409).json({ error: "Este pedido não está aguardando pagamento" });
  res.set("Cache-Control", "no-store").json(await pixOfOrder(o));
}));

// Mapeia o status do pagamento no Mercado Pago para o status do pedido.
const MP_STATUS = { approved: "pago", authorized: "pago", rejected: "cancelado", cancelled: "cancelado", refunded: "reembolsado", charged_back: "reembolsado" };

// Cupom já gasto por outro pedido pago (voucher de uso único, ou cupom promocional esgotado / já usado por este cliente).
const couponConflict = async (o) => !!(o.coupon && o.discount > 0 && o.channel !== "teste" &&
  (await customers.couponUsedByOther(o.coupon, o.public_id) || await coupons.overLimit(o)));
// Cupom conta como usado quando o pedido é pago; volta a valer se o pedido for cancelado.
async function syncCoupon(order, status) {
  if (!order.coupon || order.channel === "teste") return;
  if (["pago", "verificar_valor", "enviado", "entregue"].includes(status)) await customers.markCouponUsed(order.coupon, order.public_id);
  if (["cancelado", "reembolsado"].includes(status)) await customers.releaseCoupon(order.coupon, order.public_id);
}
async function applyPayment(paymentId) {
  const pay = await mp.getPayment(paymentId);
  // Trava o pedido enquanto aplica o pagamento: dois avisos do Mercado Pago ao mesmo tempo não se atropelam.
  return tx(async () => {
  const order = await one("SELECT * FROM orders WHERE public_id = ? FOR UPDATE", String(pay.external_reference || ""));
  if (!order) return null;
  let status = MP_STATUS[pay.status] || order.status;
  if (status === "pago" && Math.abs(Number(pay.transaction_amount) - order.total) > 0.01) {
    console.error(`Valor divergente no pedido ${order.public_id}: pago ${pay.transaction_amount}, esperado ${order.total}`);
    status = "verificar_valor";
  }
  // Voucher de boas-vindas é de uso único: se o cliente abriu dois pedidos com o cupom e pagou os dois,
  // o segundo vai para conferência em vez de passar com desconto em dobro.
  if (status === "pago" && order.status !== "pago" && await couponConflict(order)) {
    console.error(`Cupom ${order.coupon} já usado em outro pedido; ${order.public_id} vai para conferência`);
    status = "verificar_valor";
  }
  // Não rebaixa pedidos que a loja já marcou como enviados/entregues.
  if (["enviado", "entregue"].includes(order.status) && status === "pago") status = order.status;
  // Uma tentativa recusada não cancela um pedido que já foi pago por outro pagamento.
  if (order.status === "pago" && status === "cancelado") status = order.status;
  await run("UPDATE orders SET status = ?, mp_payment_id = ?, mp_status = ?, updated_at = now() WHERE id = ?", status, String(pay.id), pay.status, order.id);
  await syncCoupon(order, status);
  // Avisa por e-mail só na primeira vez que o pedido vira "pago".
  if (status === "pago" && order.status !== "pago") notify.orderPaid({ ...order, status }, (process.env.PUBLIC_URL || "").replace(/\/$/, ""));
  return { order: order.public_id, status };
  });
}

// Escolhe o pagamento que vale para o pedido: um aprovado prevalece sobre tentativas recusadas.
async function syncOrder(publicId) {
  const pays = await mp.searchPayments(publicId);
  if (!pays.length) return null;
  const pick = pays.find((p) => p.status === "approved") || pays[0];
  return applyPayment(pick.id);
}

// Conciliação automática: a cada 10 minutos reconsulta pedidos aguardando pagamento (últimos 3 dias),
// para nenhum pagamento ficar sem baixa se um aviso do Mercado Pago se perder.
async function reconcilePending() {
  if (!mp.enabled()) return;
  // Pedidos em Pix direto não passam pelo Mercado Pago: a loja confirma no painel.
  const pending = await all("SELECT public_id FROM orders WHERE channel = 'online' AND status = 'aguardando_pagamento' AND coalesce(pay_method, '') <> 'pix' AND created_at > now() - interval '3 days'");
  for (const { public_id } of pending) {
    try { await syncOrder(public_id); } catch (e) { console.error("conciliação", public_id, e.message); }
  }
  // Cartão: o link de pagamento do Mercado Pago vence em 3 dias. Pedido sem nenhuma tentativa de pagamento depois disso
  // é cliente que desistiu: vira "cancelado" para não ficar parado como "aguardando pagamento" no painel.
  const stale = await all("SELECT public_id FROM orders WHERE channel = 'online' AND status = 'aguardando_pagamento' AND pay_method = 'card' AND created_at < now() - interval '3 days 1 hour' AND created_at > now() - interval '30 days'");
  for (const { public_id } of stale) {
    try {
      if (await syncOrder(public_id)) continue; // havia pagamento: o status dele vale
      await run("UPDATE orders SET status = 'cancelado', mp_status = 'expirado', updated_at = now() WHERE public_id = ? AND status = 'aguardando_pagamento'", public_id);
    } catch (e) { console.error("conciliação", public_id, e.message); }
  }
}

app.post("/api/webhooks/mercadopago", wrap(async (req, res) => {
  const type = req.body?.type || req.query.type || req.query.topic;
  const id = req.body?.data?.id || req.query["data.id"] || req.query.id;
  if (type !== "payment" || !id) return res.sendStatus(200);
  if (!mp.validSignature(req, req.query["data.id"] || id)) return res.sendStatus(401);
  await applyPayment(id);
  res.sendStatus(200);
}));

// ---------- Pagamento de teste (enquanto não há credenciais do Mercado Pago) ----------
// Página que faz o papel do Mercado Pago: o dono escolhe aprovar, recusar ou deixar pendente,
// e o resultado passa pelo mesmo applyPayment do pagamento real. Só abre para quem está logado no painel.
app.get("/pagamento-teste", wrap(async (req, res) => {
  if (!mp.simulation() || !auth.isAdmin(req)) return res.redirect("/");
  const o = await one("SELECT public_id, total, status, channel FROM orders WHERE public_id = ?", clip(req.query.pedido, 20).toUpperCase());
  if (!o || o.channel !== "teste") return res.status(404).type("html").send(legal.simplePage("Pedido de teste não encontrado", "<p><a href='/'>Voltar para a loja</a></p>", settings()));
  res.type("html").send(legal.testPaymentPage(o, settings()));
}));
app.post("/api/pagamento-teste/:pid", throttle(30, 60e3), wrap(async (req, res) => {
  if (!mp.simulation() || !auth.isAdmin(req)) return res.status(403).json({ error: "Disponível só no modo de teste, para quem está logado no painel" });
  const o = await one("SELECT * FROM orders WHERE public_id = ?", clip(req.params.pid, 20).toUpperCase());
  if (!o || o.channel !== "teste") return res.status(404).json({ error: "Pedido de teste não encontrado" });
  const pay = mp.simulatePayment(o, req.body?.result);
  const r = await applyPayment(pay.id);
  res.json({ ...r, redirect: `/?pedido=${o.public_id}&collection_status=${pay.status}` });
}));

// ---------- Painel administrativo ----------
const admin = express.Router();
admin.post("/login", throttle(20, 60e3), auth.login);
admin.post("/logout", auth.logout);
admin.get("/me", (req, res) => res.json({ admin: auth.isAdmin(req) }));
admin.use(auth.requireAdmin);

const ORDER_STATUSES = ["whatsapp", "aguardando_pagamento", "pago", "verificar_valor", "enviado", "entregue", "cancelado", "reembolsado"];
const parseOrder = (o) => o && { ...o, items: JSON.parse(o.items), address: o.address ? JSON.parse(o.address) : null };

// "Hoje" e "mês" no horário de Maceió (o banco guarda em UTC).
const TZ = "America/Maceio";
let lastReconcile = 0;
admin.get("/summary", wrap(async (_req, res) => {
  // Abrir o painel também confere no Mercado Pago os pedidos ainda sem confirmação (no máximo 1 vez por minuto).
  if (Date.now() - lastReconcile > 60e3) { lastReconcile = Date.now(); reconcilePending().catch((e) => console.error("conciliação:", e.message)); }
  const paid = "status IN ('pago','enviado','entregue') AND channel <> 'teste'";
  const r = await one(`SELECT
      COUNT(*) FILTER (WHERE ${paid} AND (created_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date) AS today_n,
      COALESCE(SUM(total) FILTER (WHERE ${paid} AND (created_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date), 0) AS today_total,
      COUNT(*) FILTER (WHERE ${paid} AND date_trunc('month', created_at AT TIME ZONE '${TZ}') = date_trunc('month', now() AT TIME ZONE '${TZ}')) AS month_n,
      COALESCE(SUM(total) FILTER (WHERE ${paid} AND date_trunc('month', created_at AT TIME ZONE '${TZ}') = date_trunc('month', now() AT TIME ZONE '${TZ}')), 0) AS month_total,
      COUNT(*) FILTER (WHERE status IN ('pago','verificar_valor') AND channel <> 'teste') AS to_ship,
      COUNT(*) FILTER (WHERE status = 'whatsapp' AND created_at > now() - interval '7 days') AS whatsapp_open
    FROM orders`);
  res.json({
    abandoned: await bags.count(),
    winback: await winback.count(),
    visits_today: await visits.todayCount(),
    today: { n: r.today_n, total: r.today_total },
    month: { n: r.month_n, total: r.month_total },
    to_ship: r.to_ship,
    whatsapp_open: r.whatsapp_open,
    online_payment: mp.enabled(),
    pix_enabled: pix.enabled(),
    pix_waiting: Number((await one("SELECT COUNT(*) AS n FROM orders WHERE pay_method = 'pix' AND status = 'aguardando_pagamento'")).n),
    shipping_quotes: !!process.env.MELHOR_ENVIO_TOKEN,
    webhook_secured: mp.webhookSecured(),
    email_notifications: notify.enabled() && !!process.env.NOTIFY_EMAIL,
    legal_missing: legal.missingLegal(settings()),
  });
}));

admin.get("/orders", wrap(async (req, res) => {
  const where = [], args = [];
  if (ORDER_STATUSES.includes(req.query.status)) { where.push("o.status = ?"); args.push(req.query.status); }
  if (req.query.q) { where.push("(o.public_id ILIKE ? OR o.customer_name ILIKE ? OR o.email ILIKE ? OR o.phone LIKE ? OR c.name ILIKE ? OR c.phone LIKE ?)"); const t = `%${clip(req.query.q, 60)}%`; args.push(t, t, t, t, t, t); }
  // Pedido pelo WhatsApp não traz nome/contato; se veio de um cliente com voucher, mostra os dados do cadastro.
  const rows = await all(`SELECT o.*, coalesce(o.customer_name, c.name) AS customer_name, coalesce(o.email, c.email) AS email,
      coalesce(o.phone, c.phone) AS phone FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY o.id DESC LIMIT 300`, ...args);
  res.json(rows.map(parseOrder));
}));

const orderById = (id) => (Number.isSafeInteger(Number(id)) ? one("SELECT * FROM orders WHERE id = ?", Number(id)) : null);
admin.patch("/orders/:id", wrap(async (req, res) => {
  const o = await orderById(req.params.id);
  if (!o) return res.status(404).json({ error: "Pedido não encontrado" });
  const status = req.body?.status ?? o.status;
  if (!ORDER_STATUSES.includes(status)) return res.status(400).json({ error: "Status inválido" });
  const notes = req.body?.notes !== undefined ? clip(req.body.notes, 2000) : o.notes;
  await run("UPDATE orders SET status = ?, notes = ?, updated_at = now() WHERE id = ?", status, notes, o.id);
  await syncCoupon(o, status);
  res.json(parseOrder(await orderById(o.id)));
}));

// Reconsulta no Mercado Pago (útil se um aviso de pagamento se perdeu).
admin.post("/orders/:id/sync", wrap(async (req, res) => {
  const o = await orderById(req.params.id);
  if (!o) return res.status(404).json({ error: "Pedido não encontrado" });
  if (o.channel === "whatsapp") throw new Error("Pedido feito pelo WhatsApp: não há pagamento online");
  if (o.pay_method === "pix") throw new Error("Pedido em Pix direto: confira no app do banco e use \"Confirmar Pix recebido\"");
  if (!(await syncOrder(o.public_id))) throw new Error("Nenhum pagamento encontrado no Mercado Pago para este pedido");
  res.json(parseOrder(await orderById(o.id)));
}));

// Pix direto: a loja viu o dinheiro no app do banco e confirma o pedido (vira "pago", conta o cupom e avisa por e-mail).
admin.post("/orders/:id/confirm-pix", wrap(async (req, res) => {
  const r = await tx(async () => {
    const o = Number.isSafeInteger(Number(req.params.id)) ? await one("SELECT * FROM orders WHERE id = ? FOR UPDATE", Number(req.params.id)) : null;
    if (!o) return null;
    if (o.pay_method !== "pix") throw new Error("Este pedido não é de Pix direto");
    if (o.status !== "aguardando_pagamento") throw new Error("Este pedido não está aguardando pagamento");
    let status = "pago";
    // Voucher de uso único já usado em outro pedido pago: vai para conferência, como no Mercado Pago.
    if (await couponConflict(o)) status = "verificar_valor";
    await run("UPDATE orders SET status = ?, mp_status = 'pix_confirmado', updated_at = now() WHERE id = ?", status, o.id);
    await syncCoupon(o, status);
    if (status === "pago") notify.orderPaid({ ...o, status }, (process.env.PUBLIC_URL || "").replace(/\/$/, ""));
    return o.id;
  });
  if (!r) return res.status(404).json({ error: "Pedido não encontrado" });
  res.json(parseOrder(await orderById(r)));
}));

admin.get("/products", wrap(async (_req, res) => {
  res.json((await all("SELECT * FROM products ORDER BY sort, code")).map(rowToProduct));
}));

const CATEGORIES = ["perfume", "hidratante", "gloss", "kit"];
function productFromBody(b, existing = {}) {
  const p = {
    code: existing.code || clip(b.code, 20).toUpperCase(),
    category: existing.category || b.category,
    gender: (b.gender ?? existing.gender) === "M" || (b.gender ?? existing.gender) === "F" ? (b.gender ?? existing.gender) : null,
    name: clip(b.name ?? existing.name, 120),
    subtitle: clip(b.subtitle ?? existing.subtitle, 120) || null,
    brand: clip(b.brand ?? existing.brand, 80) || null,
    description: clip(b.description ?? existing.description, 2000) || null,
    size: clip(b.size ?? existing.size, 30) || null,
    price: b.price === undefined ? existing.price ?? null : b.price === "" || b.price === null ? null : round(Number(b.price)),
    image: clip(b.image ?? existing.image, 300) || null,
    photo: clip(b.photo ?? existing.photo, 300) || null,
    extra: JSON.stringify(b.extra && typeof b.extra === "object" ? b.extra : existing.extra || {}),
    active: b.active === undefined ? (existing.active ?? true ? 1 : 0) : b.active ? 1 : 0,
    sort: Number.isFinite(Number(b.sort)) ? Math.floor(Number(b.sort)) : existing.sort ?? 999,
  };
  if (!/^[A-Z0-9-]{2,20}$/.test(p.code)) throw new Error("Código inválido (use letras, números e hífen)");
  if (!CATEGORIES.includes(p.category)) throw new Error("Categoria inválida");
  if (!p.name) throw new Error("Informe o nome");
  if (p.price !== null && !(p.price > 0)) throw new Error("Preço inválido");
  if ((p.category === "hidratante" || p.category === "gloss") && !p.price) throw new Error("Informe o preço");
  if (p.category === "perfume" && !p.gender) throw new Error("Escolha masculino ou feminino");
  for (const u of [p.image, p.photo]) if (u && !/^\/(img|perfumes|uploads)\/[\w.-]+$/.test(u)) throw new Error("Imagem inválida");
  return p;
}

admin.post("/products", wrap(async (req, res) => {
  const p = productFromBody(req.body || {});
  if (await one("SELECT 1 FROM products WHERE code = ?", p.code)) throw new Error("Já existe um produto com esse código");
  await run(`INSERT INTO products (code, category, gender, name, subtitle, brand, description, size, price, image, photo, extra, active, sort)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, p.code, p.category, p.gender, p.name, p.subtitle, p.brand, p.description, p.size, p.price, p.image, p.photo, p.extra, p.active, p.sort);
  res.json(rowToProduct(await one("SELECT * FROM products WHERE code = ?", p.code)));
}));

admin.put("/products/:code", wrap(async (req, res) => {
  const ex = rowToProduct(await one("SELECT * FROM products WHERE code = ?", req.params.code));
  if (!ex) return res.status(404).json({ error: "Produto não encontrado" });
  const p = productFromBody(req.body || {}, ex);
  await run(`UPDATE products SET gender=?, name=?, subtitle=?, brand=?, description=?, size=?, price=?, image=?, photo=?, extra=?, active=?, sort=? WHERE code=?`,
    p.gender, p.name, p.subtitle, p.brand, p.description, p.size, p.price, p.image, p.photo, p.extra, p.active, p.sort, p.code);
  res.json(rowToProduct(await one("SELECT * FROM products WHERE code = ?", p.code)));
}));

admin.delete("/products/:code", wrap(async (req, res) => {
  await run("DELETE FROM products WHERE code = ?", req.params.code);
  res.json({ ok: true });
}));

const EDITABLE_SETTINGS = {
  whatsapp: (v) => { const d = String(v).replace(/\D/g, ""); if (d.length < 12) throw new Error("WhatsApp: use DDI + DDD + número, ex.: 5582993813588"); return d; },
  perfume_prices: priceTable, kit_prices: priceTable,
  gift_threshold: (v) => { const n = Number(v); if (!(n >= 0)) throw new Error("Valor do brinde inválido"); return round(n); },
  origin_cep: (v) => { const d = String(v).replace(/\D/g, ""); if (d.length !== 8) throw new Error("CEP de origem inválido"); return d; },
  pickup_enabled: (v) => !!v,
  welcome_coupon_percent: (v) => { const n = Number(v); if (!(n >= 0 && n <= 50)) throw new Error("Cupom de boas-vindas: use de 0 a 50%"); return round(n); },
  pickup_text: (v) => clip(v, 120),
  local_delivery_enabled: (v) => !!v,
  local_delivery_price: (v) => { const n = Number(v); if (!(n >= 0 && n <= 500)) throw new Error("Preço da entrega inválido"); return round(n); },
  local_delivery_text: (v) => clip(v, 120),
  legal_name: (v) => clip(v, 120),
  legal_doc: (v) => {
    const d = String(v || "").replace(/\D/g, "");
    if (d && d.length !== 11 && d.length !== 14) throw new Error("CPF deve ter 11 dígitos e CNPJ 14 dígitos");
    return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : "";
  },
  legal_address: (v) => clip(v, 200),
  pix_key: (v) => pix.normalizeKey(clip(v, 80)),
  require_account: (v) => v !== false,
  pix_name: (v) => clip(v, 60),
  pix_city: (v) => clip(v, 40),
  // Instagram da loja: aceita @fineimports, fineimports ou o link do perfil; guarda só o nome de usuário.
  instagram: (v) => {
    const h = String(v || "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");
    if (h && !/^[A-Za-z0-9._]{1,30}$/.test(h)) throw new Error("Instagram: use o nome de usuário, ex.: @fineimports");
    return h;
  },
  contact_email: (v) => { const e = clip(v, 120); if (e && !/^\S+@\S+\.\S+$/.test(e)) throw new Error("E-mail de contato inválido"); return e; },
  profiles: (v) => { if (!v || typeof v !== "object") throw new Error("Perfis inválidos"); return Object.fromEntries(Object.entries(v).map(([k, list]) => [clip(k, 30), (Array.isArray(list) ? list : []).map((c) => clip(c, 20).toUpperCase())])); },
};
function priceTable(v) {
  const out = {};
  for (const size of ["15 ML", "50 ML", "100 ML"]) { const n = round(Number(v?.[size])); if (!(n > 0)) throw new Error(`Preço inválido para ${size}`); out[size] = n; }
  return out;
}
admin.get("/settings", (_req, res) => res.json(settings()));
admin.put("/settings", wrap(async (req, res) => {
  const clean = {};
  for (const [k, v] of Object.entries(req.body || {})) if (EDITABLE_SETTINGS[k]) clean[k] = EDITABLE_SETTINGS[k](v);
  await tx(async () => { for (const [k, v] of Object.entries(clean)) await setSetting(k, v); });
  res.json(settings());
}));

// Envio de foto: corpo da requisição é a própria imagem (até 5 MB).
const IMG_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAGIC = { jpg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47], webp: [0x52, 0x49, 0x46, 0x46] };
admin.post("/upload", express.raw({ type: Object.keys(IMG_TYPES), limit: "5mb" }), wrap(async (req, res) => {
  const type = req.get("content-type"), ext = IMG_TYPES[type];
  if (!ext || !Buffer.isBuffer(req.body) || !MAGIC[ext].every((b, i) => req.body[i] === b)) return res.status(400).json({ error: "Envie uma imagem JPG, PNG ou WEBP" });
  const file = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
  // Guarda no banco (não se perde se a hospedagem apagar o disco).
  await run("INSERT INTO uploads (name, type, data) VALUES (?, ?, ?)", file, type, req.body);
  res.json({ url: `/uploads/${file}` });
}));

// Download de uma cópia do banco de dados (pedidos, produtos e configurações).
admin.get("/customers", wrap(async (req, res) => res.json({ stats: await customers.stats(), customers: await customers.list(req.query) })));
admin.get("/customers.csv", wrap(async (req, res) => {
  const rows = await customers.list({ ...req.query, filter: "ativos", limit: 5000 });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="clientes-fineimports-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(customers.csv(rows));
}));
admin.get("/customers/:id", wrap(async (req, res) => {
  const c = await customers.get(req.params.id);
  if (!c) return res.status(404).json({ error: "Cliente não encontrado" });
  res.json(c);
}));
admin.post("/customers", wrap(async (req, res) => {
  // Cadastro feito pela loja (ex.: cliente do balcão). O aceite precisa ter sido dado pela pessoa.
  res.json(await customers.upsert(req.body || {}, { source: "admin", consent: req.body?.consent === true }));
}));
// Cliente esqueceu a senha (pediu pelo WhatsApp): o painel gera uma senha provisória, mostrada uma única vez.
admin.post("/customers/:id/password", wrap(async (req, res) => {
  const pw = await accounts.resetPassword(req.params.id);
  if (!pw) return res.status(404).json({ error: "Cliente não encontrado" });
  res.json({ password: pw });
}));
admin.delete("/customers/:id", wrap(async (req, res) => {
  if (!(await customers.remove(req.params.id))) return res.status(404).json({ error: "Cliente não encontrado" });
  res.json({ ok: true });
}));

// Controle de vendas (aba "Vendas" do painel).
// Cupons promocionais (aba "Cupons").
// Sacolas esquecidas (clientes logados que deixaram produtos na sacola e não fizeram pedido).
admin.get("/visits", wrap(async (_req, res) => res.json(await visits.stats())));
admin.get("/abandoned", wrap(async (_req, res) => res.json(await bags.list())));
admin.delete("/abandoned/:id", wrap(async (req, res) => { await bags.clear(Number(req.params.id) || 0); res.json({ ok: true }); }));
// Chamar de volta: clientes que pararam de comprar (?days=30|45|60|90). POST marca como chamado/dispensado (sai da lista por 30 dias).
admin.get("/winback", wrap(async (req, res) => res.json(await winback.list(req.query.days))));
admin.post("/winback/:id", wrap(async (req, res) => { await winback.mark(Number(req.params.id) || 0); res.json({ ok: true }); }));
admin.get("/coupons", wrap(async (_req, res) => res.json(await coupons.list())));
admin.post("/coupons", wrap(async (req, res) => res.json({ id: await coupons.create(req.body || {}) })));
admin.put("/coupons/:id", wrap(async (req, res) => { await coupons.update(req.params.id, req.body || {}); res.json({ ok: true }); }));
admin.delete("/coupons/:id", wrap(async (req, res) => { await coupons.remove(req.params.id); res.json({ ok: true }); }));
admin.get("/sales", wrap(async (_req, res) => res.json(await sales.list())));
admin.post("/sales", wrap(async (req, res) => res.json(await sales.create(req.body || {}))));
admin.put("/sales/:id", wrap(async (req, res) => {
  const s = await sales.update(req.params.id, req.body || {});
  if (!s) return res.status(404).json({ error: "Venda não encontrada" });
  res.json(s);
}));
admin.delete("/sales/:id", wrap(async (req, res) => {
  if (!(await sales.remove(req.params.id))) return res.status(404).json({ error: "Venda não encontrada" });
  res.json({ ok: true });
}));
admin.put("/sales-config", wrap(async (req, res) => res.json(await sales.saveConfig(req.body || {}))));
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
admin.post("/sales/import", express.raw({ type: () => true, limit: "10mb" }), wrap(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body[0] !== 0x50 || req.body[1] !== 0x4b) return res.status(400).json({ error: "Envie o arquivo da planilha (.xlsx)" });
  res.json(await sales.importXlsx(req.body));
}));
admin.get("/sales.xlsx", wrap(async (_req, res) => {
  const buf = await sales.exportXlsx();
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Disposition", `attachment; filename="FINE_Imports_Controle_de_Vendas_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(Buffer.from(buf));
}));

// Situação do pagamento pelo site (para o painel mostrar o que falta).
admin.get("/payments", wrap(async (_req, res) => res.json({
  mode: mp.enabled() ? (mp.sandbox() ? "sandbox" : "producao") : "teste",
  pix: pix.receiver(),
  webhook_secured: mp.webhookSecured(),
  public_url: (process.env.PUBLIC_URL || "").replace(/\/$/, ""),
  test_orders: Number((await one("SELECT COUNT(*) AS n FROM orders WHERE channel = 'teste'")).n),
})));
admin.delete("/test-orders", wrap(async (_req, res) => res.json({ removed: (await run("DELETE FROM orders WHERE channel = 'teste'")).changes })));

// Botão "Enviar e-mail de teste": mostra no painel o motivo exato se o aviso de pedido não chega.
admin.post("/test-email", throttle(6, 60 * 60e3), wrap(async (_req, res) => res.json(await notify.testEmail())));

admin.get("/backup", wrap(async (_req, res) => {
  const file = await backup.snapshot();
  res.download(file, `fineimports-${new Date().toISOString().slice(0, 10)}.json.gz`, () => fs.rm(file, { force: true }, () => {}));
}));

app.use("/api/admin", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
app.use("/api/admin", admin);
app.use("/api", (_req, res) => res.status(404).json({ error: "Não encontrado" }));

// ---------- Arquivos ----------
// Páginas legais (dados editáveis no painel > Configurações).
app.get("/privacidade", (_req, res) => res.type("html").send(legal.privacy(settings())));
app.get("/trocas", (_req, res) => res.type("html").send(legal.returns(settings())));
app.get("/termos", (_req, res) => res.type("html").send(legal.terms(settings())));
app.get("/cookies", (_req, res) => res.type("html").send(legal.cookies(settings())));
// SEO: robots.txt e sitemap.xml usam o endereço atual (funcionam igual depois de trocar para o domínio próprio).
app.get("/robots.txt", (req, res) => res.type("text/plain").send(
  `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nDisallow: /pagamento-teste\n\nSitemap: ${baseUrl(req)}/sitemap.xml\n`));
app.get("/sitemap.xml", (req, res) => {
  const b = baseUrl(req);
  const urls = ["/", "/quiz", "/termos", "/privacidade", "/cookies", "/trocas"].map((u) => `<url><loc>${b}${u}</loc></url>`).join("");
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
});
app.get("/descadastrar", wrap(async (req, res) => {
  const ok = await customers.unsubscribe(req.query.t);
  res.status(ok ? 200 : 404).type("html").send(legal.unsubscribed(settings(), ok));
}));

const longCache = { maxAge: "30d" };
// Fotos enviadas pelo painel: primeiro as antigas, que estão no disco; depois as do banco.
app.use("/uploads", express.static(path.join(DATA_DIR, "uploads"), longCache));
app.get("/uploads/:file", wrap(async (req, res, next) => {
  if (!/^[\w.-]+$/.test(req.params.file)) return next();
  const u = await one("SELECT type, data FROM uploads WHERE name = ?", req.params.file);
  if (!u) return next();
  res.set("Cache-Control", "public, max-age=2592000, immutable").type(u.type).send(u.data);
}));
app.use("/img", express.static(path.join(__dirname, "public", "img"), longCache));
// Fontes nunca mudam de conteúdo (arquivo novo = nome novo): ficam guardadas no aparelho por 30 dias.
app.use("/fonts", express.static(path.join(__dirname, "public", "fonts"), longCache));
app.use("/perfumes", express.static(path.join(__dirname, "public", "perfumes"), longCache));
app.use("/admin", express.static(path.join(__dirname, "admin"), { maxAge: 0 }));
// Página inicial: troca __BASE__ pelo endereço da loja (prévia do link no WhatsApp/Instagram precisa de endereço completo).
let indexHtml = null;
// /quiz abre a loja já no quiz "Descubra seu perfume" (link para stories/bio).
app.get(["/", "/index.html", "/quiz"], (req, res, next) => {
  try { indexHtml ??= fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8"); } catch { return next(); }
  // Conta a visita (não conta o dono logado no painel, para não inflar os números).
  if (!auth.isAdmin(req)) visits.record(req, req.path === "/quiz" ? "/quiz" : "/");
  res.set("Cache-Control", "public, max-age=300").type("html").send(indexHtml.replaceAll("__BASE__", baseUrl(req).replace(/[^\w.:/-]/g, "")));
});
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));
// Endereço que não existe (link digitado errado ou antigo): página da loja com caminho de volta, em vez de "Cannot GET".
app.use((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") return res.status(404).json({ error: "Não encontrado" });
  res.status(404).type("html").send(legal.simplePage("Página não encontrada",
    "<p>Esse endereço não existe ou mudou de lugar.</p><p><a href='/'>Ver os perfumes da loja</a> · <a href='/quiz'>Descobrir meu perfume</a></p>", settings()));
});

// Plano grátis do Render: sem visitas por 15 minutos a loja "dorme" e o próximo cliente vê a tela
// "Service waking up" por ~50 segundos. A própria loja chama o seu endereço público a cada 10 minutos
// (passa pelo Render como uma visita de fora), então nunca fica 15 minutos parada. O Render informa o
// endereço em RENDER_EXTERNAL_URL; fora do Render (no computador, nos testes) isso fica desligado.
function keepAwake(base = process.env.RENDER_EXTERNAL_URL, every = 10 * 60e3) {
  if (!base) return null;
  const url = base.replace(/\/+$/, "") + "/api/ping";
  const ping = () => fetch(url, { signal: AbortSignal.timeout(30e3) }).catch((e) => console.error("despertador:", e.message));
  return setInterval(ping, every).unref();
}

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  init().then(() => {
    app.listen(PORT, () => console.log(`FINE Imports rodando em http://localhost:${PORT}  (painel: /admin)`));
    backup.schedule();
    // Fim do frasco: e-mail para a loja quando um cliente deve estar terminando o perfume.
    refill.schedule();
    // Apaga os códigos de visitante dos dias anteriores mesmo sem ninguém abrir o painel.
    setInterval(() => visits.cleanup().catch((e) => console.error("visitas:", e.message)), 60 * 60e3).unref();
    setInterval(() => reconcilePending().catch((e) => console.error("conciliação:", e.message)), 10 * 60e3).unref();
    // O plano grátis dorme: ao acordar, confere logo os pagamentos que chegaram enquanto o servidor estava parado.
    setTimeout(() => reconcilePending().catch((e) => console.error("conciliação:", e.message)), 20e3).unref();
    keepAwake();
  }).catch((e) => { console.error("Não foi possível conectar ao banco de dados:", e.message); process.exit(1); });
}
module.exports = { app, init, applyPayment, reconcilePending, keepAwake };
