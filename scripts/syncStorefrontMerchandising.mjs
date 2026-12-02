import fs from "node:fs/promises";
import { merchandising, motionBasesFor, showroomPods, showroomProducts } from "../shared/merchandising.mjs";

const target = new URL("../assets/snooze-assessment.js", import.meta.url);
const mattresses = showroomProducts.filter((item) => item.catalogType === "mattress");
const foam = mattresses.find((item) => item.family === "foam");
const hybrid = mattresses.find((item) => item.family === "hybrid");
const dual = mattresses.filter((item) => item.family === "dual");
const [essentials, premium] = motionBasesFor("standard");
const [splitHead] = motionBasesFor("split_head");
const projection = {
  revision: merchandising.revision,
  handles: {
    mattresses: { dualComfort: dual[0].handle, hybrid14: hybrid.handle, allFoam12: foam.handle, dual14: dual[1].handle },
    bases: { adjustable: essentials.handle, premium: premium.handle, splitHead: splitHead.handle },
  },
  mattressTitles: Object.fromEntries(mattresses.map((item) => [item.handle, item.title])),
  pods: showroomPods.map((pod) => ({
    podId: Number(pod.podId), mattressHandle: pod.mattressHandle, baseHandle: pod.baseHandle,
    baseType: pod.baseTypeKey, motionType: pod.defaultMotionKey, hasAdjustableBase: pod.hasAdjustableBase,
    displayMattress: pod.mattressTitle,
    displayedIn: { size: pod.displayedIn.size, baseLabel: pod.displayedIn.baseLabel, motion: pod.displayedIn.motionLabel },
  })),
};
const source = await fs.readFile(target, "utf8");
const newline = source.includes("\r\n") ? "\r\n" : "\n";
const replacement = [
  "  // BEGIN generated merchandising projection",
  "  const MERCHANDISING = " + JSON.stringify(projection) + ";",
  "  // END generated merchandising projection",
].join(newline);
const start = "  // BEGIN generated merchandising projection";
const end = "  // END generated merchandising projection";
const range = new RegExp(start + "[\\s\\S]*?" + end);
if (!range.test(source)) throw new Error("Storefront merchandising projection markers are missing");
const output = source.replace(range, replacement);
if (process.argv.includes("--check")) {
  if (source !== output) throw new Error("Storefront merchandising projection is stale");
} else {
  await fs.writeFile(target, output);
}
