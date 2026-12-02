const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const dir = path.resolve(__dirname, "../../dist");
const types = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".mp3": "audio/mpeg",
};
let release = "original";
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (request.method === "POST" && url.pathname === "/__test/release") {
    release = url.searchParams.get("mode") || "original";
    return response.writeHead(204).end();
  }
  const selected = path.resolve(dir, "." + url.pathname);
  if (!selected.startsWith(dir + path.sep) && selected !== dir) return response.writeHead(404).end();
  const file = fs.existsSync(selected) && fs.statSync(selected).isFile()
    ? selected
    : path.extname(selected) ? null : path.join(dir, "index.html");
  if (!file) return response.writeHead(404).end();
  response.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
  response.setHeader("Cache-Control", "no-store");
  let data = fs.readFileSync(file);
  if (url.pathname === "/sw.js" && release !== "original") {
    data = data.toString("utf8").replace(/"cacheRevision":"[^"]+"/, `"cacheRevision":"test-${release}"`);
    if (release === "broken") data = data.replace('"assets":[', '"assets":["/missing.js",');
  }
  return response.end(data);
});
server.listen(4174, "127.0.0.1");
