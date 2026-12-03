# Showroom Welcome and verified arrival

The Welcome kiosk presents one Start action and access to Human Assistance. It clears the previous visitor’s local state on entry. Start checks for a verified arrival at the assigned station and activates the shopper’s existing Active Journey or creates a journey under that shopper’s canonical profile. No checkout access is granted by the arrival operation. Existing downstream station and checkout rules still apply.

## Access-control handoff

A trusted adapter will verify physical admission, map the admitted visitor to an existing canonical Snooze Profile, and deliver a direct IAM-authenticated Lambda invocation. The profile must match the authoritative Customer Profile record. The adapter should send a stable event ID and the original admission time for each verified entry. Hardware and the IAM role for the future adapter belong to the home-lab milestone.

```json
{
  "showroomArrival": {
    "action": "confirm",
    "stationId": "welcome-01",
    "eventId": "door-event-42",
    "profileId": "shopper#123456",
    "occurredAt": "2026-12-02T19:00:00Z",
    "givenName": "Marcus"
  }
}
```

The optional given name comes from the trusted adapter. The backend can also use the verified profile’s preferred name. It sends the first name when available and uses existing Active Journey or assessment history to select the returning greeting. The browser sends no shopper identifier.

An operator uses the direct `provision` action to issue a random credential for `welcome-01`. Provisioning rotates any existing credential. The managed kiosk stores the returned `stationId` and `token` as a JSON object in the app origin’s local storage under `snooze.welcome-station-credential.v1`. Station assignment is managed separately through the Phase 2D install flow. Handle that credential through the managed kiosk setup and keep it out of URLs, build variables, source control, and logs. The backend retains a hash of the credential. Use `clear` to discard pending arrivals and receipts while retaining the station credential. Use `revoke` to invalidate it.

The kiosk calls `POST /welcome/arrival/start` with `stationId`, `token`, and a per-attempt UUID `requestId`. Successful responses return a canonical identity, a server-generated station visit session, Active Journey, first name, and returning status. Arrival responses use `Cache-Control: no-store`. DynamoDB compare-and-swap consumes one arrival for one Start attempt. A retry with the same station credential and request UUID reuses that session while its receipt is valid. A consumed attempt cannot consume the next arrival.

An arrival is valid for five minutes from verified admission. Admission times may be at most 15 seconds ahead of the server clock. Repeated events with the same ID are acknowledged without another arrival. Competing arrivals block the handoff until expiry or an operator clears the station and confirms a fresh event. Expired, unavailable, or ambiguous identity shows the same assistance message. A temporary write failure offers a retry. The kiosk does not create an anonymous journey on this path.

## Greeting and continuation

- First visit. “Welcome to MySnoozePod, Marcus! I’m Snoozer, and I’ll be guiding your sleep experience today.”
- Returning visit. “Welcome back, Marcus! Ready to continue your Snooze Session?”

The existing HUD retrieval and fallback cache store only the generic script template. The app adds the name after retrieval and sends the result through the persistent Polly voice queue. Personalized audio stays out of the audio cache. What to Expect preserves the caption and opens before the audio finishes. Its Continue button can cancel the greeting and advance to the assessment or the shopper’s saved recommendations.

## Staging and rollback

Use a dedicated test browser, a synthetic canonical profile, and the IAM invocation path. Revoke the test station credential after acceptance and discard the browser context. The public app has no confirmation or provisioning action. Use the staging acceptance runner from the repo root with `node scripts/runWelcomeArrivalLive.mjs <commit> <lambda-version> <screenshot-directory>`. Review the release using a cache-cleared browser and an installed PWA. Keep Amplify job 508 and immutable Lambda version 27 available as the rollback pair.

