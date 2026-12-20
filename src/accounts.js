"use strict";
// Conta do cliente na loja: cadastro com senha, login e favoritos.
// A conta é o mesmo cadastro de clientes (tabela customers) com uma senha. Quem já estava no Clube FINE
// (sem senha) cria a senha ao se cadastrar com o mesmo WhatsApp ou e-mail.
// Senha: scrypt com sal. Sessão: cookie assinado (fine_c) com validade de 60 dias; trocar a senha derruba as sessões.
const crypto = require("crypto");
const { promisify } = require("util");
const { one, run, settings } = require("./db");
const customers = require("./customers");
const { sign, safeEq } = require("./auth");

const scrypt = promisify(crypto.scrypt);
const COOKIE = "fine_c";
const TTL = 60 * 864e5;
const MIN_PASSWORD = 8;

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pw), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`;
}
async function verifyPassword(pw, stored) {
  const [kind, salt, key] = String(stored || "").split("$");
  if (kind !== "scrypt" || !salt || !key) {
    await scrypt("x", "fine-dummy-salt0", 32); // mesmo tempo de resposta quando a conta não existe
    return false;
  }
  const got = await scrypt(String(pw), Buffer.from(salt, "base64url"), 32, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(key, "base64url");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
function checkPassword(pw) {
  const s = String(pw ?? "");
  if (s.length < MIN_PASSWORD) throw new Error(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres`);
  if (s.length > 200) throw new Error("Senha longa demais");
  return s;
}

// Versão da senha dentro do cookie: quando a senha muda, os logins antigos deixam de valer.
const pwVersion = (hash) => crypto.createHash("sha256").update(String(hash)).digest("base64url").slice(0, 12);

function setSession(req, res, c) {
  const exp = String(Date.now() + TTL);
  const body = `${c.id}.${pwVersion(c.password_hash)}.${exp}`;
  const secure = req.secure ? "; Secure" : "";
  res.append("Set-Cookie", `${COOKIE}=${encodeURIComponent(body + "." + sign("c:" + body))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}${secure}`);
}
function clearSession(res) {
  res.append("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Cliente logado (ou null). Confere assinatura, validade e se a senha não mudou. */
async function current(req) {
  const m = new RegExp(`(?:^|; )${COOKIE}=([^;]+)`).exec(req.headers.cookie || "");
  if (!m) return null;
  let raw;
  try { raw = decodeURIComponent(m[1]); } catch { return null; }
  const [id, pv, exp, sig] = raw.split(".");
  if (!id || !pv || !exp || !sig || !safeEq(sig, sign(`c:${id}.${pv}.${exp}`)) || !(Number(exp) > Date.now())) return null;
  const n = Number(id);
  if (!Number.isSafeInteger(n)) return null;
  const c = await one("SELECT id, name, phone, email, consent, favorites, password_hash, coupon_code, coupon_used_at FROM customers WHERE id = ?", n);
  if (!c || !c.password_hash || pwVersion(c.password_hash) !== pv) return null;
  return c;
}

const favs = (c) => { try { const a = JSON.parse(c.favorites || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } };
const cleanFavs = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x || "").trim().toUpperCase().slice(0, 20)).filter((x) => /^[A-Z0-9-]{1,20}$/.test(x)))].slice(0, 200);
/** O que o navegador recebe da conta (nunca a senha). */
const view = (c) => c && { name: c.name, first_name: String(c.name || "").split(" ")[0], email: c.email, phone: c.phone, offers: !!c.consent, favorites: favs(c) };

/** Exigir conta para favoritar, pôr na sacola e finalizar (ligado por padrão; dá para desligar no painel). */
const required = () => settings().require_account !== false;

async function signup(b) {
  if (b.website) throw Object.assign(new Error("Cadastro recusado"), { status: 400 });
  const password = checkPassword(b.password);
  const phone = customers.normPhone(b.phone);
  if (!phone) throw new Error("Informe seu WhatsApp com DDD");
  const email = String(b.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Informe um e-mail válido");
  if (b.terms !== true) throw new Error("Para criar a conta, aceite os Termos de uso e a Política de privacidade");
  // Se o WhatsApp ou o e-mail já tem conta com senha, a pessoa precisa entrar (não criar outra).
  const taken = await one("SELECT id FROM customers WHERE (phone = ? OR lower(email) = ?) AND password_hash IS NOT NULL LIMIT 1", phone, email);
  if (taken) throw Object.assign(new Error("Já existe uma conta com este WhatsApp ou e-mail. Toque em Entrar e use sua senha."), { status: 409 });
  // Ofertas: só com o aceite separado e opcional (LGPD). Sem ele, o cadastro serve só para comprar.
  const { id } = await customers.upsert({ ...b, phone, email }, { source: "cadastro", consent: b.offers === true });
  const hash = await hashPassword(password);
  const merged = cleanFavs(b.favorites);
  const r = await run("UPDATE customers SET password_hash = ?, favorites = ?, last_login_at = now(), updated_at = now() WHERE id = ? AND password_hash IS NULL", hash, JSON.stringify(merged), id);
  if (!r.changes) throw Object.assign(new Error("Já existe uma conta com este WhatsApp ou e-mail. Toque em Entrar e use sua senha."), { status: 409 });
  return one("SELECT id, name, phone, email, consent, favorites, password_hash FROM customers WHERE id = ?", id);
}

// Trava por conta: depois de 8 senhas erradas para o mesmo WhatsApp/e-mail em 15 minutos, aquela conta fica
// 15 minutos sem aceitar login (mesmo vindo de IPs diferentes). Protege contra quem testa senhas em lote.
const LOCK_MAX = 8, LOCK_MS = 15 * 60e3;
const failures = new Map(); // "id:<cliente>" -> [horários das falhas]
const recentFailures = (k) => (failures.get(k) || []).filter((t) => Date.now() - t < LOCK_MS);
setInterval(() => { for (const [k] of failures) if (!recentFailures(k).length) failures.delete(k); }, 10 * 60e3).unref();

async function login(b) {
  const id = String(b.login || "").trim();
  let phone = null;
  if (!id.includes("@")) { try { phone = customers.normPhone(id); } catch { phone = null; } }
  const email = id.includes("@") ? id.toLowerCase() : null;
  const c = (phone || email) && await one("SELECT id, name, phone, email, consent, favorites, password_hash FROM customers WHERE " + (phone ? "phone = ?" : "lower(email) = ?") + " AND password_hash IS NOT NULL", phone || email);
  const lk = c ? "id:" + c.id : null;
  if (lk && recentFailures(lk).length >= LOCK_MAX) throw Object.assign(new Error("Muitas tentativas com esta conta. Aguarde 15 minutos ou peça uma senha provisória no WhatsApp da loja."), { status: 429 });
  const ok = await verifyPassword(b.password, c?.password_hash);
  if (!c || !ok) {
    if (lk) { const f = recentFailures(lk); f.push(Date.now()); failures.set(lk, f); if (failures.size > 50000) failures.clear(); }
    throw Object.assign(new Error("WhatsApp/e-mail ou senha incorretos"), { status: 401 });
  }
  failures.delete(lk);
  // Favoritos guardados no aparelho antes de entrar se juntam aos da conta.
  const merged = cleanFavs([...favs(c), ...cleanFavs(b.favorites)]);
  await run("UPDATE customers SET favorites = ?, last_login_at = now() WHERE id = ?", JSON.stringify(merged), c.id);
  c.favorites = JSON.stringify(merged);
  return c;
}

async function saveFavorites(c, list) {
  const v = cleanFavs(list);
  await run("UPDATE customers SET favorites = ? WHERE id = ?", JSON.stringify(v), c.id);
  return v;
}

/** Senha provisória criada pelo painel (cliente esqueceu a senha e pediu pelo WhatsApp). */
async function resetPassword(customerId) {
  failures.delete("id:" + Number(customerId)); // senha provisória nova libera a trava de tentativas da conta
  const ALPHA = "abcdefghjkmnpqrstuvwxyz23456789";
  let pw = "";
  for (const x of crypto.randomBytes(10)) pw += ALPHA[x % ALPHA.length];
  const r = await run("UPDATE customers SET password_hash = ?, updated_at = now() WHERE id = ?", await hashPassword(pw), Number(customerId));
  if (!r.changes) return null;
  return pw;
}

async function changePassword(c, b) {
  if (!(await verifyPassword(b.current, c.password_hash))) throw Object.assign(new Error("Senha atual incorreta"), { status: 401 });
  const hash = await hashPassword(checkPassword(b.password));
  await run("UPDATE customers SET password_hash = ?, updated_at = now() WHERE id = ?", hash, c.id);
  return { ...c, password_hash: hash };
}

module.exports = { current, signup, login, setSession, clearSession, saveFavorites, resetPassword, changePassword, view, required, hashPassword, verifyPassword, MIN_PASSWORD };
