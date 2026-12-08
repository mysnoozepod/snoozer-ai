#!/usr/bin/env node
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");

const table = process.env.SESSIONS_TABLE || "snoozer_sessions";
const database = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION || "us-east-1" }));
const reference = process.argv[2];
if (reference && !/^help_[a-f0-9]{16}$/.test(reference)) throw new Error("Pass a valid assistance reference to acknowledge it.");

async function run() {
  let cursor;
  const pending = [];
  do {
    const page = await database.send(new ScanCommand({
      TableName: table, ExclusiveStartKey: cursor, Limit: 200,
      FilterExpression: "recordType = :kind AND #ctx.activeJourney.assistanceRequest.#state = :pending AND #ctx.activeJourney.visitStatus = :active AND #ctx.activeJourney.expiresAt > :now",
      ExpressionAttributeNames: { "#ctx": "context", "#state": "status" },
      ExpressionAttributeValues: { ":kind": "active_journey", ":pending": "pending", ":active": "active", ":now": new Date().toISOString() },
      ProjectionExpression: "sessionId, journeyRevision, #ctx.activeJourney.journeyId, #ctx.activeJourney.assistanceRequest",
    }));
    pending.push(...(page.Items || []));
    cursor = page.LastEvaluatedKey;
  } while (cursor && (!reference || !pending.some((item) => item.context.activeJourney.assistanceRequest.id === reference)));

  if (!reference) {
    const briefs = pending.map((item) => item.context.activeJourney.assistanceRequest);
    console.log(JSON.stringify(briefs.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt)), null, 2));
    return;
  }
  const match = pending.find((item) => item.context.activeJourney.assistanceRequest.id === reference);
  if (!match) throw new Error("That assistance request is no longer open.");
  const { journeyId, assistanceRequest } = match.context.activeJourney;
  const now = new Date().toISOString();
  const nextRevision = Number(match.journeyRevision) + 1;
  await database.send(new UpdateCommand({
    TableName: table, Key: { sessionId: match.sessionId },
    UpdateExpression: "SET #ctx.activeJourney.assistanceRequest = :brief, #ctx.activeJourney.revision = :next, #ctx.activeJourney.fieldRevisions.assistanceRequest = :next, journeyRevision = :next",
    ConditionExpression: "journeyRevision = :revision AND #ctx.activeJourney.journeyId = :visit AND #ctx.activeJourney.assistanceRequest.#state = :pending AND #ctx.activeJourney.expiresAt > :now",
    ExpressionAttributeNames: { "#ctx": "context", "#state": "status" },
    ExpressionAttributeValues: { ":brief": { ...assistanceRequest, status: "acknowledged", acknowledgedAt: now },
      ":next": nextRevision, ":revision": match.journeyRevision, ":visit": journeyId, ":pending": "pending", ":now": now },
  }));
  console.log(JSON.stringify({ reference, status: "acknowledged" }));
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
