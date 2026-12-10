# Milestone 11 bounded opportunity findings

Status: preliminary synthetic comparison complete; real-catalog and downstream evaluation remain pending. Product adoption deferred. One synthetic batch per area, ten distinct cases per batch. These deliberately small closed-candidate fixtures measure choice accuracy, not open-world recall or generated-content quality. No product UI or automatic action is authorized by these results.

Source: [metered comparison](evidence/milestone-11/opportunities-2026-09-30.json). Jev uses the unchanged 0.95 confidence and selected-choice probability gates. GPT-6 Luna is the comparator. Latency is for the entire ten-question batch, not a per-case p95.

| Area      | Jev correct | Eligible | GPT-6 correct | Jev batch ms | GPT-6 batch ms | Recommendation                                                                      |
| --------- | ----------- | -------- | ------------- | ------------ | -------------- | ----------------------------------------------------------------------------------- |
| icons     | 10/10       | 10/10    | 10/10         | 642.58       | 2005.37        | Defer rollout; test the real icon catalog and ambiguous/no-match labels.            |
| retrieval | 10/10       | 5/10     | 10/10         | 334.53       | 2820.08        | Defer; measure full-canvas candidate recall and source permission before ranking.   |
| grouping  | 10/10       | 10/10    | 10/10         | 333.38       | 2405.82        | Defer; validate multi-label membership, overlap and participant corrections.        |
| health    | 10/10       | 9/10     | 10/10         | 422.90       | 2105.01        | Defer; add stale/conflicting state and false-alarm cases; keep findings advisory.   |
| story     | 10/10       | 5/10     | 10/10         | 332.41       | 2426.23        | Defer; preserve scene order and evaluate ambiguous scene targets with owner review. |
| templates | 10/10       | 10/10    | 10/10         | 307.92       | 2103.99        | Defer to Milestone 13; evaluate fit against approved real starter choices.          |

All 60 choices matched their authored labels for both providers; Jev admitted 49/60 at the frozen thresholds. The other 11 would need fallback in a hybrid implementation. The original uncached-rate accounting proxy was 556 units for TypeSafe ($0.000463) and 762 units for OpenAI ($0.000635); 1,200,000 units equals $1. These accounting amounts exclude hypothetical fallback, hosting and voice costs and predate cache-aware settlement; they are not exact invoice totals. The ledger rounds completed batch usage to cents. No unknown usage remained.

These results support further bounded experiments, not adoption. Repetitions, realistic distractors, incomplete candidate sets and independently authored held-out cases are needed before comparing accuracy or end-to-end cost in the product.
