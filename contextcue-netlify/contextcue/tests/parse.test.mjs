import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { parseList, docxToText, normaliseUrl } from "../public/parse.js";

test("plain text: rules, links, titles and notes", () => {
  const p = parseList("target: fitness, nutrition\nexclude: violence\nmin safety: 75\nhttps://youtu.be/dQw4w9WgXcQ | Home workout | fitness\nhttps://www.youtube.com/@FitLife\njust a note");
  assert.equal(p.brief.target, "fitness, nutrition"); assert.equal(p.brief.minSafety, 75); assert.equal(p.brief.notes, "just a note");
  assert.equal(p.items.length, 2); assert.equal(p.items[0].url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(p.items[0].title, "Home workout"); assert.equal(p.items[0].context, "fitness"); assert.equal(p.items[1].type, "channel");
});
test("csv with header, quoted commas, channel ids", () => {
  const p = parseList('Link,Title,Topic,Channel\nhttps://www.youtube.com/watch?v=abcdefghijk,"Protein, explained",nutrition,Gym Guru\nhttps://www.youtube.com/channel/UCabcdefghijklmnopqrstuv,,fitness,\n', { csv: true });
  assert.equal(p.items.length, 2); assert.equal(p.items[0].title, "Protein, explained"); assert.equal(p.items[0].channel, "Gym Guru"); assert.equal(p.items[1].context, "fitness");
});
test("csv rule rows and no header", () => {
  const p = parseList("target,fitness,nutrition\nexclude,violence\nhttps://www.youtube.com/watch?v=abcdefghijk,Great workout\n", { csv: true });
  assert.equal(p.brief.target, "fitness, nutrition"); assert.equal(p.brief.exclude, "violence"); assert.equal(p.items[0].title, "Great workout");
});
test("duplicates and non-youtube links are ignored", () => {
  const p = parseList("https://youtu.be/dQw4w9WgXcQ\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3\nhttps://example.com/watch?v=dQw4w9WgXcQ");
  assert.equal(p.items.length, 1); assert.equal(normaliseUrl("https://example.com/x"), null);
});
test("docx paragraphs and table rows", async () => {
  const zip = new JSZip();
  zip.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>target: fitness</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>https://youtu.be/dQw4w9WgXcQ</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Home &amp; away</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>fitness</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`);
  const text = await docxToText(await zip.generateAsync({ type: "arraybuffer" }), JSZip);
  const p = parseList(text);
  assert.equal(p.brief.target, "fitness"); assert.equal(p.items[0].title, "Home & away"); assert.equal(p.items[0].context, "fitness");
  await assert.rejects(docxToText(await new JSZip().generateAsync({ type: "arraybuffer" }), JSZip), /Word/);
});
test("csv with rule rows above the header keeps columns straight", () => {
  const p = parseList("target,fitness\nexclude,violence\nurl,title,context,channel\nhttps://www.youtube.com/watch?v=abcdefghijk,Home workout,fitness,FitLife\nhttps://www.youtube.com/@GymGuru,,fitness,\n", { csv: true });
  assert.equal(p.brief.target, "fitness"); assert.equal(p.items[0].title, "Home workout"); assert.equal(p.items[0].channel, "FitLife");
  assert.equal(p.items[1].title, ""); assert.equal(p.items[1].context, "fitness");
});
