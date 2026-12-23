// Storage wrapper. On Netlify it uses Netlify Blobs. Locally (tests, dev server) set CONTEXTCUE_LOCAL_STORE=<folder>.
// To move to another host later, only this file needs to change (same 4 methods).
import { getStore } from "@netlify/blobs";
import fs from "node:fs/promises";
import path from "node:path";

function fileStore(dir) {
  const f = k => path.join(dir, encodeURIComponent(k) + ".json");
  return {
    async get(k) { try { return JSON.parse(await fs.readFile(f(k), "utf8")); } catch { return null; } },
    async setJSON(k, v) { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(f(k), JSON.stringify(v)); },
    async delete(k) { await fs.rm(f(k), { force: true }); },
    async list({ prefix = "" } = {}) {
      await fs.mkdir(dir, { recursive: true });
      return { blobs: (await fs.readdir(dir)).map(n => ({ key: decodeURIComponent(n.replace(/\.json$/, "")) })).filter(b => b.key.startsWith(prefix)) };
    },
  };
}

export function getDb() {
  if (process.env.CONTEXTCUE_LOCAL_STORE) return fileStore(process.env.CONTEXTCUE_LOCAL_STORE);
  const s = getStore({ name: "contextcue", consistency: "strong" });
  return {
    get: k => s.get(k, { type: "json" }),
    setJSON: (k, v) => s.setJSON(k, v),
    delete: k => s.delete(k),
    list: o => s.list(o),
  };
}

// Every record lives under an organization id, so a multi-customer version needs no data migration.
export const campKey = (org, id) => `org/${org}/campaign/${id}`;
export const campPrefix = org => `org/${org}/campaign/`;
