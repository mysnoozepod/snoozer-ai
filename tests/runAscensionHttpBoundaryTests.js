const assert = require("node:assert/strict");

const stagingOrigin = "https://staging.d1yszajjlde5t5.amplifyapp.com";
process.env.CORS_ALLOW_ORIGIN = stagingOrigin + ",*";
process.env.AWS_LAMBDA_FUNCTION_NAME = "local-boundary-unit-test";
delete process.env.ADMIN_API_KEY;

const { lambdaHandler } = require("../index");

function request(method, path, headers = {}) {
  return lambdaHandler({
    version: "2.0",
    rawPath: path,
    headers,
    requestContext: { stage: "test", http: { method, path } },
  });
}

async function main() {
  for (const method of ["GET", "PATCH"]) {
    const response = await request(method, "/session/context/local-test-session");
    assert.equal(response.statusCode, 410);
    assert.equal(JSON.parse(response.body).error.code, "E_SESSION_CONTEXT_RETIRED");
    assert.doesNotMatch(response.body, /local-test-session/);
  }

  assert.equal((await request("POST", "/admin/reindex")).statusCode, 401);
  process.env.ADMIN_API_KEY = "locally-configured-unit-test-credential";
  assert.equal((await request("POST", "/admin/reindex")).statusCode, 401);
  assert.equal((await request("POST", "/admin/reindex", { "X-Api-Key": "different-test-credential" })).statusCode, 401);

  for (const origin of [stagingOrigin, "https://mysnoozepod.com"]) {
    const response = await request("OPTIONS", "/health", { origin });
    assert.equal(response.statusCode, 204);
    assert.equal(response.headers["Access-Control-Allow-Origin"], origin);
    const allowed = response.headers["Access-Control-Allow-Headers"].split(",");
    for (const header of ["x-snooze-code", "x-access-code", "idempotency-key"]) assert(allowed.includes(header));
  }
  for (const origin of ["https://unapproved.example", "https://unapproved.amplifyapp.com", "null", "http://localhost:5173"]) {
    const response = await request("OPTIONS", "/health", { origin });
    assert.equal(response.statusCode, 204);
    assert.equal(response.headers["Access-Control-Allow-Origin"], undefined);
  }
  assert.equal((await request("GET", "/health")).statusCode, 200);
  console.log("Legacy session retirement, fail-closed administration, and exact origin policy passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
