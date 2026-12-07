// Local stand-in for Vercel: serves dist/ (run tools/build.py first) and the api/ functions, with an
// in-memory store.   npm run dev  ->  http://localhost:8790
// http://127.0.0.1:8790 is a second "device": the two addresses keep separate browser storage.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as account from "./api/account.js";
import * as sync from "./api/sync.js";

const PORT = Number(process.env.PORT) || 8790;
const ROOT = fileURLToPath(new URL("./dist/", import.meta.url));
const ROUTES = { "/api/account": account, "/api/sync": sync };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    const route = ROUTES[url.pathname];
    if (route) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const request = new Request(url, { method: req.method, headers: { ...req.headers, "x-real-ip": req.socket.remoteAddress },
        body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
      const handler = route[req.method];
      const response = handler ? await handler(request) : new Response("method not allowed", { status: 405 });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    let path = normalize(decodeURIComponent(url.pathname));
    if (path.endsWith("/")) path += "index.html";
    const file = join(ROOT, path);
    if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) throw Object.assign(new Error("outside"), { code: "ENOENT" });
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(body);
  } catch (e) {
    res.writeHead(e.code === "ENOENT" ? 404 : 500, { "content-type": "text/plain" });
    res.end(e.code === "ENOENT" ? "not found" : "server error");
    if (e.code !== "ENOENT") console.error(e);
  }
}).listen(PORT, () => console.log(`HSK Reading Cards (dev): http://localhost:${PORT}`));
