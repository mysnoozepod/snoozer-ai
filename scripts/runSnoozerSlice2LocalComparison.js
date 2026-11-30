#!/usr/bin/env node

// A paired Conversation Core benchmark with the same fixture latency on both versions.
// Usage: node scripts/runSnoozerSlice2LocalComparison.js <v20-worktree> [samples-per-category] [--provider]
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { performance } = require("node:perf_hooks");
const manifest = require("../data/showroom-manifest.v1.json");

const providerMode = process.argv.includes("--provider");
const [baselineDir, rawSamples = providerMode ? "3" : "30"] = process.argv.slice(2).filter((arg) => arg !== "--provider");
const samples = Number(rawSamples);
assert(baselineDir && Number.isInteger(samples) && samples >= (providerMode ? 2 : 5) && samples <= (providerMode ? 5 : 100), "Provide a v20 source worktree and a bounded sample count.");
const versions = {
  baseline: require(path.resolve(baselineDir, "services/askSnoozerModelCore.js")).runSnoozerConversationCore,
  candidate: require("../services/askSnoozerModelCore").runSnoozerConversationCore,
};
const providerDependencies = providerMode ? {
  baseline: {
    runtime: require(path.resolve(baselineDir, "services/openaiModelRuntime.js")).callOpenAIResponses,
    shopify: { fetchProductsByHandles: require(path.resolve(baselineDir, "services/shopify.js")).fetchProductsByHandles },
  },
  candidate: {
    runtime: require("../services/openaiModelRuntime").callOpenAIResponses,
    shopify: { fetchProductsByHandles: require("../services/shopify").fetchProductsByHandles },
  },
} : {};
const handles = { foam: "12-all-foam-mattress", hybrid: "14-hybrid" };
const canonicalRecommendation = { topPodId: "4", primaryMattressHandle: handles.foam };
const referencedFoam = { references: { presentedProductHandles: [handles.foam], lastDiscussedProductHandle: handles.foam } };
const journey = {
  currentSurface: "ask_snoozer",
  currentPod: { podId: "pod-4" },
  canonicalRecommendation,
  activeConfiguration: { productHandle: handles.foam, size: "King" },
  restTestState: { productHandle: handles.foam, currentPod: "pod-4", ratings: { comfort: 4, pressureRelief: 3 }, status: "completed", favorite: false },
};
const cases = [
  { category: "simple", message: "Hi Snoozer, what can you help me with?" },
  {
    category: "product_knowledge",
    message: "What will I notice on the 12-inch All Foam Mattress as a side sleeper with sore shoulders?",
    context: { canonicalRecommendation },
  },
  { category: "commerce", message: "What is the current King price for the 12-inch All Foam Mattress?", context: { canonicalRecommendation } },
  {
    category: "multi_turn_reasoning",
    message: "How does that compare with the 14-inch Hybrid, and which would you choose for me?",
    history: [
      { role: "user", content: "Tell me about the 12-inch All Foam Mattress for my shoulder and hip pressure." },
      { role: "assistant", content: "Use the all-foam mattress as your comparison starting point." },
    ],
    context: { canonicalRecommendation, snoozerConversationState: referencedFoam },
  },
  {
    category: "journey_state",
    message: "What size did I choose, and what did my assessment originally recommend?",
    context: { assessment: { answers: { size: "Queen" } }, activeJourney: journey, canonicalRecommendation, snoozerConversationState: referencedFoam },
  },
  {
    category: "session_process",
    message: "What happens next in my Snooze Session?",
    context: { activeJourney: journey, canonicalRecommendation, snoozerConversationState: referencedFoam },
  },
];
const delays = { model: 6, facts: 16, commerce: 24 };
const structured = {
  reply: "I can guide you through the next step.",
  speech: "I can guide you through the next step.",
  captions: "I can guide you through the next step.",
  state: "speaking", priority: "normal", ttlMs: 5000, responseMode: "answer",
  productHandles: [], chips: [], actionProposals: [], preferences: [], decisions: [],
  references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
  claims: [], monetaryClaims: [], fallback: { used: false, reason: null },
};
const catalog = manifest.products.filter(({ handle }) => Object.values(handles).includes(handle)).map(({ handle, title }) => ({
  handle, title, available: true, availableForSale: true,
  priceRange: { min: 1900, max: 1900, currencyCode: "USD" },
  variants: [{
    id: `gid://shopify/ProductVariant/fixture-${handle}`,
    title: "King", selectedOptions: [{ name: "Size", value: "King" }],
    available: true, availableForSale: true, price: { amount: "1900", currencyCode: "USD" },
  }],
}));
const shopify = {
  async fetchProductsByHandles({ handles: requested = [] }) {
    await wait(delays.commerce);
    return { items: catalog.filter(({ handle }) => requested.includes(handle)) };
  },
};
const toolOverrides = {
  manifest,
  async loadTrustedAdvisorFactPack({ productHandles = [] }) {
    await wait(delays.facts);
    return {
      productFacts: productHandles.map((handle) => ({
        handle, status: "verified_fact", sourceKey: `fixture/${handle}`, facts: ["Synthetic comfort fact for timing only."],
      })),
    };
  },
};
const env = {
  ASK_SNOOZER_CONVERSATION_CORE_MODE: "active",
  ASK_SNOOZER_CONVERSATION_CORE_MODEL: "gpt-6.1-sol",
  ASK_SNOOZER_CONVERSATION_CORE_REASONING_EFFORT: "low",
};

async function measure(version, sample, index) {
  let inputBytes = 0;
  const output = JSON.stringify(structured);
  const dependencies = providerDependencies[version];
  const started = performance.now();
  const result = await versions[version]({
    requestId: `slice2-${version}-${sample.category}-${index}`,
    message: sample.message, context: structuredClone(sample.context || {}), history: sample.history || [],
    shopify: dependencies?.shopify || shopify,
    toolOverrides: dependencies ? { manifest } : toolOverrides,
    env: dependencies ? { ...process.env, ...env } : env,
    runtime: async (request) => {
      const { input, instructions, tools, text } = request;
      inputBytes += Buffer.byteLength(JSON.stringify({ input, instructions, tools, text }));
      if (dependencies) return dependencies.runtime(request);
      await wait(delays.model);
      return { text: output, output: [], functionCalls: [], tokens: {} };
    },
  });
  const telemetry = result.telemetry;
  if (telemetry.transportFailure?.status === 429) {
    const error = new Error("Provider returned HTTP 429; paired run stopped.");
    error.kind = telemetry.transportFailure.kind;
    throw error;
  }
  return {
    elapsed: performance.now() - started,
    retrieval: telemetry.retrievalWallMs,
    modelCalls: telemetry.modelCallCount,
    toolCalls: telemetry.toolExecutionCount,
    toolProposals: telemetry.toolProposalCount,
    inputBytes,
    outputBytes: dependencies ? null : Buffer.byteLength(output),
    inputTokens: telemetry.usage?.prompt ?? null,
    outputTokens: telemetry.usage?.completion ?? null,
    fallback: !result.ok || result.status === "fallback",
    validationErrors: telemetry.validationErrors.length,
    failureReason: telemetry.fallbackReason || null,
    reply: dependencies ? result.reply : null,
    skip: telemetry.preparedContext?.skippedReason || null,
  };
}

function summarize(rows) {
  const round = (number) => Number(number.toFixed(1));
  const percentile = (key, fraction) => {
    const values = rows.map((sample) => sample[key]).sort((a, b) => a - b);
    return round(values[Math.ceil(values.length * fraction) - 1]);
  };
  const average = (key) => round(rows.reduce((sum, row) => sum + Number(row[key]), 0) / rows.length);
  const averageWhenAvailable = (key) => rows.every((row) => typeof row[key] === "number") ? average(key) : null;
  return {
    p50Ms: percentile("elapsed", 0.5), p95Ms: percentile("elapsed", 0.95),
    retrievalP50Ms: percentile("retrieval", 0.5), retrievalP95Ms: percentile("retrieval", 0.95),
    modelCalls: average("modelCalls"), toolCalls: average("toolCalls"), toolProposals: average("toolProposals"),
    inputBytes: average("inputBytes"), outputBytes: averageWhenAvailable("outputBytes"),
    inputTokens: providerMode ? averageWhenAvailable("inputTokens") : null,
    outputTokens: providerMode ? averageWhenAvailable("outputTokens") : null,
    fallbacks: rows.filter(({ fallback }) => fallback).length,
    validationFailures: rows.filter(({ validationErrors }) => validationErrors > 0).length,
    skipReason: rows[0].skip,
  };
}

(async () => {
  const results = [];
  for (const scenario of cases) {
    const rows = { baseline: [], candidate: [] };
    if (!providerMode) {
      for (const version of Object.keys(versions)) await measure(version, scenario, "warmup");
    }
    for (let i = 0; i < samples; i++) {
      const order = i % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"];
      for (const version of order) {
        const row = await measure(version, scenario, i + 1);
        rows[version].push(row);
        if (providerMode) {
          console.log(JSON.stringify({ benchmarkSample: scenario.category, version, index: i + 1, ...row }));
          await wait(2000);
        }
      }
    }
    results.push({ category: scenario.category, baseline: summarize(rows.baseline), candidate: summarize(rows.candidate) });
  }
  console.log(JSON.stringify({
    benchmarkSummary: true,
    layer: providerMode ? "local Conversation Core with live provider and read-only evidence I/O" : "local Conversation Core with stubbed provider and evidence I/O",
    timingDelaysMs: providerMode ? null : delays, samplesPerVersionPerCategory: samples, results,
  }, null, providerMode ? 0 : 2));
  if (results.some(({ baseline, candidate }) => [baseline, candidate].some(({ fallbacks, validationFailures }) => fallbacks || validationFailures))) process.exitCode = 1;
})().catch((error) => { console.error(error); process.exitCode = 1; });
