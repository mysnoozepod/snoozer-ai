export function readWorkerRelease(worker, timeout = 2000) {
  return new Promise((resolve) => {
    if (!worker) return resolve(null);
    const channel = new MessageChannel();
    const finish = (release) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(release);
    };
    const timer = setTimeout(() => finish(null), timeout);
    channel.port1.onmessage = ({ data }) => finish(data);
    worker.postMessage({ type: "SNOOZE_RELEASE" }, [channel.port2]);
  });
}

export function registerShowroomWorker({ onWaiting, onController }) {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return () => {};
  const workers = navigator.serviceWorker;
  let registration;
  let active = true;
  const changes = new AbortController();
  const signal = changes.signal;
  const inspect = () => {
    if (active) onWaiting(registration?.waiting || null);
  };
  const check = () => {
    if (navigator.onLine && document.visibilityState === "visible") void registration?.update().catch(() => {});
  };
  const controllerChanged = async () => {
    const release = await readWorkerRelease(workers.controller);
    if (active && release) onController(release);
    inspect();
  };
  workers.addEventListener("controllerchange", controllerChanged, { signal });
  window.addEventListener("online", check, { signal });
  window.addEventListener("pageshow", check, { signal });
  document.addEventListener("visibilitychange", check, { signal });
  // Avoid downloading the offline package before the launch UI has rendered.
  let started = false;
  const register = () => {
    if (started || !active) return;
    started = true;
    void workers.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((current) => {
      if (!active) return;
      registration = current;
      const watch = () => registration.installing?.addEventListener("statechange", inspect, { signal });
      registration.addEventListener("updatefound", watch, { signal });
      watch();
      inspect();
      void controllerChanged();
    }).catch(() => {});
  };
  const timer = window.setTimeout(register, 1000);
  if (document.readyState === "complete") window.requestAnimationFrame(register);
  else window.addEventListener("load", register, { once: true, signal });
  const interval = window.setInterval(check, 5 * 60_000);
  return () => {
    active = false;
    changes.abort();
    window.clearTimeout(timer);
    window.clearInterval(interval);
  };
}
