
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { makeFixture } from "./fixture.mjs";

const port = 4317;
const origin = "http://127.0.0.1:" + port;
const root = fileURLToPath(new URL("../../", import.meta.url));
const shell = await readFile(new URL("./shell.html", import.meta.url), "utf8");
const controls = await readFile(new URL("./controls.js", import.meta.url), "utf8");
const fixtures = new Map();

const server = await createServer({
  root, envFile: false,
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  plugins: [{
    name: "local-showroom-walkthrough",
    configResolved(config) {
      config.env.VITE_DEPLOYMENT_ROLE = "review";
    },
    transformIndexHtml: {
      order: "pre",
      handler: (html) => ({
        html: html.replace(/<link\b[^>]*\bhref="https:\/\/fonts\.googleapis\.com\/[^"]+"[^>]*>/gi, ""),
        tags: [{
        tag: "script",
        injectTo: "head-prepend",
        children: [
          'const visit = sessionStorage.getItem("walkthrough.visit");',
          'const station = sessionStorage.getItem("walkthrough.station");',
          'window.__SNOOZER_API_BASE__ = location.origin + "/fixture/" + (visit || "missing") + "/dev";',
          'if (station) localStorage.setItem("snooze.station-id.v1", station);',
          'if (sessionStorage.getItem("snooze.hudMuted") === null) sessionStorage.setItem("snooze.hudMuted", "1");',
        ].join("\n"),
        }],
      }),
    },
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        const { pathname } = new URL(req.url || "/", origin);
        res.setHeader("Content-Security-Policy", [
          "default-src 'self'", "connect-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:", "media-src 'self' data: blob:", "frame-src 'self'", "frame-ancestors 'self'",
          "form-action 'self'", "object-src 'none'", "base-uri 'self'",
        ].join("; "));
        const send = (status, type, body) => {
          res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
          res.end(body);
        };
        if (pathname === "/walkthrough" || pathname === "/walkthrough/") return send(200, "text/html; charset=utf-8", shell);
        if (pathname === "/walkthrough-controls.js") return send(200, "text/javascript; charset=utf-8", controls);
        if (pathname === "/walkthrough-payment") {
          return send(200, "text/html; charset=utf-8", '<!doctype html><html lang="en"><meta charset="utf-8"><title>Simulated checkout</title><body style="font:18px system-ui;background:#fcf9f4;color:#15264b;max-width:42rem;margin:15vh auto;padding:2rem"><h1>Ready for Shopify checkout</h1><p>The reviewed cart reached the payment handoff. This walkthrough uses a local payment screen and sample prices.</p><a href="/cart">Return to cart</a></body></html>');
        }
        if (!pathname.startsWith("/fixture/")) return next();
        const match = pathname.match(/^\/fixture\/([0-9a-f-]{36})\/dev(\/.*)$/);
        if (!match) return send(404, "application/json", JSON.stringify({ message: "Open the showroom walkthrough to start a test visit." }));
        const [, visitId, endpoint] = match;
        if (endpoint === "/hud/tts" && (req.method !== "POST" || req.headers.origin !== origin)) {
          return send(403, "application/json", '{"message":"Narration is only available from the local walkthrough."}');
        }
        try {
          let input = "";
          for await (const chunk of req) {
            input += chunk;
            if (input.length > 100_000) return send(413, "application/json", '{"message":"Sample request too large."}');
          }
          if (!fixtures.has(visitId)) {
            if (fixtures.size >= 24) fixtures.delete(fixtures.keys().next().value);
            fixtures.set(visitId, makeFixture(visitId, origin));
          }
          const request = input ? JSON.parse(input) : {};
          const { status, data } = await fixtures.get(visitId)(endpoint, request, req.method);
          send(status, "application/json", JSON.stringify(data));
        } catch (error) {
          console.warn("Walkthrough fixture failed", endpoint, error.message);
          send(400, "application/json", '{"message":"The sample action could not complete."}');
        }
      });
    },
  }],
});

await server.listen();
console.log("Showroom walkthrough · " + origin + "/walkthrough");
