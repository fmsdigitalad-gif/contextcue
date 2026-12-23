import { parseList, docxToText } from "./parse.js";

const $ = id => document.getElementById(id);
const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const say = t => { $("msg").textContent = t; };
const BRIEF = ["brand", "product", "target", "exclude", "minSafety", "notes"];
let C = null, ai = false, saveTimer = null;

async function api(path, method = "GET", body) {
  const r = await fetch("/api" + path, { method, credentials: "same-origin", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && path !== "/login") { show("login"); throw new Error("login"); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Request failed (" + r.status + ")");
  return d;
}
function show(which) { $("login").hidden = which !== "login"; $("app").hidden = which !== "app"; }

// ---------- login
$("lform").addEventListener("submit", async e => {
  e.preventDefault(); $("lerr").textContent = "";
  try { await api("/login", "POST", { username: $("lu").value, password: $("lp").value }); $("lp").value = ""; boot(); }
  catch (err) { $("lerr").textContent = err.message; }
});
$("logout").onclick = async () => { await api("/logout", "POST", {}).catch(() => {}); C = null; show("login"); };

async function boot() {
  try {
    const me = await api("/me"); ai = me.ai;
    $("aichip").textContent = ai ? "Scoring: Claude" : "Scoring: keywords only"; $("aichip").className = "chip" + (ai ? " on" : "");
    $("scoredesc").textContent = ai ? "Claude scores each item for fit and brand safety from the title, channel and your context label."
      : "Scoring uses a simple keyword check on your titles and context labels. Add an Anthropic key in Netlify to switch on Claude scoring.";
    show("app"); await loadCampaigns();
  } catch (e) { if (e.message === "login") show("login"); else { show("login"); $("lerr").textContent = e.message; } }
}

// ---------- campaigns
async function loadCampaigns(select) {
  let list = await api("/campaigns");
  if (!list.length) { await api("/campaigns", "POST", { name: "My first campaign" }); list = await api("/campaigns"); }
  const sel = $("camp"); sel.replaceChildren();
  list.forEach(c => { const o = mk("option", null, `${c.name} (${c.approved}/${c.total} approved)`); o.value = c.id; sel.append(o); });
  const want = select || C?.id || list[0].id; sel.value = list.some(c => c.id === want) ? want : list[0].id;
  await openCampaign(sel.value);
}
async function openCampaign(id) { C = await api("/campaigns/" + id); fillBrief(); render(); }
$("camp").onchange = () => openCampaign($("camp").value);
$("newc").onclick = async () => { const c = await api("/campaigns", "POST", { name: "New campaign" }); await loadCampaigns(c.id); $("cname").select(); };
let delArmed = false;
$("delc").onclick = async () => {
  if (!delArmed) { delArmed = true; $("delc").textContent = "Press again to confirm"; setTimeout(() => { delArmed = false; $("delc").textContent = "Delete"; }, 4000); return; }
  delArmed = false; $("delc").textContent = "Delete"; await api("/campaigns/" + C.id, "DELETE"); C = null; await loadCampaigns();
};
function fillBrief() { $("cname").value = C.name; BRIEF.forEach(k => $(k).value = C.brief[k] ?? (k === "minSafety" ? 70 : "")); }
function readBrief() { C.name = $("cname").value; BRIEF.forEach(k => C.brief[k] = $(k).value); C.brief.minSafety = Number(C.brief.minSafety) || 70; queueSave(); }
["cname", ...BRIEF].forEach(k => $(k).addEventListener("input", readBrief));

function queueSave() { $("saved").textContent = "Saving…"; clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 700); }
async function saveNow() {
  try { await api("/campaigns/" + C.id, "PUT", { name: C.name, brief: C.brief, items: C.items }); $("saved").textContent = "Saved"; }
  catch (e) { $("saved").textContent = "Not saved: " + e.message; }
}

// ---------- adding lists
function mergeParsed(p) {
  let rules = 0;
  for (const k of ["brand", "product"]) if (p.brief[k]) { C.brief[k] = p.brief[k]; rules++; }
  for (const k of ["target", "exclude"]) if (p.brief[k]) {
    const have = new Set((C.brief[k] || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean));
    const add = p.brief[k].split(",").map(s => s.trim()).filter(s => s && !have.has(s.toLowerCase()));
    if (add.length) { C.brief[k] = [C.brief[k], ...add].filter(Boolean).join(", "); rules++; }
  }
  if (p.brief.minSafety) { C.brief.minSafety = p.brief.minSafety; rules++; }
  if (p.brief.notes) { C.brief.notes = [C.brief.notes, p.brief.notes].filter(Boolean).join("\n"); rules++; }
  const have = new Set(C.items.map(i => i.url)); let added = 0;
  for (const i of p.items) if (!have.has(i.url)) { C.items.push({ ...i, status: "pending", score: null, analysis: null, reasons: [] }); added++; }
  return { added, dup: p.items.length - added, rules };
}
const reports = [];
function report(name, r, reset = true) { if (reset) reports.length = 0; reports.push(`${name}: ${r.added} link(s) added${r.dup ? ", " + r.dup + " already in the list" : ""}${r.rules ? ", " + r.rules + " rule(s) updated" : ""}.`); say(reports.join(" ")); }
$("file").addEventListener("change", async e => {
  let first = true;
  for (const f of e.target.files) {
    try {
      const ext = f.name.split(".").pop().toLowerCase();
      const text = ext === "docx" ? await docxToText(await f.arrayBuffer(), window.JSZip) : await f.text();
      report(f.name, mergeParsed(parseList(text, { csv: ext === "csv" })), first); first = false;
    } catch (err) { say(f.name + ": " + err.message); }
  }
  e.target.value = ""; fillBrief(); render(); queueSave();
});
$("addpaste").onclick = () => { report("Pasted text", mergeParsed(parseList($("paste").value))); $("paste").value = ""; fillBrief(); render(); queueSave(); };

// ---------- titles + scoring
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
async function busy(btn, fn) { btn.disabled = true; try { await fn(); } catch (e) { say(e.message); } btn.disabled = false; }
$("titles").onclick = () => busy($("titles"), async () => {
  const todo = C.items.filter(i => i.type === "video" && !i.title); if (!todo.length) return say("Every video already has a title.");
  let got = 0;
  for (const part of chunks(todo, 10)) {
    say(`Looking up titles… ${got}/${todo.length}`);
    const res = await api("/enrich", "POST", { urls: part.map(i => i.url) });
    part.forEach(i => { const r = res[i.url]; if (r) { i.title = r.title; i.channel = r.channel; got++; } });
  }
  render(); queueSave(); say(`${got} of ${todo.length} titles found.`);
});
async function scoreItems(todo) {
  const brief = C.brief; let done = 0, engine = "";
  for (const part of chunks(todo, 8)) {
    say(`Scoring… ${done}/${todo.length}`);
    const out = await api("/score", "POST", { brief, items: part });
    engine = out.engine;
    out.results.forEach(r => { const it = C.items.find(i => i.id === r.id); if (it) { it.analysis = { ...r.analysis }; it.score = r.score; it.reasons = r.reasons; it.status = it.status === "approved" ? "approved" : r.status; } });
    done += part.length; render(); queueSave();
  }
  say(`Scored ${done} item(s) using ${engine}.`);
}
$("score").onclick = () => busy($("score"), async () => { const t = C.items.filter(i => !i.analysis); if (!t.length) return say("Nothing new to score."); await scoreItems(t); });
$("rescore").onclick = () => busy($("rescore"), async () => { C.items.forEach(i => { if (i.status !== "approved") i.analysis = null; }); const t = C.items.filter(i => !i.analysis); if (!t.length) return say("Nothing to re-score."); await scoreItems(t); });
$("apall").onclick = () => { let n = 0; C.items.forEach(i => { if (i.status === "pending" && i.analysis) { i.status = "approved"; n++; } }); render(); queueSave(); say(n + " item(s) approved."); };

// ---------- review list
function render() {
  const q = $("q").value.toLowerCase(), fs = $("fstat").value;
  const rows = [...C.items].filter(i => (!fs || i.status === fs) && (!q || [i.title, i.channel, i.context, i.url].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const box = $("list"); box.replaceChildren();
  if (!rows.length) box.append(mk("p", "mute", C.items.length ? "No items match this filter." : "No links yet. Upload a file or paste your list above."));
  rows.forEach(i => {
    const row = mk("div", "vid"), left = mk("div");
    const a = mk("a", null, i.title || i.url); a.href = i.url; a.target = "_blank"; a.rel = "noopener noreferrer"; left.append(a);
    const meta = [i.type, i.channel, i.context && "context: " + i.context].filter(Boolean).join(" · "); left.append(mk("p", "mute", meta));
    if (i.analysis) {
      const t = mk("div"); (i.analysis.topics || []).forEach(x => t.append(mk("span", "tag", x))); (i.analysis.risks || []).forEach(x => t.append(mk("span", "tag risk", x)));
      t.append(mk("span", "tag", "safety " + i.analysis.safety)); left.append(t);
      if (i.reasons?.length) left.append(mk("p", "mute", i.reasons.join(" ")));
    } else left.append(mk("p", "mute", "Not scored yet."));
    const right = mk("div"); right.append(mk("div", "score", i.score == null ? "-" : i.score), mk("div", "st " + i.status, i.status));
    const acts = mk("div", "acts");
    [["Approve", "ok", "approved"], ["Reject", "no", "rejected"], ["Reset", "", "pending"]].forEach(([l, c, s]) => { const b = mk("button", c, l); b.onclick = () => { i.status = s; render(); queueSave(); }; acts.append(b); });
    const rm = mk("button", null, "Remove"); rm.onclick = () => { C.items = C.items.filter(x => x !== i); render(); queueSave(); }; acts.append(rm);
    row.append(left, right, acts); box.append(row);
  });
  const ap = C.items.filter(i => i.status === "approved");
  const opt = $("camp").selectedOptions[0]; if (opt) opt.textContent = `${C.name} (${ap.length}/${C.items.length} approved)`;
  $("count").textContent = `${ap.length} approved of ${C.items.length} item${C.items.length === 1 ? "" : "s"}.`;
}
$("q").addEventListener("input", render); $("fstat").addEventListener("change", render);

// ---------- export
const cell = v => { v = String(v ?? ""); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
$("dl").onclick = () => {
  const ap = C.items.filter(i => i.status === "approved"); if (!ap.length) return say("Approve at least one item first.");
  const csv = ["Placement URL,Type,Title,Channel,Context,Score", ...ap.map(i => [i.url, i.type, i.title, i.channel, i.context, i.score ?? ""].map(cell).join(","))].join("\r\n");
  const a = mk("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = (C.name.replace(/[^\w -]+/g, "").trim() || "placements") + ".csv";
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
$("copy").onclick = async () => {
  const ap = C.items.filter(i => i.status === "approved"); if (!ap.length) return say("Approve at least one item first.");
  try { await navigator.clipboard.writeText(ap.map(i => i.url).join("\n")); say(ap.length + " URL(s) copied."); } catch { say("Copy failed. Use Download CSV instead."); }
};

boot();
