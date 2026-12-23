"use strict";
// Testes do quiz "Descubra seu perfume" (só as regras, sem navegador nem banco).
const test = require("node:test");
const assert = require("node:assert");
require("../public/shop-rules.js");
require("../public/perfume-notes.js");
require("../public/quiz-engine.js");
require("../public/perfume-match.js");
const seed = require("../data/seed.json");

const items = (seed.products || seed).filter((p) => p.category === "perfume").map((p) => [p.code, p.name]);
const rank = (a) => QuizEngine.rank(items, a, PerfumeNotes.get, (i, f) => ShopRules.matches(i, "", [f]));

test("quiz: feminino doce e marcante para a noite traz doces femininos", () => {
  const r = rank({ g: "F", s: ["doce"], i: "marcante", o: "noite" });
  assert.ok(r.length >= 3);
  r.forEach((x) => assert.equal(x.item[0][0], "F"));
  assert.ok(ShopRules.matches(r[0].item, "", ["Doces"]));
  assert.ok(r[0].why.length > 0);
  assert.ok(r[0].pct >= 60 && r[0].pct <= 98);
});

test("quiz: presente para ele só mostra masculinos e é marcado como presente", () => {
  const a = { g: "PM", s: ["fresco"], i: "suave", o: "calor" };
  rank(a).forEach((x) => assert.equal(x.item[0][0], "M"));
  assert.equal(QuizEngine.gift(a), true);
  assert.equal(QuizEngine.gift({ g: "M" }), false);
});

test("quiz: perfume que a pessoa já ama não aparece e puxa parecidos", () => {
  const r = rank({ g: "M", s: ["fresco"], i: "equilibrado", o: "dia", ref: "M84" });
  assert.ok(!r.some((x) => x.item[0] === "M84"));
  assert.ok(r.slice(0, 3).some((x) => x.why.some((w) => /^Parecido com/.test(w))));
});

test("quiz: até 2 estilos e resumo do perfil em português", () => {
  assert.equal(QuizEngine.summary({ s: ["floral", "frutal"], i: "marcante", o: "noite" }), "Floral e frutado, marcante, para a noite");
  assert.equal(QuizEngine.summary({ s: ["doce"], i: "equilibrado", o: "dia" }), "Doce, para o dia a dia");
});

test("quiz: todo perfume do catálogo tem notas para o quiz", () => {
  items.forEach((i) => assert.ok(PerfumeNotes.get(i[0]), "sem notas: " + i[0]));
});

// ---- Busca de perfume parecido (perfume-match.js)
const full = (seed.products || seed).filter((p) => p.category === "perfume").map((p) => [p.code, p.name, "", p.brand]);
const find = (q) => PerfumeMatch.search(q, full)[0];
const best = (q) => PerfumeMatch.similar(find(q).ref, full, PerfumeNotes.get).map((r) => r.item[0]);

test("busca: Harmony Code (não temos) indica um masculino da mesma família, com tabaco e couro", () => {
  assert.equal(find("harmony code").ref.name, "Harmony Code");
  const r = PerfumeMatch.similar(find("Harmoni Code").ref, full, PerfumeNotes.get);
  assert.equal(r[0].item[0], "M70");
  assert.match(r[0].why[0], /tabaco/);
  r.forEach((x) => assert.equal(x.item[0][0], "M"));
});

test("busca: perfume que a loja tem é reconhecido, também por apelido ou com erro de digitação", () => {
  for (const [q, code] of [["Sauvage", "M51"], ["savage dior", "M51"], ["aventus", "M58"], ["1 million", "M09"], ["le male", "M13"], ["jadore", "F35"], ["baccarat rouge 540", "F74"], ["m84", "M84"]]) assert.equal(find(q).code, code, q);
  assert.equal(find("qwertyuiop"), undefined);
});

test("busca: semelhanças conhecidas entre perfumes", () => {
  assert.equal(best("club de nuit intense")[0], "M58");
  assert.equal(best("acqua di gio")[0], "M80");
  assert.equal(best("black opium")[0], "F22");
  assert.equal(best("cool water")[0], "M80");
  assert.equal(best("bianco latte")[0], "F82");
});

test("busca: toda linha da lista está completa e aponta para um perfume que existe", () => {
  const codes = new Set(full.map((i) => i[0])), names = new Set();
  for (const p of PerfumeMatch.list) {
    assert.ok(p.name && p.brand && p.family && /^[FMU]$/.test(p.gender) && p.notes.length >= 2, p.name);
    if (p.near) assert.ok(codes.has(p.near), p.name);
    assert.ok(!names.has(p.name), "repetido: " + p.name); names.add(p.name);
    assert.ok(PerfumeMatch.similar(p, full, PerfumeNotes.get).length >= 3, p.name);
  }
});

test("quiz: perfume que a loja não vende também puxa os parecidos no resultado", () => {
  const refx = find("club de nuit intense").ref;
  const r = rank({ g: "M", s: ["frutal"], i: "equilibrado", o: "dia", refx });
  assert.equal(r[0].item[0], "M58");
  assert.ok(r[0].why.includes("Parecido com Club de Nuit Intense Man"));
});
