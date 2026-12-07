import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { openJourneyAsk } from "@/components/JourneyHelpDock";

const sizeNames = new Set(["Twin", "Full", "Queen", "King"]);
const baseNames = new Set(["Mattress Only", "Platform Base", "Adjustable Base"]);
const motionNames = {
  "Standard Motion": "Standard motion",
  "Half Split Motion": "Split head",
  "Full Split Motion": "Full split",
};

export function getPodCheckoutPreference(assessment = {}) {
  const answers = assessment.answers || assessment;
  const size = sizeNames.has(answers.size) ? answers.size : "";
  const baseType = baseNames.has(answers.baseType) ? answers.baseType : "";
  const motion = baseType === "Adjustable Base" ? motionNames[answers.motionMode] || "" : "";
  return { size, baseType, motion };
}

export function RestTestNext({
  firstName, mattressTitle, assessment, nextPod, controller, onAskStation, onTryAnotherMattress, onSavePreference, speak,
}) {
  const [step, setStep] = useState("questions");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const heading = useRef(null);
  const narrated = useRef("");
  const preference = getPodCheckoutPreference(assessment);
  const split = preference.motion === "Split head" ? "Split Head" : preference.motion === "Full split" ? "Split" : "";
  const size = [split, preference.size].filter(Boolean).join(" ");
  const namedSetup = [size, mattressTitle].filter(Boolean).join(" ");
  const requestedBase = preference.baseType === "Mattress Only" ? ""
    : [size, preference.baseType?.toLowerCase()].filter(Boolean).join(" ");
  const wantsBase = preference.baseType && preference.baseType !== "Mattress Only";
  const { comfort, pressureRelief } = controller.state.ratings;
  const needsComparison = [comfort, pressureRelief].some((rating) => rating > 0 && rating <= 2);
  const comparePrompt = nextPod && needsComparison
    ? `Try SnoozePod ${nextPod} in the same sleep position and notice where you feel pressure.`
    : "A second trial can help you decide which feel you prefer.";
  const lines = {
    questions: "Anything you’d like to talk through?",
    compare: "Would you like to try another bed?",
    best: firstName
      ? `${firstName}, would you say this mattress felt best so far?`
      : "Would you say this mattress felt best so far?",
    confirm: wantsBase ? "Is this the setup you want to review?" : "Would you like to review this mattress at checkout?",
    lounge: "Your preference is saved.",
    done: "Take your time.",
  };
  const speech = {
    questions: `I saved your preferences. ${lines.questions}`,
    compare: `${lines.compare} ${needsComparison ? comparePrompt : ""}`.trim(),
    best: lines.best,
    confirm: `${lines.confirm} ${namedSetup}${wantsBase ? " and a " + requestedBase : ""}.`,
    lounge: confirmed && wantsBase
      ? `Great. I saved your preference for the ${namedSetup} and a ${requestedBase}. We’ll check the exact match at Checkout Lounge.`
      : "I saved your mattress preference. Visit Checkout Lounge when you’re ready to review it.",
    done: "I’ll keep your preferences with this visit if you want to come back to them.",
  }[step];

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (narrated.current === step) return;
    narrated.current = step;
    void speak?.(speech, { calm: true, force: true, privateAudio: Boolean(step === "best" && firstName), key: `rest-test-next::${controller.state.startedAt}::${step}` });
  }, [controller.state.startedAt, firstName, speech, speak, step]);

  async function save(useAssessment) {
    if (saving) return;
    setSaving(true);
    setError(false);
    try {
      await onSavePreference(useAssessment ? preference : {});
      setConfirmed(useAssessment);
      setStep("lounge");
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="pod-rest-next" data-testid="rest-test-next" data-rest-next-step={step}>
      <p className="pod-rest-next__status" role="status"><Check size={16} aria-hidden="true" /> Preferences saved.</p>
      <h2 ref={heading} tabIndex={-1}>{lines[step]}</h2>
      {step === "questions" && <p>Snoozer can answer here using what you just saved.</p>}
      {step === "compare" && <p>{comparePrompt}</p>}
      {step === "best" && <p>Think about the feel you would want to come back to.</p>}
      {step === "confirm" && (
        <>
          <p><strong>{namedSetup}</strong>{wantsBase && <><br />{requestedBase}</>}</p>
          <p>Checkout Lounge will verify your exact options.</p>
        </>
      )}
      {step === "lounge" && (
        <p>Head to Checkout Lounge when you’re ready. {confirmed
          ? "You can review the exact mattress and base options there."
          : "You can decide on the size and base there."}</p>
      )}
      {step === "done" && <p>You can compare another bed or continue at Ask Snoozer whenever you’re ready.</p>}
      {error && <p role="alert">Couldn’t save this setup yet. Your Rest Test preferences are still saved. Try again when you’re ready.</p>}
      <div className="pod-rest-next__actions">
        {step === "questions" && <>
          <button type="button" onClick={() => openJourneyAsk()}>Ask Snoozer <ArrowRight size={17} aria-hidden="true" /></button>
          <button type="button" onClick={() => setStep("compare")}>I’m good</button>
        </>}
        {step === "compare" && <>
          <button type="button" onClick={onTryAnotherMattress}>Compare another bed <ArrowRight size={17} aria-hidden="true" /></button>
          <button type="button" onClick={() => setStep("best")}>Stay with this one</button>
        </>}
        {step === "best" && <>
          <button type="button" onClick={() => setStep("confirm")}>Yes, this one <ArrowRight size={17} aria-hidden="true" /></button>
          <button type="button" onClick={() => setStep("done")}>I’m still deciding</button>
        </>}
        {step === "confirm" && <>
          <button type="button" disabled={saving} onClick={() => void save(true)}>{saving ? "Saving…" : "Yes, save this setup"} <ArrowRight size={17} aria-hidden="true" /></button>
          <button type="button" disabled={saving} onClick={() => void save(false)}>Choose options at checkout</button>
        </>}
        {step === "lounge" && <button type="button" onClick={() => setStep("done")}>Done</button>}
        {step === "done" && <button type="button" onClick={() => setStep("questions")}>See next steps</button>}
      </div>
      {step === "questions" && <button type="button" className="pod-rest-next__later" aria-haspopup="dialog" onClick={onAskStation}>Continue at Ask Snoozer</button>}
      {["compare", "confirm"].includes(step) && <button type="button" className="pod-rest-next__later" onClick={() => setStep("done")} disabled={saving}>Decide later</button>}
    </section>
  );
}
