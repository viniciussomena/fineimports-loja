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
process.env.RESEND_API_KEY = "re_teste";
process.env.EMAIL_FROM = "loja@loja.exemplo";
process.env.NOTIFY_EMAIL = "dono@loja.exemplo";

// Mercado Pago falso: guarda as preferências e responde pagamentos conforme `payments`.
const prefs = [];
const emails = [];
const payments = {};
const realFetch = global.fetch;
global.fetch = async (url, init) => {
  const u = String(url);
  if (u === "https://api.resend.com/emails") { emails.push(JSON.parse(init.body)); return Response.json({ id: "e" + emails.length }); }
  if (!u.startsWith("https://api.mercadopago.com")) return realFetch(url, init);
  if (u.endsWith("/checkout/preferences")) {
    prefs.push(JSON.parse(init.body));
    return Response.json({ id: "pref-" + prefs.length, init_point: "https://mp/real", sandbox_init_point: "https://mp/sandbox" });
  }
  const sm = /\/v1\/payments\/search\?external_reference=(\w+)/.exec(u);
  if (sm) return Response.json({ results: Object.values(payments).filter((p) => p.external_reference === sm[1]) });
  const m = /\/v1\/payments\/(\w+)$/.exec(u);
  if (m && payments[m[1]]) return Response.json(payments[m[1]]);
  return Response.json({}, { status: 404 });
};

const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { app, reconcilePending } = require("../server");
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

async function login() {
  const r = await post("/api/admin/login", { password: "senha-teste" });
  return r.headers.get("set-cookie").split(";")[0];
}

test("pedido pago dispara e-mail para a loja e para o cliente, uma única vez", async () => {
  const { order, total } = await (await post("/api/checkout", { ...customer, items: [{ code: "M43", size: "15 ML", q: 1 }] })).json();
  payments["333"] = { id: 333, status: "approved", external_reference: order, transaction_amount: total };
  const before = emails.length;
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "333" } });
  await new Promise((r) => setTimeout(r, 50));
  const sent = emails.slice(before);
  assert.deepEqual(sent.map((e) => e.to[0]).sort(), ["dono@loja.exemplo", "maria@exemplo.com"]);
  assert.match(sent[0].subject, new RegExp(order));
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "333" } });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(emails.length, before + 2, "não pode reenviar e-mail para pedido já pago");
});

test("conciliação automática dá baixa em pagamento cujo aviso se perdeu", async () => {
  const { order, total } = await (await post("/api/checkout", { ...customer, items: [{ code: "F35", size: "15 ML", q: 1 }] })).json();
  payments["444"] = { id: 444, status: "approved", external_reference: order, transaction_amount: total };
  await reconcilePending();
  const st = await (await realFetch(`${base}/api/orders/${order}`)).json();
  assert.equal(st.status, "pago");
});

test("em produção, webhook sem segredo configurado é recusado; com segredo, só aceita assinatura válida", async () => {
  process.env.NODE_ENV = "production";
  try {
    assert.equal((await post("/api/webhooks/mercadopago?data.id=444&type=payment", { type: "payment", data: { id: "444" } })).status, 401);
    process.env.MERCADO_PAGO_WEBHOOK_SECRET = "segredo";
    const ts = "1700000000", reqId = "req-1";
    const v1 = crypto.createHmac("sha256", "segredo").update(`id:444;request-id:${reqId};ts:${ts};`).digest("hex");
    const bad = await post("/api/webhooks/mercadopago?data.id=444&type=payment", { type: "payment", data: { id: "444" } }, { "x-signature": `ts=${ts},v1=${"0".repeat(64)}`, "x-request-id": reqId });
    assert.equal(bad.status, 401);
    const good = await post("/api/webhooks/mercadopago?data.id=444&type=payment", { type: "payment", data: { id: "444" } }, { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": reqId });
    assert.equal(good.status, 200);
  } finally { delete process.env.NODE_ENV; delete process.env.MERCADO_PAGO_WEBHOOK_SECRET; }
});

test("cabeçalhos de segurança e HSTS atrás de HTTPS", async () => {
  const r = await realFetch(base + "/", { headers: { "X-Forwarded-Proto": "https" } });
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.match(r.headers.get("strict-transport-security") || "", /max-age=31536000/);
  const a = await realFetch(base + "/api/admin/me");
  assert.equal(a.headers.get("cache-control"), "no-store");
});

test("páginas legais mostram os dados da loja preenchidos no painel", async () => {
  const cookie = await login();
  const put = (body) => realFetch(base + "/api/admin/settings", { method: "PUT", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await put({ legal_doc: "123" })).status, 400);
  const ok = await put({ legal_name: "FINE Imports Ltda", legal_doc: "12345678000195", legal_address: "Rua A, 1, Maceió/AL", contact_email: "contato@loja.exemplo" });
  assert.equal((await ok.json()).legal_doc, "12.345.678/0001-95");
  const priv = await (await realFetch(base + "/privacidade")).text();
  assert.match(priv, /FINE Imports Ltda/); assert.match(priv, /12\.345\.678\/0001-95/); assert.match(priv, /LGPD|13\.709/);
  const trocas = await (await realFetch(base + "/trocas")).text();
  assert.match(trocas, /7 dias/); assert.match(trocas, /contato@loja\.exemplo/);
  const sum = await (await realFetch(base + "/api/admin/summary", { headers: { cookie } })).json();
  assert.equal(sum.legal_missing, false);
});

test("painel baixa uma cópia válida do banco de dados", async () => {
  const cookie = await login();
  const r = await realFetch(base + "/api/admin/backup", { headers: { cookie } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 15).toString(), "SQLite format 3");
  assert.equal((await realFetch(base + "/api/admin/backup")).status, 401);
});

test("em produção, o servidor não sobe com senha fraca ou sem HTTPS", () => {
  const r = spawnSync(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 10000,
    env: { ...process.env, NODE_ENV: "production", ADMIN_PASSWORD: "123", SESSION_SECRET: "curto", PUBLIC_URL: "http://x", DATA_DIR: tmp, PORT: "0" },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ADMIN_PASSWORD/); assert.match(r.stderr, /SESSION_SECRET/); assert.match(r.stderr, /PUBLIC_URL/);
});
