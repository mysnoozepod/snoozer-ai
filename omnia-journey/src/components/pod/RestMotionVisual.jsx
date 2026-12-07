import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, Pointer } from "lucide-react";

const PRESETS = {
  zero_gravity: { key: "Zero G", label: "Zero Gravity", head: 28, legs: 23, description: "The head rises first, then the legs." },
  snore: { key: "Snore", label: "Snore", head: 14, legs: 0, description: "The head stays slightly raised and the legs rest flat." },
  side_sleep: { key: "Side sleep", label: "Side-sleep adjustment", head: 9, legs: 9, description: "Try small changes to the head or foot position." },
  flat: { key: "Flat", label: "Flat", head: 0, legs: 0, description: "Both ends return to level." },
};

const STAGE_PRESETS = {
  zero_gravity: { preset: "zero_gravity", from: "flat" },
  snore: { preset: "snore", from: "zero_gravity" },
  side_sleep: { preset: "side_sleep", from: "snore" },
  final_flat: { preset: "flat", from: "side_sleep" },
};

const ADJUSTMENTS = [
  { id: "head-up", label: "Head up", part: "head", increment: 4, Icon: ChevronUp },
  { id: "foot-up", label: "Foot up", part: "legs", increment: 4, Icon: ChevronUp },
  { id: "head-down", label: "Head down", part: "head", increment: -4, Icon: ChevronDown },
  { id: "foot-down", label: "Foot down", part: "legs", increment: -4, Icon: ChevronDown },
];

function renderedAngle(element, fallback) {
  const transform = element && getComputedStyle(element).transform;
  if (!transform || transform === "none") return fallback;
  const { a, b } = new DOMMatrixReadOnly(transform);
  return Math.atan2(b, a) * 180 / Math.PI;
}

export function RestMotionVisual({ stageId, paused }) {
  const stage = STAGE_PRESETS[stageId];
  const head = useRef(null);
  const legs = useRef(null);
  const foot = useRef(null);
  const [motion, setMotion] = useState(() => ({
    position: PRESETS[stage.preset],
    from: PRESETS[stage.from],
    footFrom: PRESETS[stage.from].legs * 1.39,
    key: stage.preset,
    sequence: 0,
  }));
  const { position, from } = motion;
  const selectedPreset = Object.keys(PRESETS).find((id) =>
    PRESETS[id].head === position.head && PRESETS[id].legs === position.legs);
  const selected = PRESETS[selectedPreset];

  function preview(next, key) {
    const start = {
      head: renderedAngle(head.current, position.head),
      legs: -renderedAngle(legs.current, -position.legs),
    };
    const footFrom = renderedAngle(foot.current, position.legs * 1.39);
    setMotion((current) => ({ position: next, from: start, footFrom, key, sequence: current.sequence + 1 }));
  }

  function adjust({ id, part, increment }) {
    const maximum = part === "head" ? 36 : 28;
    const angle = Math.max(0, Math.min(maximum, position[part] + increment));
    if (angle !== position[part]) preview({ ...position, [part]: angle }, id);
  }

  const bedStyle = {
    "--from-head": from.head + "deg",
    "--from-knee": -from.legs + "deg",
    "--from-foot": motion.footFrom + "deg",
    "--angle-head": position.head + "deg",
    "--angle-knee": -position.legs + "deg",
    "--angle-foot": position.legs * 1.39 + "deg",
  };
  const hand = <Pointer className="rest-remote__pointer" size={27} strokeWidth={1.75} aria-hidden="true" />;

  return (
    <figure className="rest-motion-figure" data-pose={selectedPreset || "custom"} data-paused={(paused && motion.sequence === 0) || undefined} data-testid="rest-motion-visual">
      <div className="rest-motion-illustration">
        <div className="rest-motion-bed" style={bedStyle} data-sequence={motion.key} key={motion.sequence} aria-hidden="true">
          <div className="rest-motion-frame" />
          <div className="rest-motion-deck rest-motion-deck--head" ref={head} />
          <div className="rest-motion-deck rest-motion-deck--seat" />
          <div className="rest-motion-deck rest-motion-deck--legs" ref={legs}>
            <div className="rest-motion-deck-foot" ref={foot} />
          </div>
          <div className="rest-motion-body rest-motion-body--upper"><i /></div>
          <div className="rest-motion-body rest-motion-body--hip" />
          <div className="rest-motion-body rest-motion-body--thigh"><i /></div>
        </div>
        <div className="rest-remote" role="group" aria-label="Motion base remote preview">
          <div className="rest-remote__keys">
            {Object.entries(PRESETS).map(([id, preset]) => (
              <button type="button" className="rest-remote__key" key={id} aria-pressed={id === selectedPreset}
                onClick={() => preview(preset, id)}>
                {preset.key}
                {id === selectedPreset && motion.key === id && hand}
              </button>
            ))}
            <span className="rest-remote__label" aria-hidden="true">Head</span>
            <span className="rest-remote__label" aria-hidden="true">Foot</span>
            {ADJUSTMENTS.map(({ id, label, Icon, ...adjustment }) => (
              <button type="button" className="rest-remote__key" key={id} aria-label={label}
                data-target={motion.key === id || undefined} onClick={() => adjust({ id, ...adjustment })}>
                <Icon size={19} strokeWidth={2.35} aria-hidden="true" />
                {motion.key === id && hand}
              </button>
            ))}
          </div>
        </div>
      </div>
      <figcaption>
        <strong role="status">Preview: {selected?.label || "Manual adjustment"}</strong>
        {selected && <span>{selected.description}</span>}
        <span>Use the handheld remote to move the bed.</span>
      </figcaption>
    </figure>
  );
}
