export const WHAT_TO_EXPECT_STEPS = [
  {
    title: "Build Your Sleep Profile",
    description: "Tell us how you sleep so Snoozer can understand your preferences.",
  },
  {
    title: "Experience Your Recommended SnoozePods",
    description: "Try your recommended mattresses and complete guided Rest Tests.",
  },
  {
    title: "Explore Sleep Essentials",
    description: "Discover pillows, bedding, protection, and accessories that complement your setup.",
  },
  {
    title: "Build Your Sleep Setup",
    description: "Review your favorites, personalize your configuration, and prepare for checkout.",
  },
];

export function getWhatToExpectNarration({ assessment, restTest, essentials, setup }) {
  const introduction = assessment
    ? "Here’s how your Snooze Session works. Your sleep profile is ready, so I’ll use what you’ve told me about how you sleep."
    : "Here’s how your Snooze Session works. First, we’ll build your sleep profile so I can understand how you sleep.";
  const pods = restTest
    ? "Next are your recommended SnoozePods. You’ve already completed a guided Rest Test. You can try another mattress if you’d like to compare."
    : "Next, I’ll show you which SnoozePods to try. You’ll get to feel the mattresses for yourself and follow a guided Rest Test.";
  const accessories = essentials
    ? "Then come Sleep Essentials. You’ve already explored those, and you can revisit pillows, bedding, and protection as you build your setup."
    : "Then we’ll explore Sleep Essentials, like pillows, bedding, and protection that work with your setup.";
  const destination = !assessment ? "Ready? Let’s start your sleep assessment."
    : setup ? "I’ll open your recommended SnoozePods so you can review your matches."
      : essentials ? "I’ll open your matched SnoozePods so you can pick up with your sleep setup."
        : restTest ? "I’ll open your matched SnoozePods so you can continue to Sleep Essentials when you’re ready."
          : "Ready? Let’s see which SnoozePods I recommend you try first.";
  const build = setup
    ? "Finally, there’s your sleep setup. You’ve already put it together, and you can revisit your choices. "
    : "Finally, we’ll bring your favorites together. You can personalize your setup and get ready for checkout. ";

  return [introduction, pods, accessories, build + destination].map((speech, index) => ({
    speech,
    captions: speech,
    state: "speaking",
    priority: "normal",
    ttlMs: Math.max(5000, Math.ceil(speech.split(/\s+/).length * 380)),
    actions: [],
    voiceStyle: "default",
    metadata: { presentationSource: "what-to-expect", orientationStep: index + 1 },
  }));
}
