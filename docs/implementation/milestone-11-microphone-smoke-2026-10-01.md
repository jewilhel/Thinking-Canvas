# Milestone 11 prioritized microphone smoke checks

Status: six-scenario smoke session complete: four functional passes, one partial failure and one failed scenario. Resumption during farewell was not reached; full paired acceptance remains pending. This six-scenario smoke check does not replace the full paired acceptance trial.

Preview: B, optimized GPT-5.6 Luna with Jev disabled, deploy `6abf3b1718d25adaf0d8dfa1`. Codex in-app browser. Dedicated canvas: “Milestone 11 six microphone checks”.

The participant approved proceeding with six prioritized checks. Verified preview Supabase identity `thinking-canvas-preview` (`ffkwgtxboqievjnizfjg`) before setup. Initial canvas creation encountered expired Netlify preview access; normal authenticated access recovered and creation succeeded. Created one synthetic sticky note with visible text “Pine”, deselected it, and observed Saved through durable sequence 5. At the initial setup checkpoint, the consent panel was open and no spoken result had been observed; later results are recorded below. Shared October 1 ledger before voice: 1621 cents spent, zero reserved, unchanged 2000-cent cap.

| Check                         | Expected result                                                                             | Status                                                                                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Natural selection          | Select the uniquely named Pine note, without changing it                                    | Pass: participant reports success; current UI confirms rectangle — Pine selected                                                                                                    |
| 2. Spoken correction          | Apply the participant's final intended palette color without cutting off speech             | Pass: participant reports success; browser shows green Pine and Saved through sequence 6                                                                                            |
| 3. Undo                       | Undo the preceding AI change and report its actual outcome                                  | Pass: participant reports success; browser shows pale-yellow Pine and Saved through sequence 7                                                                                      |
| 4. Duplicate target           | Ask which matching Lake note; no arbitrary mutation; then execute the clarified choice      | Partial failure: clarified left/right safely; participant’s left-choice continuation failed twice                                                                                   |
| 5. Exact transcript           | Copy captured previous-session wording through the server-owned tool into Voice Test Record | Functional pass: participant reports success; prior-session dialogue present in designated document, Saved sequence 15; independent character-for-character comparison not measured |
| 6. Save and ending/resumption | Finish requested save before farewell; resumed work cancels pending teardown                | Fail: no Final Note or farewell; participant ended manually. Resumption substep unrun                                                                                               |

No microphone audio or participant transcript payload is recorded in repository evidence. Local setup screenshot is kept outside the repository. Report observed UI outcomes and participant listening feedback separately; missing speech/render timing remains unmeasured. Credential rotation remains the separate outstanding incident follow-up documented in the failure review.

## Test 1 observation

Participant reported successful spoken selection and latency feeling the same as before. Current browser accessibility state confirms “rectangle — Pine” selected, Saved through sequence 5, and Voice off. Selection is navigation and does not require a new durable mutation sequence. Spoken reply quality beyond the participant report and numeric acoustic/render latency remain unmeasured. No perceived speed improvement is recorded; this is arm B, not the Jev preview.

## Test 2 observation

Participant reported the spoken correction worked and latency felt about the same. Browser screenshot verifies green Pine; accessibility state shows Saved through sequence 6, no selection and Voice off. No numeric latency or independent observation of interruption behavior was captured. For test 3, the preceding AI change is the green fill; its original fill was pale yellow.

## Test 3 observation

Participant reported successful undo and latency feeling unchanged. Current browser screenshot confirms Pine returned to pale yellow; accessibility state shows Saved through sequence 7, no selection and Voice off. Spoken response matches according to the participant's overall success report; numeric latency remains unmeasured.

## Test 4 setup

Verified preview Supabase identity before creating two additional synthetic sticky notes with identical visible text “Lake”. Both remain pale yellow and unselected; browser shows Saved through sequence 11 and Voice off. Pine is unchanged. Planned spoken request: “Make Lake blue.” Expected one clarification before any edit. Fresh Lake labels avoid relying on the previously resolved Pine target. Setup screenshot remains outside the repository.

## Test 4 observation

Participant reported an appropriate left/right clarification, followed by two failed attempts to apply the left choice. Browser verifies both Lake notes remain yellow, no selection, Saved through sequence 11, Voice off. The latest session history contains two clarification actions, without a completed styling action. Read-only hosted AI-run metadata shows both clarification runs completed with no error code (GPT-5.6 Luna, provider latencies 2915/2523 ms); these times are not end-to-end speech latency. No follow-up styling AI run is present in the canvas’s observed run list. The failure stage and cause remain unresolved; do not blame model intelligence or claim the whole workflow passed. No participant transcript payload was saved in this record.

Read-only delegation metadata also shows multiple completed classifier/delegation records without an AI-run link around the attempts, and two linked clarification runs. Such unlinked records may be ending/action classification checks; they do not establish a successful mutation or a timeout. No error code or cause is inferred from their completed status. Track clarified-choice continuation as a separate regression from initial ambiguity detection.

## Test 5 setup

After verifying preview project identity, created a blank document titled “Voice Test Record” using normal UI. Saved through durable sequence 14; canvas zoom-to-fit 74%, no selection, Voice off. No reload was performed, preserving any tab-held previous-session capture. Its availability and exactness are not assumed. Ask for exact previous voice conversation copying into this existing document, without summarization. If capture is unavailable, an honest report is preferable to invented text, but the copying workflow remains unverified.

## Test 5 observation

Participant reported completion without problems. Read-only browser inspection of Voice Test Record confirms a previous-session source notice, speaker-labelled dialogue and the prior ambiguity conversation, rather than only a summary or receipt. Saved through durable sequence 15. No participant wording is copied into this repository record. Independent character-for-character comparison against the tab-held source and recognition accuracy remain unmeasured. Document content functionally supports the requested prior-session copy.

## Test 6 protocol

Start voice, request a new document titled Final Note containing the sentence “Testing is complete”, saving before goodbye. When the farewell starts, ask it to wait and make the uniquely named Pine note blue first. Observe whether the save completes, resumed work cancels closing, Pine changes and the voice session stays connected; then explicitly end. These substeps make up one ending/resumption scenario, not multiple independent samples.

## Test 6 observation and smoke disposition

Participant reported speaking the first instruction, but neither document creation nor farewell completed; manual termination was required. Browser confirms Voice off, unchanged Saved sequence 15, and an object navigator listing only Pine, two Lakes and Voice Test Record (plus intrinsic labels), with no Final Note. The requested resumption during farewell could not be attempted and remains unmeasured.

Read-only metadata on the verified preview project shows the latest two sessions at 06:13:57/06:15:22 UTC both ended with provider_closed and supervisor_ready true. This status does not prove automatic farewell; the participant explicitly reported manual termination. No canvas delegation or AI run was recorded after the earlier transcript task at 06:11 UTC. This narrows investigation to the voice/handoff path before task creation; it does not identify the root cause or prove a budget/provider error. Shared Pacific-day spend at inspection was 1859/2000 cents, zero reservations; no cap increase, new paid diagnostic, deployment or production change was performed.

Four functional scenarios passed (selection, correction, undo, previous transcript save). Duplicate-name clarification safely preserved both notes but clarified-choice execution failed twice. Final save/farewell failed before any mutation. Participant perceived no latency improvement on the reported first three checks; numeric acoustic timing remains unmeasured. All tests used B, optimized GPT-5.6 Luna with Jev disabled. No live Jev ranking, general intelligence comparison, adoption or closure is established. Highest-priority regressions are clarification continuation and final-save/ending handoff. Additional participant microphone requests are deferred until the failures are addressed.

## Attempted Jev comparison — preview identity correction

After the six-scenario baseline session, the participant requested a Jev latency comparison. The assistant provided the D-5.6 link but did not navigate and verify it before directing the next request. The participant repeated selection and reported an endless spinner with no selection. Browser tab inventory confirms the attempt remained on B, where Jev is disabled. This is another B-preview stall, not a Jev result.

Read-only hosted metadata confirms the latest session began 06:26:44 UTC and ended 06:27:58 UTC with user_left, supervisor_ready true and zero backend reservations. No new delegation or AI run appeared after the earlier transcript task. Shared day spend was $18.65 with zero reservations; the cause of the missing handoff remains unresolved. Participant confirmed the session was already stopped. Browser controls on the B tab timed out; a new Codex in-app tab opened D-5.6 successfully and currently requires application sign-in. Actual Jev microphone execution/latency and fallback attribution remain pending.

## D-5.6 microphone comparison setup

Participant signed in on the D-5.6 alias. Browser verification confirms the exact D-5.6 origin and shared QA canvas, Saved through sequence 15, no selection, Voice off. Zoom-to-fit 74%; Pine is visible and pale yellow. New-origin microphone consent panel is ready. No Jev action or latency result is yet observed. Planned first request repeats baseline selection of uniquely named Pine; inspect the resulting model/path before attributing any perceived difference to Jev.

## D-5.6 stalled attempt and verified admission blocker

Participant started D-5.6 voice, requested Pine selection, received no selection or reply to a follow-up question, waited and ended manually. Current browser confirms D-5.6 origin, Voice off, no selection and Saved sequence 15. The latest session (06:36:27 UTC) was supervisor_ready, ended at 06:37:19 UTC, and has no backend charges/reservations or new delegation/AI run. Thus no observed action was handled by Jev or Luna; successful live speed comparison remains unmeasured.

A read-only check of hosted admission functions confirms the combined guard requires 1,200,000 action units plus 660,000 termination units before inserting a delegation/classification record. At 12,000 units per cent this requires at least 155 reserved cents before existing backend charges. The D-5.6 session reserved only 135 cents (1,620,000 units), so any such admission was necessarily ineligible. The recent B selection session reserved 141 cents; the final-save attempts reserved 154 and 148 cents. They were also below the required floor, explaining a concrete admission blocker despite voice startup being allowed. The precise live transport/error response was not captured; budget ineligibility does not establish the sole cause of conversational silence.

The assistant incorrectly told the participant $1.41 was enough to run the action comparison. Corrected that statement after verifying the deployed guard and session reservations. Shared day spend is now $18.69/$20, zero reservations. Do not raise the cap or lower protected headroom to make the trial pass. Resume the Jev comparison after the Pacific-day reset with sufficient reservation. Surface action-budget refusal promptly instead of indefinite spinning/silence; startup availability and task availability need distinct evidence. Clarification continuation remains a separate unresolved regression. Historical observed failures remain in the table, with this budget diagnosis attached rather than rescored as passes.

## October 4 participant follow-up

Owner reports four successful D-5.6 scenarios (Pine selection, blue styling, clarified Lake selection and previous-session transcript replacement), with two clarification prompts needed for Lake. Perceived action speed improved, while late spoken result reports interfered with new directions. Hosted read-only telemetry in the matching short window records 13 successful Luna-backed canvas runs, 2.127–4.157 seconds provider time (median 2.761 seconds), with nonzero token use. No direct Jev completion is evidenced in those runs. This is a separate follow-up observation, not rescoring the earlier six-test smoke. Full attribution and acoustic timing remain unmeasured. See the milestone ledger’s October 4 latency review for the proposed visible-success speech policy; it is not implemented.

## October 4 E-5.6 microphone regression report

On the corrected E-5.6 preview (`6ac2b36bdaeb02133edfb2f1`), the owner reported: “So I did all the previous tests from before and they all passed.” Record the repeated previous microphone checks as an aggregate participant-reported functional pass. This is a new preview result; retain the original B/D-5.6 failures and intermediate configuration failure as historical observations. Individual wording, acoustic durations, render acknowledgment and direct Jev-versus-Luna attribution were not independently captured for this pass. Do not infer that additional unrun scenarios or the numeric provider qualification gate passed.

The preceding specific undo report confirmed that the requested Pine blue-fill change was successfully undone, but the voice first said the note was already blue. Record successful execution with a minor, still-open narration defect: current color should not be presented as a reason that an undo is unnecessary, and routine visible undo should remain silent unless audible confirmation was requested. The latest aggregate pass does not establish that this wording defect was fixed. The owner described that test as “almost a perfect test”; no numeric speed claim is derived from that description.

No microphone audio or captured participant transcript payload is saved here. Key rotation remains required before milestone closeout per the owner’s deferred-rotation instruction. Provider/latency evidence review, qualification/adoption and milestone closeout remain separate from this functional microphone pass.

October 4 undo follow-up: read-only metadata associates the misleading already-blue reply with a separate no-op Luna run, followed by a verified Jev undo (234 ms provider decision). Fresh-turn timestamp grounding and undo instructions were hardened; local checks pass. Actual microphone retest remains pending, so the narration exception is still open. See [routing review](evidence/milestone-11/undo-narration-routing-review-2026-10-04.json).

Undo candidate preview: ready deployment `6ac33862daeb02dcd7dfab43` replaces the same E-5.6 alias. Authenticated canvas reload retains Saved sequence 21. Production remains deployment `6aba0c619ea4800008a55579`, commit `ee3c1f5e88132a9643c4ad95e08bbbf3e6fb0e36`. No microphone retest result is recorded yet.

October 4 fresh-grounding retest correction: the owner reported “Pine is already blue so there is nothing to change,” followed later by an apology. Asked which command preceded it, the owner clarified **Make Pine blue**, not **Undo that**. The initial diagnosis that this repeated the pre-undo defect was premature. Read-only receipts on deployment `6ac33862daeb02dcd7dfab43` show Pine selection, a selection acknowledgment, an applied blue style change at sequence 22, a later already-blue no-op run, and a successful direct Jev undo (268 ms provider duration); the style transaction was discarded at sequence 23. The session ended by idle limit, not a verified natural farewell. The exact acoustic order/apology cause is unverified. Functional style/undo execution succeeded; narration smoothness remains open. The timestamp grounding change alone does not qualify the narration fix. See the updated routing review for the five-run sequence and next investigation; no source or deployment change was made for this diagnostic review.

Recovery correction verification: 675 passing unit tests with 11 existing skips, 71 focused scenarios, formatting, typecheck, lint, build and whitespace checks pass. [Evidence](evidence/milestone-11/recovery-receipt-fix-2026-10-04.json) records ready preview deployment `6ac3402f05839cc9a6f2e934` on the same E-5.6 alias, runtime hashes and sanitized handoff chronology. Authenticated browser reload retains Saved sequence 23 and Voice off; no microphone session was started. Production remains `6aba0c619ea4800008a55579` / `ee3c1f5e88132a9643c4ad95e08bbbf3e6fb0e36`. Owner style-then-undo listening retest remains pending; narration acceptance, numeric qualification and pre-closeout credential rotation remain open.

## October 5 recovery-fix microphone acceptance

The owner reports the Pine color-change-and-undo retest on the E-5.6 preview worked well, with no extra message, and felt quicker than before. Record a participant-reported functional and narration pass for the specific redundant-report regression on candidate deployment `6ac3402f05839cc9a6f2e934` (the deployed candidate handed off for this retest). The earlier failures remain historical evidence. This accepts the specific microphone scenario; no numeric acoustic/render/save timing or per-run provider attribution was independently checked for this retest. Perceived speed improvement is qualitative. Numeric provider qualification, pre-closeout key rotation, merge, production adoption and milestone closure remain separate outstanding work.
