// Local test server: node dev-server.mjs  (serves public/ and the API on http://localhost:8888)
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { handle } from "./netlify/lib/router.mjs";

process.env.CONTEXTCUE_LOCAL_STORE ||= path.resolve(".local-data");
process.env.CONTEXTCUE_INSECURE_COOKIE = "1";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const port = process.env.PORT || 8888;

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      const body = ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(await req.toArray());
      const r = await handle(new Request(url, { method: req.method, headers: req.headers, body }));
      res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const file = path.join("public", url.pathname === "/" ? "index.html" : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }); res.end(await fs.readFile(file));
  } catch (e) { res.writeHead(e.code === "ENOENT" ? 404 : 500); res.end("error"); }
}).listen(port, () => console.log("ContextCue on http://localhost:" + port));
