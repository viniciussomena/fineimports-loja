"use strict";
try { process.loadEnvFile?.(".env"); } catch { /* sem .env: usa as variáveis do ambiente */ }

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const { db, DATA_DIR, settings, setSetting, rowToProduct, seedIfEmpty } = require("./src/db");
const { priceCart, quoteShipping, round } = require("./src/shop");
const mp = require("./src/mercadopago");
const auth = require("./src/auth");
const legal = require("./src/legal");
const backup = require("./src/backup");
const notify = require("./src/notify");
const customers = require("./src/customers");

// Em produção, o servidor se recusa a subir com configuração insegura.
const IS_PROD = process.env.NODE_ENV === "production";
if (IS_PROD) {
  const problems = [];
  if ((process.env.SESSION_SECRET || "").length < 32) problems.push("SESSION_SECRET precisa ter pelo menos 32 caracteres aleatórios");
  if ((process.env.ADMIN_PASSWORD || "").length < 12) problems.push("ADMIN_PASSWORD precisa ter pelo menos 12 caracteres");
  if (!/^https:\/\//.test(process.env.PUBLIC_URL || "")) problems.push("PUBLIC_URL precisa começar com https://");
  if (problems.length) { console.error("Configuração insegura:\n - " + problems.join("\n - ")); process.exit(1); }
  if (mp.enabled() && !mp.webhookSecured()) console.warn("MERCADO_PAGO_WEBHOOK_SECRET ausente: avisos do Mercado Pago serão recusados; a conciliação automática confirma os pagamentos.");
}

seedIfEmpty();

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
  next();
});

const baseUrl = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  // Erros de validação (Error simples) são respostas normais ao cliente; só falhas inesperadas vão para o log.
  if (e.constructor !== Error || (e.status || 400) >= 500) console.error(e);
  res.status(e.status || 400).json({ error: e.message || "Erro" });
});
const clip = (v, n) => String(v ?? "").trim().slice(0, n);

// Limite simples por IP para rotas públicas que gravam no banco.
const hits = new Map();
function throttle(max, windowMs) {
  return (req, res, next) => {
    const k = req.path + "|" + req.ip, now = Date.now();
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
const PUBLIC_SETTINGS = ["welcome_coupon_percent", "whatsapp", "perfume_prices", "kit_prices", "gift_threshold", "profiles", "pickup_enabled", "pickup_text", "legal_name", "legal_doc", "legal_address", "contact_email"];

app.get("/api/catalog", (_req, res) => {
  const s = settings();
  const products = db.prepare("SELECT * FROM products WHERE active = 1 ORDER BY sort, code").all().map(rowToProduct);
  res.setHeader("Cache-Control", "no-cache");
  res.json({
    settings: { ...Object.fromEntries(PUBLIC_SETTINGS.map((k) => [k, s[k]])), online_payment: mp.enabled(), shipping_quotes: !!process.env.MELHOR_ENVIO_TOKEN, welcome_coupon_percent: couponPercent(), leads_api: true, consent_text: customers.CONSENT_TEXT, consent_version: customers.CONSENT_VERSION },
    products: products.map(({ active, sort, ...p }) => p),
  });
});

app.post("/api/shipping", throttle(40, 60e3), wrap(async (req, res) => {
  const { items } = priceCart(req.body?.items);
  res.json({ options: await quoteShipping(req.body?.cep, items) });
}));

function newPublicId() {
  return crypto.randomBytes(5).toString("hex").toUpperCase(); // ex.: 9F3A1C07B2
}
const insertOrder = db.prepare(`INSERT INTO orders
  (public_id, channel, status, customer_name, email, phone, cep, address, shipping_name, shipping_price, subtotal, total, gift_code, items, notes, customer_id, coupon, discount)
  VALUES (@public_id, @channel, @status, @customer_name, @email, @phone, @cep, @address, @shipping_name, @shipping_price, @subtotal, @total, @gift_code, @items, @notes, @customer_id, @coupon, @discount)`);

// Cupom de boas-vindas: o desconto é sempre calculado aqui, nunca vem do navegador.
const couponPercent = () => {
  const v = settings().welcome_coupon_percent;
  const n = v === undefined ? 10 : Number(v); // padrão: 10% (lojas criadas antes desta opção)
  return n > 0 && n <= 50 ? n : 0;
};
function couponDiscount(code, subtotal, { required = false, buyer = null } = {}) {
  const pct = couponPercent();
  const c = code ? customers.findCoupon(code) : null;
  // Só vale na primeira compra: o banco confere se o dono do cupom (ou este e-mail/WhatsApp) já tem pedido pago.
  const firstBuy = c && !customers.hasPaidOrders({ customer_id: c.customer_id, ...(buyer || {}) });
  if (code && required) {
    if (!c || !pct) throw new Error("Cupom inválido");
    if (!c.usable) throw new Error("Esse cupom já foi usado");
    if (buyer && !customers.sameBuyer(c.customer_id, buyer)) throw new Error("Esse cupom é pessoal: use o mesmo WhatsApp ou e-mail do cadastro");
    if (!firstBuy) throw new Error("O cupom de boas-vindas vale só na primeira compra");
  }
  if (!c) return { customer_id: null, coupon: null, discount: 0 };
  return { customer_id: c.customer_id, coupon: c.code, discount: c.usable && firstBuy && pct ? round(subtotal * pct / 100) : 0 };
}

app.post("/api/checkout", throttle(10, 60e3), wrap(async (req, res) => {
  if (!mp.enabled()) throw new Error("Pagamento online ainda não está disponível. Finalize pelo WhatsApp.");
  const b = req.body || {};
  const { items, subtotal, gift } = priceCart(b.items, b.gift);
  const name = clip(b.name, 80), email = clip(b.email, 120), phone = clip(b.phone, 30).replace(/[^\d+() -]/g, "");
  if (name.length < 3) throw new Error("Informe seu nome completo");
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Informe um e-mail válido");
  if (phone.replace(/\D/g, "").length < 10) throw new Error("Informe um telefone com DDD");

  const options = await quoteShipping(b.cep, items);
  const ship = options.find((o) => o.id === String(b.shipping));
  if (!ship) throw new Error("Escolha a forma de entrega");
  const a = b.address || {};
  const address = ship.id === "pickup" ? null : {
    street: clip(a.street, 120), number: clip(a.number, 20), complement: clip(a.complement, 60),
    district: clip(a.district, 60), city: clip(a.city, 60), uf: clip(a.uf, 2).toUpperCase(),
  };
  if (address && (!address.street || !address.number || !address.city || !address.uf)) throw new Error("Preencha o endereço de entrega");

  const cup = couponDiscount(b.coupon, subtotal, { required: !!b.coupon, buyer: { email, phone } });
  // Cliente entra no cadastro (a "conta" dele na loja); só recebe campanhas se marcou o aceite.
  let customerId = cup.customer_id;
  try { customerId = customers.upsert({ name, phone, email, city: address?.city }, { source: "checkout", consent: b.marketing === true, order: true }).id; }
  catch (e) { console.error("cadastro no checkout:", e.message); }
  const order = {
    public_id: newPublicId(), channel: "online", status: "aguardando_pagamento",
    customer_name: name, email, phone, cep: String(b.cep || "").replace(/\D/g, "") || null,
    address: address && JSON.stringify(address), shipping_name: ship.name, shipping_price: ship.price,
    subtotal, total: round(subtotal - cup.discount + ship.price), gift_code: gift, items: JSON.stringify(items), notes: clip(b.notes, 500) || null,
    customer_id: customerId, coupon: cup.discount ? cup.coupon : null, discount: cup.discount,
  };
  insertOrder.run(order);
  const pref = await mp.createPreference({ ...order, items }, baseUrl(req));
  db.prepare("UPDATE orders SET mp_preference = ? WHERE public_id = ?").run(pref.id, order.public_id);
  res.json({ url: pref.url, order: order.public_id, total: order.total });
}));

// Pedido enviado pelo WhatsApp: fica registrado no painel como "a confirmar".
app.post("/api/orders/whatsapp", throttle(20, 60 * 60e3), wrap(async (req, res) => {
  const { items, subtotal, gift } = priceCart(req.body?.items, req.body?.gift);
  const id = newPublicId();
  // Cliente com cupom: o pedido fica ligado à conta dele (o desconto só vale se o cupom ainda não foi usado).
  const cup = couponDiscount(req.body?.coupon, subtotal);
  insertOrder.run({
    public_id: id, channel: "whatsapp", status: "whatsapp", customer_name: null, email: null, phone: null, cep: null,
    address: null, shipping_name: null, shipping_price: 0, subtotal, total: round(subtotal - cup.discount), gift_code: gift, items: JSON.stringify(items), notes: null,
    customer_id: cup.customer_id, coupon: cup.discount ? cup.coupon : null, discount: cup.discount,
  });
  res.json({ order: id });
}));

// Cadastro do Clube FINE (formulário da loja). Exige o aceite explícito.
app.post("/api/leads", throttle(8, 60 * 60e3), wrap(async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // campo invisível: preenchido só por robôs
  if (b.consent !== true) throw new Error("Marque o aceite para receber as ofertas");
  const { id } = customers.upsert(b, { source: "cadastro", consent: true });
  const pct = couponPercent();
  if (!pct) return res.json({ ok: true });
  const c = customers.ensureCoupon(id);
  // Cliente que já comprou: sem voucher novo (o de boas-vindas é só para a primeira compra).
  if (c.returning) return res.json({ ok: true, returning: true });
  res.json({ ok: true, coupon: c.code, percent: pct, used: c.used });
}));

app.get("/api/orders/:pid", (req, res) => {
  const o = db.prepare("SELECT public_id, status, total, created_at, shipping_name FROM orders WHERE public_id = ?").get(String(req.params.pid).toUpperCase());
  if (!o) return res.status(404).json({ error: "Pedido não encontrado" });
  res.json(o);
});

// Mapeia o status do pagamento no Mercado Pago para o status do pedido.
const MP_STATUS = { approved: "pago", authorized: "pago", rejected: "cancelado", cancelled: "cancelado", refunded: "reembolsado", charged_back: "reembolsado" };

// Cupom conta como usado quando o pedido é pago; volta a valer se o pedido for cancelado.
function syncCoupon(order, status) {
  if (!order.coupon) return;
  if (["pago", "verificar_valor", "enviado", "entregue"].includes(status)) customers.markCouponUsed(order.coupon, order.public_id);
  if (["cancelado", "reembolsado"].includes(status)) customers.releaseCoupon(order.coupon, order.public_id);
}
async function applyPayment(paymentId) {
  const pay = await mp.getPayment(paymentId);
  const order = db.prepare("SELECT * FROM orders WHERE public_id = ?").get(String(pay.external_reference || ""));
  if (!order) return null;
  let status = MP_STATUS[pay.status] || order.status;
  if (status === "pago" && Math.abs(Number(pay.transaction_amount) - order.total) > 0.01) {
    console.error(`Valor divergente no pedido ${order.public_id}: pago ${pay.transaction_amount}, esperado ${order.total}`);
    status = "verificar_valor";
  }
  // Voucher de boas-vindas é de uso único: se o cliente abriu dois pedidos com o cupom e pagou os dois,
  // o segundo vai para conferência em vez de passar com desconto em dobro.
  if (status === "pago" && order.status !== "pago" && order.coupon && order.discount > 0 && customers.couponUsedByOther(order.coupon, order.public_id)) {
    console.error(`Cupom ${order.coupon} já usado em outro pedido; ${order.public_id} vai para conferência`);
    status = "verificar_valor";
  }
  // Não rebaixa pedidos que a loja já marcou como enviados/entregues.
  if (["enviado", "entregue"].includes(order.status) && status === "pago") status = order.status;
  // Uma tentativa recusada não cancela um pedido que já foi pago por outro pagamento.
  if (order.status === "pago" && status === "cancelado") status = order.status;
  db.prepare("UPDATE orders SET status = ?, mp_payment_id = ?, mp_status = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status, String(pay.id), pay.status, order.id);
  syncCoupon(order, status);
  // Avisa por e-mail só na primeira vez que o pedido vira "pago".
  if (status === "pago" && order.status !== "pago") notify.orderPaid({ ...order, status }, (process.env.PUBLIC_URL || "").replace(/\/$/, ""));
  return { order: order.public_id, status };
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
  const pending = db.prepare("SELECT public_id FROM orders WHERE channel = 'online' AND status = 'aguardando_pagamento' AND created_at > datetime('now','-3 days')").all();
  for (const { public_id } of pending) {
    try { await syncOrder(public_id); } catch (e) { console.error("conciliação", public_id, e.message); }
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

// ---------- Painel administrativo ----------
const admin = express.Router();
admin.post("/login", throttle(20, 60e3), auth.login);
admin.post("/logout", auth.logout);
admin.get("/me", (req, res) => res.json({ admin: auth.isAdmin(req) }));
admin.use(auth.requireAdmin);

const ORDER_STATUSES = ["whatsapp", "aguardando_pagamento", "pago", "verificar_valor", "enviado", "entregue", "cancelado", "reembolsado"];
const parseOrder = (o) => o && { ...o, items: JSON.parse(o.items), address: o.address ? JSON.parse(o.address) : null };

admin.get("/summary", (_req, res) => {
  const paid = "status IN ('pago','enviado','entregue')";
  const q = (where) => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) total FROM orders WHERE ${where}`).get();
  res.json({
    today: q(`${paid} AND date(created_at) = date('now')`),
    month: q(`${paid} AND strftime('%Y-%m', created_at) = strftime('%Y-%m','now')`),
    to_ship: q("status IN ('pago','verificar_valor')").n,
    whatsapp_open: q("status = 'whatsapp' AND created_at > datetime('now','-7 days')").n,
    online_payment: mp.enabled(),
    shipping_quotes: !!process.env.MELHOR_ENVIO_TOKEN,
    webhook_secured: mp.webhookSecured(),
    email_notifications: notify.enabled() && !!process.env.NOTIFY_EMAIL,
    legal_missing: legal.missingLegal(settings()),
  });
});

admin.get("/orders", (req, res) => {
  const where = [], args = [];
  if (ORDER_STATUSES.includes(req.query.status)) { where.push("o.status = ?"); args.push(req.query.status); }
  if (req.query.q) { where.push("(o.public_id LIKE ? OR o.customer_name LIKE ? OR o.email LIKE ? OR o.phone LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)"); const t = `%${clip(req.query.q, 60)}%`; args.push(t, t, t, t, t, t); }
  // Pedido pelo WhatsApp não traz nome/contato; se veio de um cliente com voucher, mostra os dados do cadastro.
  const rows = db.prepare(`SELECT o.*, coalesce(o.customer_name, c.name) AS customer_name, coalesce(o.email, c.email) AS email,
      coalesce(o.phone, c.phone) AS phone FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY o.id DESC LIMIT 300`).all(...args);
  res.json(rows.map(parseOrder));
});

admin.patch("/orders/:id", (req, res) => {
  const o = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(req.params.id));
  if (!o) return res.status(404).json({ error: "Pedido não encontrado" });
  const status = req.body?.status ?? o.status;
  if (!ORDER_STATUSES.includes(status)) return res.status(400).json({ error: "Status inválido" });
  const notes = req.body?.notes !== undefined ? clip(req.body.notes, 2000) : o.notes;
  db.prepare("UPDATE orders SET status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?").run(status, notes, o.id);
  syncCoupon(o, status);
  res.json(parseOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(o.id)));
});

// Reconsulta no Mercado Pago (útil se um aviso de pagamento se perdeu).
admin.post("/orders/:id/sync", wrap(async (req, res) => {
  const o = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(req.params.id));
  if (!o) return res.status(404).json({ error: "Pedido não encontrado" });
  if (o.channel !== "online") throw new Error("Pedido feito pelo WhatsApp: não há pagamento online");
  if (!(await syncOrder(o.public_id))) throw new Error("Nenhum pagamento encontrado no Mercado Pago para este pedido");
  res.json(parseOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(o.id)));
}));

admin.get("/products", (_req, res) => {
  res.json(db.prepare("SELECT * FROM products ORDER BY sort, code").all().map(rowToProduct));
});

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
  if (db.prepare("SELECT 1 FROM products WHERE code = ?").get(p.code)) throw new Error("Já existe um produto com esse código");
  db.prepare(`INSERT INTO products (code, category, gender, name, subtitle, brand, description, size, price, image, photo, extra, active, sort)
    VALUES (@code, @category, @gender, @name, @subtitle, @brand, @description, @size, @price, @image, @photo, @extra, @active, @sort)`).run(p);
  res.json(rowToProduct(db.prepare("SELECT * FROM products WHERE code = ?").get(p.code)));
}));

admin.put("/products/:code", wrap(async (req, res) => {
  const ex = rowToProduct(db.prepare("SELECT * FROM products WHERE code = ?").get(req.params.code));
  if (!ex) return res.status(404).json({ error: "Produto não encontrado" });
  const p = productFromBody(req.body || {}, ex);
  db.prepare(`UPDATE products SET gender=@gender, name=@name, subtitle=@subtitle, brand=@brand, description=@description, size=@size,
    price=@price, image=@image, photo=@photo, extra=@extra, active=@active, sort=@sort WHERE code=@code`).run(p);
  res.json(rowToProduct(db.prepare("SELECT * FROM products WHERE code = ?").get(p.code)));
}));

admin.delete("/products/:code", (req, res) => {
  db.prepare("DELETE FROM products WHERE code = ?").run(req.params.code);
  res.json({ ok: true });
});

const EDITABLE_SETTINGS = {
  whatsapp: (v) => { const d = String(v).replace(/\D/g, ""); if (d.length < 12) throw new Error("WhatsApp: use DDI + DDD + número, ex.: 5582993813588"); return d; },
  perfume_prices: priceTable, kit_prices: priceTable,
  gift_threshold: (v) => { const n = Number(v); if (!(n >= 0)) throw new Error("Valor do brinde inválido"); return round(n); },
  origin_cep: (v) => { const d = String(v).replace(/\D/g, ""); if (d.length !== 8) throw new Error("CEP de origem inválido"); return d; },
  pickup_enabled: (v) => !!v,
  welcome_coupon_percent: (v) => { const n = Number(v); if (!(n >= 0 && n <= 50)) throw new Error("Cupom de boas-vindas: use de 0 a 50%"); return round(n); },
  pickup_text: (v) => clip(v, 120),
  legal_name: (v) => clip(v, 120),
  legal_doc: (v) => {
    const d = String(v || "").replace(/\D/g, "");
    if (d && d.length !== 11 && d.length !== 14) throw new Error("CPF deve ter 11 dígitos e CNPJ 14 dígitos");
    return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : "";
  },
  legal_address: (v) => clip(v, 200),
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
  db.transaction(() => { for (const [k, v] of Object.entries(clean)) setSetting(k, v); })();
  res.json(settings());
}));

// Envio de foto: corpo da requisição é a própria imagem (até 5 MB).
const IMG_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAGIC = { jpg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47], webp: [0x52, 0x49, 0x46, 0x46] };
admin.post("/upload", express.raw({ type: Object.keys(IMG_TYPES), limit: "5mb" }), (req, res) => {
  const ext = IMG_TYPES[req.get("content-type")];
  if (!ext || !Buffer.isBuffer(req.body) || !MAGIC[ext].every((b, i) => req.body[i] === b)) return res.status(400).json({ error: "Envie uma imagem JPG, PNG ou WEBP" });
  const file = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, "uploads", file), req.body);
  res.json({ url: `/uploads/${file}` });
});

// Download de uma cópia do banco de dados (pedidos, produtos e configurações).
admin.get("/customers", (req, res) => res.json({ stats: customers.stats(), customers: customers.list(req.query) }));
admin.get("/customers.csv", (req, res) => {
  const rows = customers.list({ ...req.query, filter: "ativos", limit: 5000 });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="clientes-fineimports-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(customers.csv(rows));
});
admin.get("/customers/:id", (req, res) => {
  const c = customers.get(req.params.id);
  if (!c) return res.status(404).json({ error: "Cliente não encontrado" });
  res.json(c);
});
admin.post("/customers", wrap(async (req, res) => {
  // Cadastro feito pela loja (ex.: cliente do balcão). O aceite precisa ter sido dado pela pessoa.
  res.json(customers.upsert(req.body || {}, { source: "admin", consent: req.body?.consent === true }));
}));
admin.delete("/customers/:id", (req, res) => {
  if (!customers.remove(req.params.id)) return res.status(404).json({ error: "Cliente não encontrado" });
  res.json({ ok: true });
});

admin.get("/backup", wrap(async (_req, res) => {
  const file = await backup.snapshot();
  res.download(file, `fineimports-${new Date().toISOString().slice(0, 10)}.db`, () => fs.rm(file, { force: true }, () => {}));
}));

app.use("/api/admin", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
app.use("/api/admin", admin);
app.use("/api", (_req, res) => res.status(404).json({ error: "Não encontrado" }));

// ---------- Arquivos ----------
// Páginas legais (dados editáveis no painel > Configurações).
app.get("/privacidade", (_req, res) => res.type("html").send(legal.privacy(settings())));
app.get("/trocas", (_req, res) => res.type("html").send(legal.returns(settings())));
app.get("/descadastrar", (req, res) => {
  const ok = customers.unsubscribe(req.query.t);
  res.status(ok ? 200 : 404).type("html").send(legal.unsubscribed(settings(), ok));
});

const longCache = { maxAge: "30d" };
app.use("/uploads", express.static(path.join(DATA_DIR, "uploads"), longCache));
app.use("/img", express.static(path.join(__dirname, "public", "img"), longCache));
app.use("/perfumes", express.static(path.join(__dirname, "public", "perfumes"), longCache));
app.use("/admin", express.static(path.join(__dirname, "admin"), { maxAge: 0 }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`FINE Imports rodando em http://localhost:${PORT}  (painel: /admin)`));
  backup.schedule();
  setInterval(() => reconcilePending().catch((e) => console.error("conciliação:", e.message)), 10 * 60e3).unref();
}
module.exports = { app, applyPayment, reconcilePending };
