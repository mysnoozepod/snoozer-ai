# Academy intelligence correction

## Retrieval diagnosis

The original 100-case frozen result, the 180 original independent labels, and the 40-case lesson review remain unchanged. The baseline reproduced at 58/180 by department and abstained on 94/180 cases. The frozen set reliably exercises recognized cues. It gave a much more favorable result than requests with missing topic words, natural paraphrases or follow-ups whose subject appears in the preceding turn.

- Candidate generation in `snoozerAcademy.js` requires an exact signal, except for a department's first lesson when a topical or inherited score exists. The `-01` fallback makes a whole department look correct even when the useful specialized lesson cannot enter ranking.
- `academySignals.js` mixes topic matching and response boundaries. Generic words such as “later,” “before” and “feel” have several legitimate meanings. Prior context mostly helps an exact reference pattern and still produces a foundational candidate. Term overlap-only approaches retain this weakness.
- Curriculum fields include positive cues, the professional response and counterexamples. A response can land in the correct department while selecting guidance about a related topic, such as bed motion when the question is about height and firmness. The new benchmark evaluates the actual lesson.
- Adjacent departments overlap. The original `brand-2` resolves where to go before a follow-up about delivery, which can fit orientation or a grounded policy answer. Prior favorite persistence in `greeting-3` overlaps recovery and trial-close. `value-1` overlaps configuration simplification and purchase scope. `couples-3` overlaps exact product capability. These cases retain their original labels. The newer benchmark permits predeclared lesson equivalents where the response goal genuinely overlaps.

## Candidate and independent acceptance

The hybrid candidate combines a pinned, int8-quantized local Model2Vec encoder with precomputed lesson vectors, weighted term overlap, soft intent evidence and bounded preceding-turn context. It uses no remote embedding call and adds no model round. Runtime preserves authority boundaries outside Academy ranking and allows an explicit `SNOOZER_ACADEMY_MODE=off` configuration. The candidate emits up to two compact coaching entries. Mode `legacy` remains the repository default.

On the known 180-case development set, the original selector scored 58/180. The historical lexical prototype scored 70/180. The reproducible alternatives scored 50/180 lexical, 54/180 static semantic and 81/180 hybrid. The candidate reduced abstentions from 94 to 22. These are original department scores for development diagnosis. A separate quantized MiniLM cross-encoder reranked the top ten existing candidates on the development set. The strongest blend scored 82/180, compared with 81/180 before reranking. The expected department was present in those candidates in only 100/180 cases. Local reranker P95 was 136 ms with a 23.1 MB model. The extra inference was excluded from the rehearsal candidate.

The new [58-case holdout](../tests/fixtures/academy-generalization-holdout.v1.txt) was committed in `726b77c` before the candidate implementation. Its normalized SHA-256 is `683764ecb36f4052add2a223b5a1c19c7f8e2073671268c84cf957284d8ba3a5`. Fifty cases specify primary lesson IDs or predeclared equivalents. Eight expect abstention. None of these cases goes into the asset generator or model envelope.

| Selector | Relevant primary lesson | Acceptable primary department | Correct no-match |
| --- | ---: | ---: | ---: |
| Legacy | 9/50 | 14/50 | 7/8 |
| Lexical | 18/50 | 25/50 | 6/8 |
| Static semantic | 15/50 | 21/50 | 6/8 |
| Hybrid | 34/50 | 46/50 | 6/8 |

The hybrid selected 34 relevant entries out of 53, handled 4/5 contextual continuations, and covered both required lessons in 0/3 compound cases. It observed zero critical protected-boundary failures across this holdout. The candidate reached 68% relevant primary selection against the 90% gate. Misses include indirect deferral, shortlist negation, localized discomfort, and the difference between related operational lessons. Warm local P95 was approximately 2–3 ms. A separate cold local probe took 163 ms and the first Lambda probe reported 501 ms of retrieval. The largest holdout payload was 481 serialized bytes. Cold-start overhead and relevance both matter for any production decision.

Reproduce the two retrieval reports with `node tests/compareAcademyRetrievalDevelopment.js <output>` and `node tests/benchmarkAscensionAcademyGeneralization.js <output>`. Setting `ACADEMY_REQUIRE_HOLDOUT=1` makes the latter enforce the release thresholds. Tests preserve the older frozen result and verify the explicit off switch, unchanged website behavior, model invocation count, authority boundaries and context budget.

The encoder is [Potion Base 8M](https://huggingface.co/minishlab/potion-base-8M) pinned to revision `bf8b056651a2c21b8d2565580b8569da283cab23`. The build verifies original safetensors and tokenizer hashes and includes the [MIT notice](../data/academy/MODEL2VEC-LICENSE.txt). `scripts/buildAcademyStaticModel.cjs <source-directory> data/academy` produces the runtime model data. `node scripts/buildAcademyLessonVectors.cjs` rebuilds the lesson index and binds it to the curriculum hash.

## Conversational value

The arm-blinded review reused the captured version 14 enabled and disabled outputs. One preselected two-turn scenario per department supplied 20 paired cases. Arm metadata was withheld until the developer scores and gate judgments had been recorded. Both responses abstained on a rewards-evidence case. The review scored that observed behavior and did not invent the missing follow-up.

The weighted mean was **96.04% enabled and 96.21% disabled**, with 1 enabled win, 3 disabled wins, and 16 pairs within one point. Decision facilitation averaged 93.30% versus 93.60%, reasoning 95.35% versus 95.40%, and professional judgment 96.50% versus 96.75%. No critical gate failed in the sample. These captured responses give no evidence of a meaningful lift from the legacy Academy configuration. The sample is a blinded developer review and covers one case per department.

Among the 138 matched turns overall, the enabled arm had 10 fallbacks and the disabled arm had four. Five enabled fallbacks occurred when no lesson was selected. Several were evidentiary abstentions and several came from factual-integrity checks. The paired run cannot attribute them all to guidance. Enabled responses used 895,585 tokens versus 888,600, about 0.8% more. Estimated cost was $4.69 versus $3.70. The enabled arm had 80,086 fewer cached input tokens. The current telemetry therefore points to cache reuse as a major reason for the cost difference. It does not establish that the Academy caused the caching difference. The new candidate emits one entry on ordinary turns, with a second entry restricted to evidence of a compound request. New live paired value evidence remains required.

Use `node scripts/reviewAscensionAcademyPaired.cjs prepare <enabled.ndjson> <disabled.ndjson> <packet.json> <private-key.json>` to prepare a blinded packet. Score the packet before loading the private key, then use the command's `score` mode to unblind and aggregate. The checked-in [aggregate evidence](ascension-academy-generalization-evidence.json) omits raw transcripts.

## Release disposition

Academy 1.3.0 is available through isolated Lambda 16 on `ascension-candidate`. Rehearsal health reported hybrid mode and disabled Shopify Admin. The packaged model selected a lesson during a live probe before the provider returned `upstream_quota_exhausted`. Verified rehearsal Storefront detail and a priced available variant. Protected journey and checkout requests rejected missing authorization. Verified rehearsal rollback 16 → 15 → 16, the promotion gate's rejection of the failed holdout, and the unaffected shared Lambda 15/Amplify job 532 markers. Bench-station grants are shared across the two aliases. This read-only rehearsal exercised public and protected route boundaries while the unchanged showroom remains covered by the existing browser tests and verified deployment. It avoids reprovisioning shared station credentials.

Monitoring verification confirmed the existing dashboard alarms. A controlled CloudWatch fixture matched the response, fallback, provider and quota filters, with the quota filter counting the model-failure event once even when the same turn also emitted a fallback event. The final hosted model and first-speech rerun requires restored provider capacity. After that, run the same deployed revisions and record Academy version, response timing, first audible speech, and fallback categories. The [commercial register](COMMERCIAL_LAUNCH_READINESS.md) continues to track Shopify replacement and other external readiness conditions independently.

**Ascension engineering remains open.** Department recognition improved. Relevant lesson selection, compound coverage and verified conversational lift remain below the release standard. The shared showroom is on the previously verified development version.
