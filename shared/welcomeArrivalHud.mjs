const token = "{{firstName}}";

const scripts = {
  new: {
    scriptKey: "welcome.arrival.new",
    named: "Welcome to MySnoozePod, {{firstName}}! I’m Snoozer, and I’ll be guiding your sleep experience today.",
    generic: "Welcome to MySnoozePod! I’m Snoozer, and I’ll be guiding your sleep experience today.",
  },
  returning: {
    scriptKey: "welcome.arrival.returning",
    named: "Welcome back, {{firstName}}! Ready to continue your Snooze Session?",
    generic: "Welcome back to MySnoozePod! Ready to continue your Snooze Session?",
  },
};

export function getWelcomeArrivalScript(returning) {
  return returning ? scripts.returning : scripts.new;
}

export function buildWelcomeArrivalTemplate(returning) {
  const { named } = getWelcomeArrivalScript(returning);
  return { speech: named, captions: named, state: "speaking", priority: "high", ttlMs: 14000, actions: [], voiceStyle: "default" };
}

export function personalizeWelcomeArrival(script, template, firstName) {
  const fill = (text) => !firstName
    ? script.generic
    : (typeof text === "string" && text.includes(token) ? text : script.named).replaceAll(token, () => firstName);
  return {
    speech: fill(template?.speech),
    captions: fill(template?.captions),
    state: "speaking",
    priority: "high",
    ttlMs: 14000,
    actions: [],
    voiceStyle: template?.voiceStyle || "default",
    interruptible: true,
    allowContinuation: true,
    scriptKey: script.scriptKey,
    metadata: { presentationSource: "welcome-arrival", privateAudio: true },
  };
}
