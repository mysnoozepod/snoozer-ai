import SessionGuide from "./SessionGuide";
import { sessionGuidance } from "../../../shared/sessionGuidance.mjs";

export default function JourneySessionGuide(props) {
  return <SessionGuide {...props} resolveGuide={sessionGuidance} />;
}
