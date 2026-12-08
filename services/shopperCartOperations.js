const { createHash } = require("node:crypto");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION || "us-east-1" }));
const tableName = process.env.SESSIONS_TABLE || "snoozer_sessions";

function hash(value) { return createHash("sha256").update(value).digest("hex"); }
function cartError(code, message, statusCode = 409) { return Object.assign(new Error(message), { code, statusCode }); }

async function runCartAddOperation({ profileId, key, lines, ownedCartId }, add, reload, storage = client) {
  if (!key) return add();
  if (!/^[a-z0-9_-]{8,80}$/i.test(key)) {
    throw cartError("SHOPPER_CART_REQUEST_INVALID", "This cart request is invalid. Try again from the showroom.", 400);
  }
  const sessionId = "shopper_cart_add_" + hash(profileId + "\n" + key);
  const mutationFingerprint = hash(JSON.stringify(lines));
  const Key = { sessionId };
  try {
    await storage.send(new PutCommand({
      TableName: tableName, Item: { ...Key, recordType: "shopper_cart_add", mutationFingerprint, ttl: Math.floor(Date.now() / 1000) + 86400 },
      ConditionExpression: "attribute_not_exists(sessionId)",
    }));
  } catch (error) {
    if (error?.name !== "ConditionalCheckFailedException") throw error;
    const { Item } = await storage.send(new GetCommand({ TableName: tableName, Key, ConsistentRead: true }));
    if (Item?.mutationFingerprint !== mutationFingerprint || (Item.cartId && Item.cartId !== ownedCartId)) {
      throw cartError("SHOPPER_CART_REQUEST_CONFLICT", "The cart or product options changed. Refresh your cart before continuing.");
    }
    if (!Item.cartId) {
      throw cartError("SHOPPER_CART_ADD_UNCONFIRMED", "We’re checking whether the items were added. Refresh your cart before trying again.");
    }
    return reload(Item.cartId);
  }
  const result = await add();
  if (!result?.cartId) throw cartError("SHOPPER_CART_ADD_UNCONFIRMED", "Check your cart before trying again.");
  await storage.send(new UpdateCommand({
    TableName: tableName, Key, UpdateExpression: "SET cartId = :cartId",
    ConditionExpression: "mutationFingerprint = :fingerprint",
    ExpressionAttributeValues: { ":cartId": result.cartId, ":fingerprint": mutationFingerprint },
  }));
  return result;
}

module.exports = { runCartAddOperation };
