import { ChevronDown, ChevronUp, Pointer } from "lucide-react";

const ILLUSTRATIONS = {
  zero_gravity: { label: "Zero Gravity", target: "zero", description: "The head and knees rise together." },
  snore: { label: "Head raised", target: "head-up", firstTarget: "foot-down", description: "Lower the foot first, then raise the head." },
  side_sleep: { label: "Custom side-sleep adjustment", target: "head-up", description: "Try a small adjustment using the head and foot buttons." },
  final_flat: { label: "Back to flat", target: "flat", description: "Both ends return to a level position." },
};

export function RestMotionVisual({ stageId, paused }) {
  const illustration = ILLUSTRATIONS[stageId];
  if (!illustration) return null;

  const { label, target, firstTarget, description } = illustration;
  const keys = [
    { id: "zero", label: "Zero G" },
    { id: "flat", label: "Flat" },
    { id: "head-up", label: "Head up", Icon: ChevronUp },
    { id: "foot-up", label: "Foot up", Icon: ChevronUp },
    { id: "head-down", label: "Head down", Icon: ChevronDown },
    { id: "foot-down", label: "Foot down", Icon: ChevronDown },
  ];

  return (
    <figure className="rest-motion-figure" data-pose={stageId} data-paused={paused || undefined} data-testid="rest-motion-visual">
      <div className="rest-motion-illustration" aria-hidden="true">
        <div className="rest-motion-bed">
          <div className="rest-motion-frame" />
          <div className="rest-motion-deck rest-motion-deck--head" />
          <div className="rest-motion-deck rest-motion-deck--seat" />
          <div className="rest-motion-deck rest-motion-deck--legs">
            <div className="rest-motion-deck-foot" />
          </div>
          <div className="rest-motion-body rest-motion-body--upper"><i /></div>
          <div className="rest-motion-body rest-motion-body--hip" />
          <div className="rest-motion-body rest-motion-body--thigh"><i /></div>
        </div>
        <div className="rest-remote">
          <div className="rest-remote__keys">
            {keys.map(({ id, label: buttonLabel, Icon }, index) => (
              <div className="rest-remote__cell" key={id}>
                {index === 2 && <span className="rest-remote__label">Head</span>}
                {index === 3 && <span className="rest-remote__label">Foot</span>}
                <span className="rest-remote__key" data-target={id === target || id === firstTarget || undefined}>
                  {Icon ? <Icon size={19} strokeWidth={2.35} /> : buttonLabel}
                  {firstTarget && id === firstTarget && <span className="rest-remote__order">1</span>}
                  {firstTarget && id === target && <span className="rest-remote__order">2</span>}
                  {id === target && <Pointer className="rest-remote__pointer" size={31} strokeWidth={1.75} />}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <figcaption><strong>{label}</strong><span>{description} Remote layout is illustrative.</span></figcaption>
    </figure>
  );
}
