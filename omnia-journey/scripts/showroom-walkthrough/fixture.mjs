
import { randomUUID } from "node:crypto";
import { synthesizeWalkthroughSpeech } from "./local-voice.mjs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { merchandising } from "../../../shared/merchandising.mjs";
import { askSnoozerRestTestStarter, confirmedPodTests } from "../../../shared/sessionGuidance.mjs";

const require = createRequire(import.meta.url);
const { createActiveJourneyService } = require("../../../services/activeJourney");
const { handleActiveJourneyRoutes } = require("../../../routes/activeJourneyRoutes");
const { resolveRecommendation } = require("../../../services/recommendationResolver");
const { loadShowroomManifest } = require("../../../services/showroomManifest");
const { getShowroomCommerceCatalog } = require("../../../services/showroomCommerceCatalog");
const { runSnoozerConversationCore } = require("../../../services/askSnoozerModelCore");
const { applyConversationState } = require("../../../services/askSnoozerConversationState");
const { callOpenAIResponses } = require("../../../services/openaiModelRuntime");
const questions = JSON.parse(await readFile(new URL("../../../s3 files/snoozerassetsprod/sleep_assessment.json", import.meta.url), "utf8"));
const manifest = loadShowroomManifest();

export const sampleCode = "246810";
export const welcomeToken = "A".repeat(43);
const money = (amount) => ({ amount: String(amount), currencyCode: "USD" });
const samplePrices = { mattress: 1199, base: 749, pillow: 119, bedding: 129 };
const liveCatalogUrl = "https://u6zcsiqgj0.execute-api.us-east-1.amazonaws.com/prod/shopify/showroom/catalog";
let liveCatalog;

async function loadLiveProducts() {
  if (!liveCatalog || Date.now() - liveCatalog.requestedAt > 300_000) {
    liveCatalog = {
      requestedAt: Date.now(),
      products: fetch(liveCatalogUrl, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(10000),
      }).then(async (response) => {
        const result = response.ok ? await response.json() : null;
        if (!Array.isArray(result?.catalog?.products)) throw new Error("Live catalog unavailable");
        return result.catalog.products;
      }).catch((error) => {
        liveCatalog = null;
        throw error;
      }),
    };
  }
  return liveCatalog.products;
}

const products = merchandising.products.map((product) => ({
  id: product.productGid,
  handle: product.handle,
  title: product.title,
  productType: product.shopifyProductType,
  variants: product.variants.map((variant) => ({
    id: variant.variantGid,
    title: variant.selectedOptions.map((option) => option.value).join(" / ") || variant.size || "Standard",
    selectedOptions: variant.selectedOptions,
    price: String(samplePrices[product.category] || 99),
    priceV2: money(samplePrices[product.category] || 99),
    availableForSale: true,
  })),
}));

function variantById(id) {
  for (const product of products) {
    const variant = product.variants.find((item) => item.id === id);
    if (variant) return { product, variant };
  }
  return null;
}

function sampleAssessment() {
  return {
    size: "Queen", baseType: "Adjustable Base", motionMode: "Half Split Motion", sleepPartner: "Yes",
    sleepPosition: "Side", motionSensitivity: "Medium", temperature: "Neutral", firmness: "Medium",
    snore: "No", painPoints: ["Hips"],
  };
}

export function makeFixture(visitId, origin, { liveAsk = false } = {}) {
  const row = new Map();
  const identity = { profileId: "review-" + visitId, shopperId: sampleCode, snoozeCode: sampleCode, sessionId: visitId, threadId: visitId };
  const journeyService = createActiveJourneyService({
    load: async (id) => row.get(id) || null,
    save: async ({ recordId, journey, expectedStoredRevision }) => {
      if ((row.get(recordId)?.activeJourney?.revision ?? null) !== expectedStoredRevision) {
        throw Object.assign(new Error("Fixture revision mismatch."), { name: "ConditionalCheckFailedException" });
      }
      row.set(recordId, { activeJourney: structuredClone(journey) });
    },
  });
  const cartId = "gid://shopify/Cart/walkthrough-" + visitId;
  let lines = [];
  let answers = null;
  let snapshot = null;
  let conversationState;
  const history = [];
  const discounts = new Map();
  const rewardOffer = { id: "review-mattress-reward", label: "sample $25 reward", unlocked: true, status: "unlocked", cartRedemptionAvailable: true };
  const sampleRewardCode = "REVIEW-REWARD";
  const resolve = (surface) => journeyService.resolve({ identity, surface, canonicalRecommendation: snapshot });

  function cart() {
    if (!lines.length) return null;
    const subtotal = lines.reduce((sum, item) => sum + Number(item.cost.totalAmount.amount), 0);
    const discounted = [...discounts.values()].reduce((sum, amount) => sum + amount, 0);
    return {
      id: cartId, checkoutUrl: origin + "/walkthrough-payment", lines: { nodes: lines },
      totalQuantity: lines.reduce((sum, line) => sum + line.quantity, 0),
      cost: { subtotalAmount: money(subtotal), totalAmount: money(Math.max(0, subtotal - discounted)) },
      discountCodes: [...discounts.keys()].map((code) => ({ code, applicable: true })),
    };
  }

  function addLines(input) {
    for (const item of input) {
      const merchandise = variantById(item.merchandiseId);
      if (!merchandise) continue;
      const { product, variant } = merchandise;
      const quantity = Math.max(1, Number(item.quantity) || 1);
      lines.push({
        id: "gid://shopify/CartLine/" + randomUUID(), quantity, attributes: item.attributes || [],
        merchandise: {
          ...variant, price: variant.priceV2,
          product: { id: product.id, title: product.title, handle: product.handle, productType: product.productType },
        },
        cost: { amountPerQuantity: variant.priceV2, totalAmount: money(quantity * Number(variant.price)) },
      });
    }
  }

  const success = (data) => ({ status: 200, data });
  const failed = (status, message) => ({ status, data: { ok: false, message } });
  const ownsVisit = (body) => body.snoozeCode === sampleCode || body.shopperId === sampleCode || body.accessCode === sampleCode;

  return async function dispatch(path, body, method) {
    if (path === "/health") return success({ ok: true });
    if (path === "/session/start") return success({ session_id: visitId });
    if (path === "/welcome/arrival/start" && body.stationId === "welcome-01" && body.token === welcomeToken) {
      return success({ ok: true, identity, activeJourney: (await resolve("welcome")).journey, firstName: "Alex", returning: false });
    }
    if (path === "/identity/check-in" && ownsVisit(body)) {
      return success({ ok: true, ...identity, activeJourney: (await resolve("unknown")).journey, firstName: "Alex" });
    }
    if (path === "/journey/resolve" || path === "/journey/event") {
      if (!ownsVisit(body)) return failed(401, "Start the sample visit first.");
      return handleActiveJourneyRoutes({
        event: { body }, method, routePath: path, traceId: "local-walkthrough",
        deps: {
          response: (_event, status, data) => ({ status, data }),
          safeJsonBody: (event) => event.body,
          cleanIdentityValue: (value) => String(value || "").trim(),
          deriveEffectiveThreadId: () => visitId,
          safeResolveSnoozeIdentity: async () => identity,
          safeGetCustomerProfile: async () => ({ profile: { canonicalRecommendation: snapshot } }),
          resolveCanonicalRecommendationContext: async () => snapshot,
          activeJourneyService: journeyService, loadShowroomManifest, log: () => {},
        },
      });
    }
    if (path === "/assessment-questions") return success(questions);
    if (path === "/assessment" && method === "POST" && ownsVisit(body)) {
      answers = body.answers;
      const recs = await resolveRecommendation({ answers });
      snapshot = {
        ...recs.recommendation, snapshotId: "review-" + randomUUID(),
        manifestVersion: recs.manifestVersion, normalizedAssessment: recs.normalizedAssessment,
        pods: recs.pods, products: Object.fromEntries(recs.products.map((product) => [product.handle, product])),
      };
      const current = await resolve("assessment");
      const { journey } = await journeyService.transition({
        ...current, expectedRevision: current.journey.revision, manifest, trusted: true,
        event: { type: "assessment_completed", payload: { canonicalRecommendation: snapshot, assessmentContext: answers } },
      });
      return success({ ok: true, shopperId: sampleCode, activeJourney: journey });
    }
    if (path.startsWith("/assessment/")) return success(answers ? { answers } : {});
    if (path === "/recommendations/resolve") return success(await resolveRecommendation({
      ...body, answers: body.answers || answers || sampleAssessment(),
    }));
    if (path === "/shopify/listProducts") {
      const query = String(body.q || "").toLowerCase().replace(/^handle:/, "").replaceAll('"', "");
      return success({ items: products.filter((product) => !query || product.handle.includes(query) || product.title.toLowerCase().includes(query)) });
    }
    if (path === "/shopify/getProduct") {
      const product = products.find((item) => [item.id, item.handle].includes(body.idOrHandle));
      return product ? success({ product }) : failed(404, "The sample catalog has no matching item.");
    }
    if (path === "/shopify/showroom/catalog") {
      const catalog = await getShowroomCommerceCatalog({}, {
        showroomManifest: manifest,
        shopify: { fetchProductsByHandles: async ({ handles }) => ({ items: products.filter((item) => handles.includes(item.handle)) }) },
      });
      return success({ catalog });
    }
    if (path === "/review/sample-cart") {
      if (!ownsVisit(body)) return failed(401, "Start the sample visit first.");
      lines = [];
      discounts.clear();
      const hybrid = products.find((item) => item.handle === "12-inch-hybrid-mattress");
      const splitHead = hybrid?.variants.find((variant) => variant.selectedOptions?.some((option) => option.name === "Size" && option.value === "Split Head Queen"));
      addLines([{ merchandiseId: splitHead?.id, quantity: 1 }]);
      return success({ cart: cart() });
    }
    if (path === "/rewards/offers") return success({ offers: discounts.has(sampleRewardCode) ? [] : [rewardOffer] });
    if (path === "/rewards/redemptions/preview") return success({ preview: {
      eligible: body.offerId === rewardOffer.id && body.cartId === cartId && lines.length > 0,
      cartFingerprint: "review-cart",
    } });
    if (path === "/rewards/redemptions" && body.offerId === rewardOffer.id && body.cartId === cartId && lines.length) {
      discounts.set(sampleRewardCode, 25);
      return success({ redemption: { status: "cart_bound", discountCode: sampleRewardCode } });
    }
    if (path.startsWith("/shopify/cart/") || path === "/shopify/createCart") {
      switch (path.split("/").at(-1)) {
        case "changeLineVariant": {
          const line = lines.find((item) => item.id === body.lineId);
          const target = variantById(body.merchandiseId);
          if (body.expectedCartId !== cartId || line?.merchandise?.id !== body.expectedMerchandiseId ||
              !target || target.product.handle !== line?.merchandise?.product?.handle) {
            return failed(409, "The sample cart or selected option changed.");
          }
          line.merchandise = { ...line.merchandise, ...target.variant, price: target.variant.priceV2 };
          line.cost = { amountPerQuantity: target.variant.priceV2, totalAmount: money(line.quantity * Number(target.variant.price)) };
          return success({ cart: cart() });
        }
        case "applyDiscount": {
          const code = String(body.code || "").toUpperCase();
          if (code === "SNOOZE10" && lines.length) discounts.set(code, 10);
          return success({ cart: cart(), discountApplied: discounts.has(code) });
        }
        case "createCart":
        case "replace":
          lines = [];
          discounts.clear();
          addLines(body.lines || []);
          break;
        case "addLines":
          addLines(body.lines || []);
          break;
        case "removeLines":
          lines = lines.filter((line) => !(body.lineIds || []).includes(line.id));
          break;
        case "clear":
          lines = [];
          discounts.clear();
          break;
        case "updateLines":
          for (const update of body.lines || []) {
            const line = lines.find((item) => item.id === update.id);
            if (!line) continue;
            line.quantity = Math.max(0, Number(update.quantity) || 0);
            line.cost.totalAmount = money(line.quantity * Number(line.cost.amountPerQuantity.amount));
          }
          lines = lines.filter((line) => line.quantity > 0);
          break;
      }
      return success({ cart: cart() });
    }
    if (path === "/ask-snoozer" && ownsVisit(body)) {
      const { journey } = await resolve("ask_snoozer");
      if (liveAsk && typeof body.message === "string" && body.message.trim()) {
        const message = body.message.trim().slice(0, 1800);
        const context = { activeJourney: journey, snoozerConversationState: conversationState };
        const requestId = "walkthrough-" + randomUUID();
        const answer = await runSnoozerConversationCore({
          requestId,
          message, history, context,
          shopify: {
            fetchProductsByHandles: async ({ handles }) => ({
              items: (await loadLiveProducts()).filter(({ handle }) => handles.includes(handle)),
            }),
          },
          runtime: (request) => callOpenAIResponses({ ...request, serviceTier: "ultrafast" }),
        });
        const { coreVersion, modelRounds, tools, totalMs, retrievalWallMs, fallbackReason } = answer.telemetry;
        console.info(JSON.stringify({
          event: "walkthrough.ask.completed", requestId, coreVersion, modelRounds, totalMs, retrievalWallMs,
          fallbackReason: fallbackReason ? fallbackReason.split(":")[0] : null,
          tools: tools.map(({ name, evidenceStatus, latencyMs, prepared, afterModelCall }) =>
            ({ name, evidenceStatus, latencyMs, prepared, afterModelCall })),
        }));
        if (answer.ok) {
          ({ snoozerConversationState: conversationState } = applyConversationState({ context, response: answer, quote: answer.quote, message }));
          history.push({ role: "user", content: message }, { role: "assistant", content: answer.reply });
          if (history.length > 6) history.splice(0, history.length - 6);
        }
        return success({
          ok: answer.ok, status: answer.status, reply: { role: "assistant", content: answer.reply },
          conversationId: "review-" + visitId, activeJourney: journey,
          chips: answer.chips, products: answer.products, actions: answer.actions,
          voice: { speak: answer.ok, speech: answer.speech },
          metadata: { metrics: { totalMs: answer.telemetry.totalMs } },
        });
      }
      const tests = confirmedPodTests(journey);
      const facts = tests.slice(0, 2).map((test) => {
        const ratings = Object.entries({ comfort: "comfort", pressureRelief: "pressure relief" })
          .filter(([key]) => test.ratings[key])
          .map(([key, label]) => test.ratings[key] + "/5 " + label);
        return "SnoozePod " + test.podId.slice(4) + (ratings.length ? " · " + ratings.join(" and ") : "");
      });
      const prompt = askSnoozerRestTestStarter(journey);
      const content = facts.length
        ? (prompt?.text || "Your test feedback is saved.") + "\n\n" + facts.join("\n") +
          "\n\nFor this sample visit, an exact mattress-and-base pairing still needs to be verified in Checkout Lounge."
        : "I can help you compare what you felt. Try a Rest Test and save your feedback to see it carry over here.";
      return success({
        ok: true, status: "answered", conversationId: "review-" + visitId,
        reply: { role: "assistant", content }, activeJourney: journey,
        voice: { speak: false },
      });
    }
    if (path === "/hud/tts") {
      const audio = await synthesizeWalkthroughSpeech(body.text);
      return audio ? success(audio)
        : failed(502, "Snoozer's showroom voice is temporarily unavailable. Captions are available.");
    }
    if (path === "/hud/script" || path === "/voice/welcome") return failed(404, "Captions are available for the local walkthrough.");
    if (/^\/(?:rewards|iot|track|crm)(?:\/|$)/.test(path) || path === "/ask-snoozer/quality-event") {
      return success({ ok: true, summary: { availableSleepPoints: 0 }, items: [] });
    }
    return failed(404, "This endpoint is outside the local walkthrough.");
  };
}
