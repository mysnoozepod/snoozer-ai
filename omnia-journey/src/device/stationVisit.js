import { resetSessionState } from "@/state/sessionStore";
import { clearShopperScopedStorage } from "@/state/identitySession.mjs";
import { useStore } from "@/lib/useStore";
import { clearShowroomVisit } from "./showroomVisitCredentials";

export const STATION_RESET_EVENT = "snooze:station-reset";
export const STATION_ACTIVITY_KEY = "snooze.station-last-active.v1";

export function resetStationVisit({ notify = true } = {}) {
  clearShowroomVisit();
  try { clearShopperScopedStorage(window.sessionStorage); } catch { /* storage unavailable */ }
  try { window.localStorage.removeItem("snooze.sessionId"); } catch { /* storage unavailable */ }
  resetSessionState();
  const store = useStore.getState();
  store.clearCartMeta();
  store.resetShopperScopedState();
  if (notify) window.dispatchEvent(new Event(STATION_RESET_EVENT));
}
