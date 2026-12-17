/**
 * Cadastro do Clube FINE no Google Planilhas (para a loja estática do GitHub Pages).
 *
 * Como instalar (uma vez, uns 5 minutos):
 *  1. Crie uma planilha no Google Planilhas com a conta da loja.
 *  2. Menu Extensões > Apps Script. Apague o que estiver lá e cole este arquivo inteiro. Salve.
 *  3. Botão Implantar > Nova implantação > tipo "App da Web".
 *     Executar como: Eu. Quem pode acessar: Qualquer pessoa. Implantar e autorizar.
 *  4. Copie o link que termina em /exec e coloque em data/seed.json, em "leads_endpoint".
 *
 * Os cadastros entram na aba "Clientes". Um mesmo WhatsApp ou e-mail atualiza a linha que já existe.
 * A coluna "cupom" tem o voucher de boas-vindas do cliente. Quando ele usar o desconto num pedido,
 * escreva a data na coluna "cupom_usado": assim ninguém usa o mesmo voucher duas vezes.
 * Se esta planilha já existia antes do voucher, acrescente à mão os títulos "cupom" e "cupom_usado"
 * nas colunas M e N da primeira linha.
 */
var SHEET = "Clientes";
var HEAD = ["cadastro_em", "nome", "whatsapp", "email", "interesse", "mes_aniversario", "cidade", "aceite", "aceite_em", "versao_aceite", "origem", "atualizado_em", "cupom", "cupom_usado"];
var INTERESTS = ["feminino", "masculino", "ambos"];

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (b.website) return out({ ok: true });                 // campo invisível: robô
    if (b.consent !== true) return out({ ok: false, error: "Marque o aceite" });
    var name = String(b.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
    var phone = normPhone(b.phone);
    var email = String(b.email || "").trim().toLowerCase().slice(0, 120);
    if (name.length < 2) return out({ ok: false, error: "Informe seu nome" });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return out({ ok: false, error: "E-mail inválido" });
    if (!phone && !email) return out({ ok: false, error: "Informe seu WhatsApp ou e-mail" });
    var interest = INTERESTS.indexOf(b.interest) >= 0 ? b.interest : "";
    var m = Number(b.birth_month), month = m >= 1 && m <= 12 ? m : "";
    var city = String(b.city || "").trim().slice(0, 60);
    var now = new Date();

    var sh = sheet();
    var data = sh.getDataRange().getValues();
    var row = -1;
    for (var i = 1; i < data.length; i++) {
      if ((phone && String(data[i][2]) === phone) || (email && String(data[i][3]) === email)) { row = i + 1; break; }
    }
    var coupon = /^FINE-[A-Z0-9]{6}$/.test(String(b.coupon || "")) ? b.coupon : "";
    var values = [now, safe(name), phone, safe(email), interest, month, safe(city), "sim", now, String(b.consent_version || "").slice(0, 20), "site", now, coupon, ""];
    if (row > 0) {
      var old = data[row - 1];
      values[0] = old[0];                                   // mantém a data do primeiro cadastro
      if (!phone) values[2] = old[2];
      if (!email) values[3] = old[3];
      if (!interest) values[4] = old[4];
      if (!month) values[5] = old[5];
      if (!city) values[6] = old[6];
      if (old[12]) values[12] = old[12];                    // o cliente mantém o primeiro voucher
      values[13] = old[13] || "";
      sh.getRange(row, 1, 1, HEAD.length).setValues([values]);
    } else {
      sh.appendRow(values);
    }
    return out({ ok: true, coupon: values[12] });
  } catch (err) {
    return out({ ok: false, error: "Erro ao salvar" });
  } finally {
    lock.releaseLock();
  }
}

function sheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET) || ss.insertSheet(SHEET);
  if (sh.getLastRow() === 0) { sh.appendRow(HEAD); sh.setFrozenRows(1); sh.getRange("C:C").setNumberFormat("@"); }
  return sh;
}
// 55 + DDD + número, só dígitos.
function normPhone(v) {
  var d = String(v || "").replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return /^55\d{10,11}$/.test(d) ? d : "";
}
// Evita que um texto vire fórmula na planilha.
function safe(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
