// src/main.jsx
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";

import Layout from "./Layout.jsx";
import Welcome from "./pages/Welcome.jsx";

const WhatToExpect = React.lazy(() => import("./pages/WhatToExpect.jsx"));
const Faqs = React.lazy(() => import("./pages/Faqs.jsx"));
const Financing = React.lazy(() => import("./pages/Financing.jsx"));
const Assessment = React.lazy(() => import("./pages/Assessment.jsx"));
const Results = React.lazy(() => import("./pages/Results.jsx"));
const AskSnoozer = React.lazy(() => import("./pages/AskSnoozer.jsx"));
const SleepEssentials = React.lazy(() => import("./pages/SleepEssentials.jsx"));
const Shop = React.lazy(() => import("./pages/Shop.jsx"));
const Pod = React.lazy(() => import("./pages/Pod.jsx"));
const SnoozePod = React.lazy(() => import("./pages/SnoozePod.jsx"));
const Explore = React.lazy(() => import("./pages/Explore.jsx"));
const ProductDetail = React.lazy(() => import("./pages/ProductDetail.jsx"));
const Cart = React.lazy(() => import("./pages/Cart.jsx"));
const Checkout = React.lazy(() => import("./pages/Checkout.jsx"));
const PodLayoutLab = React.lazy(() => import("./pages/dev/PodLayoutLab.jsx"));

import { api } from "./lib/api.js";
import { DeviceModeProvider } from "./device/DeviceModeProvider.jsx";
import { DeviceResetProvider } from "./device/DeviceResetProvider.jsx";
import DeviceRouteGuard from "./device/DeviceRouteGuard.jsx";
import { ZoneStateProvider } from "./iot/ZoneStateContext.jsx";
import { ActiveJourneyProvider } from "./journey/ActiveJourneyContext.jsx";

import ErrorBoundary from "./ErrorBoundary.jsx";
import "./styles/index.css";

function SessionBoot({ children }) {
  const bootedRef = React.useRef(false);

  React.useEffect(() => {
    // React StrictMode (dev) can double-invoke effects.
    // Avoid spamming backend session creation.
    if (bootedRef.current) return;
    bootedRef.current = true;

    // Best-effort session bootstrap so the backend can correlate requests.
    api.ensureSession?.().catch(() => {});
  }, []);

  return children;
}

function NotFound() {
  return (
    <div style={{ padding: 24, textAlign: "center" }}>
      <h2 style={{ marginBottom: 8 }}>Page not found</h2>
      <p style={{ marginBottom: 16, opacity: 0.8 }}>
        The page may have moved, or the link may be incomplete.
      </p>
      <a href="/welcome">Back to Welcome</a>
    </div>
  );
}

function RouteLoading() {
  return (
    <div role="status" aria-live="polite" className="flex min-h-[45vh] items-center justify-center px-6 text-center text-sm font-semibold text-slate-600">
      Preparing your Snooze Session…
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
        <SessionBoot>
          <DeviceModeProvider>
            <BrowserRouter>
              <ActiveJourneyProvider>
              <ZoneStateProvider>
                <DeviceResetProvider>
                <React.Suspense fallback={<RouteLoading />}>
                <Routes>
                <Route
                  path="/"
                  element={
                    <DeviceRouteGuard>
                      <Layout />
                    </DeviceRouteGuard>
                  }
                >
                {/* Entry */}
                <Route index element={<Navigate to="/welcome" replace />} />
                <Route path="start" element={<Navigate to="/welcome" replace />} />

                {/* Core pages */}
                <Route path="welcome" element={<Welcome />} />
                <Route path="what-to-expect" element={<WhatToExpect />} />
                <Route path="faqs" element={<Faqs />} />
                <Route path="financing" element={<Financing />} />

                {/* Assessment flow */}
                <Route path="assessment" element={<Assessment />} />
                <Route path="results" element={<Results />} />
                <Route path="sleep-essentials" element={<SleepEssentials />} />
                <Route path="shop" element={<Shop />} />

                {/* POD EXPERIENCE (canonical showroom mode) */}
                <Route path="pod/:podId" element={<Pod />} />

                {/* SnoozePod plan (build + rewards + commit to cart) */}
                <Route path="snoozepod" element={<SnoozePod />} />

                {/* Legacy Explore route */}
                <Route path="explore" element={<Navigate to="/pod/pod-1" replace />} />
                <Route path="explore-dev" element={<Explore />} />

                {/* Aliases -> Pod experience (so links/buttons never break) */}
                <Route
                  path="shop-with-snoozer"
                  element={<Navigate to="/pod/pod-1" replace />}
                />
                <Route
                  path="ask-snoozer/explore"
                  element={<Navigate to="/pod/pod-1" replace />}
                />
                <Route
                  path="asksnoozer/explore"
                  element={<Navigate to="/pod/pod-1" replace />}
                />

                <Route path="ask-snoozer" element={<AskSnoozer />} />

                {/* Developer-only Pod measurement lab */}
                <Route path="dev/pod-lab" element={<PodLayoutLab />} />

                {/* Cart + Checkout */}
                <Route
                  path="cart"
                  element={
                    <DeviceRouteGuard requireCart>
                      <Cart />
                    </DeviceRouteGuard>
                  }
                />
                <Route
                  path="checkout/guest"
                  element={
                    <DeviceRouteGuard requireCheckout>
                      <Checkout />
                    </DeviceRouteGuard>
                  }
                />
                <Route
                  path="checkout/:id"
                  element={
                    <DeviceRouteGuard requireCheckout>
                      <Checkout />
                    </DeviceRouteGuard>
                  }
                />

                {/* Product detail â€” accepts either handle or numeric ID */}
                <Route path="products/:slug" element={<ProductDetail />} />

                {/* Catch-all */}
                <Route path="*" element={<NotFound />} />
                </Route>
                </Routes>
                </React.Suspense>
                </DeviceResetProvider>
              </ZoneStateProvider>
              </ActiveJourneyProvider>
            </BrowserRouter>
          </DeviceModeProvider>
        </SessionBoot>
    </ErrorBoundary>
  </React.StrictMode>
);
