// A plain static host for dist/: no API, no single-page fallback. It redirects a
// directory without its trailing slash, as common static hosts do.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../dist", import.meta.url)));
const port = Number(process.argv[2] ?? 4173);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

const stat = (path) => {
  try {
    return statSync(path);
  } catch {
    return null;
  }
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  let file = join(root, decodeURIComponent(url.pathname));
  if (file !== root && !file.startsWith(root + sep)) return void res.writeHead(403).end();
  if (stat(file)?.isDirectory()) {
    if (!url.pathname.endsWith("/")) return void res.writeHead(301, { Location: `${url.pathname}/${url.search}` }).end();
    file = join(file, "index.html");
  }
  if (!stat(file)?.isFile()) return void res.writeHead(404).end("Not found");
  res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1");
