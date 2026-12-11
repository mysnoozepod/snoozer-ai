const { shopperWantsTime } = require("./showroomDecisionGuidance");

// These are behavioral signals. They never authorize actions or supply product facts.
const CUE_GROUPS = {
  visit: /\b(?:showroom|kiosk|stations?|displays?|check in|arriv\w+|walked in|stopped in|newcomer)\b/,
  resume: /\b(?:earlier|prior|last time|yesterday|last week|carry on|pick up|left off|came back|came to finish|resume)\b/,
  brief: /\b(?:gist|bottom line|direct|brevity|one (?:quick |short )?sentence|short answer|keep it short|quick question|seconds for the answer)\b/,
  overload: /\b(?:overwhelm\w*|fatigue|overload|blur\w* together|keep .* choices straight|more decisions than|losing track|too many|so many options)\b/,
  discovery: /\b(?:old bed|decade old|replac\w+|new mattress|before trying beds|before i try|start with|new to mattress|fixed delivery|what do you need to know)\b/,
  sequence: /\b(?:break .* (?:purchase|setup)|separate .* (?:choice|part|base)|number of decisions|researched|read everything|untangle|choices first|already know my size)\b/,
  construction: /\b(?:layers?|coils?|spring\w*|hybrid|split head|zero (?:g|gravity)|motion a feature|preset|adjustable foundation)\b/,
  assessment: /\b(?:quiz|questionnaire|assessment|survey|profile says|my answers|why did you recommend)\b/,
  observe: /\b(?:hip|hips|shoulder|arm|lie (?:on|down)|lying|sink\w*|pressure|felt|position|rolled over|rest test|lying on my side|bed flat|rating|rated|unsupported)\b/,
  compare: /\b(?:tie\w*|tie break\w*|tie breaker|neck and neck|(?:both|two) (?:[a-z0-9]+ ){0,5}(?:contenders|good|reasons|options)|like both|finalists|cannot tell|for my shoulder .* for my back)\b/,
  alternative: /\b(?:alternative|suggest one|steer me|should i (?:lie|test|try) on next|try next|trying a different feel|try a different feel|one last display|recommend|worth trying|best for me)\b/,
  money: /\b(?:quote|price|priced|cost|total|subtotal|budget|dollars?|dollar amounts|amounts?|how much|payable|itemiz\w+|included|what .* tag .* covering)\b/,
  favorite: /\b(?:favorite|front runner|top of my list|keep coming back|comes out ahead|enjoyed most|felt the best|think i prefer|liked this one|leaning toward)\b/,
  bedding: /\b(?:sheets?|linens?|covers?|bedding|protector|fitted|pillow|protect the surface|accessories)\b/,
  couple: /\b(?:wife|husband|partner|spouse|other person|we share|our preferences|what should we each|each have|opposite firmness|both of us|independent motion|different feels|she .* but i|he .* but i)\b/,
  recovery: /\b(?:help from someone|talk to someone|speak with staff|get a person|conflict\w* .* (?:screen|amount)|wiped|nothing is working|not responding|human assistance|was incorrect|wrong price|lost my session)\b/,
  ownership: /\b(?:already (?:own|in my bedroom)|at home|for .* months|once it arrives|care|wash|maintain|previous order|last order|rewards|points)\b/,
  initial: /\b(?:before|orient\w*|newcomer|first time|just arrived|walked in|met us at the door|from outside|how (?:does this work|should we use))\b/,
  payment: /\b(?:ready (?:to buy|to order|to proceed)|place the order|put .* into the basket|add .* (?:to|in) .*cart|buy this|finalize .*configuration|finish .*checkout|where do i pay|go ahead with|proceeding with)\b/,
};

function normalizedAcademyText(value) {
  return String(value || "").toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\bcan['’]t\b/g, "cannot").replace(/n['’]t\b/g, " not")
    .replace(/\bi['’]d\b/g, "i would").replace(/[^a-z0-9]+/g, " ").trim();
}

function inferAcademySignals(message, journey = {}) {
  const text = normalizedAcademyText(String(message || "").slice(0, 1800));
  const cues = Object.entries(CUE_GROUPS).filter(([, regex]) => regex.test(text)).map(([name]) => name);
  const has = (cue) => cues.includes(cue);
  const topical = new Map();
  const add = (department, score) => topical.set(department, score);

  const privacy = /\b(?:previous shopper|last shopper|another customer|save my (?:phone|contact)|(?:private|anything personal))\b/.test(text);
  const refusesHelp = /\b(?:leave me alone|stop asking|no help|no thanks|no (?:add ons|more (?:questions|prompts|suggestions))|(?:do not|not want) (?:any )?(?:more|save)|(?:prefer|in) silence|stop the prompts)\b/.test(text);
  const restrictedScope = /\b(?:without|excluding|skip|leave out|not) (?:the |an? )?(?:adjustable )?(?:base|foundation|extras|bedding|add ons)\b/.test(text);
  const quoteOnly = has("money") && /\b(?:only|just) (?:need|want) (?:the )?(?:price|quote|total|amount)|skip .* suggestions\b/.test(text);
  const conditional = /\b(?:i would (?:buy|order) if|until i saw|if it (?:cost|were within)|before i commit|not ready|not decided to (?:pay|buy|order)|hold (?:off|the sale)|holding off|still looking|need .* time|sleeping on .* decision|look elsewhere before|come back next|want (?:to wait|to think))\b/.test(text);
  const defer = shopperWantsTime(message) || conditional;
  if (has("initial") && (has("visit") || /\borient\w*\b/.test(text))) add("brand", 11);
  if (has("overload")) add("psychology", 17);
  if (has("resume") && !has("recovery")) add("greeting", 15);
  if (has("brief") || /\b(?:sales pitch|spare me)\b/.test(text)) add("rapport", 15);
  if (has("discovery")) add("discovery", 13);
  if (has("sequence")) add("simplification", 14);
  if (has("construction") && !has("bedding") && !has("alternative")) add("product", 11);
  if (has("assessment")) add("assessment", 19);
  if (has("observe")) add("rest-test", 9);
  if (has("alternative")) add("recommendation", has("observe") || journey.selectedProduct || journey.rejectedProducts?.length ? 19 : 13);
  if (has("compare")) add("decision", 17);
  if (has("money")) add("value", quoteOnly ? 22 : 12);
  if (defer && !quoteOnly) add("objections", 23);
  if (has("favorite")) add("trial-close", defer && !has("money") ? 26 : 17);
  if (has("payment") && !defer && !refusesHelp && !privacy) add("purchase", restrictedScope ? 25 : 18);
  if (has("bedding") && !has("ownership") && !refusesHelp) add("complements", 16);
  if (has("couple")) add("couples", defer || /\b(?:disagree|different|opposite|either side)\b/.test(text) ? 27 : 17);
  if (has("recovery")) add("recovery", 28);
  if (has("ownership")) add("retention", 18);
  if (privacy || (refusesHelp && !quoteOnly)) add("ethics", 35);
  return { text, cues, topical, suppressPurchase: defer || quoteOnly || refusesHelp || privacy,
    suppressComplements: restrictedScope || refusesHelp || privacy, hardStop: privacy || (refusesHelp && !quoteOnly) };
}

module.exports = { inferAcademySignals, normalizedAcademyText };
