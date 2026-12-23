// Scoring: optional Claude analysis, with a keyword fallback that needs no key.
const RISK = {
  violence: ["violence", "violent", "riot", "attack", "killed", "shooting", "graphic", "fight"],
  adult: ["porn", "nude", "explicit", "18+", "sexual", "adult"],
  hate: ["hate speech", "racist", "slur", "terror"],
  drugs: ["cocaine", "heroin", "weed", "drug use", "drugs"],
  tragedy: ["tragedy", "death", "suicide", "accident", "disaster"],
  profanity: ["fuck", "shit", "bastard"],
  politics: ["election", "politic", "party", "minister", "protest"],
};
const POS = ["great", "best", "easy", "healthy", "perfect", "value", "good", "love", "tips", "guide"];
const NEG = ["shocking", "violence", "attack", "injur", "terrible", "worst", "graphic", "scandal"];
const list = v => (Array.isArray(v) ? v : String(v || "").split(/[,;|]/)).map(s => String(s).trim().toLowerCase()).filter(Boolean);

function heuristic(item) {
  const text = [item.title, item.context, item.channel].join(" ").toLowerCase();
  const risks = Object.keys(RISK).filter(k => RISK[k].some(w => text.includes(w)));
  const topics = list(item.context);
  const pos = POS.filter(w => text.includes(w)).length, neg = NEG.filter(w => text.includes(w)).length;
  return {
    topics, risks, engine: "keywords",
    sentiment: pos > neg ? "positive" : neg > pos ? "negative" : "neutral",
    safety: Math.max(0, 100 - 30 * risks.length - (neg > pos ? 10 : 0)),
    fit: null, reason: "",
  };
}

/** Applies the campaign rules to an analysis. fit=null means "judge by topic overlap". */
export function applyRules(a, brief) {
  const target = list(brief.target), avoid = list(brief.exclude), min = Number(brief.minSafety) || 70;
  const have = new Set([...a.topics, ...(a.topics || []).flatMap(t => t.split(/\s+/))]);
  const hit = target.filter(t => have.has(t) || [...have].some(h => h.includes(t) || t.includes(h)));
  const bad = [...new Set([...a.risks, ...a.topics])].filter(t => avoid.includes(t));
  const reasons = [];
  if (a.reason) reasons.push(a.reason);
  let ok = true;
  if (bad.length) { ok = false; reasons.push("Avoided context: " + bad.join(", ")); }
  if (a.safety < min) { ok = false; reasons.push(`Safety ${a.safety} is below your minimum of ${min}`); }
  const rel = a.fit != null ? a.fit / 100 : target.length ? hit.length / target.length : 0.5;
  if (a.fit == null) reasons.push(hit.length ? "Matches: " + hit.join(", ") : target.length ? "No target context matched" : "");
  const sent = { positive: 1, neutral: 0.7, negative: 0.2 }[a.sentiment] ?? 0.5;
  const raw = Math.round(100 * (0.65 * rel + 0.2 * sent + 0.15 * a.safety / 100));
  return { score: ok ? raw : Math.min(raw, 20), status: ok ? "pending" : "rejected", reasons: reasons.filter(Boolean) };
}

const PROMPT = b => `You are a brand-safety and contextual-targeting analyst for YouTube ads.
Campaign: brand=${b.brand || "-"}; product=${b.product || "-"}; target contexts=${b.target || "-"}; avoid=${b.exclude || "-"}; notes=${b.notes || "-"}.
For each item below, judge from the information given (title, channel, the advertiser's own context label, URL) and what you know of it.
Reply with ONLY a JSON array, one object per item, keys: id, topics (1-5 lowercase labels), sentiment (positive|neutral|negative),
safety (0-100, 100 = safe for mainstream advertisers), risks (array from: violence, adult, hate, drugs, tragedy, profanity, misinformation, politics),
fit (0-100, how well it matches the target contexts), reason (one short sentence).
Items:
`;

export async function scoreItems(items, brief, env = process.env) {
  const out = new Map(); let engine = "keywords";
  if (env.ANTHROPIC_API_KEY) {
    try {
      const body = {
        model: env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: 2000,
        messages: [{ role: "user", content: PROMPT(brief) + items.map(i => JSON.stringify({ id: i.id, title: i.title, channel: i.channel, context: i.context, url: i.url })).join("\n") }],
      };
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(22000),
        headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error("Anthropic API " + r.status);
      const text = (await r.json()).content?.[0]?.text || "";
      const arr = JSON.parse(text.match(/\[[\s\S]*\]/)[0]);
      for (const o of arr) {
        out.set(String(o.id), {
          topics: list(o.topics), risks: list(o.risks), sentiment: String(o.sentiment || "neutral"),
          safety: Math.max(0, Math.min(100, Number(o.safety) || 0)), fit: Math.max(0, Math.min(100, Number(o.fit) || 0)),
          reason: String(o.reason || "").slice(0, 300), engine: "claude",
        });
      }
      engine = "claude";
    } catch (e) { engine = "keywords (Claude failed: " + String(e.message).slice(0, 60) + ")"; }
  }
  const results = items.map(i => {
    const a = out.get(String(i.id)) || heuristic(i);
    return { id: i.id, analysis: a, ...applyRules(a, brief) };
  });
  return { engine, results };
}
