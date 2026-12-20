"use strict";
// Testes do quiz "Descubra seu perfume" (só as regras, sem navegador nem banco).
const test = require("node:test");
const assert = require("node:assert");
require("../public/shop-rules.js");
require("../public/perfume-notes.js");
require("../public/quiz-engine.js");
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
