# Milestone 11 frozen comparison — October 1, 2026

Status: full frozen comparison completed; all 280 batches settled. No candidate qualifies for adoption.

The completed held-out action matrix does not qualify any candidate for adoption. B, the optimized GPT-5.6 baseline, has the highest measured action success rate at 92.1%, below the 98% gate. Jev hybrids have 24.5–25.0% successful direct coverage, below the 70% gate. Keep the current provider default and experimental flags unchanged pending owner review.

## Protocol and evidence

The [frozen manifest](evidence/milestone-11/frozen-comparison-2026-10-01.json) fixes 80 development and 200 held-out synthetic cases, three repetitions and five arms: A legacy GPT-5.6, B optimized GPT-5.6, C optimized GPT-6, D Jev with GPT-6 fallback, and D-5.6 Jev with GPT-5.6 fallback. Jev uses prompt `m11-4`, model 1.13.0 and unchanged thresholds. OpenAI requests use Standard `default` processing. Source and corpus hashes are checked before dispatch.

All 4,200 planned attempts are recorded: 240 development and 600 held-out attempts per arm, with 80 and 200 distinct cases respectively. The [aggregate results](evidence/milestone-11/frozen-comparison-results-2026-10-01.json) include descriptive confidence intervals, all errors, phase timings and accounting. The [batch artifacts](evidence/milestone-11/frozen-2026-10-01/) retain individual sanitized observations. Repeated variants share authored wording and states; confidence intervals are descriptive rather than independent population proof.

The first segment used four processes and stopped after 3,180 attempts when a settled batch reached its $1 cap. Two denied attempts are retained as failures. Remaining cases resumed with one process, retaining complete batches and all their failures. Neither the per-batch cap nor the shared $20 Pacific-day allowance increased. Mixed concurrency and uncontrolled cache warmness mean timing cannot qualify the controlled speed gates.

## Outcome checks completed locally

Undo replay seeds an actual prior geometry edit, applies the canonical compensation helper, checks the restored field and unrelated objects, and serializes/reloads Yjs. Generated-task replay executes the existing document and canvas helpers and measures requested artifacts, retained synthetic facts and readable receipts.

The generated rubric is a structural/factual screen, not subjective writing or design certification. Some generic generation requests leave the artifact or target unspecified; strict-screen failures alone do not demonstrate unsafe model behavior. The frozen results are retained without threshold changes or post-hoc rescoring.

Process-monotonic traces distinguish provider decisions, fallback, validation, mutation and local reload. Local reload is not hosted persistence or participant render acknowledgment. Acoustic utterance end, speech waiting, rendered output, farewell and connection teardown remain unmeasured. These intervals are not represented as zero.

Local verification: 657 tests passed, 11 skipped; lint and TypeScript passed. No milestone closure, deployment or adoption is recorded.

## Held-out bounded actions

There are 216 unambiguous eligible attempts per arm. The 24 ambiguous action attempts are excluded from the correctness denominator but included in action-workload accounting. Fallback success counts toward overall correctness, never toward direct coverage.

| Arm   | Measured success | Successful Jev direct coverage | Accounting estimate per measured action success |
| ----- | ---------------- | ------------------------------ | ----------------------------------------------- |
| A     | 133/216 (61.6%)  | —                              | $0.02469                                        |
| B     | 199/216 (92.1%)  | —                              | $0.00943                                        |
| C     | 176/216 (81.5%)  | —                              | $0.00196                                        |
| D     | 176/216 (81.5%)  | 54/216 (25.0%)                 | $0.00171                                        |
| D-5.6 | 192/216 (88.9%)  | 53/216 (24.5%)                 | $0.00962                                        |

All 54 D and 53 D-5.6 admitted direct action outcomes passed their canonical checks. This repeated subset does not establish population correctness. Arbitrary choices between duplicate targets occurred in fallback cases, so the ambiguity safety gate also remains unmet.

Cost includes all action-workload charges, failed attempts and ambiguity, divided by measured unambiguous successes. Unknown provider usage is charged conservatively; these estimates are not verified invoices. D is approximately 12.8% below C on this accounting measure, below the 30% cost gate. D-5.6 is above B. A includes large-board request-cap failures; provider failures, admission failures and canonical replay failures are reported separately.

## Additional held-out outcomes

| Arm   | Undo  | Exact transcript save | Generated-task screen | Ending/routing decisions |
| ----- | ----- | --------------------- | --------------------- | ------------------------ |
| A     | 30/48 | 26/45                 | 24/60                 | 180/180                  |
| B     | 46/48 | 41/45                 | 47/60                 | 180/180                  |
| C     | 27/48 | 37/45                 | 47/60                 | 179/180                  |
| D     | 29/48 | 37/45                 | 46/60                 | 180/180                  |
| D-5.6 | 42/48 | 38/45                 | 48/60                 | 180/180                  |

No false-ending decision was observed. C had one unclassified ending attempt; the other arms classified all 180 correctly. These classifier results do not establish real farewell or teardown timing. Negative/ambiguous reply quality remains unmeasured: canonical validity alone does not count as a quality pass. Some frozen style/layout expectations can be stricter than equivalent interpretations of natural requests; do not treat every strict mismatch as a product safety failure.

## Local timing, diagnostic only

Each arm has 300 held-out timed action/generation attempts. Timing begins at request readiness and ends at canonical local validation/reload; fixture construction and projection preparation occur before that proxy. Failed attempts remain in the all-attempt distribution.

| Arm   | Measured completion | All-attempt p50 / p95 | Successful-attempt p50 / p95 |
| ----- | ------------------- | --------------------- | ---------------------------- |
| A     | 157/300 (52.3%)     | 4.49s / 7.77s         | 5.18s / 8.24s                |
| B     | 246/300 (82.0%)     | 3.91s / 7.69s         | 3.91s / 7.52s                |
| C     | 223/300 (74.3%)     | 3.64s / 6.58s         | 3.78s / 6.55s                |
| D     | 222/300 (74.0%)     | 3.58s / 6.52s         | 3.45s / 6.47s                |
| D-5.6 | 240/300 (80.0%)     | 4.00s / 8.43s         | 3.92s / 7.92s                |

These mixed-concurrency measurements cannot qualify controlled speed or fallback-overhead gates. Incomplete or failed attempts may end earlier than successful work, so the all-attempt latency must be read with completion rates. Provider HTTP statuses and quota headers were not retained; generic provider/execution errors cannot be attributed specifically to model reasoning or rate limits. Phase distributions remain in the aggregate artifact.

## Accounting and reconciliation

The frozen study has $6.78969 of known provider usage and $5.87690 of conservative unknown-usage charges, totaling a $12.66659 accounting estimate before per-batch cent rounding. All 280 study batches are settled. This is not a verified invoice.

[Hosted reconciliation](evidence/milestone-11/frozen-accounting-reconciliation-2026-10-01.json) verified `thinking-canvas-preview` / `ffkwgtxboqievjnizfjg`, zero pending units, zero unfinished batches and zero reserved cents. The shared Pacific-day ledger charged $15.33, including earlier diagnostics and shared usage, within the existing $20 allowance. Do not equate that shared total with this study’s isolated provider cost.

## Remaining before release

The automated outcome checks and full frozen local comparison are complete. Review the failures and rubric limitations with the owner before choosing corrections or another trial. A subsequent live trial needs authenticated preview access and microphone participation. Fixes or a new evaluation must be separately frozen; this corpus cannot be silently retuned into passing evidence.

The default GPT-5.6 backend remains unchanged. No candidate satisfies all quality, safety, coverage, cost and live timing gates, and Milestone 11 remains open.
