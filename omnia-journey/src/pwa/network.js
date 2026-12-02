import { useSyncExternalStore } from "react";

const CHANGE = "snooze:connectivity";
let canReachApi = true;
let probe;
let retryTimer;

export function isOnline() {
  return navigator.onLine !== false && canReachApi;
}

export function checkApiConnection(healthUrl) {
  if (navigator.onLine === false) return Promise.resolve(false);
  if (probe) return probe;
  const controller = new AbortController();
  const deadline = window.setTimeout(() => controller.abort(), 2500);
  probe = fetch(healthUrl, { cache: "no-store", credentials: "omit", signal: controller.signal })
    .then((response) => response.ok)
    .catch(() => false)
    .then((reachable) => {
      if (canReachApi !== reachable) {
        canReachApi = reachable;
        window.dispatchEvent(new Event(CHANGE));
      }
      window.clearTimeout(retryTimer);
      if (!reachable) retryTimer = window.setTimeout(() => { void checkApiConnection(healthUrl); }, 15_000);
      return reachable;
    }).finally(() => {
      probe = null;
      window.clearTimeout(deadline);
    });
  return probe;
}

function subscribe(callback) {
  const events = ["online", "offline", "pageshow", CHANGE];
  for (const event of events) window.addEventListener(event, callback);
  return () => {
    for (const event of events) window.removeEventListener(event, callback);
  };
}

export function useConnection() {
  return useSyncExternalStore(subscribe, isOnline);
}
