"use strict";
// Testes da API com banco temporário e Mercado Pago simulado (nenhuma chamada real é feita).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fine-"));
process.env.DATA_DIR = tmp;
// Banco Postgres só para o teste (criado agora e apagado no fim). Padrão: Postgres local na porta 5433.
const PG_ADMIN = process.env.TEST_DATABASE_URL || "postgres://postgres@127.0.0.1:5433/postgres";
const TEST_DB = "fine_test_" + process.pid;
process.env.DATABASE_URL = PG_ADMIN.replace(/\/[^/]*$/, "/" + TEST_DB);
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
const pixCreated = [];
const aiCalls = [];
let aiReply;
const realFetch = global.fetch;
global.fetch = async (url, init) => {
  const u = String(url);
  if (u === "https://api.resend.com/emails") { emails.push(JSON.parse(init.body)); return Response.json({ id: "e" + emails.length }); }
  if (u.startsWith("https://api.anthropic.com/")) { aiCalls.push(JSON.parse(init.body)); return aiReply(); }
  if (!u.startsWith("https://api.mercadopago.com")) return realFetch(url, init);
  if (u.endsWith("/checkout/preferences")) {
    prefs.push(JSON.parse(init.body));
    return Response.json({ id: "pref-" + prefs.length, init_point: "https://mp/real", sandbox_init_point: "https://mp/sandbox" });
  }
  // Pix pelo Mercado Pago: cria um pagamento pendente com o copia e cola.
  if (u.endsWith("/v1/payments") && init?.method === "POST") {
    const b = JSON.parse(init.body);
    pixCreated.push({ body: b, headers: init.headers });
    const id = String(900000 + pixCreated.length);
    payments[id] = { id: Number(id), status: "pending", external_reference: b.external_reference, transaction_amount: b.transaction_amount, payment_method_id: "pix",
      point_of_interaction: { transaction_data: { qr_code: "00020126580014br.gov.bcb.pix0136mp-" + b.external_reference + "5204000053039865802BR6304ABCD", qr_code_base64: "x" } } };
    return Response.json(payments[id]);
  }
  const sm = /\/v1\/payments\/search\?external_reference=(\w+)/.exec(u);
  if (sm) return Response.json({ results: Object.values(payments).filter((p) => p.external_reference === sm[1]) });
  const m = /\/v1\/payments\/(\w+)$/.exec(u);
  if (m && payments[m[1]]) return Response.json(payments[m[1]]);
  return Response.json({}, { status: 404 });
};

const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { Client } = require("pg");
const adminSql = async (sql) => { const c = new Client({ connectionString: PG_ADMIN }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
const { app, init, reconcilePending } = require("../server");
const { pool } = require("../src/db");
let server, base;
test.before(async () => {
  await adminSql(`DROP DATABASE IF EXISTS ${TEST_DB}`);
  await adminSql(`CREATE DATABASE ${TEST_DB}`);
  await init();
  // Os testes antigos compram sem conta; o teste "conta do cliente" liga a exigência de cadastro.
  await require("../src/db").setSetting("require_account", false);
  await new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
});
test.after(async () => {
  server.close(); await pool.end();
  await adminSql(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  fs.rmSync(tmp, { recursive: true, force: true });
});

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

let adminCookie = null; // o login do painel tem limite de tentativas por IP: reaproveita a sessão
async function login() {
  if (adminCookie) return adminCookie;
  const r = await post("/api/admin/login", { password: "senha-teste" });
  return (adminCookie = r.headers.get("set-cookie").split(";")[0]);
}

test("pedido pago dispara e-mail para a loja e para o cliente, uma única vez", async () => {
  const mailsAtCheckout = emails.length;
  const { order, total } = await (await post("/api/checkout", { ...customer, items: [{ code: "M43", size: "15 ML", q: 1 }] })).json();
  await new Promise((r) => setTimeout(r, 50));
  // Ao fazer o pedido: só o cliente recebe "Recebemos seu pedido" (a loja é avisada quando o pagamento é aprovado).
  const received = emails.slice(mailsAtCheckout);
  assert.deepEqual(received.map((e) => e.to[0]), ["maria@exemplo.com"]);
  assert.match(received[0].subject, new RegExp("Recebemos seu pedido " + order));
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

test("pedido pelo WhatsApp avisa a loja por e-mail (e não o cliente)", async () => {
  const before = emails.length;
  const r = await post("/api/orders/whatsapp", { items: [{ code: "M51", size: "100 ML", q: 1 }], gift: "F44" }, { "X-Forwarded-For": "10.8.1.1" });
  const { order } = await r.json();
  await new Promise((res) => setTimeout(res, 80));
  const sent = emails.slice(before);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to[0], "dono@loja.exemplo");
  assert.match(sent[0].subject, new RegExp("WhatsApp " + order));
  assert.match(sent[0].html, /160,00/);
  assert.match(sent[0].html, /F44/);
});

test("botão de e-mail de teste envia para a loja e explica quando falta configurar", async () => {
  const cookie = await login();
  const call = async () => (await realFetch(base + "/api/admin/test-email", { method: "POST", headers: { cookie } })).json();
  const before = emails.length;
  let r = await call();
  assert.equal(r.ok, true, r.message);
  assert.equal(emails[before].to[0], "dono@loja.exemplo");
  const key = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = "depois";
  r = await call();
  process.env.RESEND_API_KEY = key;
  assert.equal(r.ok, false);
  assert.match(r.message, /RESEND_API_KEY/);
  assert.equal((await realFetch(base + "/api/admin/test-email", { method: "POST" })).status, 401);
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

test("painel baixa uma cópia válida dos dados", async () => {
  const cookie = await login();
  const r = await realFetch(base + "/api/admin/backup", { headers: { cookie } });
  assert.equal(r.status, 200);
  const data = JSON.parse(require("zlib").gunzipSync(Buffer.from(await r.arrayBuffer())));
  assert.equal(data.format, "fineimports-backup-1");
  assert.equal(data.tables.products.length, 78);
  assert.ok(Array.isArray(data.tables.orders) && Array.isArray(data.tables.customers));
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

test("cadastro do Clube FINE exige aceite, ignora robôs e não duplica o cliente", async () => {
  const cookie = await login();
  const list = async (q = "") => (await (await realFetch(base + "/api/admin/customers?filter=todos&q=" + encodeURIComponent(q), { headers: { cookie } })).json());

  let r = await post("/api/leads", { name: "Ana Lima", phone: "(82) 98888-1111", email: "ana@exemplo.com", consent: false });
  assert.equal(r.status, 400);
  r = await post("/api/leads", { name: "Robô", phone: "82988882222", consent: true, website: "spam.com" });
  assert.equal(r.status, 200);
  assert.equal((await list("Robô")).customers.length, 0);
  r = await post("/api/leads", { name: "Ana", phone: "123", consent: true });
  assert.equal(r.status, 400);

  r = await post("/api/leads", { name: "Ana Lima", phone: "(82) 98888-1111", email: "ANA@exemplo.com", interest: "feminino", birth_month: 5, consent: true });
  assert.equal(r.status, 200);
  // Mesmo WhatsApp com +55: atualiza o cadastro em vez de criar outro.
  r = await post("/api/leads", { name: "Ana Lima Souza", phone: "+55 82 98888-1111", birth_month: 6, consent: true });
  assert.equal(r.status, 200);
  const ana = (await list("ana@")).customers;
  assert.equal(ana.length, 1);
  assert.equal(ana[0].phone, "5582988881111");
  assert.equal(ana[0].email, "ana@exemplo.com");
  assert.equal(ana[0].name, "Ana Lima Souza");
  assert.equal(ana[0].birth_month, 6);
  assert.equal(ana[0].interest, "feminino");
  assert.equal(ana[0].consent, 1);
  assert.ok(ana[0].consent_version);
  assert.equal((await realFetch(base + "/api/admin/customers")).status, 401);
});

test("compra no site cadastra o cliente, mas só entra em campanhas com o aceite marcado", async () => {
  const cookie = await login();
  const items = [{ code: "M51", size: "15 ML", q: 1 }];
  for (const extra of [{ name: "Sem Aceite", email: "sem@exemplo.com", phone: "82 97777-0001" }, { name: "Com Aceite", email: "com@exemplo.com", phone: "82 97777-0002", marketing: true }]) {
    const r = await post("/api/checkout", { ...customer, ...extra, items }, { "X-Forwarded-For": "10.9.9." + extra.phone.slice(-1) });
    assert.equal(r.status, 200, await r.text());
  }
  const ativos = (await (await realFetch(base + "/api/admin/customers?filter=ativos", { headers: { cookie } })).json()).customers;
  const todos = (await (await realFetch(base + "/api/admin/customers?filter=todos", { headers: { cookie } })).json()).customers;
  assert.ok(ativos.some((c) => c.email === "com@exemplo.com" && c.source === "checkout" && c.orders === 1));
  assert.ok(!ativos.some((c) => c.email === "sem@exemplo.com"));
  assert.ok(todos.some((c) => c.email === "sem@exemplo.com" && c.consent === 0));
});

test("planilha exporta só quem aceitou e neutraliza fórmulas; descadastro e exclusão funcionam", async () => {
  const cookie = await login();
  await post("/api/leads", { name: "=HYPERLINK(\"x\")", phone: "82 96666-0000", consent: true });
  let r = await realFetch(base + "/api/admin/customers.csv", { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/csv/);
  const raw = Buffer.from(await r.arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // BOM: o Excel abre com acentos certos
  const csvText = raw.subarray(3).toString("utf8");
  assert.match(csvText, /^nome;whatsapp;email/);
  assert.match(csvText, /'=HYPERLINK/);
  assert.ok(csvText.includes("5582988881111"));
  assert.ok(!csvText.includes("sem@exemplo.com"));

  const all = (await (await realFetch(base + "/api/admin/customers?filter=todos&q=ana", { headers: { cookie } })).json()).customers;
  const ana = all[0];
  r = await realFetch(base + "/descadastrar?t=" + ana.token);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /não vai mais receber/);
  const after = (await (await realFetch(base + "/api/admin/customers?filter=todos&q=ana", { headers: { cookie } })).json()).customers[0];
  assert.equal(after.consent, 0);
  assert.ok(after.unsubscribed_at);
  assert.equal((await realFetch(base + "/descadastrar?t=nao-existe")).status, 404);

  r = await realFetch(base + "/api/admin/customers/" + ana.id, { method: "DELETE", headers: { cookie } });
  assert.equal(r.status, 200);
  const gone = (await (await realFetch(base + "/api/admin/customers?filter=todos&q=ana", { headers: { cookie } })).json()).customers;
  assert.equal(gone.length, 0);
});

test("voucher de boas-vindas: código único, desconto calculado no servidor, uso único e pedidos ligados ao cliente", async () => {
  const cookie = await login();
  const ip = (n) => ({ "X-Forwarded-For": "10.7.7." + n });
  let r = await post("/api/leads", { name: "Bia Voucher", phone: "82 95555-1234", email: "bia@exemplo.com", consent: true }, ip(1));
  const lead = await r.json();
  assert.equal(r.status, 200);
  assert.match(lead.coupon, /^FINE-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(lead.percent, 10);
  // Cadastrar de novo com o mesmo WhatsApp e e-mail devolve o mesmo código (não dá para gerar vouchers infinitos).
  const again = await (await post("/api/leads", { name: "Bia Voucher", phone: "5582955551234", email: "BIA@exemplo.com", consent: true }, ip(2))).json();
  assert.equal(again.coupon, lead.coupon);
  // Só o WhatsApp não basta: o código é pessoal e não aparece para quem não sabe também o e-mail.
  const other = await (await post("/api/leads", { name: "Outra Pessoa", phone: "82 95555-1234", email: "outra@exemplo.com", consent: true }, ip(2))).json();
  assert.equal(other.ok, true);
  assert.equal(other.coupon, undefined);

  // Cupom inexistente é recusado.
  const items = [{ code: "M51", size: "100 ML", q: 1 }];
  r = await post("/api/checkout", { ...customer, items, coupon: "FINE-XXXXXX" }, ip(3));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /Cupom/);

  // Com o cupom: 10% sobre os produtos, frete fora; o Mercado Pago recebe o valor já com desconto.
  r = await post("/api/checkout", { ...customer, name: "Bia Voucher", email: "bia@exemplo.com", phone: "82 95555-1234", items, coupon: lead.coupon.toLowerCase(), price: 1 }, ip(4));
  const co = await r.json();
  assert.equal(r.status, 200, JSON.stringify(co));
  assert.equal(co.total, 144);
  const pref = prefs[prefs.length - 1];
  assert.equal(pref.items.length, 1);
  assert.equal(pref.items[0].unit_price, 144);

  // Ainda não pago: o cupom continua valendo. Pago: vira "usado" e não serve mais.
  payments["777"] = { id: 777, status: "approved", external_reference: co.order, transaction_amount: 144 };
  assert.equal((await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "777" } })).status, 200);
  r = await post("/api/checkout", { ...customer, items, coupon: lead.coupon }, ip(5));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /já foi usado/);

  // Pedido pelo WhatsApp de quem tem o código fica ligado à conta (sem desconto, pois já foi usado).
  await post("/api/orders/whatsapp", { items: [{ code: "L01", q: 2 }], coupon: lead.coupon }, ip(6));
  const list = (await (await realFetch(base + "/api/admin/customers?filter=compradores&q=bia", { headers: { cookie } })).json()).customers;
  assert.equal(list.length, 1);
  assert.equal(list[0].paid_orders, 1);
  assert.equal(list[0].spent, 144);
  const ficha = await (await realFetch(base + "/api/admin/customers/" + list[0].id, { headers: { cookie } })).json();
  assert.equal(ficha.order_list.length, 2);
  assert.ok(ficha.coupon_used_at);
  assert.equal(ficha.coupon_order, co.order);
  const wpp = ficha.order_list.find((o) => o.channel === "whatsapp");
  assert.equal(wpp.discount, 0);
  assert.equal(wpp.total, 70);
});

test("voucher vale só na primeira compra e só para o dono do cadastro", async () => {
  const ip = (n) => ({ "X-Forwarded-For": "10.7.9." + n });
  const items = [{ code: "M51", size: "100 ML", q: 1 }];
  const caio = { ...customer, name: "Caio Primeira", email: "caio@exemplo.com", phone: "82 93333-1111" };

  // Caio compra sem voucher e paga.
  let r = await post("/api/checkout", { ...caio, items }, ip(1));
  const first = await r.json();
  assert.equal(r.status, 200, JSON.stringify(first));
  payments["881"] = { id: 881, status: "approved", external_reference: first.order, transaction_amount: first.total };
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "881" } });

  // Depois tenta pegar o voucher de boas-vindas: já é cliente, não ganha.
  r = await post("/api/leads", { name: "Caio Primeira", phone: "(82) 93333-1111", email: "caio@exemplo.com", consent: true }, ip(2));
  const lead = await r.json();
  assert.equal(lead.ok, true);
  assert.equal(lead.returning, true);
  assert.equal(lead.coupon, undefined);

  // Dani pega o voucher; outra pessoa não consegue usar o código dela.
  const dani = await (await post("/api/leads", { name: "Dani Nova", phone: "82 92222-3333", email: "dani@exemplo.com", consent: true }, ip(3))).json();
  assert.ok(dani.coupon);
  r = await post("/api/checkout", { ...customer, name: "Outra Pessoa", email: "outra@exemplo.com", phone: "82 91111-0000", items, coupon: dani.coupon }, ip(4));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /pessoal/);

  // Dani com e-mail diferente mas mesmo WhatsApp: vale.
  const danic = { ...customer, name: "Dani Nova", email: "dani.outro@exemplo.com", phone: "(82) 92222-3333" };
  r = await post("/api/checkout", { ...danic, items, coupon: dani.coupon }, ip(5));
  const a1 = await r.json();
  assert.equal(r.status, 200, JSON.stringify(a1));
  assert.equal(a1.total, 144);
  // Abre um segundo pedido com o mesmo cupom antes de pagar o primeiro...
  r = await post("/api/checkout", { ...danic, items, coupon: dani.coupon }, ip(6));
  const a2 = await r.json();
  assert.equal(r.status, 200, JSON.stringify(a2));
  // ...e paga os dois: o primeiro fica pago, o segundo vai para conferência.
  payments["882"] = { id: 882, status: "approved", external_reference: a1.order, transaction_amount: 144 };
  payments["883"] = { id: 883, status: "approved", external_reference: a2.order, transaction_amount: 144 };
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "882" } });
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "883" } });
  const cookie = await login();
  const ord = async (id) => (await (await realFetch(base + "/api/admin/orders?q=" + id, { headers: { cookie } })).json())[0];
  assert.equal((await ord(a1.order)).status, "pago");
  assert.equal((await ord(a2.order)).status, "verificar_valor");

  // Depois de usado, o cupom não vale mais.
  r = await post("/api/checkout", { ...danic, items, coupon: dani.coupon }, ip(7));
  assert.equal(r.status, 400);

  // O navegador consulta se o voucher guardado ainda vale (para tirar o desconto da mensagem do WhatsApp).
  const usable = async (code) => (await (await realFetch(base + "/api/coupon?code=" + encodeURIComponent(code))).json()).usable;
  assert.equal(await usable(dani.coupon), false);
  assert.equal(await usable("FINE-XXXXXX"), false);
  const eva = await (await post("/api/leads", { name: "Eva Nova", phone: "82 94444-5555", email: "eva@exemplo.com", consent: true }, ip(8))).json();
  assert.equal(await usable(eva.coupon), true);
});

test("foto enviada pelo painel fica guardada no banco e é servida pela loja", async () => {
  const cookie = await login();
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c80000000049454e44ae426082", "hex");
  let r = await realFetch(base + "/api/admin/upload", { method: "POST", headers: { cookie, "Content-Type": "image/png" }, body: png });
  const { url } = await r.json();
  assert.match(url, /^\/uploads\/[\w.-]+\.png$/);
  r = await realFetch(base + url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
  assert.equal((await realFetch(base + "/uploads/nao-existe.png")).status, 404);
  r = await realFetch(base + "/api/admin/upload", { method: "POST", headers: { cookie, "Content-Type": "image/png" }, body: Buffer.from("nao sou imagem") });
  assert.equal(r.status, 400);
});

test("voucher pode ser desligado no painel (0%)", async () => {
  const cookie = await login();
  const put = (v) => realFetch(base + "/api/admin/settings", { method: "PUT", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ welcome_coupon_percent: v }) });
  assert.equal((await put(80)).status, 400);
  assert.equal((await put(0)).status, 200);
  assert.equal((await (await realFetch(base + "/api/catalog")).json()).settings.welcome_coupon_percent, 0);
  const r = await (await post("/api/leads", { name: "Sem Voucher", phone: "82 94444-0000", consent: true }, { "X-Forwarded-For": "10.7.8.1" })).json();
  assert.equal(r.ok, true);
  assert.equal(r.coupon, undefined);
  assert.equal((await put(10)).status, 200);
});

test("modo teste: sem credenciais, só o dono logado paga pelo site, e o pedido de teste nunca conta como venda", async () => {
  const token = process.env.MERCADO_PAGO_ACCESS_TOKEN;
  delete process.env.MERCADO_PAGO_ACCESS_TOKEN;
  try {
    const cookie = await login();
    const ip = (n) => ({ "X-Forwarded-For": "10.9.9." + n });
    // Visitante comum não vê nem consegue usar o pagamento pelo site.
    let cat = await (await realFetch(base + "/api/catalog")).json();
    assert.equal(cat.settings.online_payment, false);
    assert.equal(cat.settings.payment_test, false);
    let r = await post("/api/checkout", { ...customer, items: [{ code: "M51", size: "100 ML", q: 1 }] }, ip(1));
    assert.equal(r.status, 400);
    assert.equal((await realFetch(base + "/pagamento-teste?pedido=X", { redirect: "manual" })).status, 302);

    // O dono (logado) vê o modo teste.
    cat = await (await realFetch(base + "/api/catalog", { headers: { cookie } })).json();
    assert.equal(cat.settings.online_payment, true);
    assert.equal(cat.settings.payment_test, true);

    // Cliente com voucher: o teste não pode gastar o voucher de verdade.
    const lead = await (await post("/api/leads", { name: "Dona Teste", phone: "82 95555-1212", email: "dona@exemplo.com", consent: true }, ip(2))).json();
    const buyer = { name: "Dona Teste", email: "dona@exemplo.com", phone: "82 95555-1212", shipping: "pickup" };
    r = await post("/api/checkout", { ...buyer, items: [{ code: "M51", size: "100 ML", q: 1 }], coupon: lead.coupon }, { cookie, ...ip(3) });
    const order = await r.json();
    assert.equal(r.status, 200, JSON.stringify(order));
    assert.equal(order.total, 144);
    assert.match(order.url, new RegExp("/pagamento-teste\\?pedido=" + order.order + "$"));
    const page = await realFetch(base + "/pagamento-teste?pedido=" + order.order, { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /MODO TESTE/);

    // Visitante não aprova pagamento de teste.
    r = await post("/api/pagamento-teste/" + order.order, { result: "approved" }, ip(4));
    assert.equal(r.status, 403);

    const before = emails.length;
    r = await post("/api/pagamento-teste/" + order.order, { result: "approved" }, { cookie });
    const paid = await r.json();
    assert.equal(paid.status, "pago");
    assert.match(paid.redirect, new RegExp("pedido=" + order.order));
    assert.equal((await (await realFetch(base + "/api/orders/" + order.order)).json()).status, "pago");
    await new Promise((res) => setTimeout(res, 50));
    const sent = emails.slice(before);
    assert.equal(sent.length, 1, "teste: e-mail só para a loja");
    assert.match(sent[0].subject, /^\[TESTE\]/);

    // Não conta como venda, não gasta o voucher, não vira "cliente que já comprou".
    const sum = await (await realFetch(base + "/api/admin/summary", { headers: { cookie } })).json();
    const list = await (await realFetch(base + "/api/admin/orders?q=" + order.order, { headers: { cookie } })).json();
    assert.equal(list[0].channel, "teste");
    const c = (await (await realFetch(base + "/api/admin/customers?filter=todos&q=dona", { headers: { cookie } })).json()).customers[0];
    assert.equal(c.coupon_used_at, null);
    assert.equal(c.paid_orders, 0);
    assert.equal(typeof sum.today.n, "number");
    const usable = (await (await realFetch(base + "/api/coupon?code=" + lead.coupon)).json()).usable;
    assert.equal(usable, true);

    // Recusado vira cancelado.
    const o2 = await (await post("/api/checkout", { ...buyer, items: [{ code: "F21", size: "15 ML", q: 1 }] }, { cookie, ...ip(5) })).json();
    assert.equal((await (await post("/api/pagamento-teste/" + o2.order, { result: "rejected" }, { cookie })).json()).status, "cancelado");

    // Painel mostra o modo e apaga os pedidos de teste.
    const info = await (await realFetch(base + "/api/admin/payments", { headers: { cookie } })).json();
    assert.equal(info.mode, "teste");
    assert.equal(info.test_orders, 2);
    const del = await (await realFetch(base + "/api/admin/test-orders", { method: "DELETE", headers: { cookie } })).json();
    assert.equal(del.removed, 2);
  } finally { process.env.MERCADO_PAGO_ACCESS_TOKEN = token; }
});

test("entrega só para CEP de Maceió, com preço do painel", async () => {
  const items = [{ code: "M51", size: "100 ML", q: 1 }];
  let d = await (await post("/api/shipping", { cep: "57035-000", items })).json();
  const local = d.options.find((o) => o.id === "local");
  assert.ok(local, JSON.stringify(d));
  assert.equal(local.price, 7);
  assert.equal(local.name, "Entrega");
  d = await (await post("/api/shipping", { cep: "01001-000", items })).json();
  assert.equal(d.options.find((o) => o.id === "local"), undefined);
  const addr = { street: "Rua A", number: "1", district: "Ponta Verde", city: "Maceió", uf: "AL" };
  let r = await post("/api/checkout", { ...customer, shipping: "local", cep: "57035000", address: addr, items }, { "X-Forwarded-For": "10.9.8.1" });
  const ok = await r.json();
  assert.equal(r.status, 200, JSON.stringify(ok));
  assert.equal(ok.total, 167);
  r = await post("/api/checkout", { ...customer, shipping: "local", cep: "01001000", address: { ...addr, city: "São Paulo", uf: "SP" }, items }, { "X-Forwarded-For": "10.9.8.2" });
  assert.equal(r.status, 400);
  // Preço muda no painel.
  const cookie = await login();
  await realFetch(base + "/api/admin/settings", { method: "PUT", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ local_delivery_price: 12.5 }) });
  d = await (await post("/api/shipping", { cep: "57035-000", items })).json();
  assert.equal(d.options.find((o) => o.id === "local").price, 12.5);
});

test("cookie corrompido não quebra a loja nem o painel", async () => {
  const name = (await login()).split("=")[0];
  const cookie = name + "=%E0%A4%A";
  const cat = await realFetch(base + "/api/catalog", { headers: { cookie } });
  assert.equal(cat.status, 200);
  const adm = await realFetch(base + "/api/admin/orders", { headers: { cookie } });
  assert.equal(adm.status, 401);
});

test("robots.txt aponta para o sitemap.xml", async () => {
  const r = await (await realFetch(base + "/robots.txt")).text();
  assert.match(r, /Disallow: \/admin/);
  assert.match(r, /Sitemap: http.*\/sitemap\.xml/);
  const sm = await realFetch(base + "/sitemap.xml");
  assert.equal(sm.status, 200);
  assert.match(await sm.text(), /<loc>http[^<]*\/privacidade<\/loc>/);
});

test("clientes: filtro de quem comprou mais de uma vez e card de recorrentes", async () => {
  const cookie = await login();
  for (const filter of ["recorrentes", "compradores"]) {
    const r = await realFetch(base + "/api/admin/customers?filter=" + filter, { headers: { cookie } });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(Array.isArray(d.customers));
    assert.equal(typeof Number(d.stats.repeat), "number");
  }
});

test("páginas legais: termos, cookies e reembolso; fontes servidas pelo próprio site", async () => {
  for (const [u, txt] of [["/termos", "Termos de Uso"], ["/cookies", "Política de Cookies"], ["/trocas", "reembolso"], ["/privacidade", "Transferência internacional"]]) {
    const r = await realFetch(base + u);
    assert.equal(r.status, 200, u);
    const h = await r.text();
    assert.ok(h.includes(txt), u);
    assert.ok(!h.includes("fonts.googleapis.com"), u + " não chama o Google Fonts");
  }
  const home = await (await realFetch(base + "/")).text();
  assert.ok(!home.includes("fonts.googleapis.com"));
  assert.ok(home.includes('href="/termos"') && home.includes('href="/cookies"'));
  assert.equal((await realFetch(base + "/fonts/fonts.css")).status, 200);
  assert.match(await (await realFetch(base + "/sitemap.xml")).text(), /\/termos<\/loc>/);
});

test("Pix na chave da loja (sem Mercado Pago): copia e cola no valor exato e confirmação manual no painel", async () => {
  const cookie = await login();
  const mpToken = process.env.MERCADO_PAGO_ACCESS_TOKEN;
  delete process.env.MERCADO_PAGO_ACCESS_TOKEN; // sem Mercado Pago, o Pix usa a chave da loja
  try {
  const put = (body) => realFetch(base + "/api/admin/settings", { method: "PUT", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const { crc16 } = require("../src/pix");
  let n = 0;
  const ip = () => ({ "X-Forwarded-For": "10.6.6." + ++n });

  // Sem chave: Pix desligado e pedido Pix recusado.
  assert.equal((await (await realFetch(base + "/api/catalog")).json()).settings.pay_pix, false);
  assert.equal((await post("/api/checkout", { ...customer, method: "pix", items: [{ code: "M01", size: "15 ML", q: 1 }] }, ip())).status, 400);

  // Chave inválida é recusada; CNPJ com pontuação é aceito e guardado só com números.
  assert.equal((await put({ pix_key: "12345" })).status, 400);
  const saved = await (await put({ pix_key: "12.345.678/0001-99", pix_name: "Fine Imports Perfumaria Ltda ME", pix_city: "Maceió" })).json();
  assert.equal(saved.pix_key, "12345678000199");
  const cat = (await (await realFetch(base + "/api/catalog")).json()).settings;
  assert.equal(cat.pay_pix, true);
  assert.equal(cat.pix_auto, false);
  assert.equal(cat.pay_card, false, "sem Mercado Pago não há cartão");
  assert.ok(!("pix_key" in cat), "a chave não vai no catálogo público");

  // Pedido Pix: o valor vem do servidor (preço do navegador é ignorado) e o código traz chave, valor e pedido.
  const prefsBefore = prefs.length, mailsBefore = emails.length;
  const r = await post("/api/checkout", { ...customer, method: "pix", items: [{ code: "M51", size: "100 ML", q: 1, price: 1 }] }, ip());
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(prefs.length, prefsBefore, "Pix não passa pelo Mercado Pago");
  const { code } = body.pix;
  assert.equal(body.pix.amount, body.total);
  assert.ok(code.includes("0014br.gov.bcb.pix011412345678000199"));
  assert.ok(code.includes(`54${String(body.total.toFixed(2).length).padStart(2, "0")}${body.total.toFixed(2)}`));
  assert.ok(code.includes("5925FINE IMPORTS PERFUMARIA L"), "nome sem acento, até 25 letras");
  assert.ok(code.includes("6006MACEIO"));
  assert.ok(code.includes(`05${String(body.order.length).padStart(2, "0")}${body.order}`));
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)));
  assert.match(body.pix.svg, /^<svg/);
  await new Promise((res) => setTimeout(res, 50));
  const sent = emails.slice(mailsBefore);
  assert.deepEqual(sent.map((e) => e.to[0]).sort(), ["dono@loja.exemplo", "maria@exemplo.com"]);
  const toCustomer = sent.find((e) => e.to[0] === "maria@exemplo.com");
  assert.match(toCustomer.subject, /Recebemos seu pedido/);
  assert.ok(!toCustomer.html.includes(code) && !toCustomer.html.includes("br.gov.bcb.pix"), "o código Pix fica só na tela do site, nunca no e-mail");

  // O cliente que fechou a tela consegue pegar o mesmo código de novo.
  const status = await (await realFetch(base + `/api/orders/${body.order}`)).json();
  assert.equal(status.status, "aguardando_pagamento");
  assert.equal(status.pay_method, "pix");
  assert.equal((await (await realFetch(base + `/api/orders/${body.order}/pix`)).json()).code, code);

  // Conciliação e "reconsultar" não procuram Pix direto no Mercado Pago.
  await reconcilePending();
  const list = await (await realFetch(base + "/api/admin/orders?q=" + body.order, { headers: { cookie } })).json();
  const o = list[0];
  assert.equal(o.status, "aguardando_pagamento");
  assert.equal((await realFetch(base + `/api/admin/orders/${o.id}/sync`, { method: "POST", headers: { cookie } })).status, 400);
  assert.equal((await (await realFetch(base + "/api/admin/summary", { headers: { cookie } })).json()).pix_waiting >= 1, true);

  // Confirmação no painel: vira pago, avisa por e-mail uma vez e não confirma de novo.
  assert.equal((await post(`/api/admin/orders/${o.id}/confirm-pix`, {})).status, 401);
  const before = emails.length;
  const c = await realFetch(base + `/api/admin/orders/${o.id}/confirm-pix`, { method: "POST", headers: { cookie } });
  assert.equal(c.status, 200);
  assert.equal((await c.json()).status, "pago");
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(emails.length, before + 2);
  assert.match(emails.at(-2).subject, /pago/);
  assert.match(emails.at(-1).subject, /Pagamento confirmado/);
  assert.equal(emails.at(-1).to[0], "maria@exemplo.com");
  assert.equal((await realFetch(base + `/api/admin/orders/${o.id}/confirm-pix`, { method: "POST", headers: { cookie } })).status, 400);
  assert.equal((await realFetch(base + `/api/orders/${body.order}/pix`)).status, 409);

  // Chave vazia desliga o Pix.
  assert.equal((await (await put({ pix_key: "" })).json()).pix_key, "");
  assert.equal((await (await realFetch(base + "/api/catalog")).json()).settings.pay_pix, false);
  } finally { process.env.MERCADO_PAGO_ACCESS_TOKEN = mpToken; }
});

test("Pix automático pelo Mercado Pago: código na tela, confirmação sozinha e e-mail de pagamento confirmado", async () => {
  let n = 0;
  const ip = () => ({ "X-Forwarded-For": "10.6.7." + ++n });
  const cat = (await (await realFetch(base + "/api/catalog")).json()).settings;
  assert.equal(cat.pay_pix, true);
  assert.equal(cat.pix_auto, true);
  assert.equal(cat.pay_card, true);

  const mailsBefore = emails.length, prefsBefore = prefs.length;
  const r = await post("/api/checkout", { ...customer, method: "pix", items: [{ code: "M51", size: "100 ML", q: 1, price: 1 }] }, ip());
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(prefs.length, prefsBefore, "Pix não usa a página do Mercado Pago");
  const created = pixCreated.at(-1);
  assert.equal(created.body.payment_method_id, "pix");
  assert.equal(created.body.transaction_amount, body.total, "valor calculado no servidor");
  assert.equal(created.body.external_reference, body.order);
  assert.equal(created.body.notification_url, "https://loja.exemplo/api/webhooks/mercadopago");
  assert.equal(created.headers["X-Idempotency-Key"], "pix-" + body.order);
  assert.ok(body.pix.auto);
  assert.match(body.pix.code, new RegExp("mp-" + body.order));
  assert.match(body.pix.svg, /^<svg/);
  await new Promise((res) => setTimeout(res, 50));
  // Só o cliente recebe "Recebemos seu pedido" (sem código); a loja não precisa conferir nada.
  const sent = emails.slice(mailsBefore);
  assert.deepEqual(sent.map((e) => e.to[0]), ["maria@exemplo.com"]);
  assert.ok(!sent[0].html.includes(body.pix.code));

  // Tela aberta: continua "aguardando" enquanto o Pix não é pago, e o código pode ser recuperado.
  let st = await (await realFetch(base + `/api/orders/${body.order}`)).json();
  assert.equal(st.status, "aguardando_pagamento");
  assert.equal(st.pay_method, "pix_mp");
  assert.equal((await (await realFetch(base + `/api/orders/${body.order}/pix`)).json()).code, body.pix.code);

  // O cliente paga: o Mercado Pago avisa (webhook) e o pedido vira "pago" sozinho, com e-mail.
  const payId = String(900000 + pixCreated.length);
  payments[payId].status = "approved";
  const before = emails.length;
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: payId } });
  await new Promise((res) => setTimeout(res, 50));
  st = await (await realFetch(base + `/api/orders/${body.order}`)).json();
  assert.equal(st.status, "pago");
  const paidMails = emails.slice(before);
  assert.ok(paidMails.some((e) => e.to[0] === "maria@exemplo.com" && /Pagamento confirmado/.test(e.subject) && e.html.includes(body.order)));
  assert.equal((await realFetch(base + `/api/orders/${body.order}/pix`)).status, 409);

  // Sem o aviso: a própria consulta da tela confere no Mercado Pago e confirma.
  const r2 = await (await post("/api/checkout", { ...customer, method: "pix", items: [{ code: "M01", size: "15 ML", q: 1 }] }, ip())).json();
  payments[String(900000 + pixCreated.length)].status = "approved";
  assert.equal((await (await realFetch(base + `/api/orders/${r2.order}`)).json()).status, "pago");

  // Pix que expira sem pagamento cancela o pedido.
  const r3 = await (await post("/api/checkout", { ...customer, method: "pix", items: [{ code: "M01", size: "15 ML", q: 1 }] }, ip())).json();
  payments[String(900000 + pixCreated.length)].status = "cancelled";
  await reconcilePending();
  assert.equal((await (await realFetch(base + `/api/orders/${r3.order}`)).json()).status, "cancelado");

  // Com Pix no site, a página do Mercado Pago fica só com cartão.
  await post("/api/checkout", { ...customer, method: "card", items: [{ code: "M01", size: "15 ML", q: 1 }] }, ip());
  assert.deepEqual(prefs.at(-1).payment_methods.excluded_payment_types.map((t) => t.id).sort(), ["bank_transfer", "ticket"]);
});

test("chave Pix: aceita os formatos do Banco Central e recusa o resto", () => {
  const { normalizeKey } = require("../src/pix");
  assert.equal(normalizeKey("loja@Fine.com.br"), "loja@fine.com.br");
  assert.equal(normalizeKey("+55 (82) 99381-3588"), "+5582993813588");
  assert.equal(normalizeKey("123.456.789-09"), "12345678909");
  assert.equal(normalizeKey("123E4567-E12B-12D1-A456-426655440000"), "123e4567-e12b-12d1-a456-426655440000");
  assert.throws(() => normalizeKey("82993813588x1"));
  assert.throws(() => normalizeKey("+1 555 123 4567"));
});

test("controle de vendas: vendas do site entram sozinhas, venda parcial mostra saldo, planilha importa e exporta", async () => {
  const ExcelJS = require("exceljs");
  const calc = require("../admin/sales-calc.js");
  assert.equal((await realFetch(base + "/api/admin/sales")).status, 401);
  const cookie = await login();
  const call = async (p, opts = {}) => {
    const r = await realFetch(base + "/api/admin" + p, { ...opts, headers: { cookie, ...(opts.json ? { "Content-Type": "application/json" } : {}), ...opts.headers }, body: opts.json ? JSON.stringify(opts.json) : opts.body });
    const ct = r.headers.get("content-type") || "";
    return { status: r.status, data: ct.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };

  // Pedido pago no site (com cupom não, preço cheio) aparece no controle uma única vez.
  const { order, total } = await (await post("/api/checkout", { ...customer, items: [{ code: "M58", size: "100 ML", q: 1 }] }, { "X-Forwarded-For": "10.9.9.1" })).json();
  payments["777001"] = { id: 777001, status: "approved", external_reference: order, transaction_amount: total };
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "777001" } });
  let d = (await call("/sales")).data;
  const site = d.sales.filter((s) => s.order_ref === order + "#0");
  assert.equal(site.length, 1);
  assert.equal(site[0].source, "site");
  assert.equal(site[0].product, "100 ml");
  assert.equal(site[0].code, "M58");
  assert.equal((await call("/sales")).data.sales.filter((s) => s.order_ref === order + "#0").length, 1, "não duplica");

  // Parâmetros com custo; produto repetido é recusado.
  const params = [{ name: "15 ml", price: 60, cost: 24.5, delivery: 5, min_margin: 0.5 }, { name: "100 ml", price: 195, cost: 89.5, delivery: 5, min_margin: 0.5 }];
  assert.equal((await call("/sales-config", { method: "PUT", json: { params: [...params, { name: "100 ML", price: 1 }] } })).status, 400);
  assert.equal((await call("/sales-config", { method: "PUT", json: { params, goal: { count: 20, revenue: "" } } })).status, 200);

  // Venda em mãos, paga em parte no Pix: R$ 115 de R$ 150, resto até 05/01.
  const lucas = await call("/sales", { method: "POST", json: { sold_on: "19/12/2026", customer: "Lucas Teste", code: "m88", product: "100 ml", qty: 1, unit_price: "150", delivery: "0", pay_method: "Pix", received: "115", due_on: "2027-01-05" } });
  assert.equal(lucas.status, 200);
  assert.equal(lucas.data.code, "M88");
  assert.equal(lucas.data.sold_on, "2026-12-19");
  const x = calc.row(lucas.data, params);
  assert.deepEqual([x.revenue, x.cost, x.profit, x.balance], [150, 89.5, 60.5, 35]);
  assert.equal((await call("/sales", { method: "POST", json: { product: "" } })).status, 400);
  assert.equal((await call("/sales", { method: "POST", json: { product: "15 ml", sold_on: "31-12" } })).status, 400);

  // Importa uma planilha no formato da "Controle de Vendas" (cabeçalho na linha 5, aba Parâmetros).
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Vendas");
  ws.getRow(5).values = ["Nº", "Data", "Cliente", "Código do produto", "Produto", "Qtd", "Preço unit. (R$)", "Faturamento (R$)", "Custo dos produtos (R$)", "Custo de entrega (R$)", "Outros custos: taxa / brinde (R$)", "Custo total (R$)", "Lucro (R$)", "Margem de lucro", "Pagamento", "Entrega real (R$) opcional", "Recebimento", "Preço praticado (R$) opcional", "Já recebido (R$) opcional"];
  ws.getRow(6).values = [{ formula: "ROW()-5", result: 1 }, null, "Cliente A", "F72", "15 ml", 1, { formula: "60", result: 60 }, null, null, null, 0];
  ws.getRow(7).values = [{ formula: "ROW()-5", result: 2 }, new Date(Date.UTC(2026, 10, 5)), "Cliente B", "F56", "15 ml", 1, null, null, null, null, 0, null, null, null, "A receber", null, null, 54];
  ws.getRow(8).values = [{ formula: "ROW()-5", result: "" }];
  const wp = wb.addWorksheet("Parâmetros");
  wp.getRow(5).values = ["Produto", "Preço de venda (R$)", "Custo de compra (R$)", "Custo de entrega (R$)", "Custo total unit. (R$)", "Margem mínima desejada"];
  wp.getRow(6).values = ["15 ml", 60, 24.5, 5, { formula: "C6+D6", result: 29.5 }, 0.5];
  wp.getRow(7).values = ["100 ml", 195, 89.5, 5, { formula: "C7+D7", result: 94.5 }, 0.5];
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  for (let i = 0; i < 2; i++) {
    const imp = await call("/sales/import", { method: "POST", body: buf, headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
    assert.equal(imp.status, 200, JSON.stringify(imp.data));
    assert.deepEqual(imp.data, { imported: 2, params: true });
  }
  assert.equal((await call("/sales/import", { method: "POST", body: Buffer.from("não é planilha") })).status, 400);
  d = (await call("/sales")).data;
  const fromSheet = d.sales.filter((s) => s.source === "planilha");
  assert.equal(fromSheet.length, 2, "reimportar substitui, não duplica");
  assert.ok(d.sales.some((s) => s.customer === "Lucas Teste"), "venda lançada no painel continua");
  const b = fromSheet.find((s) => s.customer === "Cliente B");
  assert.equal(b.sold_on, "2026-11-05");
  assert.equal(calc.row(b, d.params).balance, 54);
  assert.equal(d.goal.count, 20);

  // Exporta a planilha atualizada e confere as contas.
  const ex = await call("/sales.xlsx");
  assert.equal(ex.status, 200);
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(ex.data);
  assert.deepEqual(back.worksheets.map((w) => w.name), ["Painel", "Vendas", "Mais vendidos", "Parâmetros"]);
  const vendas = back.getWorksheet("Vendas");
  const lucasRow = [...Array(vendas.rowCount).keys()].map((i) => vendas.getRow(i + 1)).find((r) => r.getCell(3).value === "Lucas Teste");
  assert.equal(lucasRow.getCell(13).value, 60.5);
  assert.equal(lucasRow.getCell(17).value, 35);

  // Venda do site apagada no painel não volta na próxima sincronização.
  const { order: o2, total: t2 } = await (await post("/api/checkout", { ...customer, items: [{ code: "F44", size: "15 ML", q: 1 }] }, { "X-Forwarded-For": "10.9.9.2" })).json();
  payments["777002"] = { id: 777002, status: "approved", external_reference: o2, transaction_amount: t2 };
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "777002" } });
  const testSale = (await call("/sales")).data.sales.find((s) => s.order_ref === o2 + "#0");
  assert.ok(testSale);
  assert.equal((await call(`/sales/${testSale.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await call("/sales")).data.sales.filter((s) => s.order_ref === o2 + "#0").length, 0);
  assert.equal((await call("/sales")).data.sales.filter((s) => s.order_ref === o2 + "#0").length, 0, "não volta");
  assert.equal((await call(`/sales/${testSale.id}`, { method: "DELETE" })).status, 404);

  // Pedido do site cancelado sai do controle.
  const { rows: [o] } = await pool.query("SELECT id FROM orders WHERE public_id = $1", [order]);
  await realFetch(`${base}/api/admin/orders/${o.id}`, { method: "PATCH", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ status: "cancelado" }) });
  d = (await call("/sales")).data;
  assert.equal(d.sales.filter((s) => s.order_ref === order + "#0").length, 0);

  // Editar e apagar.
  const up = await call(`/sales/${lucas.data.id}`, { method: "PUT", json: { ...lucas.data, received: 150 } });
  assert.equal(up.data.received, 150);
  assert.equal((await call(`/sales/${lucas.data.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await call(`/sales/${lucas.data.id}`, { method: "DELETE" })).status, 404);
});

test("conta do cliente: cadastro com senha, login, favoritos e compra só com conta", async () => {
  const { setSetting } = require("../src/db");
  await setSetting("require_account", true);
  try {
    const jar = {};
    const req = async (p, { method = "GET", json, ip = "10.7.7.1", cookie = jar.c } = {}) => {
      const r = await realFetch(base + p, { method, headers: { "Content-Type": "application/json", "X-Forwarded-For": ip, ...(cookie ? { cookie } : {}) }, body: json ? JSON.stringify(json) : undefined });
      const sc = r.headers.get("set-cookie");
      if (sc && /fine_c=/.test(sc)) jar.c = /fine_c=([^;]*)/.exec(sc)[1] ? "fine_c=" + /fine_c=([^;]*)/.exec(sc)[1] : undefined;
      return { status: r.status, data: await r.json().catch(() => ({})), setCookie: sc };
    };
    const cat = (await req("/api/catalog")).data;
    assert.equal(cat.settings.require_account, true);

    // Sem conta: não finaliza (site nem WhatsApp).
    const items = [{ code: "F44", size: "50 ML", q: 1 }];
    const noAcc = await req("/api/checkout", { method: "POST", json: { ...customer, items, method: "card" }, cookie: null });
    assert.equal(noAcc.status, 401);
    assert.equal(noAcc.data.account, true);
    assert.equal((await req("/api/orders/whatsapp", { method: "POST", json: { items }, cookie: null })).status, 401);
    assert.deepEqual((await req("/api/account", { cookie: null })).data, { customer: null });

    // Cadastro: senha curta, sem aceite dos termos e robô são recusados.
    const base1 = { name: "Ana Conta", phone: "(82) 98888-1111", email: "Ana@Exemplo.com", password: "segredo123", terms: true, favorites: ["f44", "x y"] };
    assert.equal((await req("/api/account/signup", { method: "POST", json: { ...base1, password: "123" }, cookie: null })).status, 400);
    assert.equal((await req("/api/account/signup", { method: "POST", json: { ...base1, terms: false }, cookie: null })).status, 400);
    const ok = await req("/api/account/signup", { method: "POST", json: base1, cookie: null });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.match(ok.setCookie, /HttpOnly/);
    assert.equal(ok.data.customer.email, "ana@exemplo.com");
    assert.equal(ok.data.customer.offers, false);
    assert.deepEqual(ok.data.customer.favorites, ["F44"]);
    assert.equal(ok.data.coupon, undefined, "sem aceite de ofertas, sem voucher");
    assert.equal(JSON.stringify(ok.data).includes("scrypt"), false, "nunca devolve a senha");
    const { rows: [row] } = await pool.query("SELECT password_hash, consent FROM customers WHERE email = 'ana@exemplo.com'");
    assert.match(row.password_hash, /^scrypt\$/);
    assert.equal(row.consent, 0);
    // Mesmo WhatsApp ou e-mail de novo: tem que entrar, não criar outra conta.
    assert.equal((await req("/api/account/signup", { method: "POST", json: { ...base1, email: "outra@exemplo.com" }, cookie: null })).status, 409);
    assert.equal((await req("/api/account")).data.customer.name, "Ana Conta");

    // Favoritos ficam na conta.
    assert.deepEqual((await req("/api/account/favorites", { method: "PUT", json: { favorites: ["M58", "F44", "M58"] } })).data, { favorites: ["M58", "F44"] });
    assert.equal((await req("/api/account/favorites", { method: "PUT", json: { favorites: [] }, cookie: null })).status, 401);

    // Logado: compra fica ligada à conta.
    const co = await req("/api/checkout", { method: "POST", json: { ...customer, name: "Ana Conta", items, method: "card" } });
    assert.equal(co.status, 200, JSON.stringify(co.data));
    const { rows: [ord] } = await pool.query("SELECT customer_id FROM orders WHERE public_id = $1", [co.data.order]);
    const { rows: [ana] } = await pool.query("SELECT id FROM customers WHERE email = 'ana@exemplo.com'");
    assert.equal(ord.customer_id, ana.id);
    const w = await req("/api/orders/whatsapp", { method: "POST", json: { items } });
    assert.equal(w.status, 200);
    const { rows: [wo] } = await pool.query("SELECT customer_id, customer_name FROM orders WHERE public_id = $1", [w.data.order]);
    assert.deepEqual([wo.customer_id, wo.customer_name], [ana.id, "Ana Conta"]);

    // Ofertas depois do cadastro liberam o voucher.
    const of = await req("/api/account/offers", { method: "POST", json: {} });
    assert.equal(of.status, 200);
    assert.match(of.data.coupon, /^FINE-/);
    assert.equal((await req("/api/account")).data.customer.offers, true);

    // Login: senha errada recusada (mensagem genérica); certo, por e-mail ou WhatsApp, junta favoritos do aparelho.
    const saved = jar.c;
    jar.c = undefined;
    const bad = await req("/api/account/login", { method: "POST", json: { login: "ana@exemplo.com", password: "errada123" }, ip: "10.7.7.2" });
    assert.equal(bad.status, 401);
    assert.equal((await req("/api/account/login", { method: "POST", json: { login: "naoexiste@exemplo.com", password: "x" }, ip: "10.7.7.2" })).data.error, bad.data.error);
    const lg = await req("/api/account/login", { method: "POST", json: { login: "82 98888-1111", password: "segredo123", favorites: ["F72"] }, ip: "10.7.7.2" });
    assert.equal(lg.status, 200);
    assert.deepEqual(lg.data.customer.favorites, ["M58", "F44", "F72"]);

    // Troca de senha: derruba os logins antigos.
    assert.equal((await req("/api/account/password", { method: "POST", json: { current: "errada", password: "novasenha1" } })).status, 401);
    assert.equal((await req("/api/account/password", { method: "POST", json: { current: "segredo123", password: "novasenha1" } })).status, 200);
    assert.equal((await req("/api/account", { cookie: saved })).data.customer, null, "cookie antigo não vale mais");
    assert.equal((await req("/api/account")).data.customer.first_name, "Ana");

    // Painel: vê que tem conta (sem a senha) e gera senha provisória.
    const admin = await login();
    const card = await (await realFetch(`${base}/api/admin/customers/${ana.id}`, { headers: { cookie: admin } })).json();
    assert.equal(card.has_account, true);
    assert.equal("password_hash" in card, false);
    const listJson = await (await realFetch(`${base}/api/admin/customers?filter=todos`, { headers: { cookie: admin } })).text();
    assert.equal(listJson.includes("scrypt"), false);
    const reset = await (await realFetch(`${base}/api/admin/customers/${ana.id}/password`, { method: "POST", headers: { cookie: admin } })).json();
    assert.match(reset.password, /^[a-z2-9]{10}$/);
    assert.equal((await req("/api/account")).data.customer, null, "senha nova derruba a sessão");
    assert.equal((await req("/api/account/login", { method: "POST", json: { login: "ana@exemplo.com", password: reset.password }, ip: "10.7.7.3" })).status, 200);

    // Quem já estava no Clube FINE (sem senha) cria a senha com o mesmo WhatsApp.
    await post("/api/leads", { name: "Bia Clube", phone: "82 97777-2222", consent: true }, { "X-Forwarded-For": "10.7.7.4" });
    const claim = await req("/api/account/signup", { method: "POST", json: { name: "Bia Clube", phone: "82 97777-2222", email: "bia@exemplo.com", password: "senhadabia", terms: true }, cookie: null, ip: "10.7.7.5" });
    assert.equal(claim.status, 200, JSON.stringify(claim.data));
    assert.equal(claim.data.customer.offers, true, "mantém o aceite que já tinha");
    const { rows: bias } = await pool.query("SELECT id FROM customers WHERE phone = '5582977772222'");
    assert.equal(bias.length, 1);

    // Desligando a exigência no painel, volta a comprar sem conta.
    await realFetch(`${base}/api/admin/settings`, { method: "PUT", headers: { cookie: admin, "Content-Type": "application/json" }, body: JSON.stringify({ require_account: false }) });
    assert.equal((await req("/api/catalog")).data.settings.require_account, false);
    assert.equal((await req("/api/orders/whatsapp", { method: "POST", json: { items }, cookie: null, ip: "10.7.7.6" })).status, 200);
  } finally { await setSetting("require_account", false); }
});

const one2 = (pid) => require("../src/db").one("SELECT * FROM orders WHERE public_id = ?", pid);
test("cupons promocionais: criados no painel, % ou R$, mínimo, limite de usos, 1 por cliente e validade", async () => {
  const cookie = await login();
  const call = async (p, method = "GET", json) => {
    const r = await realFetch(base + "/api/admin" + p, { method, headers: { cookie, ...(json ? { "Content-Type": "application/json" } : {}) }, body: json ? JSON.stringify(json) : undefined });
    return { status: r.status, data: await r.json() };
  };
  assert.equal((await realFetch(base + "/api/admin/coupons")).status, 401);
  // Validações
  assert.equal((await call("/coupons", "POST", { code: "X", kind: "pct", value: 10 })).status, 400);
  assert.equal((await call("/coupons", "POST", { code: "MUITO", kind: "pct", value: 95 })).status, 400);
  assert.equal((await call("/coupons", "POST", { code: "FINE-ABC234", kind: "pct", value: 10 })).status, 400);
  const a = await call("/coupons", "POST", { code: "vip40", kind: "pct", value: 40, max_uses: 1, once_per_customer: true });
  assert.equal(a.status, 200);
  assert.equal((await call("/coupons", "POST", { code: "VIP40", kind: "pct", value: 10 })).status, 400, "código repetido");
  assert.equal((await call("/coupons", "POST", { code: "MENOS50", kind: "brl", value: 50, min_subtotal: 300 })).status, 200);
  assert.equal((await call("/coupons", "POST", { code: "VENCIDO", kind: "pct", value: 30, expires_on: "01/01/2026" })).status, 200);

  // Conferência pública (o que a sacola usa)
  let q = await (await realFetch(base + "/api/coupon?code=vip40")).json();
  assert.deepEqual([q.usable, q.promo.kind, q.promo.value], [true, "pct", 40]);
  q = await (await realFetch(base + "/api/coupon?code=VENCIDO")).json();
  assert.deepEqual([q.usable, q.reason], [false, "Esse cupom expirou"]);

  const buyer = { ...customer, email: "cupom1@exemplo.com", phone: "(82) 98888-0001" };
  const items = [{ code: "M58", size: "100 ML", q: 1 }];
  // Vencido e mínimo não atingido são recusados com o motivo.
  let r = await post("/api/checkout", { ...buyer, items, coupon: "VENCIDO" }, { "X-Forwarded-For": "10.7.0.1" });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /expirou/);
  r = await post("/api/checkout", { ...buyer, items, coupon: "MENOS50" }, { "X-Forwarded-For": "10.7.0.1" });
  assert.match((await r.json()).error, /a partir de R\$ 300,00/);
  // R$ 50 fixo com 2 perfumes (acima do mínimo).
  r = await (await post("/api/checkout", { ...buyer, items: [{ code: "M58", size: "100 ML", q: 2 }], coupon: "menos50" }, { "X-Forwarded-For": "10.7.0.1" })).json();
  const o2 = await one2(r.order);
  assert.equal(Number(o2.discount), 50);
  assert.equal(o2.coupon, "MENOS50");

  // 40%: calculado pelo servidor.
  r = await (await post("/api/checkout", { ...buyer, items, coupon: "VIP40" }, { "X-Forwarded-For": "10.7.0.2" })).json();
  const o = await one2(r.order);
  assert.equal(Number(o.discount), Math.round(Number(o.subtotal) * 40) / 100);
  payments["881001"] = { id: 881001, status: "approved", external_reference: r.order, transaction_amount: r.total };
  await post("/api/webhooks/mercadopago", { type: "payment", data: { id: "881001" } });
  assert.equal((await one2(r.order)).status, "pago");
  // Limite de 1 uso atingido: esgotou para todos.
  q = await (await realFetch(base + "/api/coupon?code=VIP40")).json();
  assert.deepEqual([q.usable, q.reason], [false, "Esse cupom esgotou"]);
  r = await post("/api/checkout", { ...buyer, email: "outra@exemplo.com", phone: "(82) 98888-0002", items, coupon: "VIP40" }, { "X-Forwarded-For": "10.7.0.3" });
  assert.match((await r.json()).error, /esgotou/);

  // Painel mostra usos e totais; pausar desliga o cupom.
  const list = (await call("/coupons")).data.coupons;
  const vip = list.find((c) => c.code === "VIP40");
  assert.equal(vip.uses, 1);
  assert.equal(vip.discount_total, Number(o.discount));
  const menos = list.find((c) => c.code === "MENOS50");
  assert.equal((await call("/coupons/" + menos.id, "PUT", { active: false })).status, 200);
  q = await (await realFetch(base + "/api/coupon?code=MENOS50")).json();
  assert.equal(q.usable, false);
  assert.equal((await call("/coupons/" + menos.id, "DELETE")).status, 200);
  assert.equal((await call("/coupons")).data.coupons.some((c) => c.code === "MENOS50"), false);
});

test("sacolas esquecidas: sacola fica na conta, aparece no painel após 1 h e some com o pedido", async () => {
  const { one: q1, run: r1 } = require("../src/db");
  let ck = null;
  const req = async (p, { method = "GET", json, cookie = ck } = {}) => {
    const r = await realFetch(base + p, { method, headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.8.8.1", ...(cookie ? { cookie } : {}) }, body: json ? JSON.stringify(json) : undefined });
    const sc = r.headers.get("set-cookie");
    if (sc && /fine_c=([^;]+)/.test(sc)) ck = "fine_c=" + /fine_c=([^;]+)/.exec(sc)[1];
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  assert.equal((await req("/api/account/bag", { method: "PUT", json: { items: [] } })).status, 401);
  const s = await req("/api/account/signup", { method: "POST", json: { name: "Carla Sacola", phone: "(82) 96666-3333", email: "carla@exemplo.com", password: "senhacarla1", terms: true } });
  assert.equal(s.status, 200);
  const items = [{ code: "F44", size: "50 ML", q: 2 }];
  assert.deepEqual((await req("/api/account/bag", { method: "PUT", json: { items: [{ code: "NAOEXISTE", size: "50 ML", q: 1 }] } })).data, { saved: false });
  assert.deepEqual((await req("/api/account/bag", { method: "PUT", json: { items } })).data, { saved: true });
  const c = await q1("SELECT id, bag, bag_at FROM customers WHERE email = 'carla@exemplo.com'");
  assert.equal(JSON.parse(c.bag)[0].code, "F44");
  const cookie = await login();
  const adm = async (p, method = "GET") => (await realFetch(base + "/api/admin" + p, { method, headers: { cookie } })).json();
  assert.equal((await adm("/abandoned")).some((b) => b.id === c.id), false, "menos de 1 hora: ainda não");
  await r1("UPDATE customers SET bag_at = now() - interval '2 hours' WHERE id = ?", c.id);
  const list = await adm("/abandoned");
  const mine = list.find((b) => b.id === c.id);
  assert.ok(mine);
  assert.equal(mine.items[0].q, 2);
  assert.ok(mine.subtotal > 0);
  assert.equal(mine.bag, undefined);
  assert.ok((await adm("/summary")).abandoned >= 1);
  // Mesma sacola de novo não muda a hora; o cliente fez pedido: some da lista.
  await req("/api/account/bag", { method: "PUT", json: { items } });
  assert.ok((await adm("/abandoned")).some((b) => b.id === c.id));
  assert.equal((await req("/api/orders/whatsapp", { method: "POST", json: { items } })).status, 200);
  assert.equal((await adm("/abandoned")).some((b) => b.id === c.id), false);
  assert.equal((await q1("SELECT bag FROM customers WHERE id = ?", c.id)).bag, null);
  // Dispensar pelo painel
  await req("/api/account/bag", { method: "PUT", json: { items } });
  await r1("UPDATE orders SET created_at = now() - interval '5 hours' WHERE customer_id = ?", c.id); // pedido antigo
  await r1("UPDATE customers SET bag_at = now() - interval '3 hours' WHERE id = ?", c.id);
  assert.ok((await adm("/abandoned")).some((b) => b.id === c.id));
  await adm("/abandoned/" + c.id, "DELETE");
  assert.equal((await adm("/abandoned")).some((b) => b.id === c.id), false);
});

test("chamar de volta: lista quem comprou, aceitou ofertas e parou de comprar", async () => {
  const db = require("../src/db");
  const crypto = require("crypto");
  const mk = async (name, phone, consent) => (await db.one("INSERT INTO customers (name, phone, source, consent, token) VALUES (?, ?, 'checkout', ?, ?) RETURNING id", name, phone, consent, crypto.randomBytes(16).toString("hex"))).id;
  const order = (cid, status, daysAgo, items) => db.run(`INSERT INTO orders (public_id, created_at, channel, status, subtotal, total, items, customer_id)
    VALUES (?, now() - make_interval(days => ?), 'online', ?, 100, 100, ?, ?)`, "WB" + crypto.randomBytes(4).toString("hex"), daysAgo, status, JSON.stringify(items), cid);
  const volta = await mk("Rita Volta", "5582955550001", 1);
  const semAceite = await mk("Sem Aceite", "5582955550002", 0);
  const recente = await mk("Comprou Ontem", "5582955550003", 1);
  const cancelado = await mk("So Cancelado", "5582955550004", 1);
  await order(volta, "entregue", 70, [{ name: "F44 Good Girl", size: "50 ML" }]);
  await order(volta, "pago", 120, [{ name: "M01 Antigo", size: "15 ML" }]);
  await order(semAceite, "entregue", 70, []);
  await order(recente, "pago", 1, []);
  await order(cancelado, "cancelado", 70, []);
  const cookie = await login();
  const adm = async (p, method = "GET") => (await realFetch(base + "/api/admin" + p, { method, headers: { cookie } })).json();
  const ids = (l) => l.map((c) => c.id);
  const l45 = await adm("/winback?days=45");
  assert.ok(ids(l45).includes(volta));
  for (const x of [semAceite, recente, cancelado]) assert.equal(ids(l45).includes(x), false);
  const rita = l45.find((c) => c.id === volta);
  assert.equal(rita.n, 2);
  assert.equal(rita.last_items[0].name, "F44 Good Girl", "cita o que levou na última compra");
  assert.equal(ids(await adm("/winback?days=90")).includes(volta), false, "70 dias ainda não passou de 90");
  assert.ok((await adm("/summary")).winback >= 1);
  await adm("/winback/" + volta, "POST");
  assert.equal(ids(await adm("/winback?days=45")).includes(volta), false, "chamado: sai da lista por 30 dias");
  await db.run("UPDATE customers SET winback_at = now() - interval '31 days' WHERE id = ?", volta);
  assert.ok(ids(await adm("/winback?days=45")).includes(volta));
});

test("fim do frasco: e-mail para a loja com quem deve estar terminando o perfume", async () => {
  const db = require("../src/db");
  const refill = require("../src/refill");
  const crypto = require("crypto");
  const day = (n) => { const d = new Date("2027-06-30T12:00:00Z"); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  const sale = (customer, product, daysAgo, code = null) => db.one("INSERT INTO sales (sold_on, customer, code, product, qty, source) VALUES (?, ?, ?, ?, 1, 'painel') RETURNING id", day(daysAgo), customer, code, product);
  await db.run("INSERT INTO customers (name, phone, source, consent, token) VALUES ('Lara Frasco', '5582912400001', 'painel', 1, ?)", crypto.randomBytes(16).toString("hex"));
  await db.run("INSERT INTO customers (name, phone, source, consent, token, unsubscribed_at) VALUES ('Saiu Frasco', '5582912400002', 'painel', 1, ?, now())", crypto.randomBytes(16).toString("hex"));
  await sale("Lara  Frasco", "100 ml", 215, "M01");      // 240 dias: faltam 25, dentro dos 30 de aviso
  await sale("Novo Frasco", "100 ml", 100);               // longe do fim
  await sale("Recomprou Frasco", "100 ml", 230);          // comprou de novo o mesmo tamanho: vale só a recente
  await sale("recomprou frasco", "100 ml", 10);
  await sale("Antigo Frasco", "100 ml", 400);             // acabou há muito tempo (planilha antiga)
  await sale("Pequeno Frasco", "15 ml", 41);              // 45 dias: faltam 4, dentro dos 6
  await sale("Saiu Frasco", "100 ml", 220);               // pediu para sair
  await sale("Hidratante Frasco", "Velvetkiss", 300);     // não é perfume
  const names = (l) => l.map((r) => r.customer.toLowerCase().replace(/\s+/g, " "));
  const list = await refill.due("2027-06-30");
  const mine = names(list).filter((n) => n.endsWith("frasco"));
  assert.deepEqual(mine.sort(), ["lara frasco", "pequeno frasco"]);
  const lara = list.find((r) => r.customer.startsWith("Lara"));
  assert.equal(lara.phone, "5582912400001", "acha o WhatsApp pelo cadastro com o mesmo nome");
  assert.equal(lara.left, 25);
  const before = emails.length;
  assert.ok((await refill.check({ today: "2027-06-30" })) >= 2);
  const mail = emails.slice(before).find((e) => /Fim do frasco/.test(e.subject));
  assert.ok(mail, "manda o e-mail");
  assert.deepEqual(mail.to, ["dono@loja.exemplo"]);
  assert.match(mail.html, /Lara  Frasco/);
  assert.match(mail.html, /wa\.me\/5582912400001\?text=/);
  assert.doesNotMatch(mail.html, /Saiu Frasco|Novo Frasco|Antigo Frasco/);
  assert.equal(names(await refill.due("2027-06-30")).filter((n) => n.endsWith("frasco")).length, 0, "cada venda avisa uma vez só");
});

test("página inicial: prévia do link (og:image) com endereço completo", async () => {
  const html = await (await realFetch(base + "/")).text();
  assert.match(html, /<meta property="og:image" content="https:\/\/loja\.exemplo\/og\.jpg">/);
  assert.doesNotMatch(html, /__BASE__/);
});

test("link do quiz (/quiz) abre a loja com prévia e o quiz", async () => {
  const r = await realFetch(base + "/quiz");
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /og:image/);
  assert.match(html, /QUIZ_LINK/);
  assert.doesNotMatch(html, /__BASE__/);
});

test("cartão: ao voltar do Mercado Pago, a tela do pedido confirma o pagamento e os e-mails saem", async () => {
  const before = emails.length;
  const r = await (await post("/api/checkout", { ...customer, email: "cartao@exemplo.com", phone: "82 95555-4444", items: [{ code: "M43", size: "15 ML", q: 1 }], method: "card" }, { "X-Forwarded-For": "10.6.0.1" })).json();
  assert.ok(r.url);
  payments["990001"] = { id: 990001, status: "approved", external_reference: r.order, transaction_amount: r.total, payment_method_id: "visa" };
  const st = await (await realFetch(base + "/api/orders/" + r.order + "?payment_id=990001")).json();
  assert.equal(st.status, "pago");
  assert.equal(st.channel, undefined);
  await new Promise((ok) => setTimeout(ok, 50));
  const sent = emails.slice(before);
  assert.ok(sent.some((e) => e.to[0] === "dono@loja.exemplo" && /pago|venda|pedido/i.test(e.subject)), "aviso para a loja");
  assert.ok(sent.some((e) => e.to[0] === "cartao@exemplo.com" && /confirmado/i.test(e.subject)), "aviso para o cliente");
});

test("novo cadastro (conta ou Clube FINE) avisa a loja por e-mail", async () => {
  const before = emails.length;
  const r = await realFetch(base + "/api/account/signup", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.5.0.1" }, body: JSON.stringify({ name: "Davi Aviso", phone: "82 93131-5555", email: "davi.aviso@exemplo.com", password: "senhadavi1", terms: true }) });
  assert.equal(r.status, 200);
  await realFetch(base + "/api/leads", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.5.0.2" }, body: JSON.stringify({ name: "Eva Clube", phone: "82 93131-6666", email: "eva.clube@exemplo.com", consent: true }) });
  await new Promise((ok) => setTimeout(ok, 80));
  const sent = emails.slice(before).filter((e) => e.to[0] === "dono@loja.exemplo" && /Novo cadastro/.test(e.subject));
  assert.equal(sent.length, 2);
  assert.match(sent[0].subject, /Davi Aviso.*conta no site/);
  assert.match(sent[0].html, /ofertas: <b>não<\/b>/);
  assert.match(sent[1].subject, /Eva Clube.*Clube FINE/);
});

test("cupom de teste: pedido grátis só com o painel logado, sai como teste e não conta como venda", async () => {
  const cookie = await login();
  const mk = await realFetch(base + "/api/admin/coupons", { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ code: "TESTEFINE", test_only: true, kind: "brl", value: 5 }) });
  assert.equal(mk.status, 200);
  // Sem o painel: o código nem existe.
  assert.deepEqual(await (await realFetch(base + "/api/coupon?code=TESTEFINE")).json(), { usable: false });
  const buyer = { ...customer, email: "teste.gratis@exemplo.com", phone: "82 92222-7777", items: [{ code: "M43", size: "100 ML", q: 1 }], method: "card", coupon: "TESTEFINE" };
  const out = await post("/api/checkout", buyer, { "X-Forwarded-For": "10.4.0.1" });
  assert.equal(out.status, 400);
  assert.match((await out.json()).error, /Cupom inválido/);
  // Com o painel logado no mesmo navegador: grátis e já confirmado.
  const q = await (await realFetch(base + "/api/coupon?code=TESTEFINE", { headers: { cookie } })).json();
  assert.equal(q.usable, true);
  assert.equal(q.promo.value, 100);
  const before = emails.length;
  const r = await (await post("/api/checkout", buyer, { "X-Forwarded-For": "10.4.0.2", cookie })).json();
  assert.equal(r.free, true);
  assert.equal(r.total, 0);
  const o = await one2(r.order);
  assert.deepEqual([o.channel, o.status, Number(o.total)], ["teste", "pago", 0]);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.ok(emails.slice(before).some((e) => e.to[0] === "dono@loja.exemplo"), "aviso de venda (teste) para a loja");
  // Não entra no controle de vendas.
  const s = await (await realFetch(base + "/api/admin/sales", { headers: { cookie } })).json();
  assert.equal(s.sales.some((x) => String(x.order_ref || "").startsWith(r.order)), false);
});

test("segurança: CSP no painel bloqueia script embutido e a loja só conecta ao próprio site e ao ViaCEP", async () => {
  const adminCsp = (await realFetch(base + "/admin/")).headers.get("content-security-policy");
  assert.match(adminCsp, /script-src 'self'(;|$)/);
  assert.match(adminCsp, /frame-ancestors 'none'/);
  assert.match(adminCsp, /object-src 'none'/);
  const apiCsp = (await realFetch(base + "/api/admin/me")).headers.get("content-security-policy");
  assert.equal(apiCsp, adminCsp);
  const shopCsp = (await realFetch(base + "/")).headers.get("content-security-policy");
  assert.match(shopCsp, /connect-src 'self' https:\/\/viacep\.com\.br/);
  assert.match(shopCsp, /frame-ancestors 'none'/);
  // Nenhum onclick/onerror nos arquivos do painel (a CSP do painel não deixaria rodar).
  for (const f of ["admin.js", "coupons.js", "sales.js", "sales-calc.js", "index.html"]) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", "admin", f), "utf8"), /\son(click|error|load|change|input|submit)=/, f);
  }
});

test("segurança: trocar ADMIN_PASSWORD derruba os logins antigos do painel", async () => {
  const r = await post("/api/admin/login", { password: "senha-teste" }, { "X-Forwarded-For": "10.9.9.1" });
  const cookie = r.headers.get("set-cookie").split(";")[0];
  assert.equal((await realFetch(base + "/api/admin/orders", { headers: { cookie } })).status, 200);
  process.env.ADMIN_PASSWORD = "outra-senha-forte";
  try {
    assert.equal((await realFetch(base + "/api/admin/orders", { headers: { cookie } })).status, 401);
  } finally { process.env.ADMIN_PASSWORD = "senha-teste"; }
  assert.equal((await realFetch(base + "/api/admin/orders", { headers: { cookie } })).status, 200);
});

test("segurança: conta trava depois de muitas senhas erradas, mesmo vindo de IPs diferentes", async () => {
  const accounts = require("../src/accounts");
  const hash = await accounts.hashPassword("certa12345");
  await require("../src/db").run("INSERT INTO customers (name, phone, email, source, password_hash, token) VALUES ('Trava Teste', '5582977770000', 'trava@exemplo.com', 'cadastro', ?, ?)", hash, crypto.randomBytes(16).toString("hex"));
  for (let i = 0; i < 8; i++) {
    const r = await post("/api/account/login", { login: "trava@exemplo.com", password: "errada" + i }, { "X-Forwarded-For": "10.8.0." + i });
    assert.equal(r.status, 401);
  }
  // Até a senha certa é recusada enquanto a conta está travada (e pelo WhatsApp também).
  const locked = await post("/api/account/login", { login: "trava@exemplo.com", password: "certa12345" }, { "X-Forwarded-For": "10.8.1.1" });
  assert.equal(locked.status, 429);
  assert.equal((await post("/api/account/login", { login: "82 97777-0000", password: "certa12345" }, { "X-Forwarded-For": "10.8.1.2" })).status, 429);
  // Senha provisória do painel libera a conta.
  const { id } = await require("../src/db").one("SELECT id FROM customers WHERE email = 'trava@exemplo.com'");
  const reset = await (await realFetch(base + `/api/admin/customers/${id}/password`, { method: "POST", headers: { cookie: await login() } })).json();
  assert.equal((await post("/api/account/login", { login: "trava@exemplo.com", password: reset.password }, { "X-Forwarded-For": "10.8.1.3" })).status, 200);
});

test("segurança: erro inesperado não mostra detalhes internos ao cliente", async () => {
  const orig = pool.query, origErr = console.error;
  pool.query = async () => { const e = new TypeError("relation \"orders\" detalhe interno do banco"); throw e; };
  console.error = () => {};
  try {
    const r = await realFetch(base + "/api/orders/ABCDEF1234");
    assert.equal(r.status, 500);
    assert.deepEqual(await r.json(), { error: "Erro no servidor. Tente de novo em instantes." });
  } finally { pool.query = orig; console.error = origErr; }
});

test("contador de visitas: conta pessoas por dia, sem robôs nem o dono, e mostra no painel", async () => {
  const db = require("../src/db");
  await db.run("DELETE FROM visits");
  const chrome = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
  const open = (p, headers) => realFetch(base + p, { headers: { "user-agent": chrome, ...headers } });
  await open("/", { "X-Forwarded-For": "10.9.0.1", referer: "https://l.instagram.com/" });
  await open("/", { "X-Forwarded-For": "10.9.0.1" }); // mesma pessoa de novo: 1 visitante, 2 páginas
  await open("/quiz?utm_source=stories", { "X-Forwarded-For": "10.9.0.2" });
  await open("/", { "X-Forwarded-For": "10.9.0.3", "user-agent": "WhatsApp/2.23.20.0 A" }); // prévia de link
  await open("/", { "X-Forwarded-For": "10.9.0.4", "user-agent": "Googlebot/2.1" });
  await open("/", { "X-Forwarded-For": "10.9.0.5", cookie: await login() }); // dono com o painel aberto
  let rows = [];
  for (let i = 0; i < 50 && (rows = await db.all("SELECT * FROM visits ORDER BY page")).reduce((a, r) => a + r.views, 0) < 3; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(rows.length, 2);
  const home = rows.find((r) => r.page === "/"), quiz = rows.find((r) => r.page === "/quiz");
  assert.equal(home.views, 2); assert.equal(home.source, "instagram"); assert.equal(home.device, "celular");
  assert.equal(quiz.source, "stories");
  // Não guarda IP nem nada legível: só um código embaralhado.
  assert.match(home.visitor, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(rows).includes("10.9.0"));

  assert.equal((await realFetch(base + "/api/admin/visits")).status, 401);
  const v = await (await realFetch(base + "/api/admin/visits", { headers: { cookie: await login() } })).json();
  assert.equal(v.today, 2); assert.equal(v.today_views, 3); assert.equal(v.month, 2);
  assert.equal(v.daily.length, 30); assert.equal(v.daily.at(-1).n, 2);
  assert.deepEqual(v.sources.map((s) => s.name).sort(), ["instagram", "stories"]);
  // Horário de cada visita, no horário de Maceió: a mesma pessoa é 1 linha com 2 páginas.
  assert.equal(v.recent.length, 2);
  const hhmm = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Maceio", hour: "2-digit", minute: "2-digit" });
  const homeRow = v.recent.find((r) => r.page === "/");
  assert.equal(homeRow.views, 2); assert.match(homeRow.arrived, /^\d\d:\d\d$/);
  assert.ok(Math.abs(Number(homeRow.arrived.slice(0, 2)) - Number(hhmm.slice(0, 2))) % 23 <= 1, homeRow.arrived + " vs " + hhmm);
  const sum = await (await realFetch(base + "/api/admin/summary", { headers: { cookie: await login() } })).json();
  assert.equal(sum.visits_today, 2);

  // Dias anteriores: o código do visitante é apagado e só a contagem fica.
  await db.run("UPDATE visits SET day = day - 3");
  const v2 = await (await realFetch(base + "/api/admin/visits", { headers: { cookie: await login() } })).json();
  assert.equal(v2.today, 0); assert.equal(v2.week, 2);
  assert.equal((await db.one("SELECT COUNT(*)::int n FROM visits WHERE visitor IS NOT NULL")).n, 0);
});

test("revisão: formulário público não troca nome nem e-mail de quem tem conta", async () => {
  const db = require("../src/db");
  const h = { "Content-Type": "application/json", "X-Forwarded-For": "10.6.0.1" };
  const s = await realFetch(base + "/api/account/signup", { method: "POST", headers: h, body: JSON.stringify({ name: "Gabi Conta", phone: "82 91212-3434", email: "gabi@exemplo.com", password: "senhadagabi", terms: true }) });
  assert.equal(s.status, 200);
  // Alguém que sabe o WhatsApp da Gabi tenta trocar o e-mail dela pelo Clube FINE.
  const r = await (await realFetch(base + "/api/leads", { method: "POST", headers: { ...h, "X-Forwarded-For": "10.6.0.2" }, body: JSON.stringify({ name: "Invasor", phone: "82 91212-3434", email: "invasor@exemplo.com", consent: true }) })).json();
  assert.equal(r.ok, true);
  assert.equal(r.coupon, undefined);
  const c = await db.one("SELECT name, email FROM customers WHERE phone = '5582912123434'");
  assert.equal(c.name, "Gabi Conta");
  assert.equal(c.email, "gabi@exemplo.com");
});

test("revisão: pedido no cartão sem pagamento é cancelado quando o link do Mercado Pago vence", async () => {
  const db = require("../src/db");
  const { order } = await (await post("/api/checkout", { ...customer, items: [{ code: "F35", size: "15 ML", q: 1 }] }, { "X-Forwarded-For": "10.6.1.1" })).json();
  const { order: paid, total } = await (await post("/api/checkout", { ...customer, items: [{ code: "F35", size: "15 ML", q: 1 }] }, { "X-Forwarded-For": "10.6.1.1" })).json();
  await db.run("UPDATE orders SET created_at = now() - interval '4 days' WHERE public_id IN (?, ?)", order, paid);
  payments["777001"] = { id: 777001, status: "approved", external_reference: paid, transaction_amount: total };
  await reconcilePending();
  assert.equal((await db.one("SELECT status FROM orders WHERE public_id = ?", order)).status, "cancelado");
  assert.equal((await db.one("SELECT status FROM orders WHERE public_id = ?", paid)).status, "pago");
});

test("revisão: endereço inexistente mostra página da loja e o sitemap tem o quiz", async () => {
  const r = await realFetch(base + "/nao-existe");
  assert.equal(r.status, 404);
  assert.match(await r.text(), /Página não encontrada/);
  assert.match(await (await realFetch(base + "/sitemap.xml")).text(), /\/quiz<\/loc>/);
});

test("Instagram da loja: painel guarda só o nome de usuário e a loja recebe no catálogo", async () => {
  assert.equal((await (await realFetch(base + "/api/catalog")).json()).settings.instagram, "fine_imports_"); // padrão da loja
  const cookie = await login();
  const put = (v) => realFetch(base + "/api/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ instagram: v }) });
  assert.equal((await (await put("https://www.instagram.com/fine.imports_/?hl=pt")).json()).instagram, "fine.imports_");
  assert.equal((await (await put("@fineimports")).json()).instagram, "fineimports");
  assert.equal((await put("<script>")).status, 400);
  assert.equal((await (await realFetch(base + "/api/catalog")).json()).settings.instagram, "fineimports");
});

test("miniaturas: toda foto de perfume tem miniatura atualizada (rode python3 scripts/thumbs.py)", () => {
  const crypto = require("crypto");
  const dir = path.join(__dirname, "..", "public", "perfumes");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "sm", "manifest.json"), "utf8"));
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".jpg"))) {
    const code = f.slice(0, -4);
    assert.ok(fs.existsSync(path.join(dir, "sm", code + ".webp")), `falta a miniatura de ${f}`);
    assert.equal(manifest[code], crypto.createHash("sha1").update(fs.readFileSync(path.join(dir, f))).digest("hex"), `${f} mudou: rode python3 scripts/thumbs.py`);
  }
});

test("busca de perfume parecido: a IA só é chamada com a chave, uma vez por nome, e a resposta é conferida", async () => {
  const get = async (q) => { const r = await realFetch(base + "/api/similar?q=" + encodeURIComponent(q)); return { status: r.status, body: await r.json() }; };
  const say = (o, stop = "end_turn") => () => Response.json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify(o) }] });
  const flag = async () => (await (await realFetch(base + "/api/catalog")).json()).settings.similar_ai;
  const full = { found: true, name: "Perfume Raro", brand: "Casa X", gender: "M", family: "Aromático couro", notes: ["Tabaco", "couro"], owned_code: "", match_code: "M70", reason: "Os dois têm tabaco e couro" };
  assert.equal(await flag(), false);
  assert.equal((await get("perfume raro")).status, 404);
  assert.doesNotMatch(await (await realFetch(base + "/privacidade")).text(), /Anthropic/);
  process.env.ANTHROPIC_API_KEY = "sk-teste"; process.env.SIMILAR_AI_DAILY = "4";
  try {
    assert.equal(await flag(), true);
    assert.match(await (await realFetch(base + "/privacidade")).text(), /Anthropic/);
    aiReply = say(full);
    const a = await get("Perfume Raro");
    assert.equal(a.body.ref.pick, "M70"); assert.deepEqual(a.body.ref.notes, ["tabaco", "couro"]);
    assert.deepEqual((await get("  perfume RARO! ")).body, a.body);
    assert.equal(aiCalls.length, 1); // segunda vez veio do banco
    assert.match(aiCalls[0].system, /M70 \| Burberry London/);
    aiReply = say({ ...full, owned_code: "M51" });
    assert.deepEqual((await get("outro nome")).body, { found: true, code: "M51" });
    aiReply = say({ ...full, match_code: "M99" }); // código que não existe na loja
    assert.deepEqual((await get("terceiro nome")).body, { found: false });
    aiReply = say(full, "max_tokens");
    assert.equal((await get("quarto nome")).status, 502);
    assert.equal((await get("quinto nome")).status, 429); // limite do dia
    assert.equal(aiCalls.length, 4);
  } finally { delete process.env.ANTHROPIC_API_KEY; delete process.env.SIMILAR_AI_DAILY; }
});
