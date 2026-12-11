const STATION_SCOPES = Object.freeze({
  "welcome-kiosk": new Set(["welcome", "what_to_expect", "assessment", "results", "explore", "snoozepod", "ask_snoozer"]),
  "pod-ipad": new Set(["pod", "ask_snoozer"]),
  "ask-snoozer-kiosk": new Set(["ask_snoozer"]),
  "sleep-essentials-kiosk": new Set(["sleep_essentials", "cart", "ask_snoozer"]),
  "checkout-kiosk": new Set(["checkout", "cart", "ask_snoozer", "sleep_essentials"]),
});

function stationAllowsJourney(visit, body = {}) {
  const surfaces = STATION_SCOPES[visit?.device?.deviceMode];
  if (!surfaces?.has(body.surface) || (body.event?.payload?.surface && body.event.payload.surface !== body.surface)) return false;
  const pod = visit.device.podId;
  const requestedPod = body.event?.payload?.podId;
  return !requestedPod || (body.surface === "pod" && pod === requestedPod);
}

async function handleShowroomCredentialRoute({ event, method, routePath, credentials, enabled, response, parseBody, getHeader }) {
  if (method !== "POST") return null;
  const secure = { "Cache-Control": "no-store" };
  const read = (header) => getHeader(event.headers, header);
  if (routePath === "/devices/showroom/connection-ticket") {
    const ticket = await credentials.createConnectionTicket(read("x-showroom-station"), read("x-showroom-enrollment"));
    return ticket ? response(event, 200, ticket, secure) :
      response(event, 401, { code: "SHOWROOM_STATION_REQUIRED" }, secure);
  }
  if (!enabled || !routePath.startsWith("/visit/")) return null;
  const body = parseBody(event);
  const stationId = read("x-showroom-station");
  const credential = read("x-showroom-visit");
  const actions = { "/visit/handoff": "handoff", "/visit/renew": "renew", "/visit/end": "end" };
  let result;
  if (routePath === "/visit/redeem") {
    result = await credentials.redeemHandoff({ handoff: body?.handoff, stationId, stationToken: read("x-showroom-enrollment") });
  } else if (Object.hasOwn(actions, routePath)) {
    result = await credentials.manageVisit({ action: actions[routePath], credential, stationId, destination: body?.stationId });
  } else return null;
  return result ? response(event, 200, result, secure) :
    response(event, 401, { code: "SHOWROOM_VISIT_REQUIRED", message: "Continue your Snooze Session from an enrolled station." }, secure);
}

function createDeviceAuthorizer(credentials) {
  return async (event = {}) => {
    const arn = event.methodArn;
    if (event.requestContext?.routeKey !== "$connect" || !/^arn:aws[a-z-]*:execute-api:[a-z0-9-]+:\d{12}:[a-z0-9]+\/[a-z0-9_-]+\/\$connect$/.test(arn || "")) {
      throw new Error("Unauthorized");
    }
    const profile = await credentials.consumeConnectionTicket(event.queryStringParameters?.deviceId, event.queryStringParameters?.ticket);
    if (!profile) throw new Error("Unauthorized");
    return {
      principalId: profile.deviceId,
      policyDocument: { Version: "2012-10-17", Statement: [{ Action: "execute-api:Invoke", Effect: "Allow", Resource: arn }] },
      context: profile,
    };
  };
}

module.exports = { stationAllowsJourney, handleShowroomCredentialRoute, createDeviceAuthorizer };
