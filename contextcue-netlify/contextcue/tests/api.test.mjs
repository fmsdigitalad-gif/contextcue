import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.CONTEXTCUE_LOCAL_STORE = fs.mkdtempSync(path.join(os.tmpdir(), "dx-"));
const ENV = { ADMIN_USER: "boss", ADMIN_PASSWORD: "pw-123", SESSION_SECRET: "x".repeat(32), CONTEXTCUE_INSECURE_COOKIE: "1" };
const { handle } = await import("../netlify/lib/router.mjs");
const call = (p, method = "GET", body, cookie, env = ENV, headers = {}) =>
  handle(new Request("https://site.test" + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }), env);

test("fails closed when not configured, rejects bad logins and anonymous calls", async () => {
  assert.equal((await call("/api/login", "POST", { username: "a", password: "b" }, null, {})).status, 500);
  assert.equal((await call("/api/login", "POST", { username: "boss", password: "nope" })).status, 401);
  assert.equal((await call("/api/campaigns")).status, 401);
  assert.equal((await call("/api/campaigns", "GET", null, "cc_session=forged.value")).status, 401);
});
test("cross-site writes are blocked", async () => {
  const r = await call("/api/login", "POST", { username: "boss", password: "pw-123" }, null, ENV, { origin: "https://evil.test" });
  assert.equal(r.status, 403);
});
test("full flow: login, campaign, save, score, rules", async () => {
  const l = await call("/api/login", "POST", { username: "boss", password: "pw-123" });
  assert.equal(l.status, 200); const cookie = l.headers.get("set-cookie").split(";")[0];
  assert.equal((await (await call("/api/me", "GET", null, cookie)).json()).ai, false);
  const c = await (await call("/api/campaigns", "POST", { name: "Protein" }, cookie)).json();
  const items = [
    { url: "https://www.youtube.com/watch?v=abcdefghijk", type: "video", title: "Home workout for beginners", context: "fitness" },
    { url: "https://www.youtube.com/watch?v=bbbbbbbbbbb", type: "video", title: "Riot footage: violence in the city", context: "news" },
    { url: "https://evil.test/watch?v=ccccccccccc", title: "bad" },
  ];
  const brief = { target: "fitness, nutrition", exclude: "violence", minSafety: 70 };
  const put = await (await call("/api/campaigns/" + c.id, "PUT", { name: "Protein", brief, items }, cookie)).json();
  assert.equal(put.items, 2); // non-YouTube link dropped
  const got = await (await call("/api/campaigns/" + c.id, "GET", null, cookie)).json();
  const s = await (await call("/api/score", "POST", { brief: got.brief, items: got.items }, cookie)).json();
  const by = Object.fromEntries(s.results.map(r => [r.id, r]));
  const good = by[got.items[0].id], bad = by[got.items[1].id];
  assert.equal(good.status, "pending"); assert.ok(good.score > 50, "good score " + good.score);
  assert.equal(bad.status, "rejected"); assert.ok(bad.score <= 20);
  const list = await (await call("/api/campaigns", "GET", null, cookie)).json();
  assert.equal(list[0].total, 2);
  assert.equal((await call("/api/campaigns/" + c.id, "DELETE", {}, cookie)).status, 200);
  assert.equal((await call("/api/campaigns/" + c.id, "GET", null, cookie)).status, 404);
});
