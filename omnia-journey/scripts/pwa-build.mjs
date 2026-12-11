import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const sharedAssets = [
  "/manifest.webmanifest",
  "/icons/snooze-180.png", "/icons/snooze-192.png", "/icons/snooze-512.png", "/icons/snooze-maskable-512.png",
  "/mysnoozepod-logo.png", "/snoozer-avatar.png", "/no-image.svg", "/size-dimensions.png",
  "/standard-motion.png", "/half-split-motion.png", "/full-split-motion.png",
];

export function showroomPwa({ commit }) {
  let outDir;
  return {
    name: "showroom-pwa",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const built = (await readdir(join(outDir, "assets"))).sort()
        .filter((name) => /\.(?:js|css|png|svg|webp|woff2|wasm|riv|mp3)$/.test(name))
        .map((name) => "/assets/" + name);
      const assets = ["/index.html", ...sharedAssets, ...built];
      const template = await readFile(new URL("./service-worker.js", import.meta.url), "utf8");
      const hash = createHash("sha256").update(template);
      let bytes = 0;
      for (const asset of assets) {
        const data = await readFile(join(outDir, asset.slice(1)));
        hash.update(asset).update(data);
        bytes += data.length;
      }
      const release = { commit, cacheRevision: hash.digest("hex").slice(0, 16), assets, bytes };
      await Promise.all([
        writeFile(join(outDir, "sw.js"), template.replace("/* RELEASE */ null", JSON.stringify(release))),
        writeFile(join(outDir, "pwa-release.json"), JSON.stringify({ commit, cacheRevision: release.cacheRevision, assetCount: assets.length, bytes })),
      ]);
    },
  };
}
