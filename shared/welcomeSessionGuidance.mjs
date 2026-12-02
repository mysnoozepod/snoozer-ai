export function welcomeSessionGuidance({ journey }) {
  if (journey?.currentSurface === "welcome" && journey.canonicalRecommendation) {
    return {
      id: "returning",
      text: "You can pick up with your saved assessment and Rest Tests.",
      prompt: "Where did I leave off in my Snooze Session?",
    };
  }
  return {
    id: "welcome",
    text: "Start with your sleep preferences, then compare how the beds feel.",
    prompt: "I’m new here. How should I start my Snooze Session?",
  };
}
