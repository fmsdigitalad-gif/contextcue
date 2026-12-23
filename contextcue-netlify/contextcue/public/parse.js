// Turns an uploaded CSV / Word / text list into campaign rules + YouTube items. Runs in the browser and in Node tests.

const RULE_KEYS = {
  brand: "brand", product: "product", target: "target", include: "target", context: "target", contexts: "target",
  exclude: "exclude", avoid: "exclude", keywords: "keywords", keyword: "keywords", notes: "notes", note: "notes",
  "min safety": "minSafety", "minimum safety": "minSafety", "min safety score": "minSafety",
};
const URL_RE = /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s"'<>,;|]*?v=([\w-]{11})|shorts\/([\w-]{11})|embed\/([\w-]{11})|channel\/(UC[\w-]{22})|@([\w.-]+)|c\/([\w.-]+)|user\/([\w.-]+))|youtu\.be\/([\w-]{11}))[^\s"'<>,;|]*/gi;

export function normaliseUrl(u) {
  const m = new RegExp(URL_RE.source, "i").exec(u);
  if (!m) return null;
  const vid = m[1] || m[2] || m[3] || m[8];
  if (vid) return { type: "video", url: "https://www.youtube.com/watch?v=" + vid, id: vid };
  if (m[4]) return { type: "channel", url: "https://www.youtube.com/channel/" + m[4], id: m[4] };
  if (m[5]) return { type: "channel", url: "https://www.youtube.com/@" + m[5], id: "@" + m[5] };
  if (m[6]) return { type: "channel", url: "https://www.youtube.com/c/" + m[6], id: "c/" + m[6] };
  return { type: "channel", url: "https://www.youtube.com/user/" + m[7], id: "user/" + m[7] };
}

export function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === "," || c === "\t") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(Boolean));
}

const HEAD = { url: /^(url|link|video|video url|video link|channel url|youtube|youtube url|placement)/i, title: /^(title|video title|name|video name)/i,
  context: /^(context|topic|topics|category|theme|tags?|genre)/i, channel: /^(channel|channel name|creator)/i };

function addRule(brief, key, value) {
  const k = RULE_KEYS[key.toLowerCase().trim()]; if (!k) return false;
  value = value.trim().replace(/^"|"$/g, "");
  if (k === "minSafety") brief.minSafety = Number((value.match(/\d+/) || [70])[0]);
  else brief[k] = brief[k] ? brief[k] + (k === "notes" ? "\n" : ", ") + value : value;
  return true;
}

export function parseList(text, { csv = false } = {}) {
  const brief = {}, items = [], notes = [];
  const seen = new Set();
  const push = (u, extra) => { const n = normaliseUrl(u); if (!n || seen.has(n.url)) return; seen.add(n.url); items.push({ ...n, title: "", channel: "", context: "", ...extra }); };

  const rows = csv ? parseCSV(text) : null;
  let cols = null, hdr = -1;
  if (rows) {
    // header = a row (before the first link) naming a URL column, e.g. "url,title,context"
    const firstLink = rows.findIndex(r => r.some(c => normaliseUrl(c)));
    const end = firstLink === -1 ? rows.length : firstLink;
    hdr = rows.slice(0, end).findIndex(r => r.length > 1 && r.some(c => HEAD.url.test(c)) && !RULE_KEYS[r[0].toLowerCase()]);
    if (hdr !== -1) { cols = {}; rows[hdr].forEach((c, i) => { for (const k in HEAD) if (cols[k] == null && HEAD[k].test(c)) cols[k] = i; }); }
  }
  const all = rows || text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const lines = all.filter((_, i) => i !== hdr);
  const afterHdr = new Set(all.slice(hdr + 1));
  for (const r of lines) {
    const cells = Array.isArray(r) ? r : [r];
    const line = cells.join(", ");
    // rule line: "target: fitness, nutrition" or CSV row "target,fitness,nutrition"
    const first = cells[0].replace(/[:=]\s*$/, "");
    if (!normaliseUrl(line) && RULE_KEYS[first.toLowerCase()] && (cells.length > 1 || /[:=]/.test(cells[0]))) {
      const val = cells.length > 1 ? cells.slice(1).filter(Boolean).join(", ") : cells[0].split(/[:=]/).slice(1).join(":");
      if (addRule(brief, first, val)) continue;
    }
    const m = !Array.isArray(r) ? line.match(/^\s*([A-Za-z ]+?)\s*[:=,]\s*(.+)$/) : null;
    if (m && !normaliseUrl(line) && addRule(brief, m[1], m[2])) continue;
    if (cols && afterHdr.has(r) && cols.url != null && cells[cols.url] && normaliseUrl(cells[cols.url])) {
      push(cells[cols.url], { title: cells[cols.title] || "", channel: cells[cols.channel] || "", context: cells[cols.context] || "" }); continue;
    }
    const found = line.match(new RegExp(URL_RE.source, "gi"));
    if (found) {
      const rest = line.replace(new RegExp(URL_RE.source, "gi"), " ").replace(/^[\s|,;:\-–]+|[\s|,;:\-–]+$/g, "").replace(/\s*[|,;]\s*[|,;]+\s*/g, " | ");
      const parts = rest.split(/\s*[|;]\s*|\s*,\s*(?=\S)/).map(s => s.trim()).filter(Boolean);
      found.forEach(u => push(u, { title: parts[0] || "", context: parts.slice(1).join(", ") }));
    } else if (line.length > 2) notes.push(line);
  }
  if (notes.length) brief.notes = [brief.notes, notes.join("\n")].filter(Boolean).join("\n");
  return { brief, items };
}

/** Pulls plain text out of a .docx (zip) using JSZip. Table rows become "cell | cell". */
export async function docxToText(arrayBuffer, JSZip) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const f = zip.file("word/document.xml"); if (!f) throw new Error("This does not look like a Word .docx file.");
  const xml = await f.async("string");
  const plain = s => s.replace(/<w:tab\/>/g, " ").replace(/<\/w:p>/g, "\n").replace(/<w:br\/>/g, "\n").replace(/<[^>]+>/g, "");
  const withRows = xml.replace(/<w:tr[ >][\s\S]*?<\/w:tr>/g, row =>
    [...row.matchAll(/<w:tc[ >][\s\S]*?<\/w:tc>/g)].map(c => plain(c[0]).replace(/\s*\n+\s*/g, " ").trim()).join(" | ") + "\n");
  return plain(withRows).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
