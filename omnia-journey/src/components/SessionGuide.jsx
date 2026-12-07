import { Link } from "react-router-dom";
import { useActiveJourney } from "@/journey/ActiveJourneyContext";
import { useDeviceMode } from "@/device/useDeviceMode";
import { getDeviceRouteDecision } from "@/device/deviceRouteOwnership";
import { openJourneyAsk } from "./JourneyHelpDock";

export default function SessionGuide({ surface, resolveGuide, hasCartItems, className = "", linkLabel = "" }) {
  const { activeJourney, ready } = useActiveJourney();
  const device = useDeviceMode();
  const guide = resolveGuide({ surface, journey: ready ? activeJourney : null, hasCartItems });
  if (!guide) return null;
  const target = { pathname: "/ask-snoozer" };
  const state = { sourceSurface: surface, prefill: guide.prompt };
  const canAsk = getDeviceRouteDecision(device, target.pathname).allow;

  if (linkLabel) {
    if (!canAsk) return (
      <button type="button" className="font-bold text-indigo-700 underline underline-offset-2"
        data-session-guide={guide.id} onClick={() => openJourneyAsk(guide.prompt)}>{linkLabel}</button>
    );
    return (
      <Link className="font-bold text-indigo-700 underline underline-offset-2" data-session-guide={guide.id}
        to={target} state={state}>
        {linkLabel}
      </Link>
    );
  }

  return (
    <div className={`flex flex-wrap items-center gap-x-2 text-sm font-semibold text-slate-700 ${className}`} data-session-guide={guide.id}>
      <span>{guide.text}</span>
      {canAsk && (
        <Link className="inline-flex min-h-9 items-center font-bold text-indigo-700 underline underline-offset-2"
          to={target} state={state}>
          Ask Snoozer
        </Link>
      )}
    </div>
  );
}
