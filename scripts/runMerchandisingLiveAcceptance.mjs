import fixtures from "../tests/fixtures/snoozer-academy-merchandising.v1.json" with { type: "json" };
import sessionFixtures from "../tests/fixtures/snoozer-academy-session.v1.json" with { type: "json" };
import core from "../services/askSnoozerModelCore.js";
import shopify from "../services/shopify.js";
import manifests from "../services/showroomManifest.js";
import { merchandising, productFor } from "../shared/merchandising.mjs";

const args = process.argv.slice(2);
const suite = args.includes("--session") ? sessionFixtures : fixtures;
const selected = args.find((argument) => !argument.startsWith("--"));
const cases = suite.cases.filter((item) => !selected || item.id === selected);
if (!cases.length) throw new Error("No matching merchandising Academy case");
if (!process.env.OPENAI_API_KEY && !process.env.OPENAI_SECRET_ID) {
  throw new Error("Configure the existing OpenAI integration before running live acceptance");
}
const manifest = manifests.loadShowroomManifest();
const catalog = await shopify.fetchProductsByHandles({ handles: manifest.products.map((p) => p.handle), lite: false });
const returned = new Map(catalog.items.map((product) => [product.id, product]));
const missing = merchandising.products.flatMap((product) => {
  const live = returned.get(product.productGid);
  const ids = new Set(live?.variants.map((variant) => variant.id));
  return product.variants.filter(({ variantGid }) => !ids.has(variantGid)).map(({ variantGid }) => variantGid);
});
console.log(JSON.stringify({ products: returned.size, variants: merchandising.products.flatMap((p) => p.variants).length - missing.length }));
if (returned.size !== 43 || missing.length) throw new Error("Shopify product or variant coverage is incomplete");

for (const item of cases) {
  const tested = manifests.resolveShowroomPodContext(item.previousPod || item.currentPod, manifest);
  const activeJourney = {
    currentSurface: "ask_snoozer",
    ...(item.currentPod ? { currentPod: { podId: item.currentPod } } : {}),
    ...item.journey,
  };
  if (activeJourney && item.ratings) {
    activeJourney.restTestState = {
      currentPod: tested.podId, productHandle: productFor(tested.mattressProductGid).handle,
      ratings: item.ratings, observations: item.observations || [], status: "completed", favorite: false,
    };
  }
  if (item.podTests) {
    activeJourney.podFeedback = Object.fromEntries(item.podTests.map(({ podId, ...feedback }) => {
      const pod = manifests.resolveShowroomPodContext(podId, manifest);
      return [podId, { productHandle: pod.displayMattressHandle, favorite: false, ...feedback }];
    }));
  }
  const result = await core.runSnoozerConversationCore({
    requestId: "academy-merchandising-" + item.id, message: item.message,
    context: { activeJourney }, shopify,
    env: { ...process.env, ASK_SNOOZER_CONVERSATION_CORE_MODE: "active" },
  });
  console.log(JSON.stringify({
    id: item.id, acceptance: item.expect, reply: result.reply, ok: result.ok,
    fallbackReason: result.telemetry?.fallbackReason, transportFailure: result.telemetry?.transportFailure,
    latencyMs: result.telemetry?.totalMs, modelMs: result.telemetry?.modelMs,
    retrievalMs: result.telemetry?.retrievalMs, toolCalls: result.telemetry?.toolCallCount,
    tools: result.telemetry?.tools?.map(({ name, ok }) => ({ name, ok })),
    model: result.telemetry?.model, actionTypes: (result.actions || []).map((action) => action.type),
  }));
  if (!result.ok || result.fallback?.used || result.actions?.some(({ type }) => type === "add_to_cart" || type === "checkout")) {
    process.exitCode = 1;
  }
}
