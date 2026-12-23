import crypto from "node:crypto";

const sha = s => crypto.createHash("sha256").update(String(s)).digest();
export const safeEq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const mac = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("base64url");

/** Returns null when the site is not configured, so login fails closed (no default password). */
export function authConfig(env = process.env) {
  const { ADMIN_USER: u, ADMIN_PASSWORD: p, SESSION_SECRET: s } = env;
  if (!u || !p || !s || s.length < 16) return null;
  return { u, p, s, insecure: env.CONTEXTCUE_INSECURE_COOKIE === "1" };
}

export function makeSession(cfg, org = "default") {
  const payload = Buffer.from(JSON.stringify({ u: cfg.u, org, exp: Date.now() + 7 * 864e5 })).toString("base64url");
  return payload + "." + mac(cfg.s, payload);
}

export function readSession(cfg, cookieHeader) {
  if (!cfg || !cookieHeader) return null;
  const m = cookieHeader.match(/(?:^|;\s*)cc_session=([^;]+)/);
  if (!m) return null;
  const [payload, sig] = m[1].split(".");
  if (!payload || !sig || !safeEq(sig, mac(cfg.s, payload))) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString());
    return d.exp > Date.now() && d.u === cfg.u ? { u: d.u, org: d.org || "default" } : null;
  } catch { return null; }
}

export const sessionCookie = (cfg, value, maxAge) =>
  `cc_session=${value}; HttpOnly;${cfg.insecure ? "" : " Secure;"} SameSite=Lax; Path=/; Max-Age=${maxAge}`;
