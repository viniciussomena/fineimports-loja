// Script de migração (rodar uma vez): lê o HTML exportado do Lovable,
// salva cada imagem embutida (base64) como arquivo e gera data/seed.json com o catálogo.
// Uso: node scripts/extract-lovable.js original/fine-imports.html
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = fs.readFileSync(process.argv[2] || "original/fine-imports.html", "utf8");
const root = path.join(__dirname, "..");
const imgDir = path.join(root, "public", "img");
fs.mkdirSync(imgDir, { recursive: true });

// Pega o texto de uma declaração `var NOME=...;` balanceando colchetes/chaves.
function grab(name) {
  const start = src.indexOf("var " + name + "=");
  if (start < 0) throw new Error("não achei " + name);
  let i = src.indexOf("=", start) + 1, depth = 0, inStr = null;
  const begin = i;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (inStr) { if (ch === "\\") i++; else if (ch === inStr) inStr = null; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === "[" || ch === "{") depth++;
    if (ch === "]" || ch === "}") { depth--; if (depth === 0) { i++; break; } }
  }
  return vm.runInNewContext("(" + src.slice(begin, i) + ")");
}

const EXT = { jpeg: "jpg", png: "png", webp: "webp" };
function saveImages(map, prefix) {
  const out = {};
  for (const [key, uri] of Object.entries(map)) {
    const m = /^data:image\/(\w+);base64,(.*)$/s.exec(uri);
    if (!m) continue;
    const file = `${prefix}-${key}.${EXT[m[1]] || m[1]}`;
    fs.writeFileSync(path.join(imgDir, file), Buffer.from(m[2], "base64"));
    out[key] = "/img/" + file;
  }
  return out;
}

const IMG = saveImages(grab("IMG"), "bottle");
const HIMG = saveImages(grab("HIMG"), "hid");
const KIMG = saveImages(grab("KIMG"), "kit");
const LIMG = saveImages(grab("LIMG"), "gloss");

// Fotos reais em /perfumes/CODIGO.jpg têm prioridade sobre a ilustração do frasco.
const photo = (c) => (fs.existsSync(path.join(root, "public", "perfumes", c + ".jpg")) ? `/perfumes/${c}.jpg` : null);

const products = [];
let order = 0;
for (const [list, gender] of [[grab("M"), "M"], [grab("F"), "F"]]) {
  for (const [code, name, family, brand, description] of list) {
    products.push({ code, category: "perfume", gender, name, subtitle: family, brand, description,
      size: null, price: null, image: IMG[code] || null, photo: photo(code), extra: null, sort: order++ });
  }
}
for (const [id, name, subtitle, size, price, description, variants] of grab("HID")) {
  products.push({ code: "H-" + id, category: "hidratante", gender: null, name, subtitle, brand: null, description,
    size, price, image: HIMG[id] || null, photo: null, extra: { variants }, sort: order++ });
}
for (const [code, name, subtitle, size, price, description, tint] of grab("LIP")) {
  products.push({ code, category: "gloss", gender: null, name, subtitle, brand: null, description,
    size, price, image: LIMG[code] || null, photo: null, extra: { tint: tint === "tint" }, sort: order++ });
}
const KP = grab("KP");
for (const [perfume, lotionName, lotionId] of grab("KITS")) {
  products.push({ code: "K-" + perfume, category: "kit", gender: null, name: `Perfume ${perfume} + Hidratante ${lotionName}`,
    subtitle: null, brand: null, description: "Leve o perfume e o hidratante corporal de 250 g na mesma fragrância: pele hidratada e perfumada com o mesmo aroma, do banho ao fim do dia.",
    size: null, price: null, image: KIMG[perfume] || null, photo: null, extra: { perfume, lotion: "H-" + lotionId }, sort: order++ });
}

const regular = vm.runInNewContext(fs.readFileSync(path.join(root, "public", "shop-rules.js"), "utf8") + ";globalThis.ShopRules.regular");
const seed = {
  settings: {
    whatsapp: /var WHATSAPP="(\d+)"/.exec(src)[1],
    perfume_prices: { ...regular },
    kit_prices: KP,
    gift_threshold: 120,
    profiles: vm.runInNewContext(fs.readFileSync(path.join(root, "public", "shop-rules.js"), "utf8") + ";globalThis.ShopRules.profiles"),
    origin_cep: "57025040",
    pickup_enabled: true,
    pickup_text: "Retirada em Maceió (combinar pelo WhatsApp)",
  },
  products,
};
fs.mkdirSync(path.join(root, "data"), { recursive: true });
fs.writeFileSync(path.join(root, "data", "seed.json"), JSON.stringify(seed, null, 2));
console.log(`produtos: ${products.length}, imagens: ${fs.readdirSync(imgDir).length}`);
