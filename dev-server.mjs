#!/usr/bin/env node
/* Local preview: static files + the /api backend + the same page
   rewrites Netlify does.  Run:  node dev-server.mjs   (port 4173)
   Reads optional settings from .env (see .env.example).
   Admin edits are written straight into this folder (no GitHub). */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "./server/api.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4173;

const env = { ...process.env };
try {
  for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith("#")) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch (e) { /* no .env */ }
if (!env.GITHUB_TOKEN || env.LOCAL_CONTENT === "1") env.LOCAL_CONTENT_DIR = ROOT;

const TYPES = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", svg: "image/svg+xml",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4", txt: "text/plain; charset=utf-8"
};
const HIDDEN = /^\/(server|netlify|node_modules|cargo-export|\.|dev-server\.mjs)/;
/* same as the [[redirects]] in netlify.toml */
const REWRITES = [[/^\/shop\/[^/]+\/?$/, "/shop/item/index.html"], [/^\/projects\/[^/]+\/?$/, "/projects/item/index.html"]];

function resolveFile(urlPath) {
  const p = path.join(ROOT, decodeURIComponent(urlPath));
  if (!p.startsWith(ROOT)) return null;
  try {
    const st = fs.statSync(p);
    if (st.isFile()) return p;
    if (st.isDirectory() && fs.existsSync(path.join(p, "index.html"))) return path.join(p, "index.html");
  } catch (e) { /* not found */ }
  return null;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith("/api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks);
    const out = await handle(new Request(url, { method: req.method, headers, body }), env);
    res.statusCode = out.status;
    out.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(Buffer.from(await out.arrayBuffer()));
    return;
  }
  let file = HIDDEN.test(url.pathname) ? null : resolveFile(url.pathname);
  if (file && fs.statSync(path.join(ROOT, decodeURIComponent(url.pathname))).isDirectory() && !url.pathname.endsWith("/")) {
    res.writeHead(301, { Location: url.pathname + "/" + url.search });
    return res.end();
  }
  if (!file && !HIDDEN.test(url.pathname)) {
    for (const [re, to] of REWRITES) if (re.test(url.pathname)) { file = resolveFile(to); break; }
  }
  if (!file) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("404"); }
  const type = TYPES[path.extname(file).slice(1).toLowerCase()] || "application/octet-stream";
  /* byte ranges: Safari will not play a video without them */
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, {
      "Content-Type": type, "Cache-Control": "no-cache", "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1
    });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", "Accept-Ranges": "bytes", "Content-Length": size });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => {
  console.log(`LORIASHVILI dev server  http://localhost:${PORT}`);
  console.log(`  content: ${env.LOCAL_CONTENT_DIR ? "local folder" : "GitHub"}   stripe: ${env.STRIPE_SECRET_KEY ? "configured" : "NOT configured"}   admin: ${env.ADMIN_PASSWORD ? "password set" : "NO password (.env)"}`);
});
