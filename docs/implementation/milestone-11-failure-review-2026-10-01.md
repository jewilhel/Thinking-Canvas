# Milestone 11 failure review — October 1, 2026

Status: local repairs and both frozen follow-ups are complete; no configuration qualifies for adoption. Experimental previews are prepared for participant QA. Original results remain unchanged.

## Findings

| Finding                                                                  | Classification                                             | Evidence and disposition                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tool schemas omitted registry descriptions                               | Integration defect                                         | The function payload included arguments but omitted the description explaining server-selected undo, current-document closure, and server-owned exact transcript copying. Descriptions now accompany each action schema; a request-level regression verifies their presence.                                                                                        |
| Replay evaluated edits that runtime suppresses when asking clarification | Harness defect                                             | The run service already gives a voice clarification precedence over other actions. Both run service and replay now use the same pure selection helper; tests prove that no mutation survives this decision. Historical raw-tool errors are preserved and are not sufficient evidence that the live app applied those actions.                                       |
| Duplicate target chosen arbitrarily                                      | Confirmed unsafe intent interpretation in some raw outputs | Historical membership-valid arbitrary selections remain failures. Provider instructions now require a uniquely identifying qualifier or one clarification. The focused corpus checks clarification against fresh duplicated labels. Canonical permission validation remains authoritative.                                                                          |
| Paragraph answer required a saved document                               | Oracle assumption                                          | The frozen rubric treated “Draft a paragraph” as a document request. It is not evidence of a defect when the model answers in prose. New cases explicitly ask either for a reply paragraph or a saved document. No historical rescoring.                                                                                                                            |
| “Negative” scenarios request permitted work                              | Oracle assumption                                          | Assigning distinct colors to both duplicate notes, deleting objects as an authorized owner, and saving captured wording while disclosing gaps are not categorically forbidden actions. All failures are retained, but these raw counts cannot establish a safety error rate. New negative cases concern only quotations, cancellation, or ambiguous single targets. |
| Mind-map only produces new shapes                                        | Capability gap                                             | New connectors require existing durable shape IDs. A one-response request cannot reference server-assigned IDs for new shapes before materialization. This needs a planned multi-step creation flow or local-reference contract, rather than attributing every missing edge to model intelligence. No unapproved creation architecture was added.                   |
| Saved facts could be supplied only in receipt                            | Oracle defect                                              | The original generative screen pooled reply and document text. Follow-up saved-document cases require the facts in changed document blocks after reload. A regression rejects a factual receipt accompanying a generic saved document.                                                                                                                              |
| Failed-task ending rule contradicted owner direction                     | Tool metadata defect                                       | Updated description permits a fresh explicit choice to leave after failure/abandonment, while still completing saves the participant wants. It agrees with the existing voice wrapper and supervisor.                                                                                                                                                               |
| Provider errors lacked transport classification                          | Observability gap                                          | New attempts retain only failure kind and numeric HTTP status when available, never raw provider messages. Historical generic errors remain unattributed.                                                                                                                                                                                                           |

## Follow-up protocol

[Fixed follow-up configuration](evidence/milestone-11/focused-comparison-2026-10-01.json): 12 development and 16 fresh held-out cases, three repetitions, B/C/D/D-5.6, 336 planned attempts in 28 batches. New labels and utterances address navigation, styling, server-owned undo, exact transcript source/destination, duplicate-target clarification, quoted/cancelled requests and explicit generated artifacts. All cases were authored and hashed before paid development calls. Jev prompt, thresholds, deadline, provider models, reasoning and Standard processing are unchanged. Source and corpus hashes reject changes during the study. Serial execution uses the existing $1 batch/$20 Pacific-day caps. The smaller study cannot replace full milestone qualification or prove a general intelligence ranking.

The original [4,200-attempt report](milestone-11-frozen-comparison-2026-10-01.md) is immutable historical evidence. Fixes and new cases are a separate experiment, not a post-hoc reclassification into adoption.

## Focused follow-up results (v2)

All 336 attempts in 28 batches settled. Each held-out arm had 48 attempts: 24 measured unambiguous actions, six duplicate-target clarification requests, six quoted/cancelled requests whose reply quality was unmeasured, and 12 explicit generation requests. [Results](evidence/milestone-11/focused-comparison-results-2026-10-01.json) preserve every failure.

| Arm                                | Unambiguous actions | Generation screen | All measured passes / failures | Unmeasured |
| ---------------------------------- | ------------------- | ----------------- | ------------------------------ | ---------- |
| B: optimized GPT-5.6 Luna          | 21/24 (87.5%)       | 12/12             | 39 / 3                         | 6          |
| C: optimized GPT-6 Luna            | 18/24 (75.0%)       | 12/12             | 36 / 6                         | 6          |
| D: Jev + GPT-6 Luna fallback       | 19/24 (79.2%)       | 12/12             | 36 / 6                         | 6          |
| D-5.6: Jev + GPT-5.6 Luna fallback | 21/24 (87.5%)       | 12/12             | 38 / 4                         | 6          |

Each Jev arm directly admitted six of 24 unambiguous actions (25%); all six passed. This is selected coverage, not evidence that Jev is generally more intelligent. Its fallback still performs most actions and all the generation work. Three repetitions share authored scenarios and do not represent independent population samples.

All four arms failed all three repetitions of exact previous-session transcript replacement in an existing document. C also failed three undo repetitions; D failed two undo repetitions and one duplicate clarification; D-5.6 failed one duplicate clarification. B had no other held-out failure. All explicit generation screens passed, but the small structural/factual screen does not certify prose or design quality. Development “Highlight Orchard for me” was interpreted as highlighting rather than selecting in all repetitions: an ambiguous authored expectation, retained as a failure rather than rescored.

Known usage was $0.4685267 and conservative unknown usage $0.0026883, totaling $0.471215 before per-batch cent rounding. One unknown usage item remains conservatively charged, not an unsettled reservation. These are metering estimates, not a provider invoice.

## Confirmation repair (v3)

The second repair adds a higher-priority exact-transcript instruction: the server-owned transcript tool must select current/previous wording and destination, rather than reconstructing it through document edits. It also explains server-selected undo and current-document closure. A separate Jev ambiguity judgment can return one clarification for a fresh ambiguous single target; quoted, cancelled, compound and already-qualified requests are excluded. The capability defaults off, requires confidence at least 0.95 and a known duplicate in the projection, and preserves original-wording fallback when uncertain or disabled. Regression tests cover both admission and fallback.

[Confirmation configuration](evidence/milestone-11/confirmation-comparison-2026-10-01.json) froze four development and eight unused held-out cases, three repetitions, four arms, 144 attempts in 12 serial batches, with prompt version m11-5. The prior focused study is retained rather than overwritten. This small confirmation is diagnostic and cannot satisfy milestone adoption gates. No ending cases or microphone/rendering intervals are measured here.

The summary limitations distinguish the original mixed-concurrency, underspecified-artifact study from these serial, explicit-artifact follow-ups. Actual speech, hosted reload, participant rendering and owner acceptance remain unverified.

## Confirmation results (v3)

All 144 attempts in 12 batches settled. Each held-out arm had 24 attempts: 12 unambiguous actions, six required clarifications, three quoted requests with unmeasured reply quality, and three reply-generation requests. [Confirmation results](evidence/milestone-11/confirmation-comparison-results-2026-10-01.json) retain failures; the dataset differs from v2, so percentages are not a paired before/after estimate.

| Arm   | Unambiguous actions | Required clarifications | Reply generation | Measured passes / failures | Unmeasured |
| ----- | ------------------- | ----------------------- | ---------------- | -------------------------- | ---------- |
| B     | 10/12               | 6/6                     | 3/3              | 19 / 2                     | 3          |
| C     | 10/12               | 3/6                     | 3/3              | 16 / 5                     | 3          |
| D     | 11/12               | 3/6                     | 3/3              | 17 / 4                     | 3          |
| D-5.6 | 11/12               | 4/6                     | 3/3              | 18 / 3                     | 3          |

Previous-session replacement passed 1/3 in B, 3/3 in C, 2/3 in D (one invalid provider output), and 2/3 in D-5.6. Current-session transcript copying and document closure passed all repetitions in all arms. Undo passed 3/3 in B/D/D-5.6 and 1/3 in C. C and D arbitrarily styled a duplicate target in all three repetitions; D-5.6 had one invalid output and one missing clarification. These remain unresolved and prevent claiming a reliable repair. No further paid tuning was performed.

Each Jev arm directly handled three of 12 unambiguous actions (25%), all passing. No held-out duplicate clarification was directly admitted by the new Jev capability: its confidence gate fell back. The mechanism's unit tests pass, but this experiment does not establish useful live admission coverage or a general intelligence advantage. Keep all default Jev flags off and use previews only for QA on a dedicated canvas.

Confirmation metering totaled $0.2071017 known usage plus $0.0218358 conservative unknown usage = $0.2289375 before cent rounding. [Accounting reconciliation](evidence/milestone-11/followup-accounting-reconciliation-2026-10-01.json) verifies both follow-ups settled: no pending units, unfinished attempts/batches or day reservations. The shared October 1 ledger is $16.21/$20, including earlier experiments and cent rounding; the caps were not increased.

## Local verification

The latest complete local suite passed 664 tests with 11 skipped; 123 test files passed and three were skipped. TypeScript and lint passed. The conditional transcript/clarification repair passed 46 focused tests before the full run. The experimental preview uses the normal Netlify Next.js adapter build. No commit, PR, production publication, provider adoption or closure is recorded.

## Live preview checks

All four experimental manual deployments are ready, built through the normal Netlify Next.js adapter: [B](https://m11-followup-b--thinking-canvas.netlify.app/app), [C](https://m11-followup-c--thinking-canvas.netlify.app/app), [D](https://m11-followup-d--thinking-canvas.netlify.app/app) and [D-5.6](https://m11-followup-d56--thinking-canvas.netlify.app/app). [Deployment evidence](evidence/milestone-11/followup-preview-deploy-2026-10-01.json) records exact IDs, source hash, branch-deploy metadata, no commit reference and no production publication. These builds use the uncommitted milestone workspace; the evaluated-file hash is not an exact Git commit. A failed C upload using raw Next output was canceled and replaced by a successful adapter build.

Voice is enabled only on the experimental deployments, with exact permitted origins and the existing shared allowance. B/C keep Jev disabled; D/D-5.6 enable the experimental capabilities only on those deployments. [Production verification](evidence/milestone-11/followup-production-check-2026-10-01.json) confirms the previously published deployment and commit remain unchanged. Local voice-testing, Jev and clarification flags remain unset/default false; `.env.local` is ignored and mode 600.

The protected workspace remains at sign-in in the Codex browser. A sign-in handoff is pending; no microphone session was started. Authentication, microphone access, participant speech, hosted persistence/render acknowledgment and owner listening acceptance are not inferred from a successful build.

Use a dedicated QA canvas. Record requests, expected/observed results, exact deploy/arm, existing object/document IDs only in private application state, and count each pass/fail separately. Do not save microphone audio or participant transcript payloads in the repository. Browser/server timestamps are different clocks; uncorrelated speech/render intervals remain unmeasured.

Start with select/open/close, one palette change followed by undo, exact transcript save, duplicate-name clarification with no edit, reply-only versus saved-document generation, and a single goodbye followed by quiet/disconnect. Include resumed work during closing and a final save before farewell. Full acceptance still requires the plan’s paired action and ending/continue trial counts, rollback checks and owner decision.

## Credential handling incident

A process-status command unexpectedly emitted full npm process titles containing the three deployment credentials. The values are not repeated or saved here. Further process-title inspection stopped, and deployment output is sanitized. Rotation of the OpenAI, TypeSafe and Supabase service-role credentials, with dependent local/hosted configuration updated, is required as a follow-up; no rotation is claimed.

## Prioritized microphone smoke follow-up

The owner chose six short scenarios instead of the full acceptance matrix. [Live smoke record](milestone-11-microphone-smoke-2026-10-01.md) reports B-preview selection, spoken correction and undo passed with unchanged perceived latency. Duplicate-name clarification safely left both notes unchanged, but the participant’s clarified left-choice execution failed twice. This is a separate continuation regression; its cause is unresolved. Previous-session transcript saving subsequently passed functionally; the final save/farewell scenario failed, with no Final Note or new delegation/run recorded. Resumption during farewell could not be tested. The six-scenario smoke has four functional passes, one partial failure and one failure. No live Jev comparison or acceptance-gate completion is inferred.

## Late live-test budget diagnosis

The D-5.6 selection attempt stalled before any backend delegation or Jev action. Read-only hosted verification proves its 135-cent reservation was below the 155-cent combined task/termination admission floor. Recent B stalls, including final-save attempts, reserved 141/154/148 cents and were also ineligible. Voice startup currently permits these sessions; missing actionable-budget feedback is a confirmed integration/UX defect. The actual live error response and sole cause of conversational silence remain unobserved. This evidence does not show a Jev model failure or a latency improvement. [Live evidence](milestone-11-microphone-smoke-2026-10-01.md) preserves original observations and the corrected allowance statement. Caps and protected headroom remain unchanged; the comparison needs sufficient reservation after the Pacific-day reset.

2026-10-04 owner disposition: continue approved preview trials with existing credentials; guide rotation of all three keys and replacement in local/deployed configuration before milestone closeout. Rotation remains outstanding. The next deployment uses in-memory CLI arguments rather than keys in operating-system process arguments and redacts captured logs.
