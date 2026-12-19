"use strict";
// Controle de vendas do painel (a planilha "Controle de Vendas" dentro do site).
// - Vendas lançadas à mão (WhatsApp, em mãos), importadas da planilha .xlsx e as do site
//   (copiadas sozinhas quando o pedido é pago; somem se o pedido for cancelado ou reembolsado).
// - Parâmetros (preço, custo de compra e de entrega por produto) e a meta do mês ficam em settings.
const ExcelJS = require("exceljs");
const JSZip = require("jszip"); // já vem com o exceljs
const path = require("path");
const { one, all, run, tx, settings, setSetting } = require("./db");
const calc = require(path.join(__dirname, "..", "admin", "sales-calc.js"));

const PAY_METHODS = ["Pix", "Cartão", "Dinheiro", "A receber", "Cartão (link da Vitória)"];
// Sem custo no padrão: os custos reais entram pela aba Parâmetros ou pela importação da planilha.
const DEFAULT_PARAMS = [
  { name: "15 ml", price: 60, cost: 0, delivery: 5, min_margin: 0.5 },
  { name: "50 ml", price: 130, cost: 0, delivery: 5, min_margin: 0.5 },
  { name: "100 ml", price: 195, cost: 0, delivery: 5, min_margin: 0.5 },
  { name: "Velvetkiss", price: 35, cost: 0, delivery: 5, min_margin: 0.5 },
  { name: "Lip Tint", price: 30, cost: 0, delivery: 5, min_margin: 0.5 },
];
const PAID = ["pago", "verificar_valor", "enviado", "entregue"];
const COLS = "id, sold_on, customer, code, product, qty, unit_price, delivery, other_cost, pay_method, received, due_on, notes, source, order_ref";

const clip = (v, n) => String(v ?? "").trim().slice(0, n);
const money = (v, label) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n > 1e6) throw new Error(`${label}: valor inválido`);
  return calc.r2(n);
};
function day(v, label) {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  throw new Error(`${label}: data inválida (use dd/mm/aaaa)`);
}

const params = () => {
  const p = settings().sales_params;
  return Array.isArray(p) && p.length ? p : DEFAULT_PARAMS;
};
const goal = () => ({ count: null, revenue: null, ...(settings().sales_goal || {}) });

function cleanSale(b) {
  const product = clip(b.product, 60);
  if (!product) throw new Error("Escolha o produto (ex.: 100 ml)");
  const qty = Math.floor(Number(b.qty) || 1);
  if (!(qty >= 1 && qty <= 999)) throw new Error("Quantidade inválida");
  return {
    sold_on: day(b.sold_on, "Data"), customer: clip(b.customer, 80) || null, code: ((c) => (/^[a-z]{1,3}-?\d{1,4}$/i.test(c) ? c.toUpperCase() : c))(clip(b.code, 40)) || null, product, qty,
    unit_price: money(b.unit_price, "Preço praticado"), delivery: money(b.delivery, "Entrega real"), other_cost: money(b.other_cost, "Outros custos") || 0,
    pay_method: clip(b.pay_method, 40) || null, received: money(b.received, "Já recebido"), due_on: day(b.due_on, "Recebimento"), notes: clip(b.notes, 300) || null,
  };
}
const FIELDS = ["sold_on", "customer", "code", "product", "qty", "unit_price", "delivery", "other_cost", "pay_method", "received", "due_on", "notes"];

async function create(b, source = "painel") {
  const s = cleanSale(b);
  return one(`INSERT INTO sales (${FIELDS.join(", ")}, source) VALUES (${FIELDS.map(() => "?").join(", ")}, ?) RETURNING ${COLS}`, ...FIELDS.map((f) => s[f]), source);
}
async function update(id, b) {
  const s = cleanSale(b);
  return one(`UPDATE sales SET ${FIELDS.map((f) => `${f} = ?`).join(", ")} WHERE id = ? AND NOT hidden RETURNING ${COLS}`, ...FIELDS.map((f) => s[f]), Number(id));
}
// Venda do site só é escondida: apagada de vez, voltaria na próxima sincronização (o pedido continua pago).
const remove = async (id) => (await run("UPDATE sales SET hidden = true WHERE id = ? AND source = 'site' AND NOT hidden", Number(id))).changes > 0
  || (await run("DELETE FROM sales WHERE id = ? AND source <> 'site'", Number(id))).changes > 0;

/** Produto da planilha para um item do site: o tamanho do perfume ("100 ML" → "100 ml") ou o nome do item. */
function productOfItem(i, list) {
  const k = (s) => String(s || "").trim().toLowerCase();
  const bySize = list.find((p) => k(p.name) === k(i.size));
  if (bySize) return bySize.name;
  const byName = list.find((p) => k(i.name).includes(k(p.name)));
  if (byName) return byName.name;
  return clip(i.category === "perfume" ? i.size : i.name, 60) || "Outro";
}

/** Copia para o controle os pedidos pagos do site e tira os que foram cancelados/reembolsados. Idempotente. */
async function syncSite() {
  await run(`DELETE FROM sales WHERE source = 'site' AND split_part(order_ref, '#', 1) IN
    (SELECT public_id FROM orders WHERE status IN ('cancelado','reembolsado') OR channel = 'teste')`);
  const orders = await all(`SELECT public_id, created_at, customer_name, items, subtotal, discount, pay_method FROM orders
    WHERE channel = 'online' AND status IN (${PAID.map(() => "?").join(",")})
      AND NOT EXISTS (SELECT 1 FROM sales WHERE split_part(sales.order_ref, '#', 1) = orders.public_id)`, ...PAID);
  if (!orders.length) return 0;
  const list = params();
  let n = 0;
  await tx(async () => {
    for (const o of orders) {
      const items = JSON.parse(o.items || "[]");
      // Cupom: o desconto é distribuído no preço de cada item, para o faturamento ser o valor recebido.
      const factor = o.subtotal > 0 && o.discount > 0 ? Math.max(0, 1 - o.discount / o.subtotal) : 1;
      for (const [idx, i] of items.entries()) {
        const r = await run(`INSERT INTO sales (sold_on, customer, code, product, qty, unit_price, pay_method, notes, source, order_ref)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'site', ?) ON CONFLICT (order_ref) DO NOTHING`,
          String(o.created_at).slice(0, 10), o.customer_name, i.category === "perfume" ? i.code : null, productOfItem(i, list), i.q,
          calc.r2(i.unit * factor), o.pay_method === "card" ? "Cartão" : "Pix", `Site · pedido ${o.public_id} · ${clip(i.name, 120)}`, `${o.public_id}#${idx}`);
        n += r.changes;
      }
    }
  });
  return n;
}

async function list() {
  const added = await syncSite().catch((e) => { console.error("controle de vendas (site):", e.message); return 0; });
  const sales = await all(`SELECT ${COLS} FROM sales WHERE NOT hidden ORDER BY sold_on NULLS FIRST, id`);
  return { sales, params: params(), goal: goal(), pay_methods: PAY_METHODS, site_added: added };
}

function cleanParams(v) {
  if (!Array.isArray(v) || !v.length || v.length > 30) throw new Error("Parâmetros inválidos");
  const names = new Set();
  return v.map((p) => {
    const name = clip(p?.name, 60);
    if (!name) throw new Error("Todo produto precisa de um nome");
    if (names.has(name.toLowerCase())) throw new Error(`Produto repetido: ${name}`);
    names.add(name.toLowerCase());
    const mm = Number(p?.min_margin);
    return { name, price: money(p?.price, `Preço de ${name}`) ?? 0, cost: money(p?.cost, `Custo de ${name}`) ?? 0,
      delivery: money(p?.delivery, `Entrega de ${name}`) ?? 0, min_margin: Number.isFinite(mm) && mm >= 0 && mm <= 1 ? mm : 0.5 };
  });
}
async function saveConfig(b) {
  if (b.params !== undefined) await setSetting("sales_params", cleanParams(b.params));
  if (b.goal !== undefined) {
    const c = b.goal?.count === "" || b.goal?.count == null ? null : Math.floor(Number(b.goal.count));
    if (c !== null && !(c >= 0 && c <= 100000)) throw new Error("Meta de vendas inválida");
    await setSetting("sales_goal", { count: c, revenue: money(b.goal?.revenue, "Meta de faturamento") });
  }
  return { params: params(), goal: goal() };
}

// ---------- Planilha (.xlsx) ----------
const cellVal = (c) => {
  let v = c?.value;
  if (v && typeof v === "object" && !(v instanceof Date)) v = "result" in v ? v.result : v.richText ? v.richText.map((t) => t.text).join("") : v.text ?? null;
  return v === undefined ? null : v;
};

/** Tira gráficos, desenhos e comentários do arquivo: não importam aqui, e os de alguns programas
 * (Excel, Numbers, LibreOffice, Python) travam a leitura. Só as células são usadas. */
async function cellsOnly(buf) {
  const zip = await JSZip.loadAsync(buf);
  const DROP = /^xl\/(charts|drawings)\/|^xl\/comments[^/]*\.xml$/;
  for (const name of Object.keys(zip.files)) {
    const edit = async (fn) => zip.file(name, fn(await zip.file(name).async("string")));
    if (DROP.test(name)) zip.remove(name);
    else if (/^xl\/worksheets\/_rels\/.+\.rels$/.test(name)) await edit((x) => x.replace(/<Relationship\b[^>]*\/(drawing|vmlDrawing|comments)"[^>]*\/>/g, ""));
    else if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) await edit((x) => x.replace(/<(drawing|legacyDrawing)\b[^>]*\/>/g, ""));
    else if (name === "[Content_Types].xml") await edit((x) => x.replace(/<Override\b[^>]*PartName="\/xl\/(charts\/|drawings\/|comments)[^>]*\/>/g, ""));
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

/** Importa a aba Vendas (e os Parâmetros) da planilha. Substitui as vendas que vieram de uma importação anterior. */
async function importXlsx(buf) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(await cellsOnly(buf)); } catch { throw new Error("Arquivo não é uma planilha .xlsx válida"); }
  const ws = wb.getWorksheet("Vendas");
  if (!ws) throw new Error('A planilha precisa ter a aba "Vendas"');
  // Acha as colunas pelo cabeçalho (linha com "Produto"), para aceitar planilhas com colunas a mais.
  let headRow = null;
  for (let r = 1; r <= 15 && !headRow; r++) if (ws.getRow(r).values.some((v) => String(cellVal({ value: v }) || "").trim() === "Produto")) headRow = r;
  if (!headRow) throw new Error('Não achei o cabeçalho da aba "Vendas" (coluna "Produto")');
  const col = {};
  ws.getRow(headRow).eachCell((c, i) => { col[String(cellVal(c) || "").trim().toLowerCase()] = i; });
  const find = (...starts) => { for (const s of starts) { const k = Object.keys(col).find((h) => h.startsWith(s)); if (k) return col[k]; } return null; };
  const C = {
    sold_on: find("data"), customer: find("cliente"), code: find("código"), product: find("produto"), qty: find("qtd"),
    other_cost: find("outros custos"), pay_method: find("pagamento"), delivery: find("entrega real"), due_on: find("recebimento"),
    unit_price: find("preço praticado"), received: find("já recebido"), notes: find("observ"),
  };
  const rows = [];
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const g = (f) => (C[f] ? cellVal(ws.getRow(r).getCell(C[f])) : null);
    if (!String(g("product") ?? "").trim()) continue;
    try { rows.push(cleanSale(Object.fromEntries(Object.keys(C).map((f) => [f, g(f)])))); }
    catch (e) { throw new Error(`Linha ${r} da aba Vendas: ${e.message}`); }
  }
  let newParams = null;
  const wp = wb.getWorksheet("Parâmetros");
  if (wp) {
    const list = [];
    for (let r = 6; r <= 40; r++) {
      const name = String(cellVal(wp.getRow(r).getCell(1)) ?? "").trim();
      const price = cellVal(wp.getRow(r).getCell(2));
      if (!name || typeof price !== "number") { if (list.length) break; continue; }
      list.push({ name, price, cost: cellVal(wp.getRow(r).getCell(3)), delivery: cellVal(wp.getRow(r).getCell(4)), min_margin: cellVal(wp.getRow(r).getCell(6)) });
    }
    if (list.length) newParams = cleanParams(list);
  }
  await tx(async () => {
    await run("DELETE FROM sales WHERE source = 'planilha'");
    for (const s of rows) await create(s, "planilha");
    if (newParams) await setSetting("sales_params", newParams);
  });
  return { imported: rows.length, params: !!newParams };
}

/** Planilha .xlsx com o controle atual (Painel, Vendas, Mais vendidos, Parâmetros), para guardar ou mandar ao contador. */
async function exportXlsx() {
  const { sales } = await list();
  const P = params();
  const S = calc.summarize(sales, P, new Date().toISOString());
  const wb = new ExcelJS.Workbook();
  wb.creator = "FINE Imports";
  const BRL = '"R$" #,##0.00', PCT = "0.0%", DATE = "dd/mm/yyyy";
  const NAVY = "FF1F2A44";
  const sheet = (name, title, sub, headers, widths) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 4 }] });
    ws.getCell("A1").value = title; ws.getCell("A1").font = { bold: true, size: 16, color: { argb: NAVY } };
    ws.getCell("A2").value = sub; ws.getCell("A2").font = { color: { argb: "FF5C6577" } };
    const h = ws.getRow(4);
    headers.forEach((t, i) => { const c = h.getCell(i + 1); c.value = t; c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } }; c.alignment = { wrapText: true, vertical: "middle" }; });
    h.height = 32;
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    return ws;
  };
  const fmt = (ws, formats) => ws.eachRow((r, n) => { if (n > 4) formats.forEach((f, i) => { if (f) r.getCell(i + 1).numFmt = f; }); });
  const d = (s) => (s ? new Date(s + "T12:00:00Z") : null);

  const pn = sheet("Painel", "FINE IMPORTS — Painel de Desempenho", `Gerado em ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Maceio" })} pelo painel do site`, ["Indicador", "Valor"], [30, 18]);
  const T = S.totals;
  [["Faturamento", T.revenue, BRL], ["Custo total", T.cost, BRL], ["Lucro", T.profit, BRL], ["Margem de lucro", T.margin, PCT], ["Nº de vendas", T.count], ["Unidades vendidas", T.units],
    ["Ticket médio", T.ticket, BRL], ["Lucro por unidade", T.profitPerUnit, BRL], ["A receber", T.receivable, BRL]]
    .forEach(([k, v, f]) => { const r = pn.addRow([k, v]); if (f) r.getCell(2).numFmt = f; });
  pn.addRow([]);
  const hr = pn.addRow(["Desempenho por produto", "Unidades", "Faturamento", "Custo", "Lucro", "Margem"]); hr.font = { bold: true };
  S.byProduct.forEach((p) => { const r = pn.addRow([p.name, p.units, p.revenue, p.cost, p.profit, p.margin]); [3, 4, 5].forEach((i) => { r.getCell(i).numFmt = BRL; }); r.getCell(6).numFmt = PCT; });
  [3, 4, 5, 6].forEach((i) => { pn.getColumn(i).width = 14; });

  const vs = sheet("Vendas", "FINE IMPORTS", "Registro de vendas", ["Nº", "Data", "Cliente", "Código do produto", "Produto", "Qtd", "Preço unit. (R$)", "Faturamento (R$)", "Custo dos produtos (R$)", "Custo de entrega (R$)", "Outros custos (R$)", "Custo total (R$)", "Lucro (R$)", "Margem de lucro", "Pagamento", "Já recebido (R$)", "Falta receber (R$)", "Recebimento", "Origem", "Observação"],
    [5, 11, 22, 14, 12, 6, 12, 13, 13, 12, 12, 12, 12, 10, 16, 12, 12, 12, 10, 40]);
  S.rows.forEach((x, i) => vs.addRow([i + 1, d(x.sold_on), x.customer, x.code, x.product, x.qty, x.price, x.revenue, x.productCost, x.delivery, x.other, x.cost, x.profit, x.margin, x.pay_method, x.received, x.balance, d(x.due_on), { planilha: "Planilha", site: "Site", painel: "Painel" }[x.source] || x.source, x.notes]));
  fmt(vs, [null, DATE, null, null, null, null, BRL, BRL, BRL, BRL, BRL, BRL, BRL, PCT, null, BRL, BRL, DATE]);

  const mv = sheet("Mais vendidos", "FINE IMPORTS — Mercadorias mais vendidas", "Ranking por unidades vendidas", ["Posição", "Perfume", "Unidades", "Faturamento", "Custo", "Lucro", "% do fat."], [9, 14, 10, 13, 13, 13, 10]);
  S.ranking.forEach((g) => mv.addRow([g.pos, g.code, g.units, g.revenue, g.cost, g.profit, g.share]));
  fmt(mv, [null, null, null, BRL, BRL, BRL, PCT]);

  const pp = sheet("Parâmetros", "FINE IMPORTS", "Parâmetros de produtos — preços e custos", ["Produto", "Preço de venda (R$)", "Custo de compra (R$)", "Custo de entrega (R$)", "Custo total unit. (R$)", "Margem mínima desejada"], [14, 14, 14, 14, 14, 14]);
  P.forEach((p) => pp.addRow([p.name, p.price, p.cost, p.delivery, calc.r2(p.cost + p.delivery), p.min_margin]));
  fmt(pp, [null, BRL, BRL, BRL, BRL, PCT]);
  return wb.xlsx.writeBuffer();
}

module.exports = { list, create, update, remove, saveConfig, syncSite, importXlsx, exportXlsx, PAY_METHODS, DEFAULT_PARAMS };
