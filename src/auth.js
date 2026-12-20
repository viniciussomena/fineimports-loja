"use strict";
// Login do painel: uma senha de administrador (ADMIN_PASSWORD) e um cookie assinado com validade de 7 dias.
const crypto = require("crypto");

const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
if (!process.env.SESSION_SECRET) console.warn("SESSION_SECRET não definido: logins do painel caem a cada reinício.");
const COOKIE = "fine_admin";
const TTL = 7 * 864e5;

const sign = (v) => crypto.createHmac("sha256", SECRET).update(v).digest("base64url");
const safeEq = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

// O login fica amarrado à senha atual: trocar ADMIN_PASSWORD no Render derruba todos os logins antigos do painel
// (útil se um celular for perdido ou a senha vazar).
const adminTag = (exp) => sign(`a:${exp}:${crypto.createHash("sha256").update(String(process.env.ADMIN_PASSWORD || "")).digest("base64url")}`);

function readCookie(req) {
  const m = new RegExp(`(?:^|; )${COOKIE}=([^;]+)`).exec(req.headers.cookie || "");
  if (!m) return false;
  let raw;
  try { raw = decodeURIComponent(m[1]); } catch { return false; } // cookie corrompido: só não está logado
  const [exp, sig] = raw.split(".");
  return !!exp && !!sig && !!process.env.ADMIN_PASSWORD && safeEq(sig, adminTag(exp)) && Number(exp) > Date.now();
}

const attempts = new Map(); // ip -> { n, until }
function login(req, res) {
  const ip = req.ip;
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: "Muitas tentativas. Aguarde alguns minutos." });
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) return res.status(503).json({ error: "Defina ADMIN_PASSWORD no servidor." });
  if (!safeEq(req.body?.password ?? "", pass)) {
    a.n += 1; if (a.n >= 5) { a.n = 0; a.until = Date.now() + 10 * 60e3; }
    attempts.set(ip, a);
    return res.status(401).json({ error: "Senha incorreta" });
  }
  attempts.delete(ip);
  const exp = String(Date.now() + TTL);
  const secure = req.secure ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(exp + "." + adminTag(exp))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${TTL / 1000}${secure}`);
  res.json({ ok: true });
}

function logout(_req, res) {
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  res.json({ ok: true });
}

function requireAdmin(req, res, next) {
  if (readCookie(req)) return next();
  res.status(401).json({ error: "Faça login" });
}

module.exports = { login, logout, requireAdmin, isAdmin: readCookie, sign, safeEq };
