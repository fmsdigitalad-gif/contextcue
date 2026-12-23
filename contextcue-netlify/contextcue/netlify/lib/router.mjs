import crypto from "node:crypto";
import { authConfig, makeSession, readSession, safeEq, sessionCookie } from "./auth.mjs";
import { campKey, campPrefix, getDb } from "./store.mjs";
import { scoreItems } from "./score.mjs";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const str = (v, n) => String(v ?? "").slice(0, n);
const STATUS = ["pending", "approved", "rejected"];
const YT = /^https:\/\/(www\.youtube\.com\/(watch\?v=[\w-]{11}|channel\/UC[\w-]{22}|@[\w.-]+|c\/[\w.-]+|user\/[\w.-]+))$/;

function cleanBrief(b = {}) {
  return { brand: str(b.brand, 200), product: str(b.product, 200), target: str(b.target, 1000), exclude: str(b.exclude, 1000),
    keywords: str(b.keywords, 1000), notes: str(b.notes, 4000), minSafety: Math.max(0, Math.min(100, Number(b.minSafety) || 70)) };
}
function cleanItems(items) {
  const seen = new Set(), out = [];
  for (const i of Array.isArray(items) ? items.slice(0, 5000) : []) {
    const url = str(i.url, 300);
    if (!YT.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ id: str(i.id, 80) || url, url, type: i.type === "channel" ? "channel" : "video", title: str(i.title, 300), channel: str(i.channel, 200),
      context: str(i.context, 300), status: STATUS.includes(i.status) ? i.status : "pending",
      score: Number.isFinite(i.score) ? i.score : null, reasons: Array.isArray(i.reasons) ? i.reasons.map(r => str(r, 300)).slice(0, 6) : [],
      analysis: i.analysis && typeof i.analysis === "object" ? {
        topics: (i.analysis.topics || []).map(t => str(t, 60)).slice(0, 8), risks: (i.analysis.risks || []).map(t => str(t, 60)).slice(0, 8),
        sentiment: str(i.analysis.sentiment, 20), safety: Number(i.analysis.safety) || 0, engine: str(i.analysis.engine, 80) } : null });
  }
  return out;
}

export async function handle(req, env = process.env) {
  const url = new URL(req.url), path = url.pathname.replace(/\/+$/, ""), method = req.method;
  const cfg = authConfig(env);

  // Basic cross-site protection for anything that changes data.
  if (method !== "GET") {
    const origin = req.headers.get("origin");
    if (origin && new URL(origin).host !== url.host) return json({ error: "Cross-site request blocked" }, 403);
    if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ error: "JSON required" }, 415);
  }

  if (path === "/api/login" && method === "POST") {
    if (!cfg) return json({ error: "Site is not configured yet. Set ADMIN_USER, ADMIN_PASSWORD and SESSION_SECRET in Netlify." }, 500);
    const b = await req.json().catch(() => ({}));
    const ok = safeEq(b.username ?? "", cfg.u) & safeEq(b.password ?? "", cfg.p);
    if (!ok) { await new Promise(r => setTimeout(r, 700)); return json({ error: "Wrong ID or password" }, 401); }
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(cfg, makeSession(cfg), 7 * 86400) });
  }
  if (path === "/api/logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": cfg ? sessionCookie(cfg, "", 0) : "" });

  const sess = readSession(cfg, req.headers.get("cookie"));
  if (!sess) return json({ error: "Login required" }, 401);
  const org = sess.org, db = getDb();

  if (path === "/api/me" && method === "GET") return json({ user: sess.u, ai: !!env.ANTHROPIC_API_KEY });

  if (path === "/api/campaigns" && method === "GET") {
    const { blobs } = await db.list({ prefix: campPrefix(org) });
    const all = (await Promise.all(blobs.map(b => db.get(b.key)))).filter(Boolean);
    return json(all.map(c => ({ id: c.id, name: c.name, total: c.items.length, approved: c.items.filter(i => i.status === "approved").length, updatedAt: c.updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }
  if (path === "/api/campaigns" && method === "POST") {
    const b = await req.json().catch(() => ({}));
    const c = { id: crypto.randomUUID(), name: str(b.name, 200) || "Untitled campaign", brief: cleanBrief(), items: [], updatedAt: new Date().toISOString() };
    await db.setJSON(campKey(org, c.id), c); return json(c, 201);
  }

  let m = path.match(/^\/api\/campaigns\/([\w-]{36})$/);
  if (m) {
    const key = campKey(org, m[1]), cur = await db.get(key);
    if (!cur) return json({ error: "Campaign not found" }, 404);
    if (method === "GET") return json(cur);
    if (method === "DELETE") { await db.delete(key); return json({ ok: true }); }
    if (method === "PUT") {
      const raw = await req.text(); if (raw.length > 4e6) return json({ error: "Campaign too large" }, 413);
      const b = JSON.parse(raw);
      const c = { id: cur.id, name: str(b.name, 200) || cur.name, brief: cleanBrief(b.brief), items: cleanItems(b.items), updatedAt: new Date().toISOString() };
      await db.setJSON(key, c); return json({ ok: true, updatedAt: c.updatedAt, items: c.items.length });
    }
  }

  if (path === "/api/score" && method === "POST") {
    const b = await req.json().catch(() => ({}));
    const items = cleanItems(b.items).slice(0, 10);
    if (!items.length) return json({ engine: "none", results: [] });
    return json(await scoreItems(items, cleanBrief(b.brief), env));
  }

  if (path === "/api/enrich" && method === "POST") {
    // Looks up video titles through YouTube's public oEmbed endpoint (no API key needed).
    const b = await req.json().catch(() => ({}));
    const urls = (Array.isArray(b.urls) ? b.urls : []).filter(u => /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(u)).slice(0, 10);
    const res = await Promise.all(urls.map(async u => {
      try {
        const r = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(u), { signal: AbortSignal.timeout(6000) });
        if (!r.ok) return [u, null];
        const d = await r.json(); return [u, { title: str(d.title, 300), channel: str(d.author_name, 200) }];
      } catch { return [u, null]; }
    }));
    return json(Object.fromEntries(res));
  }

  return json({ error: "Not found" }, 404);
}
