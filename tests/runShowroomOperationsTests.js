const assert = require("node:assert/strict");
const { GetCommand, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { runCartAddOperation } = require("../services/shopperCartOperations");
const { makeActiveJourney, applyEvent } = require("../services/activeJourney");
const { buildShowroomEngagement } = require("../services/showroomEngagement");
const { createRedemption, previewRedemption } = require("../services/rewards/redemption");
const rules = require("../data/rewards-rules.staging.v1.json");
const classification = require("../data/rewards-product-classifications.staging.v1.json");
const { productFor } = require("../shared/merchandising.mjs");

async function retryingCartActions() {
  const rows = new Map();
  const storage = {
    async send(command) {
      const { Item, Key, ExpressionAttributeValues } = command.input;
      if (command instanceof PutCommand) {
        if (rows.has(Item.sessionId)) throw Object.assign(new Error(), { name: "ConditionalCheckFailedException" });
        rows.set(Item.sessionId, Item);
      }
      if (command instanceof GetCommand) return { Item: rows.get(Key.sessionId) };
      if (command instanceof UpdateCommand) rows.get(Key.sessionId).cartId = ExpressionAttributeValues[":cartId"];
      return {};
    },
  };
  const cartId = "gid://shopify/Cart/fixture";
  const operation = { profileId: "shopper-fixture", key: "confirmed-product-1", lines: [{ merchandiseId: "gid://shopify/ProductVariant/42", quantity: 1 }], ownedCartId: cartId };
  let performed = 0;
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const add = async () => { performed += 1; await pending; return { cartId }; };
  const found = runCartAddOperation(operation, add, () => ({ cartId, replayed: true }), storage);
  await assert.rejects(runCartAddOperation(operation, add, null, storage), { code: "SHOPPER_CART_ADD_UNCONFIRMED" });
  finish();
  assert.equal((await found).cartId, cartId);
  assert.equal((await runCartAddOperation(operation, add, () => ({ cartId, replayed: true }), storage)).replayed, true);
  assert.equal(performed, 1);
  await assert.rejects(runCartAddOperation({ ...operation, lines: [] }, add, null, storage), { code: "SHOPPER_CART_REQUEST_CONFLICT" });
  await assert.rejects(runCartAddOperation({ ...operation, key: "new-failed-operation" }, async () => { throw new Error("Shopify timeout"); }, null, storage), /timeout/);
  await assert.rejects(runCartAddOperation({ ...operation, key: "new-failed-operation" }, add, null, storage), { code: "SHOPPER_CART_ADD_UNCONFIRMED" });
}

function guidanceAndHandoff() {
  let visit = makeActiveJourney({ recordId: "phase-456-fixture", identity: { profileId: "synthetic" }, surface: "welcome" });
  visit.assessmentContext = { sleepPosition: "Side", painPoints: ["shoulder"] };
  assert.match(buildShowroomEngagement(visit, "welcome").prompts[0].question, /start/i);
  visit = applyEvent(visit, { type: "journey_surface_changed", payload: { surface: "pod", podId: "pod-1" } }).journey;
  visit = applyEvent(visit, { type: "rest_test_feedback", payload: { podId: "pod-1", productHandle: "12-inch-memory-foam-mattress",
    status: "completed", completedAt: new Date().toISOString(), ratings: { comfort: 5 }, observations: ["uncomfortable"] } }).journey;
  assert.match(buildShowroomEngagement(visit).prompts[0].question, /shoulder/i);
  assert.match(buildShowroomEngagement(visit).prompts[1].question, /discomfort/i);
  assert.equal(buildShowroomEngagement(visit, "cart").idleNudgeAllowed, true);
  const help = { type: "human_assistance_requested", payload: { question: "Can I compare support?" } };
  visit = applyEvent(visit, help).journey;
  const brief = visit.assistanceRequest;
  assert.equal(brief.question, "Can I compare support?");
  assert.equal(brief.recentTests[0].podId, "pod-1");
  assert.equal(brief.profileId, undefined);
  assert.equal(buildShowroomEngagement(visit).idleNudgeAllowed, false);
  assert.equal(applyEvent(visit, help).journey.assistanceRequest.id, brief.id);
  assert.equal(buildShowroomEngagement({ ...visit, visitStatus: "completed" }), null);
  assert.equal(makeActiveJourney({ recordId: "another-visit" , identity: { profileId: "other" } }).assistanceRequest, undefined);
}

async function verifiedRewards() {
  const offerId = "offer.sleep_system.ten_percent";
  const definition = productFor("12-inch-hybrid-mattress");
  const cartId = "gid://shopify/Cart/reward-fixture";
  const line = {
    id: "line-1", quantity: 1, merchandise: {
      id: definition.variants[0].variantGid, product: { id: definition.productGid, handle: definition.handle },
      price: { amount: "1500.00", currencyCode: "USD" },
    },
  };
  const before = { id: cartId, discountCodes: [], lines: { edges: [{ node: line }] } };
  const identity = { profileId: "reward-fixture", profile: { shopifyCartId: cartId } };
  const input = { rules, identity, offerId, cartId, idempotencyKey: "fixture-redemption" };
  let bound = null;
  let issued = 0;
  let lock = null;
  let record;
  let fullAmount = true;
  const repository = {
    getEntity: async (_, key) => key.startsWith("UNLOCK#") ? { status: "unlocked" } : record,
    async transactItems(items) {
      const put = items.find(({ Put }) => Put?.Item?.entityType === "REDEMPTION");
      const unlock = items.find(({ Update }) => Update?.Key?.SK?.startsWith("UNLOCK#"))?.Update;
      assert.ok(unlock);
      if (put) {
        if (lock) throw Object.assign(new Error(), { name: "TransactionCanceledException" });
        assert.match(unlock.ConditionExpression, /attribute_not_exists\(activeRedemptionId\)/);
        lock = put.Put.Item.redemptionId;
        record = put.Put.Item;
      } else {
        const entry = items.find(({ Update }) => Update?.Key?.SK?.startsWith("REDEMPTION#")).Update;
        record = { ...record, status: entry.ExpressionAttributeValues[":status"] || "failed", discountCode: entry.ExpressionAttributeValues[":code"] };
        lock = null;
      }
    },
  };
  const options = {
    redemptionEnabled: true, priceRuleMappings: { [offerId]: { verified: true, priceRuleId: "123" } },
    classificationOptions: { document: classification, force: true }, repository,
    shopify: {
      getCart: async () => bound || before,
      createDiscountCode: async () => ({ id: "discount-" + (++issued) }),
      applyDiscountCodes: async ({ discountCodes }) => {
        if (!discountCodes.length) { bound = null; return before; }
        bound = { ...before, discountCodes: discountCodes.map((code) => ({ code, applicable: true })),
          lines: { edges: [{ node: { ...line, discountAllocations: [
            { code: discountCodes[0], discountedAmount: { amount: fullAmount ? "150.00" : "10.00", currencyCode: "USD" } },
          ] } }] } };
        return bound;
      },
    },
  };
  const preview = await previewRedemption(input, options);
  assert.equal(preview.eligible, true);
  assert.equal(preview.discountMinor, 15000);
  await assert.rejects(previewRedemption({ ...input, cartId: "gid://shopify/Cart/other" }, options), { code: "REWARD_OWNED_CART_REQUIRED" });
  const confirmed = await createRedemption({ ...input, cartFingerprint: preview.cartFingerprint }, options);
  assert.equal(confirmed.status, "cart_bound");
  assert.equal((await createRedemption({ ...input, cartFingerprint: preview.cartFingerprint }, options)).status, "cart_bound");
  assert.equal(issued, 1);
  assert.equal(lock, null);
  bound = null;
  record = null;
  fullAmount = false;
  await assert.rejects(createRedemption({ ...input, cartFingerprint: preview.cartFingerprint }, options), { code: "REWARD_SHOPIFY_ISSUANCE_FAILED" });
  assert.equal(bound, null, "Mismatched Shopify savings remove the attempted code");
  assert.equal(record.status, "failed");
  assert.equal(lock, null);
}

Promise.resolve().then(retryingCartActions).then(guidanceAndHandoff).then(verifiedRewards).then(() => {
  console.log("Showroom phases 4–6 passed: safe cart retries, contextual engagement, staff brief, reward ownership and exact Shopify savings.");
}).catch((error) => { console.error(error); process.exitCode = 1; });
