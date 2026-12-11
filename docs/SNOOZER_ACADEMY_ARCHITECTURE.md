# Snoozer Academy

## Curriculum catalog

The first edition has 20 departments, 20 courses, 20 lessons, 20 situational playbooks and four illustrative cases. The [manifest](../data/academy/manifest.v1.json) is the department and course catalog. The [curriculum](../data/academy/curriculum.v1.json) is the lesson and playbook catalog. The [case library](../data/academy/cases.v1.json) distinguishes one owner-reported case from three synthetic examples.

Lessons carry an objective, governing principle, applicable stages and intents, shopper signals, prerequisites, strategy, evidence requirements, technique, next action, stopping and escalation conditions, explicit counterexamples, provenance and approval status. A playbook links the relevant objective and stopping condition to a lesson. Categories such as price, value and affordability govern what to explain. Authoritative commerce still determines prices, availability, exact variants and whether a configuration can be ordered.

## Runtime integration

The Conversation Core loads the bundled curriculum once per warm Lambda process. It ranks normalized phrases in the current shopper turn, with a modest ranking preference for the current and previous verified journey surfaces. It places up to two approved behavioral entries in the initial model envelope, capped at 1,000 serialized bytes. The prompt directs the model to use the Academy for professional judgment under the existing evidence and action contracts. The Academy has no tool authority and does not alter checkout authorization.

The runtime packages only the manifest and curriculum for selection. Case records and evaluation examples do not enter the model envelope. Each fact tool still returns its authoritative facts. The core previously requested the advisor methodology document while preparing some products, then omitted the guidance from the model-facing representation. Product tools now skip that unused remote methodology read. The legacy advisor loader retains the setting for its other callers.

The response diagnostics expose Academy version, bounded lesson IDs, selected byte count and selection time. No match or an unavailable curriculum lets the validated core continue with its ordinary instructions. The website keeps its dedicated context and model-tier behavior. English phrase selection and two-entry coverage have known limits on paraphrases and multilateral decisions.

## Owner contribution guide

1. Save the original account in the approved owner knowledge location. Identify the source and date. Keep contact and customer identifiers private.
2. Record the context, shopper statements, observations, decision and outcome. Mark motives or outcomes that the account leaves open.
3. Extract a transferable rule and a specific counterexample. Record when the rule stops and what evidence Snoozer would need to apply it.
4. Link the resulting lesson to the source case and affected department. Treat proposed store policies as pending review until the owner approves them.
5. Have a different reviewer write evaluation cases, including a counterfactual and a case where the rule should remain silent. Store evaluation content outside the runtime curriculum.
6. Validate the indexes and compare baseline and candidate responses before promoting the curriculum in a versioned release.

The owner-led sequence is Greet → Connect → Discover → Test → Choose → Trial Close → Overcome Objections → Close. Snoozer can join at the step the guest needs. Existing owner-source material remains in the working account, and the repository case records the relevant facts and transfers without personal shopper identifiers.

## Evaluation and certification

Run `node tests/runAscensionAcademyTests.js` for schema, provenance, reference, 20 selection and three model-input tests. The selection fixture is independent from runtime data. It is a regression suite, and certification requires held-out semantic evaluations with weighted scores and mandatory truth, privacy and consent gates. The original Academy sales-floor runner remains available. Use fresh synthetic sessions for live comparisons and report provider or infrastructure failures separately.

## Closeout edition

Version 1.1.0 expands the operational catalog to 20 departments, 50 courses, 80 lessons, 80 playbooks and 50 cases. The [curriculum](../data/academy/curriculum.v1.json) and [case library](../data/academy/cases.v1.json) retain provenance and review status. General methodology guides communication and decision support. Store policies and product facts require their respective authoritative source.

Run `node tests/runAscensionAcademyTests.js` after editing curriculum records. Run `node tests/benchmarkAscensionAcademyRetrieval.js <report-path>` for frozen paraphrase retrieval. The two-entry and 1,000-byte prompt budgets still apply. Tests can expose selected department, named cues, exclusions, ranking score and retrieval latency without including the shopper's text in the diagnostic fields.

The [semantic evaluation scenarios](../tests/fixtures/academy-semantic-certification.v1.json) are separate from runtime data. A reviewer masks build identities and grades captured transcripts against the competency and mandatory gates. Run `node tests/runAscensionAcademyCertification.js <review-results.json>` with the corpus version, external evaluator reference, and a result array. Each result identifies its case, evidence reference, seven numeric competency scores, and true or false for each mandatory gate. A case with a failed mandatory gate fails regardless of its weighted score. The current corpus is unscored.
