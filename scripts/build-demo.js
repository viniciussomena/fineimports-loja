// Gera uma demonstração estática da loja em demo-build/ (sem servidor):
// catálogo embutido em catalog.json e pagamento/pedidos simulados no navegador.
// Uso: node scripts/build-demo.js          -> demo-build/ (pagamento simulado)
//      node scripts/build-demo.js --live   -> site-build/ (loja pública, pedidos só pelo WhatsApp)
"use strict";
const LIVE = process.argv.includes("--live");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const out = path.join(root, LIVE ? "site-build" : "demo-build");
const legal = require("../src/legal");
const consent = require("../src/consent");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ["shop-rules.js", "perfume-notes.js", "motion.js", "brinde-15ml.png", "favicon.ico"]) fs.copyFileSync(path.join(root, "public", f), path.join(out, f));
for (const d of ["img", "perfumes"]) fs.cpSync(path.join(root, "public", d), path.join(out, d), { recursive: true });

const seed = JSON.parse(fs.readFileSync(path.join(root, "data", "seed.json"), "utf8"));
const rel = (u) => (u ? u.replace(/^\//, "") : u);
const keys = ["welcome_coupon_percent", "whatsapp", "perfume_prices", "kit_prices", "gift_threshold", "profiles", "pickup_enabled", "pickup_text", "legal_name", "legal_doc", "legal_address", "contact_email"];
const catalog = {
  settings: { ...Object.fromEntries(keys.map((k) => [k, seed.settings[k]])), online_payment: !LIVE, shipping_quotes: false, leads_api: !LIVE, leads_endpoint: seed.settings.leads_endpoint || "", consent_text: consent.CONSENT_TEXT, consent_version: consent.CONSENT_VERSION },
  products: seed.products.map(({ sort, ...p }) => ({ ...p, image: rel(p.image), photo: rel(p.photo) })),
};
fs.writeFileSync(path.join(out, "catalog.json"), JSON.stringify(catalog));

// Simulação das chamadas ao servidor (somente na demonstração).
const shim = `<script>
(function(){var real=window.fetch.bind(window),DEMO="DEMO2026";
function json(d,s){return Promise.resolve(new Response(JSON.stringify(d),{status:s||200,headers:{"Content-Type":"application/json"}}))}
var K="fine_demo_db";function st(){try{return JSON.parse(localStorage.getItem(K))||{}}catch(e){return {}}}function sv(c){try{localStorage.setItem(K,JSON.stringify(c))}catch(e){}}
window.fetch=function(u,o){u=String(u);
 if(u==="/api/catalog")return real("catalog.json");
 // Simula as regras do banco: voucher único por cliente, só na primeira compra.
 if(u==="/api/leads"){var d=JSON.parse(o.body),c=st();if(c.paid&&!c.code)return json({ok:true,returning:true});if(!c.code){c.code=genCode();sv(c)}return json({ok:true,coupon:c.code,percent:${Number(seed.settings.welcome_coupon_percent) || 10},used:!!c.paid})}
 if(u==="/api/checkout"){var b=JSON.parse(o.body),c2=st();if(b.coupon&&c2.paid)return json({error:"O cupom de boas-vindas vale só na primeira compra"},400);window.__demoTotal=Math.max(0,bagSum()-bagOff());return json({url:"#demo-pago",order:DEMO,total:window.__demoTotal})}
 if(u.indexOf("/api/orders/")===0)return json({public_id:DEMO,status:"pago",total:window.__demoTotal||0});
 if(u==="/api/shipping")return json({options:[]});
 return real(u,o)};
try{navigator.sendBeacon=function(){return true}}catch(e){}
addEventListener("hashchange",function(){if(location.hash==="#demo-pago"&&window.showStatus){var c=st();c.paid=1;sv(c);showStatus(DEMO,99);history.replaceState(null,"",location.pathname)}});
})();
</script>`;
const liveShim = `<script>
(function(){var real=window.fetch.bind(window);
window.fetch=function(u,o){u=String(u);if(u==="/api/catalog")return real("catalog.json");return real(u,o)};
try{navigator.sendBeacon=function(){return true}}catch(e){}
})();
</script>`;
const banner = `<div style="position:fixed;left:0;right:0;bottom:0;z-index:50;background:#C9A961;color:#0B1A33;font:600 11px/1.4 Inter,sans-serif;letter-spacing:.06em;text-align:center;padding:7px 10px calc(env(safe-area-inset-bottom,0px) + 7px)">DEMONSTRAÇÃO · pagamentos simulados, nenhuma cobrança é feita</div>`;

let html = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
const rep = (a, b) => { if (!html.includes(a)) throw new Error("não achei: " + a); html = html.split(a).join(b); };
const desc = LIVE
  ? "Loja online FINE Imports, de perfumes importados, hidratantes, kits e gloss. O cliente navega pelo catálogo com busca e filtros, vê as notas olfativas, monta a sacola com brinde e envia o pedido pelo WhatsApp. Visual escuro azul-marinho com dourado, estilo perfumaria de luxo."
  : "Demonstração da loja online FINE Imports, de perfumes, hidratantes, kits e gloss. O visitante navega pelo catálogo com busca e filtros, vê notas olfativas, monta a sacola com brinde e simula o pagamento pelo site ou o pedido pelo WhatsApp. Visual escuro azul-marinho com dourado, estilo perfumaria de luxo.";
rep("<title>FINE IMPORTS</title>", `<title>FINE Imports</title>\n<meta name="claude:search" content="${desc}">`);
rep('<script src="/shop-rules.js"></script>', (LIVE ? liveShim : shim) + '<script src="shop-rules.js"></script>');
rep('<script src="/perfume-notes.js"></script>', '<script src="perfume-notes.js"></script>');
rep('<script src="/motion.js"></script>', '<script src="motion.js"></script>');
rep('src="/brinde-15ml.png"', 'src="brinde-15ml.png"');
rep('href="/privacidade"', 'href="privacidade.html"');
rep('href="/trocas"', 'href="trocas.html"');
html = html.replace(/<div class="hf">[\s\S]*?<\/div>\n/, "");
if (!LIVE) rep("</body>", banner + "\n</body>");
fs.writeFileSync(path.join(out, "index.html"), html);

const fixLegal = (h) => h.split('href="/privacidade"').join('href="privacidade.html"').split('href="/trocas"').join('href="trocas.html"')
  .split('href="/favicon.ico"').join('href="favicon.ico"').split('href="/"').join('href="index.html"');
fs.writeFileSync(path.join(out, "privacidade.html"), fixLegal(legal.privacy(seed.settings)));
fs.writeFileSync(path.join(out, "trocas.html"), fixLegal(legal.returns(seed.settings)));
console.log(path.basename(out) + " pronto:", fs.readdirSync(out).length, "itens");
