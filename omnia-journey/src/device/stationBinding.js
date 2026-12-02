import { DEVICE_REGISTRY_MANIFEST } from "./deviceRegistry.manifest.js";

const STATION_KEY = "snooze.station-id.v1";
const stationExists = (id) => Object.hasOwn(DEVICE_REGISTRY_MANIFEST, id);

export const SHOWROOM_STATIONS = Object.values(DEVICE_REGISTRY_MANIFEST).map(({ deviceId, podId }) => ({
  id: deviceId,
  label: podId ? "SnoozePod " + podId.slice(4) : {
    "welcome-01": "Welcome",
    "ask-snoozer-01": "Ask Snoozer",
    "sleep-essentials-01": "Sleep Essentials",
    "checkout-01": "Checkout Lounge",
  }[deviceId],
}));

export function enrollStation(id, storage = window.localStorage) {
  if (!stationExists(id) || storage.getItem(STATION_KEY)) return false;
  storage.setItem(STATION_KEY, id);
  return true;
}

export function configureStation(bootstrap, browser = window) {
  if (bootstrap.deploymentRole !== "review") return bootstrap;
  const url = new URL(browser.location.href);
  const requested = url.searchParams.get("station");
  let deviceId = "";
  try {
    deviceId = browser.localStorage.getItem(STATION_KEY) || "";
    if (!deviceId && requested && enrollStation(requested, browser.localStorage)) {
      deviceId = requested;
    }
  } catch {
    // A station with blocked storage needs an explicit installation URL on each launch.
    deviceId = requested || "";
  }
  if (requested !== null) {
    url.searchParams.delete("station");
    browser.history.replaceState(browser.history.state, "", url);
  }
  if (!deviceId) return bootstrap;
  return { ...bootstrap, deploymentRole: "showroom-device", deviceId };
}
