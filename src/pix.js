"use strict";
// Pix direto na conta da loja (ex.: Nubank PJ), sem intermediário e sem taxa.
// O site monta o "Pix copia e cola" (BR Code, padrão aberto do Banco Central) com a chave da loja,
// o valor exato do pedido e o número do pedido. O banco não avisa o site quando o Pix cai:
// a loja confere no app do banco e confirma o pedido no painel.
const QRCode = require("qrcode");
const { settings } = require("./db");

// Tira acentos e caracteres fora do padrão (nome e cidade do recebedor vão em ASCII no BR Code).
const ascii = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 .\-]/g, "").replace(/\s+/g, " ").trim();

/** Confere e padroniza a chave Pix. Devolve "" para chave vazia; lança erro se for inválida. */
function normalizeKey(v) {
  const raw = String(v || "").trim();
  if (!raw) return "";
  if (raw.includes("@")) {
    const e = raw.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 77) throw new Error("Chave Pix: e-mail inválido");
    return e;
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) return raw.toLowerCase(); // chave aleatória
  const d = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) {
    if (!/^55\d{10,11}$/.test(d)) throw new Error("Chave Pix: telefone deve ser +55, DDD e número");
    return "+" + d;
  }
  if (d.length === 14 || d.length === 11) return d; // CNPJ ou CPF
  throw new Error("Chave Pix inválida. Use o CNPJ, o CPF, o e-mail, o telefone com +55 ou a chave aleatória");
}

/** Dados do recebedor a partir das configurações do painel (null se o Pix não está configurado). */
function receiver(s = settings()) {
  const key = s.pix_key;
  if (!key) return null;
  return {
    key,
    name: (ascii(s.pix_name || s.legal_name || "FINE IMPORTS").toUpperCase().slice(0, 25).trim() || "FINE IMPORTS"),
    city: (ascii(s.pix_city || "MACEIO").toUpperCase().slice(0, 15).trim() || "MACEIO"),
  };
}
const enabled = () => !!receiver();

// Campo EMV: id + tamanho (2 dígitos) + valor.
const f = (id, value) => id + String(value.length).padStart(2, "0") + value;

// CRC16-CCITT (polinômio 0x1021, início 0xFFFF), exigido no fim do BR Code.
function crc16(str) {
  let crc = 0xffff;
  for (const byte of Buffer.from(str, "utf8")) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Monta o Pix copia e cola com valor fixo e o número do pedido como identificador. */
function brCode({ key, name, city }, amount, txid) {
  const value = Number(amount);
  if (!(value > 0)) throw new Error("Valor do Pix inválido");
  const id = String(txid || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
  const payload = f("00", "01")
    + f("26", f("00", "br.gov.bcb.pix") + f("01", key))
    + f("52", "0000")
    + f("53", "986")
    + f("54", value.toFixed(2))
    + f("58", "BR")
    + f("59", name)
    + f("60", city)
    + f("62", f("05", id))
    + "6304";
  return payload + crc16(payload);
}

/** QR Code (SVG) de um código Pix copia e cola, nas cores da loja. */
const qrSvg = (code) => QRCode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#0B1A33", light: "#FFFFFF" } });

/** Código copia e cola + QR Code (SVG) de um pedido, com a chave da própria loja (confirmação manual). */
async function forOrder(order) {
  const r = receiver();
  if (!r) throw new Error("Pix ainda não configurado");
  const code = brCode(r, order.total, order.public_id);
  return { code, svg: await qrSvg(code), name: r.name, amount: order.total };
}

module.exports = { normalizeKey, receiver, enabled, brCode, crc16, forOrder, qrSvg };
