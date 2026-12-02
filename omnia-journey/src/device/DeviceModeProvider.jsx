import React, { createContext, useEffect, useMemo, useState } from "react";
import DeviceDiagnostics from "./DeviceDiagnostics.jsx";
import { DEVICE_STATUSES } from "./deviceModes.js";
import { configureStation } from "./stationBinding.js";
import { getDeviceResetPolicy } from "./resetPolicies.js";
import { resetStationVisit, STATION_ACTIVITY_KEY } from "./stationVisit.js";
import {
  getBrowserDeviceBootstrap,
  resolveDeviceConfig,
} from "./deviceRegistry.js";

export const DeviceModeContext = createContext({
  status: DEVICE_STATUSES.LOADING,
  device: null,
  deviceId: null,
  deviceMode: null,
  environment: "production",
  deploymentRole: "",
  storeId: null,
  zoneId: null,
  podId: null,
  defaultRoute: "/welcome",
  allowedRoutePatterns: [],
  blockedRoutePatterns: [],
  checkoutAuthority: false,
  cartAuthority: "none",
  resetPolicy: {},
  configVersion: null,
  configSource: null,
  validationErrors: [],
  isAdminDev: false,
  isKnownDevice: false,
});

function createLoadingState() {
  return {
    status: DEVICE_STATUSES.LOADING,
    device: null,
    deviceId: null,
    deviceMode: null,
    environment: "production",
    deploymentRole: "",
    storeId: null,
    zoneId: null,
    podId: null,
    defaultRoute: "/welcome",
    allowedRoutePatterns: [],
    blockedRoutePatterns: [],
    checkoutAuthority: false,
    cartAuthority: "none",
    resetPolicy: {},
    configVersion: null,
    configSource: null,
    validationErrors: [],
    isAdminDev: false,
    isKnownDevice: false,
  };
}

export function DeviceModeProvider({ children }) {
  const [state, setState] = useState(createLoadingState);

  useEffect(() => {
    const bootstrap = configureStation(getBrowserDeviceBootstrap(import.meta.env || {}));
    const resolved = resolveDeviceConfig({
      ...bootstrap,
      cacheManifest: false,
      allowCacheFallback: false,
    });
    if (resolved.isKnownDevice) {
      const policy = getDeviceResetPolicy(resolved);
      try {
        const lastActivity = Number(window.sessionStorage.getItem(STATION_ACTIVITY_KEY));
        const limit = policy.timeoutMs || policy.abandonmentMs;
        if (lastActivity && limit && Date.now() - lastActivity >= limit) resetStationVisit();
      } catch { /* storage unavailable */ }
    }

    setState(resolved);
  }, []);

  const value = useMemo(() => state, [state]);

  return (
    <DeviceModeContext.Provider value={value}>
      {children}
      <DeviceDiagnostics />
    </DeviceModeContext.Provider>
  );
}

export default DeviceModeProvider;
