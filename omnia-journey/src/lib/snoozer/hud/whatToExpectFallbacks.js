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
    title: "Ask Snoozer",
    description: "Ask about how the beds felt, compare options, or talk with Brandy.",
  },
  {
    title: "Visit Checkout Lounge",
    description: "Review your saved products, choose your options, and get ready to pay.",
  },
];

export function getWhatToExpectNarration({ assessment, restTest, setup }) {
  const introduction = assessment
    ? "Here’s how your Snooze Session works. Your sleep profile is ready, so I’ll use what you’ve told me about how you sleep."
    : "Here’s how your Snooze Session works. First, we’ll build your sleep profile so I can understand how you sleep.";
  const pods = restTest
    ? "Next are your recommended SnoozePods. You’ve already completed a guided Rest Test. You can try another mattress if you’d like to compare."
    : "Next, I’ll show you which SnoozePods to try. You’ll get to feel the mattresses for yourself and follow a guided Rest Test.";
  const questions = "Ask me questions throughout your visit, or stop by Ask Snoozer to compare what you tried. Brandy can also help.";
  const destination = !assessment ? "Ready? Let’s start your sleep assessment."
    : setup ? "I’ll open your recommended SnoozePods so you can review your matches."
      : restTest ? "I’ll open your matched SnoozePods so you can compare your options when you’re ready."
        : "Ready? Let’s see which SnoozePods I recommend you try first.";
  const build = setup
    ? "At Checkout Lounge, you can revisit your choices, apply any rewards, and get ready to pay. "
    : "At Checkout Lounge, you can review your saved products, choose your options, and get ready to pay. ";

  return [introduction, pods, questions, build + destination].map((speech, index) => ({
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
