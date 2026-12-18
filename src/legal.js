"use strict";
// Páginas legais geradas no servidor com os dados da loja preenchidos no painel (Configurações).
// Os textos são um modelo de boa-fé baseado na LGPD (Lei 13.709/2018), no CDC (Lei 8.078/1990)
// e no Decreto 7.962/2013; recomenda-se revisão por um advogado.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtPhone = (d) => (String(d || "").length >= 12 ? `+${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, -4)}-${d.slice(-4)}` : String(d || ""));

/** Dados de identificação da loja (Decreto 7.962/2013, art. 2º). */
function identity(s) {
  return {
    name: s.legal_name || "FINE Imports",
    doc: s.legal_doc || "",
    address: s.legal_address || "",
    email: s.contact_email || "",
    phone: fmtPhone(s.whatsapp),
  };
}

const missingLegal = (s) => !s.legal_name || !s.legal_doc || !s.legal_address || !s.contact_email;

function layout(title, body, s) {
  const id = identity(s);
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · FINE Imports</title><link rel="icon" href="/favicon.ico">
<link href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:wght@400&family=Inter:wght@300;400;600&display=swap" rel="stylesheet">
<style>
body{margin:0;background:#fff;color:#0B1A33;font:300 16px/1.7 Inter,Helvetica,Arial,sans-serif}
header{background:linear-gradient(175deg,#0B1530,#03060F);color:#fff;padding:22px 20px}
header a{font:400 30px/1 "Bodoni Moda",Georgia,serif;color:#fff;text-decoration:none;letter-spacing:.04em}
main{max-width:760px;margin:0 auto;padding:36px 20px 60px}
h1{font:400 32px/1.2 "Bodoni Moda",Georgia,serif;margin:0 0 6px}
h2{font-size:13px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#9A7B2F;margin:34px 0 8px}
.muted{color:#6B7587;font-size:14px}a{color:#0F2D55}
ul{padding-left:20px}li{margin:4px 0}
.id{border:1px solid #E1E4EA;padding:16px 18px;margin:20px 0;font-size:15px}
footer{border-top:1px solid #E1E4EA;max-width:760px;margin:0 auto;padding:20px;color:#6B7587;font-size:13px}
</style></head><body>
<header><a href="/">FINE</a></header>
<main><h1>${esc(title)}</h1>${body}</main>
<footer>${esc(id.name)}${id.doc ? ` · ${esc(id.doc)}` : ""}${id.address ? ` · ${esc(id.address)}` : ""} · <a href="/privacidade">Privacidade</a> · <a href="/trocas">Trocas e devoluções</a> · <a href="/">Voltar à loja</a></footer>
</body></html>`;
}

function idBlock(s) {
  const id = identity(s);
  return `<div class="id"><b>${esc(id.name)}</b><br>${id.doc ? `CPF/CNPJ: ${esc(id.doc)}<br>` : ""}${id.address ? `Endereço: ${esc(id.address)}<br>` : ""}${id.email ? `E-mail: <a href="mailto:${esc(id.email)}">${esc(id.email)}</a><br>` : ""}${id.phone ? `WhatsApp: ${esc(id.phone)}` : ""}</div>`;
}

function privacy(s) {
  const id = identity(s);
  const contact = id.email ? `pelo e-mail <a href="mailto:${esc(id.email)}">${esc(id.email)}</a>` : "pelo nosso WhatsApp";
  return layout("Política de Privacidade", `
<p class="muted">Última atualização: ${esc(s.legal_updated || new Date().toLocaleDateString("pt-BR"))}</p>
<p>Esta política explica como a ${esc(id.name)} trata os seus dados pessoais, de acordo com a Lei Geral de Proteção de Dados (Lei 13.709/2018).</p>
<h2>Quem é o responsável</h2>${idBlock(s)}
<h2>Quais dados coletamos</h2>
<ul>
<li><b>Ao comprar pelo site:</b> nome, e-mail, telefone, CEP e endereço de entrega, e os produtos do pedido.</li>
<li><b>Ao pagar:</b> o pagamento é feito no ambiente do Mercado Pago. <b>Não recebemos nem guardamos</b> números de cartão; recebemos apenas a confirmação e o número do pagamento.</li>
<li><b>Ao pedir pelo WhatsApp:</b> registramos os produtos da sacola e a conversa fica no WhatsApp. Se você usar o seu código do Clube FINE, o pedido fica ligado ao seu cadastro.</li>
<li><b>Ao se cadastrar no Clube FINE:</b> nome, WhatsApp, e-mail e, se você quiser informar, preferência (feminino, masculino ou ambos), mês de aniversário e cidade. Guardamos também a data e a versão do aceite.</li>
<li><b>No seu aparelho:</b> a sacola de compras fica salva no armazenamento local do navegador para você não perdê-la. Não usamos cookies de propaganda nem de rastreamento.</li>
</ul>
<h2>Para que usamos</h2>
<ul>
<li>Processar o pedido, confirmar o pagamento e fazer a entrega (execução de contrato, art. 7º, V).</li>
<li>Falar com você sobre o pedido, por WhatsApp ou e-mail.</li>
<li>Enviar ofertas, lançamentos e novidades por WhatsApp e e-mail, <b>somente se você marcou o aceite</b> no cadastro ou no checkout (consentimento, art. 7º, I). Usamos sua preferência e o mês de aniversário para mandar ofertas que façam sentido para você.</li>
<li>Cumprir obrigações legais e fiscais (art. 7º, II).</li>
<li>Prevenir fraudes e proteger a loja e os clientes (legítimo interesse, art. 7º, IX).</li>
</ul>
<h2>Com quem compartilhamos</h2>
<ul>
<li><b>Mercado Pago</b>, para processar o pagamento.</li>
<li><b>Correios / Melhor Envio</b>, quando há entrega, para calcular o frete e enviar o pedido.</li>
<li><b>ViaCEP</b>, serviço público consultado com o CEP digitado para preencher o endereço.</li>
<li>Serviços de hospedagem, de banco de dados e de envio de e-mail e mensagens que mantêm o site e o cadastro funcionando.</li>
</ul>
<p>Não vendemos nem alugamos seus dados.</p>
<h2>Por quanto tempo guardamos</h2>
<p>Os dados do cadastro para ofertas ficam guardados enquanto o seu aceite valer. Para cancelar, responda <b>SAIR</b> em qualquer mensagem, use o link de descadastro dos e-mails ou fale com a gente ${contact}. Ao cancelar, você deixa de receber ofertas na hora; se pedir, apagamos o cadastro.</p>
<p>Os dados de pedidos são guardados pelo prazo exigido pela legislação fiscal e de defesa do consumidor (em regra, 5 anos). Depois disso, são apagados ou anonimizados.</p>
<h2>Seus direitos</h2>
<p>Você pode, a qualquer momento, pedir: confirmação de que tratamos seus dados, acesso, correção, anonimização ou eliminação dos dados desnecessários, portabilidade, informação sobre compartilhamentos e revisão do consentimento (art. 18 da LGPD). Faça o pedido ${contact}. Respondemos em até 15 dias.</p>
<p>Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD): <a href="https://www.gov.br/anpd" rel="noopener">gov.br/anpd</a>.</p>
<h2>Segurança</h2>
<p>O site usa conexão criptografada (HTTPS), o acesso ao painel da loja é protegido por senha e os valores dos pedidos são conferidos diretamente com o Mercado Pago.</p>`, s);
}

function returns(s) {
  const id = identity(s);
  const contact = id.email ? `pelo WhatsApp ${esc(id.phone)} ou pelo e-mail <a href="mailto:${esc(id.email)}">${esc(id.email)}</a>` : `pelo WhatsApp ${esc(id.phone)}`;
  return layout("Trocas e Devoluções", `
<p>Queremos que você fique feliz com a sua compra. Estas são as regras de trocas e devoluções da ${esc(id.name)}, conforme o Código de Defesa do Consumidor (Lei 8.078/1990).</p>
<h2>Direito de arrependimento (7 dias)</h2>
<p>Nas compras feitas pelo site ou pelo WhatsApp, você pode desistir em até <b>7 dias corridos após o recebimento</b>, sem precisar justificar (art. 49 do CDC). Nesse caso:</p>
<ul>
<li>Avise a gente ${contact}, informando o número do pedido.</li>
<li>Combinamos a devolução do produto, <b>sem custo para você</b>.</li>
<li>Devolvemos <b>todo o valor pago, incluindo o frete</b>, pelo mesmo meio de pagamento (estorno no cartão ou devolução do Pix), assim que recebermos o produto.</li>
</ul>
<p>Pedimos, se possível, que o produto volte na embalagem original, com seus acessórios.</p>
<h2>Produto com defeito ou diferente do pedido</h2>
<p>Se o produto chegar com defeito, avariado, vazando ou diferente do que você comprou, avise em até <b>30 dias</b> após o recebimento (art. 26 do CDC). Você pode escolher a troca por outro igual, a troca por outro produto (pagando ou recebendo a diferença) ou a devolução do valor pago. Envie fotos pelo WhatsApp para agilizar.</p>
<h2>Retirada em mãos</h2>
<p>Na retirada, confira o produto na hora. Se houver qualquer problema depois, valem as mesmas regras acima.</p>
<h2>Fale com a gente</h2>${idBlock(s)}`, s);
}

function unsubscribed(s, ok) {
  return layout(ok ? "Cadastro cancelado" : "Link inválido", ok
    ? "<p>Pronto: você não vai mais receber ofertas da " + esc(identity(s).name) + ". Se quiser voltar, é só se cadastrar de novo no site.</p>"
    : "<p>Não encontramos esse cadastro. Se ainda recebe mensagens, responda <b>SAIR</b> no WhatsApp ou fale com a gente.</p>", s);
}

const simplePage = (title, html, s) => layout(title, html, s || {});

const brl = (n) => "R$ " + Number(n || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
/** Página que faz o papel do Mercado Pago no modo de teste (só o dono logado no painel abre). */
function testPaymentPage(o, s) {
  const pid = esc(o.public_id);
  return layout("Pagamento de teste", `
<div style="border:2px dashed #C9A961;padding:14px 16px;margin:0 0 20px;background:#FBF6EA">
  <b>MODO TESTE</b> — só você vê esta página, porque está logado no painel. Nenhum dinheiro é cobrado.
  Quando o Mercado Pago for ligado, os clientes vão para a página de pagamento dele em vez desta.
</div>
<p>Pedido <b>${pid}</b><br>Total: <b>${esc(brl(o.total))}</b></p>
<p>Escolha o que o "Mercado Pago" responde:</p>
<p><button data-r="approved" style="${BTN}background:#0B1A33;color:#F4EBD9">Aprovar pagamento (Pix)</button></p>
<p><button data-r="pending" style="${BTN}">Deixar pendente (boleto)</button></p>
<p><button data-r="rejected" style="${BTN}">Recusar pagamento (cartão)</button></p>
<p id="msg" role="alert" style="color:#9b1c2e"></p>
<script>
document.querySelectorAll("button[data-r]").forEach(function (b) {
  b.onclick = function () {
    document.querySelectorAll("button[data-r]").forEach(function (x) { x.disabled = true; });
    fetch("/api/pagamento-teste/${pid}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ result: b.dataset.r }) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || "Erro"); return d; }); })
      .then(function (d) { location.href = d.redirect; })
      .catch(function (e) { document.getElementById("msg").textContent = e.message; document.querySelectorAll("button[data-r]").forEach(function (x) { x.disabled = false; }); });
  };
});
</script>`, s || {});
}
const BTN = "width:100%;max-width:420px;padding:14px;border:1px solid #0B1A33;background:#fff;color:#0B1A33;font:600 14px Inter,Arial,sans-serif;letter-spacing:.08em;cursor:pointer;";

module.exports = { unsubscribed, privacy, returns, identity, missingLegal, simplePage, testPaymentPage };
