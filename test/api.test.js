"use strict";
// Testes da API com banco temporário e Mercado Pago simulado (nenhuma chamada real é feita).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fine-"));
process.env.DATA_DIR = tmp;
process.env.ADMIN_PASSWORD = "senha-teste";
process.env.SESSION_SECRET = "s".repeat(32);
process.env.MERCADO_PAGO_ACCESS_TOKEN = "TEST-123";
process.env.PUBLIC_URL = "https://loja.exemplo";

// Mercado Pago falso: guarda as preferências e responde pagamentos conforme `payments`.
const prefs = [];
const payments = {};
const realFetch = global.fetch;
global.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith("https://api.mercadopago.com")) return realFetch(url, init);
  if (u.endsWith("/checkout/preferences")) {
    prefs.push(JSON.parse(init.body));
    return Response.json({ id: "pref-" + prefs.length, init_point: "https://mp/real", sandbox_init_point: "https://mp/sandbox" });
  }
  const m = /\/v1\/payments\/(\w+)$/.exec(u);
  if (m && payments[m[1]]) return Response.json(payments[m[1]]);
  return Response.json({}, { status: 404 });
};

const { app } = require("../server");
let server, base;
test.before(() => new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const post = (p, body, headers = {}) => realFetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const customer = { name: "Maria Teste", email: "maria@exemplo.com", phone: "82 99999-0000", shipping: "pickup" };

test("catálogo traz os produtos migrados e as configurações públicas", async () => {
  const r = await (await realFetch(base + "/api/catalog")).json();
  assert.equal(r.products.length, 78);
  assert.equal(r.settings.whatsapp, "5582993813588");
  assert.equal(r.settings.online_payment, true);
  assert.ok(!("origin_cep" in r.settings));
});

test("checkout recalcula preços no servidor e ignora preço vindo do navegador", async () => {
  const r = await post("/api/checkout", { ...customer, items: [{ code: "M51", size: "100 ML", q: 2, price: 1 }, { code: "K-F44", size: "15 ML", q: 1 }], gift: "F22" });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(body.total, 160 * 2 + 109.9);
  assert.equal(body.url, "https://mp/sandbox");
  const pref = prefs.at(-1);
  assert.equal(pref.external_reference, body.order);
  assert.equal(pref.notification_url, "https://loja.exemplo/api/webhooks/mercadopago");
  assert.deepEqual(pref.items.map((i) => i.unit_price), [160, 109.9]);
});

test("rejeita item inexistente, tamanho inválido e hidratante sem fragrância", async () => {
  for (const items of [[{ code: "X99", size: "15 ML", q: 1 }], [{ code: "M51", size: "200 ML", q: 1 }], [{ code: "H-gold", q: 1 }]]) {
    const r = await post("/api/checkout", { ...customer, items });
    assert.equal(r.status, 400);
  }
  const ok = await post("/api/checkout", { ...customer, items: [{ code: "H-gold", variant: "F44", q: 1 }] });
  assert.equal(ok.status, 200);
});

test("webhook marca o pedido como pago só depois de consultar o Mercado Pago", async () => {
  const { order, total } = await (await post("/api/checkout", { ...customer, items: [{ code: "F44", size: "50 ML", q: 1 }] })).json();
  payments["111"] = { id: 111, status: "approved", external_reference: order, transaction_amount: total };
  const w = await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "111" } });
  assert.equal(w.status, 200);
  const st = await (await realFetch(`${base}/api/orders/${order}`)).json();
  assert.equal(st.status, "pago");
});

test("pagamento com valor diferente do pedido fica para verificação", async () => {
  const { order } = await (await post("/api/checkout", { ...customer, items: [{ code: "F44", size: "100 ML", q: 1 }] })).json();
  payments["222"] = { id: 222, status: "approved", external_reference: order, transaction_amount: 1 };
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "222" } });
  const st = await (await realFetch(`${base}/api/orders/${order}`)).json();
  assert.equal(st.status, "verificar_valor");
});

test("pedido pelo WhatsApp fica registrado", async () => {
  const r = await post("/api/orders/whatsapp", { items: [{ code: "L01", q: 3 }] });
  assert.equal(r.status, 200);
});

test("painel exige login e permite editar preço", async () => {
  assert.equal((await realFetch(base + "/api/admin/orders")).status, 401);
  assert.equal((await post("/api/admin/login", { password: "errada" })).status, 401);
  const login = await post("/api/admin/login", { password: "senha-teste" });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const orders = await (await realFetch(base + "/api/admin/orders", { headers: { cookie } })).json();
  assert.ok(orders.length >= 4);
  const put = await realFetch(base + "/api/admin/settings", { method: "PUT", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ perfume_prices: { "15 ML": 45, "50 ML": 120, "100 ML": 160 } }) });
  assert.equal(put.status, 200);
  const r = await (await post("/api/checkout", { ...customer, items: [{ code: "M01", size: "15 ML", q: 1 }] })).json();
  assert.equal(r.total, 45);
});
