
const frame = document.querySelector("iframe");
const preview = document.getElementById("preview");
const screen = document.getElementById("screen");
const pod = document.getElementById("pod");
const viewport = document.getElementById("viewport");
const instruction = document.getElementById("instruction");
const feedback = document.getElementById("feedback");
const cart = document.getElementById("cart");
const audioButton = document.getElementById("narration");
const restartConfirm = document.getElementById("restart-confirm");
const navigation = [...document.querySelectorAll("[data-step]")];
const liveAsk = document.documentElement.hasAttribute("data-live-ask");
const defaultSection = liveAsk ? "ask" : "welcome";
const locations = {
  welcome: { station: "welcome-01", path: "/welcome", tip: "Review Welcome, What to Expect, Assessment, and Results. Select Pod iPad to move to the next station." },
  pod: { tip: "Choose any SnoozePod. Use Skip to sample feedback to review the save and handoff without running the timer." },
  ask: { station: "ask-snoozer-01", path: "/ask-snoozer", tip: liveAsk
    ? "Live Ask Snoozer · Ultrafast · Ask any question to see time to answer. Alex is a sample shopper."
    : "Your checked-in visit carries forward here. Replies use sample data." },
  checkout: { station: "checkout-01", path: "/cart", tip: "Load a sample cart to try the purchase checklist. Use SNOOZE10 for a sample discount." },
};
const visitKey = "walkthrough.visit";
const sectionKey = "walkthrough.section";
const selectedPodKey = "walkthrough.pod";
let active = "";
let navigationId = 0;
let sampleConnection = null;

function visitState() {
  try { return JSON.parse(sessionStorage.getItem("snooze.sessionState.v1") || "{}"); }
  catch { return {}; }
}

function welcomePath(state) {
  if (!state.profileId) return "/welcome";
  const remembered = sessionStorage.getItem("walkthrough.welcomePath");
  if (remembered) return remembered;
  const surface = state.activeJourney?.currentSurface;
  if (surface === "assessment") return "/assessment";
  return state.activeJourney?.canonicalRecommendation ? "/results" : "/what-to-expect";
}

function connectSampleVisit() {
  const visit = sessionStorage.getItem(visitKey);
  if (sampleConnection?.visit === visit) return sampleConnection.promise;
  const promise = Promise.all([
    import("/src/lib/api.js"),
    fetch("/fixture/" + visit + "/dev/identity/check-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snoozeCode: "246810", sourceSurface: "pod" }),
    }),
  ]).then(async ([{ activateWelcomeArrival }, response]) => {
    if (!response.ok) throw new Error("Sample visit unavailable");
    const { activeJourney, firstName, ...identity } = await response.json();
    if (sessionStorage.getItem(visitKey) !== visit) return;
    activateWelcomeArrival({ identity, activeJourney, firstName });
  }).finally(() => {
    if (sampleConnection?.visit === visit) sampleConnection = null;
  });
  sampleConnection = { visit, promise };
  return promise;
}

async function enter(step) {
  if (!Object.hasOwn(locations, step)) return;
  const id = ++navigationId;
  if (active === "welcome" && /^\/(?:what-to-expect|assessment|results)$/.test(frame.contentWindow?.location.pathname || "")) {
    sessionStorage.setItem("walkthrough.welcomePath", frame.contentWindow.location.pathname);
  }
  const state = visitState();
  if (step === "pod" && !sessionStorage.getItem(selectedPodKey)) {
    const lead = String(state.activeJourney?.canonicalRecommendation?.topPodId || "").replace(/^pod-/, "");
    if (/^[1-6]$/.test(lead)) pod.value = lead;
  }
  const station = step === "pod" ? "pod-" + pod.value + "-ipad-01" : locations[step].station;
  const route = step === "pod" ? "/pod/pod-" + pod.value
    : step === "welcome" ? welcomePath(state)
    : locations[step].path;
  active = step;
  sessionStorage.setItem(sectionKey, step);
  sessionStorage.setItem("walkthrough.station", station);
  localStorage.setItem("snooze.station-id.v1", station);
  localStorage.setItem("snooze.welcome-station-credential.v1", JSON.stringify({ stationId: "welcome-01", token: "A".repeat(43) }));
  for (const button of navigation) {
    if (button.dataset.step === step) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  }
  pod.hidden = feedback.hidden = step !== "pod";
  cart.hidden = step !== "checkout";
  instruction.textContent = locations[step].tip;
  frame.title = navigation.find((button) => button.dataset.step === step).textContent;
  if ((step === "pod" || (step === "ask" && liveAsk)) && !state.profileId) {
    feedback.disabled = true;
    instruction.textContent = "Connecting Alex’s sample visit…";
    try {
      await connectSampleVisit();
      if (id !== navigationId) return;
      instruction.textContent = locations[step].tip;
    } catch {
      if (id !== navigationId) return;
      instruction.textContent = "The sample visit couldn’t connect. Select the station again to retry.";
    }
  }
  if (id !== navigationId) return;
  feedback.disabled = false;
  frame.src = route;
}

function sizeFrame() {
  const [width, height] = viewport.value.split(" × ").map(Number);
  const scale = Math.min((preview.clientWidth - 18) / width, (preview.clientHeight - 18) / height, 1);
  screen.style.width = width * scale + "px";
  screen.style.height = height * scale + "px";
  Object.assign(frame.style, { width: width + "px", height: height + "px", transform: "scale(" + scale + ")" });
}

function startNew() {
  for (const storage of [sessionStorage, localStorage]) {
    for (const key of Object.keys(storage)) {
      if (key.startsWith("snooze.") || key.startsWith("walkthrough.")) storage.removeItem(key);
    }
  }
  sessionStorage.setItem(visitKey, crypto.randomUUID());
  sessionStorage.setItem("snooze.hudMuted", audioButton.getAttribute("aria-pressed") === "true" ? "0" : "1");
  pod.value = "1";
  active = "";
  enter(defaultSection);
}

if (liveAsk) {
  window.addEventListener("message", ({ source, origin, data }) => {
    if (source !== frame.contentWindow || origin !== location.origin || active !== "ask" || !Number.isFinite(data?.askReviewMs)) return;
    instruction.textContent = locations.ask.tip + " Last answer displayed in " + (data.askReviewMs / 1000).toFixed(1) + " seconds.";
  });
}

for (const button of navigation) button.addEventListener("click", () => enter(button.dataset.step));
pod.addEventListener("change", () => {
  sessionStorage.setItem(selectedPodKey, pod.value);
  enter("pod");
});
function showAudioSetting(enabled) {
  audioButton.setAttribute("aria-pressed", String(enabled));
  audioButton.textContent = enabled ? "Narration on" : "Narration off";
}

showAudioSetting(sessionStorage.getItem("snooze.hudMuted") === "0");
audioButton.addEventListener("click", () => {
  const enabled = audioButton.getAttribute("aria-pressed") !== "true";
  showAudioSetting(enabled);
  sessionStorage.setItem("snooze.hudMuted", enabled ? "0" : "1");
  enter(active);
});
viewport.addEventListener("change", sizeFrame);
new ResizeObserver(sizeFrame).observe(preview);
document.getElementById("restart").addEventListener("click", () => restartConfirm.showModal());
restartConfirm.addEventListener("close", () => { if (restartConfirm.returnValue === "restart") startNew(); });

feedback.addEventListener("click", () => {
  if (!visitState().profileId) {
    instruction.textContent = "Start the sample visit at Welcome before saving feedback.";
    return;
  }
  const motion = pod.value !== "6";
  sessionStorage.setItem("snooze.pod.pod-" + pod.value + ".guidedRestTest.v1", JSON.stringify({
    version: 2, phase: "completed", stageIndex: 6, durationId: "quick", stageRemainingSeconds: 0,
    overallActiveElapsedSeconds: 420, startedAt: new Date(Date.now() - 420_000).toISOString(),
    completedAt: new Date().toISOString(),
    completedStageIds: ["back_flat", "side_flat", "back_recalibration", ...(motion ? ["zero_gravity", "snore", "side_sleep"] : []), "final_flat"],
  }));
  sessionStorage.setItem("snooze.pod.pod-" + pod.value + ".openStage", "rest");
  enter("pod");
});

cart.addEventListener("click", async () => {
  const state = visitState();
  if (!state.profileId) {
    instruction.textContent = "Start the sample visit at Welcome before loading a cart.";
    return;
  }
  if (!window.confirm("Load a sample Split Head Queen mattress? This replaces the current sample cart.")) return;
  cart.disabled = true;
  try {
    const result = await fetch("/fixture/" + sessionStorage.getItem(visitKey) + "/dev/review/sample-cart", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ shopperId: state.shopperId }),
    });
    if (!result.ok) throw new Error("Sample cart unavailable");
    enter("checkout");
  } catch {
    instruction.textContent = "The sample cart couldn’t load. Try again.";
  } finally {
    cart.disabled = false;
  }
});

if (!sessionStorage.getItem(visitKey)) startNew();
else {
  pod.value = sessionStorage.getItem(selectedPodKey) || "1";
  enter(sessionStorage.getItem(sectionKey) || defaultSection);
}
sizeFrame();
