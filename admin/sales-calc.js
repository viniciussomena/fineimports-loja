"use strict";
// Contas do Controle de vendas: as mesmas fórmulas da planilha "FINE Imports – Controle de Vendas".
// Roda no painel (navegador) e no servidor (para gerar a planilha .xlsx), então as duas contas batem sempre.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SalesCalc = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const key = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

  /** Parâmetro (preço, custo, entrega) do produto da venda, pelo nome: "15 ml", "100 ml", "Velvetkiss"… */
  function paramOf(params, product) {
    const k = key(product);
    return (params || []).find((p) => key(p.name) === k) || null;
  }

  /** Uma linha da aba Vendas com as colunas calculadas (Preço unit., Faturamento, Custos, Lucro, Margem). */
  function row(s, params) {
    const p = paramOf(params, s.product);
    const qty = Math.max(1, Math.floor(Number(s.qty) || 1));
    const price = num(s.unit_price) ?? (p ? Number(p.price) || 0 : 0);
    const revenue = r2(qty * price);
    const productCost = r2(qty * (p ? Number(p.cost) || 0 : 0));
    const delivery = num(s.delivery) ?? r2(qty * (p ? Number(p.delivery) || 0 : 0));
    const other = num(s.other_cost) || 0;
    const cost = r2(productCost + delivery + other);
    const profit = r2(revenue - cost);
    // Recebido: o valor informado; sem valor, "A receber" = nada recebido e as demais formas = tudo recebido.
    const received = num(s.received) ?? (key(s.pay_method) === "a receber" ? 0 : revenue);
    const balance = r2(Math.max(0, revenue - received));
    return {
      ...s, qty, price: r2(price), revenue, productCost, delivery: r2(delivery), other: r2(other), cost, profit,
      margin: revenue ? profit / revenue : null, received: r2(received), balance, noParam: !p,
    };
  }

  function summarize(sales, params, today) {
    const rows = (sales || []).map((s) => row(s, params));
    const sum = (list, f) => r2(list.reduce((a, x) => a + (Number(x[f]) || 0), 0));
    const totals = {
      revenue: sum(rows, "revenue"), cost: sum(rows, "cost"), profit: sum(rows, "profit"),
      count: rows.length, units: rows.reduce((a, x) => a + x.qty, 0), receivable: sum(rows, "balance"),
    };
    totals.margin = totals.revenue ? totals.profit / totals.revenue : 0;
    totals.ticket = totals.count ? r2(totals.revenue / totals.count) : 0;
    totals.profitPerUnit = totals.units ? r2(totals.profit / totals.units) : 0;

    // Desempenho por frasco/produto (as linhas da aba Parâmetros, mais "Outros" se houver venda sem parâmetro).
    const byProduct = (params || []).map((p) => {
      const list = rows.filter((x) => key(x.product) === key(p.name));
      const revenue = sum(list, "revenue"), cost = sum(list, "cost");
      return { name: p.name, units: list.reduce((a, x) => a + x.qty, 0), revenue, cost, profit: r2(revenue - cost), margin: revenue ? (revenue - cost) / revenue : 0 };
    });
    const orphan = rows.filter((x) => x.noParam);
    if (orphan.length) {
      const revenue = sum(orphan, "revenue"), cost = sum(orphan, "cost");
      byProduct.push({ name: "Outros (sem parâmetro)", units: orphan.reduce((a, x) => a + x.qty, 0), revenue, cost, profit: r2(revenue - cost), margin: revenue ? (revenue - cost) / revenue : 0 });
    }

    // Ranking por código (perfume), como a aba "Mais vendidos": unidades; no empate, quem vendeu primeiro.
    const map = new Map();
    rows.forEach((x, i) => {
      const c = String(x.code || "").trim();
      if (!c) return;
      const k = c.toUpperCase();
      const g = map.get(k) || { code: c, units: 0, revenue: 0, cost: 0, first: i };
      g.units += x.qty; g.revenue = r2(g.revenue + x.revenue); g.cost = r2(g.cost + x.cost);
      map.set(k, g);
    });
    const ranking = [...map.values()].sort((a, b) => b.units - a.units || a.first - b.first).map((g, i) => ({
      pos: i + 1, code: g.code, units: g.units, revenue: g.revenue, cost: g.cost, profit: r2(g.revenue - g.cost),
      share: totals.revenue ? g.revenue / totals.revenue : 0,
    }));

    // Mês atual (para a meta do mês), pela data da venda.
    const month = String(today || new Date().toISOString()).slice(0, 7);
    const inMonth = rows.filter((x) => String(x.sold_on || "").slice(0, 7) === month);
    const monthTotals = { month, count: inMonth.length, units: inMonth.reduce((a, x) => a + x.qty, 0), revenue: sum(inMonth, "revenue"), profit: sum(inMonth, "profit") };

    return { rows, totals, byProduct, ranking, monthTotals, receivables: rows.filter((x) => x.balance > 0) };
  }

  return { row, summarize, paramOf, r2 };
});
