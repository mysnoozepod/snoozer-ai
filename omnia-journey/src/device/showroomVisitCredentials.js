export const SECURE_SHOWROOM_VISITS = import.meta.env.VITE_SHOWROOM_VISIT_CREDENTIALS === "required";
export const SECURE_SHOWROOM_SOCKET = import.meta.env.VITE_SHOWROOM_DEVICE_CREDENTIALS === "required";
const VISIT_STORAGE = "snooze.showroom-visit.v1";
const STATION_STORAGE = "snooze.showroom-enrollment.v1";
const CREDENTIAL = /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/;

export function readShowroomEnrollment(stationId) {
  try {
    const value = JSON.parse(localStorage.getItem(STATION_STORAGE) || "null");
    return value?.stationId === stationId && /^[A-Za-z0-9_-]{43}$/.test(value?.token) ? {
      "x-showroom-station": stationId,
      "x-showroom-enrollment": value.token,
    } : {};
  } catch {
    return {};
  }
}

export function rememberShowroomVisit(stationId, visit) {
  if (!CREDENTIAL.test(visit?.credential || "")) return;
  sessionStorage.setItem(VISIT_STORAGE, JSON.stringify({
    stationId, credential: visit.credential, expiresAt: visit.expiresAt,
  }));
}

export function readShowroomVisit() {
  try {
    const visit = JSON.parse(sessionStorage.getItem(VISIT_STORAGE) || "null");
    return CREDENTIAL.test(visit?.credential || "") ? visit : null;
  } catch {
    return null;
  }
}

export function showroomVisitHeaders() {
  const visit = readShowroomVisit();
  return visit ? { "x-showroom-station": visit.stationId, "x-showroom-visit": visit.credential } : {};
}

export function clearShowroomVisit() {
  try { sessionStorage.removeItem(VISIT_STORAGE); } catch { /* storage unavailable */ }
}
