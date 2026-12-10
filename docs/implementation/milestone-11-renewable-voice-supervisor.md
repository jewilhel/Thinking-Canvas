# Milestone 11 amendment — Renewable voice supervision and optional conversation timeout

Status: Closed — accepted preview; unmet formal qualification deferred to Milestone 14 by owner on 2026-12-10.

**Closure disposition:** [Owner-approved closure record](milestone-11-closeout-review-2026-12-09.md) and [Milestone 14 qualification transfer](milestone-14-m11-qualification-backlog.md). Earlier pending statuses/checklists below are historical where superseded; unchecked unproven gates are not certified by closure. No M11 production feature release or merge is implied.

Master plan: [Thinking Canvas implementation plan](../../thinking-canvas-implementation-plan.md)\
Related approved work: [OpenAI Decisions and custom voices](milestone-11-openai-decisions-and-custom-voices.md)\
Plan owner: Product owner\
Last updated: 2026-12-10

## Goal and user-visible outcome

Keep a conversation running across Netlify background-worker renewals without restarting the microphone, recreating the active OpenAI voice session, playing a greeting, announcing a worker change or losing the current conversation. Keep the supervisor on Netlify; add no hosting service.

Add a per-canvas **Conversation timeout (minutes)** field in Voice settings. Blank is the default and means no application conversation time limit. Entering `10` begins the natural wind-down ten minutes after the conversation originally started, following that canvas's Goodbye prompt. Worker renewal does not reset this clock. Idle timeout remains a separate setting.

This is a proposed implementation, not a claim of seamless operation. Renewing our worker cannot extend an OpenAI session beyond its provider-enforced expiration. Discover and honor that expiration independently; do not label a provider limit an application timer or promise unlimited provider sessions.

## Requirements covered

| Master requirement                                             | Responsibility                                                                                                                           |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| FR-009 — AI live voice                                         | Preserve the existing media connection and conversational context during worker turnover.                                                |
| FR-011 — Type during voice; FR-012 — AI works while speaking   | Canvas edits, speech and delegated work continue during renewal.                                                                         |
| FR-015 — One primary AI; FR-022 — Adjustable authority         | Only the current authorized worker may dispatch effects; renewal grants no additional canvas authority.                                  |
| FR-068 — Atomic AI-turn undo; FR-069 — Conversational revision | Retain undo/history, clarification, pronoun and selected-object targeting.                                                               |
| FR-094 — Reliable conversational ending                        | Preserve final-save ordering, farewell state and cancellation of ending when work resumes.                                               |
| FR-095 — Saved and scripted voice selection                    | Keep the active built-in/custom voice and script context; renewal does not resolve a new voice.                                          |
| FR-096 — Renewable voice supervision and optional timeout      | New proposed requirement: renewal, blank default, per-canvas persistence and independent conversational clock.                           |
| PD-007 — Performance budgets; PD-008 — Voice data              | Measure renewal behavior; retain content-free diagnostics and avoid durable transcript/audio storage.                                    |
| PD-024; PD-025; PD-026                                         | Apply the owner's October 22 removal of application spending caps to new active voice, preserving prior accounting and provider history. |
| AS-010 — Long voice conversation and optional timeout          | Proposed authenticated preview scenario covering multiple renewals, controls, context and timeout isolation.                             |

## Current evidence and unresolved feasibility

- The deployed E56 preview uses a single Netlify background worker, a server sideband attached to the OpenAI session, and the browser's independent WebRTC media connection. The current worker has one-time heartbeat admission, always closes the provider session on cleanup, and schedules a ten-minute wind-down/twelve-minute deadline. Those behaviors must change together.
- Netlify documents a fifteen-minute maximum for a background invocation. Reinvoking the function is not sufficient: it currently refuses an already-claimed session, and a departing worker would hang up the call.
- OpenAI documents attaching a sideband to an existing session without another `session.start`. The inspected sideband reference says attachment does not replay earlier events. Therefore a blind disconnect/reconnect can lose delegated requests even if audio continues.
- Two no-microphone/no-audio synthetic checks were run before the owner requested this review gate. Neither established overlap; the second recorded HTTP 503 on the first sideband attachment to a primary-WebSocket-created session. Both primary sessions closed and reported zero audio seconds. This does **not** establish that overlap is unsupported for our WebRTC-created sessions, and is not a passing renewal test. Zero audio seconds is not a claim of zero billed creation cost. No participant content or canvas operation was sent.
- The spending-policy slice is prepared locally: `20261022231710_owner_managed_voice_usage.sql`, 837 unit/component passes, 18 SQL checks, typecheck/lint/build passes. It has not been applied to the hosted preview or enabled there. That work is a prerequisite, not renewal implementation.

Evidence: [first check](evidence/milestone-11/worker-renewal-provider-spike-2026-10-22.json), [second check](evidence/milestone-11/worker-renewal-provider-spike-2-2026-10-22.json), [local spending-policy verification](evidence/milestone-11/owner-managed-usage-local-2026-10-22.json).

## Decisions and scope for approval

| Decision           | Proposed choice                                                                                                                                                                                                        | Status                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Hosting            | Keep workers on Netlify and voice on the same OpenAI session.                                                                                                                                                          | Explicit owner constraint.                                 |
| Conversation timer | Blank default; optional positive whole minutes, saved independently per canvas; changes apply to the next conversation.                                                                                                | Owner requested; detailed behavior awaits this review.     |
| Wind-down          | At the selected minute, use the Goodbye prompt and allow final thoughts. Permit up to two minutes of closing grace, then end politely. Required final-save ordering and explicit participant stop still apply.         | Proposed detail for approval.                              |
| Worker schedule    | Start a replacement around minute nine; aim to finish control transfer by minute eleven. Keep time for bounded retry/drain before Netlify termination. Timing is internal, not a conversation deadline.                | Proposed; tune from measured setup time.                   |
| Spending           | New active voice uses owner-managed OpenAI spend controls; no shared $20 admission or financial exclusivity. Keep estimates/history and explicit unknown/final status. Do not change OpenAI billing settings.          | Direction approved; hosted migration approval outstanding. |
| Failures           | Retry renewal while the current worker is healthy. Never permit two effect owners. If safe supervision cannot be maintained, explain the interruption and close safely rather than leave an unsupervised canvas agent. | Proposed; failure transparency is required.                |
| Native Decisions   | Keep the renewal design compatible with native events. Native handoff remains a separate unfinished slice of the existing approved plan; it is not implemented or qualified by this amendment.                         | Existing approved direction preserved.                     |

## Technical approach

### 1. Verify the actual WebRTC sideband contract first

Before writing the full renewal path, test our actual WebRTC-created session shape with two server sidebands. Confirm overlapping observation, an acknowledged ordering marker visible to both observers, continued primary media after old-sideband detach, and usable provider expiration metadata. Do not send a second `session.start`, greeting or close command while renewing.

Proposed paid feasibility allowance after implementation-plan approval: at most three synthetic sessions of up to thirty seconds each, no personal data and no microphone, no automatic session-creation retry. Record invocation count, provider IDs/usage metadata and results without storing SDP, credentials, audio or transcript text. This allowance is an intentional finite test batch, not a reinstated user spending cap. Stop and report unresolved transport/account capability if overlap or reliable event ordering cannot be established. Do not substitute a new voice session or another hosting service and call it seamless worker renewal.

### 2. Separate conversation, provider session and worker lease

- **Conversation:** stable application identity, original start time, optional timeout and current settings. The browser's transcript/timing remain associated with it.
- **Provider session:** unchanged OpenAI session ID and unchanged browser WebRTC connection during a worker renewal. Obtain its actual expiration from provider metadata.
- **Worker lease:** short-lived server control owner with an unpredictable token, increasing generation, heartbeat and a replacement-readiness state. The fifteen-minute invocation lifecycle is internal.

An optional conversation deadline and provider expiration must never be inferred from a worker lease. Remove the fixed conversational goodbye from the renewable path. Do not run a worker past Netlify's supported lifetime or rely on automatic platform retries as a renewal protocol.

### 3. Prepare a replacement while the current worker remains active

The trusted current worker requests one replacement invocation through the existing signed internal endpoint. The replacement attaches as a **standby observer**, buffers relevant provider events, establishes readiness and cannot execute tasks, greet, report results, append conversational instructions or close the session.

Use an explicit provider-acknowledged event boundary, after feasibility verification, to divide events handled by the old owner from events buffered by the replacement. Do not use independent local timestamps as a substitute for stream ordering. A probe must not generate speech or suppress a real acknowledgment; test any effect of the chosen command on pending acknowledgments before adopting it.

Wait for in-flight mutation work and reporting acknowledgments to settle before transferring ownership. Prepare early enough to retry if a natural transfer point is delayed. Speech alone must not prevent renewal: its media path is independent. Do not serialize an AbortController, Promise, active mutation or half-sent report as if it were completed.

### 4. Transfer bounded application state without durable conversation storage

Preserve the full state needed for continuity, including:

- Current scoped settings/source snapshot, visible-only mode and latest verified scene/view revision; expired view evidence remains expired.
- Recent bounded transcript fragments, their original event IDs/offsets, consumed boundaries and pending clarification.
- Last conversational target IDs and manual/multiple selection context; keep canonical canvas state/undo in their current stores.
- Task deduplication, confirmed outcome receipts and pending reporting state; do not replay completed commands.
- Ending-observer turn versions, farewell/quiet state and original timeout/wind-down progress.
- Cumulative usage observation, whether usage is final, last activity and mute state, cancellation/description control cursors and timing correlation.

Proposed transport: an authenticated server-only ephemeral Supabase Realtime control channel, with a versioned, size-bounded encrypted state envelope and transfer receipt. Do not write transcript-bearing state to Postgres, logs, invocation request bodies, localStorage or diagnostic artifacts. Reject old generations, invalid signatures, unexpected recipients and oversized/incomplete snapshots. Audio is never transferred. Confirm broadcast delivery/retention semantics before adopting this mechanism; if it cannot meet these requirements, return with the precise issue rather than persist conversation content without approval.

The standby buffers events before the boundary and after it, restores state exactly once, discards only events demonstrably already covered by the checkpoint, then processes the remainder in order. Buffer overflow or a missing boundary is a failed transfer, not permission to silently discard a request.

### 5. Atomically transfer effect ownership

Use a row-locked compare-and-swap RPC to commit ownership only after the replacement has received and validated state in memory. Check the worker token/generation atomically with each task admission. No old worker may dispatch an effect after losing its lease, including work queued before the transfer.

After successful transfer, the old worker detaches and cleans up **only its own sideband, timers and subscriptions**. It must not call session close/hangup, finish the application conversation, cancel the successor's work, overwrite its heartbeat or release shared session state. Stale platform retries must fail their claim harmlessly.

Before commit, a failed replacement can be abandoned and the original worker can resume buffered events. After commit, an old worker cannot reclaim itself on a timeout; recovery must respect the current generation. Explicit stop, lost access, provider closure and failed supervision still trigger the normal authorized ending path.

### 6. Optional Conversation timeout control

- Label: **Conversation timeout (minutes)**; empty input means `null` and displays a short “No conversation time limit” explanation.
- Accept positive whole minutes; reject zero, negatives, nonfinite/overflow values and malformed input. Do not silently turn a blank field into zero or ten.
- Store the value with this canvas's voice settings. Older saved settings without the field migrate to blank without changing prompts, voice or other canvases.
- Apply a changed value on the next conversation, matching existing settings behavior. Reset prompts does not reset it; a future explicit reset-all action is out of scope.
- Retain the original conversation start, requested timeout, wind-down state and grace deadline through every renewal. A short test worker lease must not shorten a longer configured conversation.
- Entering `10` starts wind-down at ten minutes, then uses the canvas Goodbye wording and the proposed two-minute closing grace. Blank schedules no conversational goodbye at renewal.
- Explicit stop, satisfied scripted ending and idle timeout continue to work. Provider expiration is handled separately and transparently; do not promise continuation beyond it until separately implemented/verified.

### Service tooling and environments

| Surface                      | Purpose and boundary                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Official OpenAI/Netlify docs | Verify attach/expiry/event and invocation contracts; no billing administration.                                                                                                                     |
| Supabase CLI + Docker        | Create/test versioned lease and accounting migrations, races, privileges and RLS locally.                                                                                                           |
| Connected Supabase plugin    | Verify `thinking-canvas-preview` / `ffkwgtxboqievjnizfjg` / `us-west-1` before each hosted operation. Read-only inspection first. Exact hosted writes require separate approval after local review. |
| Netlify plugin/CLI           | Inspect fixed site `f9d33c05-2c29-4b38-8b39-d7e1c39bee72`; deploy only the reviewed E56 preview. No production or service migration.                                                                |
| Codex in-app browser         | Settings review and owner-run microphone acceptance. The implementing agent does not start the microphone.                                                                                          |

## Database and security changes

Prepare additive lease-generation/readiness/heartbeat metadata and service-only claim/ready/commit/release/task-admission RPCs after the feasibility slice. Reuse current authorization checks. Keep RLS and existing task uniqueness; never expose lease tokens or snapshot data through participant APIs. Add optional timeout/start/deadline metadata only where required, preserving existing charged records and accounting versions. Bind internal invocation signatures to session, generation, recipient and request purpose; reject replayed/expired requests.

Review the already-prepared financial migration alongside the new exact lease migration. Test them together and against legacy session finalization. Make deploy configuration explicit so an older worker cannot accidentally run a renewed session under legacy cleanup rules. Enable renewal only for a protocol version supported by both frontend and worker.

No hosted migration, membership/RLS weakening, key rotation, account administration or billing-control change is authorized merely by approving this plan. Those exact artifacts/actions come back for separate approval. No rollback deletes history or transcript-bearing records. Disable renewal for new conversations to roll back; allow already-active supported generations to finish safely rather than downgrading them mid-transfer.

## Ordered task checklist and vertical slices

- [x] **A — Transport feasibility (bounded transport checks only).** Execute the approved finite no-audio checks; establish overlap, ordering, detach behavior and provider expiration. Stop on a concrete incompatibility.
- [ ] **B — Lifecycle and fencing.** Implement/test conversation vs lease metadata, signed claim/readiness/commit, stale-worker rejection and feature-version gates. Verify no duplicate effects under races and platform retries.
- [ ] **C — State and event handoff.** Add explicit export/import contracts and ephemeral authenticated transfer; test pending clarification, targets, instructions, ending, view freshness, usage and event coverage. No persistence of conversation content.
- [ ] **D — Worker integration.** Prepare/activate successor, retire old attachment without hangup, retain the browser peer connection and all stop/access checks. Preserve normal failure cleanup when renewal fails.
- [ ] **E — Optional timeout UI.** Add blank-by-default per-canvas control, backward-compatible save/load, original-start deadlines, independent wind-down and accessible help/validation.
- [ ] **F — Spending prerequisite and hosted review.** Verify the prepared owner-managed financial slice with renewal, regenerate relevant types, run full checks and present exact hosted artifacts for separate approval.
- [ ] **G — Preview and acceptance.** Deploy behind an explicit preview-only flag, test accelerated rollover first, then owner-run conversations exceeding the real worker lifetime. Record evidence and remaining limits before adoption.

These are dependency slices, not PR authorizations. A must pass before committing to C/D. No new service, PR, merge, production deploy or milestone closure is included.

## Automated and manual verification

Run `pnpm typecheck`, `pnpm lint`, changed-file formatting, `pnpm test`, `pnpm build`, `git diff --check` and local SQL/RLS tests for the exact migrations.

Use fake clocks and controlled two-worker event streams to cover:

1. One current lease, duplicate start/retry, abandoned standby, denied ownership, expired signature, forged recipient, stale generation and user permission revocation.
2. Boundary events observed in different wall-clock order; fragments arriving during checkpoint transfer; deduplication and no lost delegation before/after the boundary; invalid snapshot and buffer overflow.
3. First worker busy with an edit/final save; settlement before transfer; old worker cannot mutate or close after commit; no double report or re-execution on replay.
4. Lost preparation invocation, sideband attach failure, delayed readiness/receipt, dropped ephemeral message, failure just before/after commit and bounded safe teardown before worker death.
5. Continuous input/output audio during turnover, original peer connection/voice unchanged, no greeting or farewell caused by renewal, no renewal probe suppressing useful acknowledgment.
6. `it`/`them`, selected objects, palette fill/outline, repeated undo, clarification, view changes/out-of-view scripts, custom voice, conditional ending, final-save/farewell and resumed work.
7. Blank timeout through at least two worker renewals; `10` winds down at minute ten from original start; timeout shorter/longer than a lease; changed settings apply next conversation; canvas B and prompt resets do not change A's timeout.
8. Original/legacy session cleanup and historical accounting unchanged; new sessions are not rejected by the old $20 threshold; usage final/unknown metadata remains explicit.

Preview acceptance:

- First run accelerated renewals with synthetic events or an owner test session so failures do not consume a long review slot. Accelerated timing is test-only, recorded and disabled for ordinary use.
- Then an owner-run blank-timeout conversation of at least twenty-five minutes with at least two measured real renewals, provided OpenAI's actual session lifetime permits it. Include speech and at least one canvas action around each transfer; confirm browser media connection/session ID remain unchanged.
- In a separate session, set timeout to ten minutes and confirm gentle wind-down/grace at the intended time. Restore blank explicitly for subsequent untimed sessions.
- Preserve captions until the owner saves them. Retain content-free lease/transfer timestamps, event counts, stale rejection counts, call/worker identity correlation and usage estimates; do not store conversation text or audio as evidence. Report audible gaps/repeated words as failures even if metadata says transfer succeeded.

## Risks, mitigations and stopping points

| Risk                                                            | Mitigation / required evidence                                                                                                                                |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overlapping attachment not available for this account/transport | Actual WebRTC feasibility check; no passing claim from docs or primary-only probes. Stop with specific evidence if unsupported.                               |
| New observer misses earlier events                              | Overlap plus verified boundary, explicit checkpoint and event buffering; no assumed provider replay.                                                          |
| State transfer leaks or durably stores conversation             | Server-only ephemeral encrypted channel, bounded schema, no content logs/storage. Review actual retention/access behavior first.                              |
| Both workers execute or hang up the session                     | Database token/generation fencing at admission; quiescent commit; retiring cleanup cannot close provider.                                                     |
| Busy work prevents timely renewal                               | Start well before deadline, drain ordinary work, test sustained speech/actions and explicit safe fallback. Do not claim a failed renewal is seamless.         |
| Provider session expires independently                          | Track provider-reported deadline. Worker renewal solves worker lifetime only; a new provider session would require a separately reviewed continuation design. |
| Preview access/cookie expires mid-conversation                  | Preserve existing access recovery/renewal behavior; do not weaken authentication or transfer browser credentials to another destination.                      |
| Native handoff races with turnover                              | Native slice must use the same generation fence/event boundary and canonical executor when implemented.                                                       |

## Exit criteria

- [ ] FR-096 / AS-010: a verified blank-timeout conversation outlasts Netlify's fifteen-minute invocation limit, crosses at least two real renewals and preserves the same media/provider session without an audible restart.
- [ ] FR-015 / FR-022: no duplicate effects or stale-owner execution/closure in race, crash and retry tests.
- [ ] FR-068 / FR-069 / FR-094 / FR-095: targets, undo, clarification, sources, selected voice and ending remain correct across renewal.
- [ ] Optional timeout is blank by default, independent per canvas, follows the Goodbye prompt, and uses the original start time through renewals.
- [ ] Privacy/ownership tests pass; no transcript/audio is persisted for renewal; no new service is introduced.
- [ ] Exact migrations and preview configuration are reviewed and separately approved before hosted writes. Production remains unchanged.
- [ ] User accepts long-session behavior from the authenticated Codex preview; native handoff and custom-voice creation acceptance are tracked separately.

These add to the existing Milestone 11 exit gate; they do not close or replace it.

## Explicitly excluded work

Moving the worker to another service; extending or bypassing provider-enforced limits; automatic recreation of a voice session without the owner understanding its continuity limits; native Decisions implementation within this renewal slice; human voice calls; durable conversation memory; billing/account administration; removal of authorization/reliability checks; new custom-voice features; production rollout, PR/merge and milestone closure.

## Implementation and verification record

2026-10-22: Owner requested a plan for review before implementation. No renewal or optional-timeout product code/schema has been implemented. Earlier prepared spending-policy code is retained as separate local work and remains undeployed. Two synthetic no-audio feasibility checks above were completed before this new review gate; no further paid checks run while approval is pending. No hosted write, preview deployment, microphone access or production change was made for this plan.

## Sources

- [Netlify background functions](https://docs.netlify.com/build/functions/background-functions/): fifteen-minute invocation lifetime and retry behavior.
- [OpenAI server-side controls](https://developers.openai.com/api/docs/guides/voice-server-controls): attach an existing session and separate media/control paths.
- [Live sideband WebSocket reference](https://developers.openai.com/api/reference/resources/live/sideband-websocket): attach/event/acknowledgment behavior; do not assume historical replay.
- [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations): session context, usage and graceful closure.
- [OpenAI spend limits](https://developers.openai.com/api/docs/guides/spend-limits): owner-managed alerts/enforced limits; not configured by this plan.

## Change record

| Date       | Change                                                                        | Rationale                                                                        | Status                       |
| ---------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------- |
| 2026-10-22 | Draft same-session Netlify supervisor renewal and optional per-canvas timeout | Long conversations without another service or an imposed ten-minute conversation | Awaiting owner plan approval |

## Closure

Closure status: Closed — accepted preview with formal qualification deferred to Milestone 14\
Implementation-plan approval: Product owner, 2026-10-22: “ok, i approve the plan”\
Hosted migration approval: Product owner, 2026-10-22: “yes proceed with both of those”\
Milestone closure approval: Product owner, 2026-12-10: “yes defer and close milestone 11”\
Closed on: 2026-12-10 Pacific\
M11 production feature release/merge approval: Not requested; prior production credential refresh is separately recorded

2026-10-22: Owner explicitly approved this plan in the current chat. Local implementation and the finite feasibility batch may proceed. Hosted writes remain separately gated.

## Local implementation checkpoint — 2026-10-22

The owner approved this plan in the current chat. The initial unresolved primary-WebSocket attachment experiments above are historical; the approved WebRTC experiment establishes transport feasibility for this account. Three synthetic sessions were run, with no microphone or participant content: first WebRTC attachment/marker check failed without a media clock (`context_injection_incomplete`); second passed with synthetic silent media; third passed two attachment turnovers on the same primary session. Each reported fifteen audio seconds and confirmed hangup. The third reported approximately 7,196 seconds until provider expiration. These are short transport tests, not an actual twenty-five-minute application conversation or acoustic continuity acceptance. No additional paid trials were run beyond the three approved.

Local code now contains:

- Explicit worker generation/token claim, standby readiness/withdrawal, atomic commit, fenced task admission and fenced close. A failed standby withdraws readiness; a retired worker cannot cancel or hang up its successor. Mode/version checks keep legacy sessions on their original lifecycle.
- Standby observation with bounded non-audio buffering, provider-acknowledged boundary, encrypted/gzipped bounded checkpoint and authenticated receipt over a private WebSocket Realtime channel. No database broadcast or persisted checkpoint is used. Actual local Docker Supabase WebSocket transfer and receipt passed between two service clients; existing topic policies do not grant participant access to the worker prefix.
- Explicit checkpoint/restore for transcript correlation, queued/de-duplicated requests, target IDs, clarification, scoped instructions, view freshness, completed receipts, ending/farewell state, timing, cumulative usage and activity. Task/ending work must settle before the boundary; post-boundary events are replayed only by the successor, with a bounded pre-commit rollback path.
- Replacement preparation at nine minutes, at most three preparation attempts per lease and a fourteen-minute worker guard, measured from invocation start. A twelve-second frozen-transfer deadline is below the heartbeat watchdog interval. This is internal worker management, not an application conversation deadline.
- Blank-by-default per-canvas Conversation timeout, optional positive whole minutes, independent save/clear behavior and original-start wind-down plus two-minute grace. The UI control is exposed only when renewal is enabled. Untimed conversations show no application countdown; actual provider expiration is retained separately. Idle timeout and participant/scripted ending still apply.
- A stale-worker browser watchdog and normal authorized stale-session DELETE recovery, rather than silently leaving the canvas supervisor absent after an unexpected invocation death.

The exact hosted artifacts for review are [owner-managed spending](../../supabase/migrations/20261022231710_owner_managed_voice_usage.sql), then [renewable workers](../../supabase/migrations/20261022231714_renewable_voice_workers.sql). Both were applied atomically only to the existing local database; no local reset/history repair or data deletion was performed. Local migration history remains previously drifted; unrelated schema/type declarations were preserved. Relevant table/RPC declarations were regenerated from the local schema. The final tests run with fixtures inside rollback transactions.

Read-only hosted inspection reverified `thinking-canvas-preview` in `us-west-1`, confirmed both new admission RPCs are absent, and matched whitespace-normalized hashes of the existing functions against the baseline used to prepare the financial changes. No hosted data or schema write was made. The deployed preview and production remain unchanged.

Verification: 850 unit/component passes, eleven skipped; 32 renewal SQL checks, eighteen financial checks and fourteen custom-voice regression checks pass; typecheck, build, changed-code formatting and diff checks pass. Full lint also passes after a test-only prefer-const correction. See [local verification](evidence/milestone-11/worker-renewal-local-verification-2026-10-22.json), [local channel transport](evidence/milestone-11/worker-renewal-local-channel-2026-10-22.json), [WebRTC probe 1](evidence/milestone-11/worker-renewal-webrtc-probe-1-2026-10-22.json), [probe 2](evidence/milestone-11/worker-renewal-webrtc-probe-2-2026-10-22.json), and [two-boundary probe](evidence/milestone-11/worker-renewal-webrtc-probe-3-2026-10-22.json).

Next gate: separate approval for the two exact hosted migrations, followed by reviewed E56 preview enablement with `THINKING_CANVAS_VOICE_USAGE_POLICY=owner_managed` and `THINKING_CANVAS_VOICE_RENEWAL_ENABLED=true`. Then verify the new control in Codex's browser and run accelerated/full owner acceptance. Native Decisions handoff remains disabled/pending its separate implementation; custom-voice creation acceptance and milestone closeout/key rotation remain separate outstanding work.

## Hosted rollout — 2026-10-22

The owner approved both exact migrations and preview enablement in the current chat. Applied in order to the reverified healthy `thinking-canvas-preview` project (`ffkwgtxboqievjnizfjg`, us-west-1): `20261022231710_owner_managed_voice_usage` and `20261022231714_renewable_voice_workers`. Canonical filenames now match the versions assigned by Supabase; SQL content and approved hashes are unchanged.

Read-only verification confirmed all nine new RPCs are service-role executable and denied to anon/authenticated, session RLS remains enabled, authenticated table writes remain denied, the daily spending CHECK is removed, and legacy/protocol-two duration and reservation checks match the approved source. Security advisor counts are unchanged: seven no-policy service tables, twenty-eight existing authenticated SECURITY DEFINER functions, and the pre-existing leaked-password-protection warning. No hosted fixtures were created.

Preview deploy verification and owner long-session acceptance follow. Native Decisions handoff remains pending.

E56 deploy `6ada998fb70c26900ff93d0f` is ready with owner-managed spending and renewal enabled (build ref `m11-e56-renewable-voice-m11-19-2026-10-22`). Netlify reports branch-deploy, branch `m11-followup-e56`, commit_ref null because deployment uses the reviewed dirty workspace. Official CLI verified the target/site and ready state after the connector requested reauthentication. Production deploy remains `6aba0c619ea4800008a55579`, commit `ee3c1f5e88132a9643c4ad95e08bbbf3e6fb0e36`.

A fresh Codex internal browser tab loaded Personas, synchronized through sequence 216 and showed the saved prompts, nineteen built-in voices, custom voice controls, and an empty Conversation timeout field with its no-limit help. No microphone started, settings changed, or paid provider trial run. Original tab was preserved; temporary verification tab closed. [Hosted evidence](evidence/milestone-11/worker-renewal-hosted-rollout-2026-10-22.json) and [timeout screenshot](evidence/milestone-11/worker-renewal-timeout-preview-2026-10-22.png).

Next: reload preview when ready and start a fresh conversation with timeout blank. Owner acceptance requires at least twenty-five minutes across worker boundaries with conversation, canvas tasks and normal ending intact. A short optional-timer trial remains useful separately. Actual provider expiry remains independent; no claim of unlimited provider lifetime or confirmed audible renewal is made. FR-096/AS-010 and milestone closure remain pending acceptance.

## Startup regression — 2026-10-22 Pacific

Owner reported the supervised-connection failure on a new call. Hosted metadata for the latest attempt (2026-10-23 06:09:24 UTC) shows protocol 2, generation 1, actual provider expiry recorded, worker started and heartbeating, but readiness never published; it ended with `supervisor_timeout` after approximately fifteen seconds. Provider closure and session finalization were confirmed at 06:09:39 UTC, accounting version 3 with zero cents reserved. No transcript/audio was inspected.

Cause: renewable POST waited for `supervisor_ready` before returning SDP. That readiness flag depends on a timeline append acknowledgment requiring a negotiated media clock, while the browser could not negotiate without the withheld SDP. This contradicts both the existing browser bootstrap ordering and the earlier synthetic no-media probe failure. Fix: return SDP after worker startup plus actual provider expiry; the browser still negotiates with microphone/output muted, polls authenticated readiness, and unmutes only after readiness and session.started. No authorization/readiness check was removed.

The owner-managed startup failure message now distinguishes confirmed session closure from unconfirmed cleanup and no longer claims money is reserved. Legacy capped messages remain for legacy policy. Route regression coverage reproduces the pre-media not-ready state and confirmed/unconfirmed cleanup; browser coverage verifies negotiation precedes polling and microphone stays disabled through delayed readiness. No new hosted schema/data write or paid provider test was performed for this fix. Live microphone acceptance remains pending.

Verification: 854 tests pass, eleven skipped; targeted startup/browser lifecycle ten passes; typecheck, changed-code lint, formatting/diff checks and deployment build pass. Correction deployed to E56 as `6adafae86f0b57811301718a`, ready, build ref `m11-e56-renewable-startup-fix-m11-19b-2026-10-22`. Production deploy unchanged. A fresh hidden Codex browser tab loaded Personas and synchronized through sequence 217; no microphone started. [Startup evidence](evidence/milestone-11/worker-renewal-startup-fix-2026-10-22.json). Owner should refresh and test short startup before long-session acceptance.

## Greeting playback investigation — 2026-10-22 Pacific

Owner confirms corrected startup works, then reports a longstanding glitch at the start of spoken greetings. Code inspection found that `ontrack` fired `audio.play()` without awaiting it, while startup separately unmuted playback and signaled `voice-ready-*` as soon as session/supervisor readiness passed. There was no synchronization with remote-stream attachment or successful audible playback. This is a confirmed ordering gap and plausible contributor, not acoustic proof of the reported glitch. The supervisor sends the greeting only after the voice-ready unmute acknowledgment; no local speech synthesis, duplicate greeting playback, or audio processing path was found in this client. No participant audio was recorded/listened to, microphone activated, or provider test created during this investigation.

Changed browser bootstrap to wait for the remote MediaStream (including streamless-track fallback), then explicitly await unmuted `HTMLMediaElement.play()` before enabling the microphone and sending the greeting trigger. The muted media transport still runs during supervisor bootstrap. No fixed warmup sleep is added. A bounded eight-second output setup timeout and cancellation close/release the existing session on blocked/stalled playback; a late resolved play promise cannot activate a cancelled session. Repeated ontrack for the same stream no longer resets srcObject. Existing media packets remain on WebRTC.

Verification: eleven transport lifecycle tests and seventeen component tests pass (28 total), including delayed remote track, delayed playback, playback denial and cancellation. Typecheck, changed-code lint, formatting and diff checks pass. Audible quality acceptance remains pending: hardware routing, network/jitter and provider output have not been ruled out. Browser playback semantics reference: https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play .

Preview deploy `6adafc99c4fdb4694800de54` is ready with build ref `m11-e56-greeting-playback-m11-19c-2026-10-22`; build passed. Production deploy remains unchanged. [Investigation evidence](evidence/milestone-11/greeting-playback-investigation-2026-10-22.json). Owner should refresh and listen to the first greeting for validation; no claim of acoustic resolution until that test.

## Intermittent greeting clipping follow-up — 2026-10-22 Pacific

Owner reports some greetings sound perfect while others lose their opening, so the playback gate is not accepted as an acoustic fix. Owner reports Bluetooth headphones. Apple documents audio mode changes when the Bluetooth headset microphone is opened, including possible static/popping: https://support.apple.com/en-us/102217 . This is a plausible device-path factor, not proof of clipping causality. OpenAI greeting guidance also distinguishes accepted commentary from actual audible speech: https://developers.openai.com/api/docs/guides/live-conversations . Startup greeting instructions exist before browser readiness, so early model speech remains another hypothesis; no new prompt/voice/media policy is changed on that assumption.

Added content-free browser-monotonic timing phases `remote_audio_attached`, `output_playback_started`, and `greeting_trigger_sent`, alongside existing output caption arrival. These record local stream attachment, resolved unmuted play promise, and dispatch of the readiness command, not acoustic output or model receipt. They are retained in the existing bounded latest-trial timing record; no new server store, device identifier, speech text or audio recording. Output caption arrival is only a proxy and cannot prove actual speaker playback.

36 relevant timing, transport and component checks pass, plus typecheck, changed-code lint, formatting/diff. New playback-gate success coverage asserts the marker sequence and absence before playback starts; timing schema coverage rejects device identifiers. Next comparative check: owner runs a short greeting with built-in speakers and microphone, then Bluetooth, reports any clipping, and preserves the latest timing record before starting another session. Do not classify the audio issue as resolved or add a fixed delay without evidence. No microphone started or paid provider call created by the agent.

Diagnostics preview `6adafe644c2c871e9e3cd572` is ready, build ref `m11-e56-greeting-diagnostics-m11-19d-2026-10-22`, production unchanged. The issue remains open; next device comparison and timing capture are pending. [Evidence](evidence/milestone-11/greeting-startup-markers-2026-10-22.json).

## Early greeting evidence and startup hold — 2026-10-22 Pacific

Owner reproduced intermittent opening clipping on built-in speakers and microphone, with AirPods removed (first attempt clipped, about three good attempts, then clipping again). This makes a Bluetooth-only explanation insufficient. Inspected the original tab through visible timing controls without refresh or microphone activation and saved the latest retained timing record. In that record, first output caption arrives at 4,216 ms, browser playback is confirmed at 5,765.9 ms, and greeting readiness is dispatched at 5,766 ms. Eight output-caption events precede playback confirmation, by up to 1,549.9 ms. This establishes early model output relative to application readiness, not an acoustic recording or exact packet-loss diagnosis. Individual attempt classification relies on the owner's batch report.

Added an application startup audio instruction: remain silent until the trusted session-wide commentary carries an internal playback-ready marker. Greeting/settings/script preferences apply after release; the marker is never spoken. The existing supervisor only emits release after the playback-gated browser readiness acknowledgment; it retains greeted state across worker renewal, honors no-greeting preferences and lets an already-speaking participant lead. This is a model instruction mitigation, not a deterministic media buffer, and requires fresh audible testing. No fixed delay, recording, interruption suppression or hosted schema change.

19 protocol, transport and worker-renewal checks pass; typecheck, changed-code lint, format/diff pass. [Observed timing](evidence/milestone-11/clipped-greeting-startup-timing-2026-10-22.json) and [interpretation/fix](evidence/milestone-11/greeting-startup-gate-2026-10-22.json). New listening acceptance remains pending.

E56 gate mitigation deploy `6adb003ada9267606986f4ef` is ready; build ref `m11-e56-greeting-startup-gate-m11-19e-2026-10-22`. Deployment build passed; production unchanged. Owner should refresh and test a fresh greeting; retain timing if clipping recurs. No automated check or page-load evidence is classified as audible acceptance.

## Owner greeting acceptance — 2026-10-22 Pacific

Owner reports: “ok that seems to have fixed the clipping issue, I ran the greeting many times”. Record repeated greeting playback as passed by owner listening on the current E56 startup-gate preview. Exact trial count and device configuration for this final batch were not specified; the agent did not listen to or record audio. This supersedes the pending greeting listening check above, not the separate long-session worker-renewal, optional timer, custom-voice or native Decisions acceptance. No further code/deployment or provider call is needed for this acknowledgment. Next: owner conversation of at least twenty-five minutes with timeout blank, including canvas commands and normal session ending. Milestone closure remains pending.

## Owner scripted workflow check — 2026-10-22 Pacific

Owner reports completing an Agent Script successfully: the voice agent handed a task to Canvas AI, which updated a sticky note correctly. Record this as owner-reported scripted conversation/delegation/write success on the current preview. No exact script, task wording, session duration, route telemetry or worker-generation evidence was supplied; do not infer native Decisions routing or successful worker rollover from this report. Owner explicitly has not completed a twenty-five-minute conversation. Sustained worker-renewal acceptance remains pending. No new code, deployment or provider call was performed for this report.

## Owner-requested saved prompt default repair — 2026-10-23 Pacific

Owner found meal-logging behavior on canvas `0475e44b-8a0a-4521-820c-6251f42e5500` without a script, and explicitly requested the original neutral Greeting and Conversation Instructions for canvases other than Personas, preserving Goodbye. Built-in `DEFAULT_LIVE_SETTINGS` already matches the supplied strings. Hosted account version-two settings retained the old pre-scoping meal script in `defaults`, and canvas `343948b3-9097-47c6-a8de-b101f03fbfcb` had the same copied prompts. The affected canvas had no override and inherited the account fallback. This was persisted legacy setting inheritance, not a new built-in default or offscreen lookup.

Applied the explicitly requested data correction to the reverified healthy preview project: exact supplied Greeting/Conversation Instructions in account defaults and every existing non-Personas override. A compare-and-swap update affected exactly one account row. Personas `daa5e127-d007-41e1-8cf3-016dfb971eb6` JSON remained identical; all other account/canvas fields, including every Goodbye, voice, and timeout, were verified unchanged. No source code, schema migration, deployment, provider call or microphone activation. Existing scoped-save logic updates shared idle settings only and cannot promote a later canvas-specific greeting into account defaults.

A fresh hidden Codex browser tab on the affected canvas loaded the exact requested prompts, synced through sequence 23, and preserved Goodbye. Original tab was not refreshed; owner should refresh before a new session to discard its already-loaded settings. [Screenshot](evidence/milestone-11/corrected-voice-defaults-2026-10-23.png). No new tests were added for this account-data correction; verification was the atomic update invariants and actual UI values.

## Failed first continuity trial — 2026-10-23 Pacific

Owner reports background renewal failure during a long conversation on the six-microphone-checks canvas and repeated banners after dismissal. This is failed continuity acceptance, not a provider lifetime or optional conversation timeout. Session metadata: start 07:37:36 UTC, first worker 07:37:39 UTC, generation remains one, heartbeat stops 07:51:37 UTC, close_requested at 07:51:40 UTC (roughly fourteen minutes). At inspection, end_reason/ended_at/provider_closed_at remain unset; backend_reserved_units is zero. Do not use increasing age of the unsettled row as actual spoken duration.

Netlify historical entries show replacement invocations around 07:46:39, 07:47:35, 07:48:31 UTC. Available runtime lines explicitly report `worker_standby_expired`; no completed takeover is recorded. Readiness relied on a session.started notification on an existing-session attachment. That is an insufficient liveness test; a running attached sideband is not a new primary session. Replace this dependency with a correlated acknowledgment of a no-op session.update (`session: {}` retains existing settings). Add provider-connected/provider-verified and invocation-status diagnostics. This addresses an identified weakness; exact original missing readiness prerequisite is not fully proven by the sparse historical runtime logs. No claim of live repair before owner retest.

The banner loop is independently confirmed in source: pending-accounting polling calls setError on every worker-ended response even after connection cleanup/dismissal. Added one worker-failure notice per session, with a component regression test that dismisses it, observes another poll, and confirms no new connection or resurfaced alert. Added at most three authenticated stale-session DELETE cleanup attempts, ten seconds apart, only after the server reports worker_supervision_lost and not settled. The existing server endpoint revalidates owner/canvas and a stale heartbeat before provider hangup. This recovers failed teardown/accounting without creating a new provider session. No direct hosted schema or accounting update was made by the agent.

For accelerated owner qualification only, the new preview sets THINKING_CANVAS_VOICE_WORKER_RENEW_AFTER_SECONDS=60. Default remains 540 seconds; accepted overrides are whole seconds 30..540. This changes only worker lease replacement timing, not the conversation deadline or the fourteen-minute per-invocation guard. It is trusted server configuration, not a client-supplied setting. Restore the nine-minute preview cadence after accelerated handoffs are demonstrated, then repeat longer continuity acceptance.

Focused worker/UI checks: 23 pass; typecheck and changed-code lint pass. Full suite/build and new preview verification follow. No microphone or new paid provider test started by agent; original tab/captions remain untouched.

Correction deploy `6adb148e77070eeedea147f1` is ready with build ref `m11-e56-worker-probe-m11-20-2026-10-23` and temporary sixty-second worker cadence. Full suite: 863 pass, eleven skipped; source checks and build pass. Production remains unchanged. Opened corrected canvas in a new visible Codex tab, synced through sequence 77; original failed-call tab/captions preserved without refresh. No agent microphone start. Ask owner for a three-to-four-minute session on the new tab and inspect worker_generation for actual completed renewals before claiming acceptance.

## First completed renewals, audible interruption reported — 2026-10-23 Pacific

Owner reports several apparent cutoffs/silences in the accelerated trial, needing renewed user speech to resume, with conversational context retained. Hosted session `3d17a8ed-fbc2-4c98-a6d7-8829a4ae5673` ran from 08:07:26.747714 UTC to 08:10:35.626618 UTC (188.879 seconds), ended `user_left`, and reached worker_generation 3. Thus two live application ownership transfers completed. This is positive state/transport evidence, but audible continuity failed and long-session acceptance remains unchecked. Earlier failed session cleanup remains unsettled in hosted metadata; do not claim all cleanup completed.

Inspection found canCheckpoint did not consider ongoing audio, and the timeline marker itself contained behavioral language (“Continue the same conversation; no new request, greeting, farewell or spoken acknowledgment”). Context appended during speech may affect model behavior. This is a plausible interruption path, not an acoustic proof of the exact source of each reported pause. Netlify records first replacement preparation around 08:08:29 UTC and boundary dispatch around 08:08:35 UTC; owner did not provide precise pause timestamps.

Correction: require two seconds since the latest non-silent input/output audio before replacement preparation and again before the transfer boundary, in addition to existing executor/append/ending guards. Replace the directive-bearing marker with a data-only checkpoint identifier, retaining the authenticated shared timeline boundary and ownership fencing. No microphone mute, WebRTC recreation, greeting, new voice session or request to resume speaking is introduced. The standby fresh-ack readiness probe remains. The temporary sixty-second qualification cadence stays enabled for the next owner test.

Six focused ownership/renewal tests pass, including deferred preparation while busy and metadata-only boundary, plus typecheck/lint. Full suite/build follow. Owner listening must confirm uninterrupted answers across renewals; a generation increment by itself is insufficient.

Correction ready on E56 as `6adb17ce09615b7442a67d1a`, build ref `m11-e56-quiet-worker-transfer-m11-20b-2026-10-23`, production unchanged. Full suite: 864 pass, eleven skipped; typecheck/lint/format/diff and deploy build pass. Original tabs/captions preserved; no agent microphone started. Owner should save wanted captions before refreshing and repeat a short accelerated conversation, including letting the voice finish answers around renewal times. Two prior ownership transfers are verified; uninterrupted speech remains pending. [Evidence](evidence/milestone-11/worker-renewal-audio-interruption-2026-10-23.json).

## Owner quiet-transfer retry — 2026-10-23 Pacific

Owner reports: “Ok I did another session and don't think I noticed any voice drop outs...” Read-only hosted metadata confirms session `a811d7ea-16a3-4b25-accd-a76ad628ba33` lasted 237 seconds (3m57s), reached generation three (two completed worker transfers), and ended with `conversation_finished` and provider closure confirmed. This is positive short accelerated continuity evidence after the quiet-transfer correction; the qualified owner listening report is not an acoustic recording. The temporary sixty-second renewal cadence remains enabled. Normal nine-minute cadence and a twenty-five-minute-or-longer conversation remain pending; FR-096/AS-010 remain unchecked. [Evidence](evidence/milestone-11/worker-renewal-quiet-trial-2026-10-23.json).

## Longer retry fails; input-independent output gap — 2026-10-23 Pacific

Owner reports a sudden unwarned dropout around fifteen minutes. Read-only preview metadata confirms session `0154ffd5-4510-4aa8-9e83-348d5d9d4dd1` ran 14m38s, remained generation one (no completed transfers), and last heartbeated about fourteen minutes after its initial lease. Provider expiry was still two hours from session start. End reason is `hangup_confirmed_usage_unconfirmed`; provider_closed_at is unset. This fails sustained continuity despite the preceding short trial. Historical Netlify queries did not expose renewal stage lines for this invocation, so the exact blocked gate or standby failure is unproven.

Source inspection identifies a starvation path: the new two-second quiet requirement combined microphone and model output, so flowing conversation or microphone noise can indefinitely defer even preparing a replacement. Correction tracks model output separately, prepares while output is active once application work is settled, and waits for the model output gap before the ordered boundary. Participant input and transcript events can continue across the buffered handoff. Keep the existing two-second output gap, no-mutation-in-flight constraints, fresh standby acknowledgment and ownership fencing. A ready standby timing out while output remains active no longer consumes a transport failure attempt. Add bounded content-free blocked-stage diagnostics (channel, pending work, attempts exhausted, standby readiness, output gap). This addresses a demonstrated source weakness, not a proven reconstruction of this failed session. No schema/account write or new paid synthetic session.

New tests exercise continuous input without starving a model output gap and repeated long-output waits beyond the old retry allowance. Fresh audible rollover and >=25-minute normal-cadence acceptance remain pending. [Failure evidence](evidence/milestone-11/worker-long-retry-failure-2026-10-23.json).

Correction deployed ready on E56 as `6adb99570cc770761aa3b25e`, build ref `m11-e56-input-safe-worker-transfer-m11-20c-2026-10-23`. Full suite: 866 pass, eleven skipped; typecheck, changed-code lint, format/diff and deployment build pass. Fresh Codex internal browser tab loaded the canvas Saved with Voice off; original tabs/captions preserved. Production deploy remains `6aba0c619ea4800008a55579`. Temporary sixty-second cadence retained to inspect actual transfers in a short retry before another long qualification. No listening acceptance claimed.

## Eight handoffs followed by preview access failure — 2026-10-23 Pacific

Owner reports the next longer conversation ended with the canvas-access-lost banner. Read-only hosted session `b36a9205-16bd-4c99-8128-f87d4eee98cf` lasted 11m38s and reached generation nine (eight completed worker transfers), last lease starting 18:03:33 UTC. Heartbeat continued until 18:06:58 UTC, and provider closure was confirmed at 18:06:59 UTC. This is successful repeated ownership transfer evidence but failed overall sustained-call acceptance. The owner did not explicitly classify audio during individual handoffs.

Opening the same session's read-only status URL in a temporary Codex browser tab initially redirected to `app.netlify.com/edge-access` titled **Team protection | Netlify**. The existing Netlify login automatically reauthorized and returned to the requested API URL without agent-entered credentials or a policy change. The response then confirmed settled/final usage, ended and provider_closed. Thus the preview perimeter required renewed access while application session access worked after the normal Netlify round trip. This distinguishes the failure from the earlier original-worker lifetime failures. No exact expired token timestamp or failing request response was retained; do not claim exact expiry reconstruction. Netlify documents one-hour SSO authorization and the `Netlify-Site-Protection-Expires-In` response header at https://docs.netlify.com/manage/security/secure-access-to-sites/password-protection/ .

Source also retains the initial invocation cookie snapshot across workers; renewing browser access alone does not propagate fresh cookies into a running worker. Durable long-call handling must account for both preview perimeter renewal and current worker credentials, without weakening protection or skipping canvas authorization. No access policy, code, deployment or hosted account-data changes were made during this investigation. The temporary diagnostic tab was used only for a read-only status request; original canvas tabs/captions were preserved. Normal nine-minute cadence and >=25-minute listening acceptance remain pending; FR-096/AS-010 remain unchecked. [Evidence](evidence/milestone-11/worker-eight-transfers-access-failure-2026-10-23.json).

## Current worker credentials and removal of preview-login friction — 2026-10-23 Pacific

Owner authorized fixing preview access renewal, then clarified that manual renewal during conversation is not acceptable. Retain automatic application-session credential propagation; do not ship the proposed new manual-renewal banner. Existing pre-start renewal behavior is unchanged until the outer policy is resolved.

An authenticated, same-origin, session-owner-checked canvas-view PATCH now sends current request cookies as a separate AES-256-GCM envelope on the existing private service worker channel. The envelope is bound to this session and timestamp, has a 30-second acceptance window, and rejects invalid authentication tags, another session, future/replayed/out-of-order updates. Cookie values are never returned to the browser, logged, or stored in database rows. Workers use the latest accepted credentials for canvas tasks, ending checks and replacement invocation, and include them only inside the existing encrypted volatile checkpoint. A newer standby update cannot be overwritten by an older checkpoint. Ordinary application sign-in refresh can therefore reach an already-running worker without reopening microphone/WebRTC.

Current Netlify dashboard inspection confirms production **Private** and Deploy Previews **Private**. The visibility editor offers Public/Private with Production and previews / Previews only scope; it does not offer public previews with private production. Changing this project's Public visibility would make the project shell and previews loadable without Netlify team login, while application sign-in, canvas roles and RLS remain. This is an access-policy reduction requiring explicit action-time owner approval. A precise approval question was presented; no visibility setting has been saved. Keep production deployment and application authorization unchanged. A separate preview site remains the alternative if the owner declines broad visibility change.

Focused tests cover private encrypted publication, credential freshness/session/tamper/replay rejection, checkpoint precedence, actual fresh replacement-cookie use, and owner/origin route rejection with no credential in browser response. Final full/source/build verification and preview rollout follow; arbitrary-length acoustic acceptance remains pending.

Owner explicitly answered **“Yes, remove the Netlify gate”** to the precise question covering both production and previews. Saved Public visibility in the Netlify dashboard and read back both **Production visibility: Public** and **Deploy Preview visibility: Public**. [Saved dashboard evidence](evidence/milestone-11/netlify-public-saved-2026-10-23.png). This supersedes the outer private-preview perimeter requirement for this project only; Thinking Canvas authentication, canvas authorization, RLS and signed worker fencing remain required. No production code deployment or Supabase policy/account write.

Current-cookie code preview `6adba5216118a8204bc35752` is ready. Full suite 870 pass, eleven skipped; focused 36 pass; typecheck, changed-code lint, format/diff and deploy build pass. Anonymous requests now reach the application sign-in page (200); the canvas redirects to `/auth/sign-in?reason=session-required` (307), voice status returns application JSON 401, and voice creation rejects 403 before paid session creation. Fresh authenticated Codex canvas loaded Saved/Voice off. Original tabs/captions were preserved. Normal nine-minute worker cadence is being restored for the next >=25-minute owner qualification, rather than requiring a new manual access-renewal banner. [Combined evidence](evidence/milestone-11/worker-access-refresh-2026-10-23.json).

Final E56 deploy `6adba59cdcbd957413a3c08a` restores **540-second (nine-minute) worker renewal**, build ref `m11-e56-normal-renewal-access-m11-20e-2026-10-23`. Deployment build passed; final authenticated Codex availability reports enabled/renewable and owner_managed. Anonymous production checks independently confirm sign-in loads (200), `/app` redirects to application sign-in (307), and voice status rejects unauthenticated access (401). Production code remains deploy `6aba0c619ea4800008a55579` / commit `ee3c1f5e88132a9643c4ad95e08bbbf3e6fb0e36`; only its owner-approved outer visibility changed. No agent microphone or new paid synthetic session. Original canvas tabs preserved. Owner should save desired captions, refresh, and run a fresh >=25-minute conversation; two normal-cadence renewals, audio, context, canvas actions and normal ending still require listening acceptance.

## Thirty-three-minute failure; bounded multipart checkpoints — 2026-10-23 Pacific

Owner reports exceeding twenty-five minutes before sudden background-renewal failure. Read-only metadata confirms session `4de1bfd1-6fc3-47dd-b31b-95cd6fe1ae95` lasted **32m43s**, reached generation three (two normal-cadence transfers), then failed. The final lease began 18:42:07 UTC; heartbeat ceased 18:55:59. Netlify historical logs show replacement invocations 18:51:01, 18:51:09 and 18:51:18 UTC without takeover; the entries contain no usable lifecycle stage output. Provider expiry was 20:23:55 UTC, not due. Session ended with `hangup_confirmed_usage_unconfirmed`, provider_closed_at unset. Passing a duration threshold followed by failure is not sustained continuity acceptance; FR-096/AS-010 stay unchecked.

Reproduced a source capacity mismatch using synthetic caption fragments: retained transcripts allow 20,000 fragments and 100,000 text characters, but encrypted checkpoint code limited the whole serialized state to 1 MB and base64 ciphertext to 190 KB. Two normal-shaped transcript snapshots with only 3,000 UUID fragments / 15,000 text characters already compress to about 230 KB base64; 5,000 also exceed the plaintext limit. The early-success/later-fast-retry pattern fits checkpoint size rejection, but the failed session's actual checkpoint size was not captured. Do not claim a proven exact runtime cause.

Expanded bounded checkpoint capacity to 16 MB plaintext / 2 MB base64 ciphertext and split only ciphertext into at most seventeen 120,000-character messages, each below 128 KB including framing and below Supabase's documented 256 KB smallest-plan broadcast payload limit. The standby assembles one expected session/source/recipient/boundary with bounded count/bytes; rejects stale, mixed, conflicting and invalid chunks; then uses the existing whole-envelope AES-GCM validation and receipt before ownership CAS. Missing chunks cannot trigger takeover. Small legacy messages remain supported. No raw content/audio/credentials are persisted or logged; existing encrypted ephemeral context and private channel remain. Added content-free capture/size rejection diagnostic. No hosted schema/account/policy changes.

Fourteen focused checks pass, including a lossless full 20,000-fragment / 100,000-character retained conversation across out-of-order/duplicate chunks, missing-piece behavior, tamper/session/age rejection, and actual worker commit after large-state restoration. Full/source/build checks follow. [Evidence](evidence/milestone-11/worker-33-minute-failure-2026-10-23.json). Supabase limits reference: https://supabase.com/docs/guides/realtime/limits .

Multipart correction deployed to E56 `6adbaf4b7282e130d36ee3a2`, build ref `m11-e56-chunked-worker-checkpoints-m11-20f-2026-10-23`, normal nine-minute cadence retained. Full suite **873 pass / eleven skipped**, typecheck, changed-code lint, formatting/diff and deploy build pass. Production code remains `6aba0c619ea4800008a55579`; owner-approved public outer visibility/application authorization unchanged. No agent microphone, paid provider call, schema/account write or milestone closure. Fresh audible continuity past the previous 33-minute failure point remains unverified.

## Automated continuity investigation — 2026-11-12 Pacific

Owner accepts the digital telephone tone and authorizes resuming renewal investigation with automated qualification before another long conversation. Historical evidence is specifically the 32m43s generation-three failure, not a new November failure. The existing October multipart fix addresses a reproduced size mismatch; exact historical runtime cause remains unproven.

New offline simulation uses the production renewal state machine, transcript retention and authenticated encrypted checkpoint code with a fake clock and in-memory provider/broadcast/ownership ledger. It follows the normal nine-minute renewal cadence through a simulated hour, grows two retained transcript copies to 7,200 fragments each, applies sixty synthetic actions with single current ownership, duplicates/reorders broadcasts and drops a multipart piece before retransmission. No microphone, participant content, provider API, hosted database or account write is involved. This exercises application protocol logic and does not establish actual Netlify scheduling, Supabase delivery or acoustic continuity.

Two additional defects reproduce before correction: a failed standby may withdraw its row before the active worker aborts, causing the abort RPC to return false and the active worker to stop despite retaining ownership; three transient invocation failures permanently exhaust the attempt allowance several minutes before the worker deadline. Correction reads back ownership after a false abort and resumes only when the original token still owns a non-ended session with no standby. Read errors, changed ownership or another pending standby retain the fail-closed path. Failed attempts retry at 5/10/20 seconds then at most once per thirty seconds within the unchanged fourteen-minute worker deadline. Ownership CAS, fresh provider acknowledgment, quiet output gap, receipt validation and no-inflight-effects requirements remain unchanged. Permanent failure still stops once; this does not add a usage cap or conversation timer.

Focused reproduction: hour state transfer succeeds but two new recovery cases fail on the old code. After correction nineteen checkpoint/renewal tests pass, including rejected recovery after ownership changes and bounded permanent transport failure. Full checks and E56 rollout pending. Long audible acceptance remains deferred.

Recovery verification: full 1,012 tests pass/11 skipped; final focused nineteen tests pass (including the four offline continuity scenarios), typecheck/lint/format/diff and deployment build pass. E56 deploy `6af6b6bbe2a4e2e16e4f53a1` ready SFO; authenticated Codex internal-browser availability confirms exact build `m11-e56-worker-retry-recovery-m11-36-2026-11-12`, native Decisions and renewable voice enabled. Production deployment/commit unchanged. No microphone session, paid API check or hosted database write. Original user tab retained. Next new conversation uses updated server workers; actual long audio acceptance remains deferred, not claimed. [Evidence](evidence/milestone-11/worker-continuity-recovery-2026-11-12.json).

## Owner long call: successful renewals, post-document Decisions disconnect —2026-12-08 Pacific

Owner reports roughly forty minutes, smooth audio, coherent conversation and successful handoffs, then an unexpected-disconnect banner. Owner clarifies that creating a document summarizing part of the conversation completed immediately before the error. Hosted session metadata measures 34m40.201s of connected voice (06:14:25–06:49:05 UTC), generation four / three successful renewals; last lease began 06:41:34 UTC. No conversation timeout was configured and provider expiry was 08:14:26 UTC. Termination reason is `native_decisions_unavailable`, with provider closure confirmed. All seventeen native usage records are completed. The last canvas task completed at 06:49:01.800704 UTC. Browser timing records durable sequence129 at2078032.8ms, render opportunity2078050.9ms and session end2081178.7ms, about3.15s after that saved update. Thus the final task succeeded before the disconnect.

This is positive live renewal/audio evidence, not full uninterrupted continuity acceptance. Source inspection finds that native context refresh rejection or its four-second acknowledgment timeout, pending-capacity overflow and usage-recording failure share this stop reason; exact subtype remains unproven. The close temporal relationship to the document update is consistent with post-action native context sync failure, not a proven causal reconstruction. Targeted Netlify historical function log lookup returned no entries. Preserve this uncertainty; do not report a provider fault, timeout or a fixed forty-minute limit as established. Next corrective work should make context-refresh failure recoverable with stale native execution blocked and add distinct content-free failure diagnostics, followed by an offline/short action regression before asking for another extended call. No runtime change, hosted mutation, new paid check or microphone session during inspection. Original tab/captions retained. [Evidence](evidence/milestone-11/voice-document-disconnect-2026-12-08.json).

## Normal twelve-minute call with spontaneous repeated greeting —2026-12-08 Pacific

Owner reports no errors but intermittent conversational drift and a spontaneous greeting thought to be after nine minutes. Read-only hosted session `82c1741b-5a3d-4d7b-a0f2-b51f556439e1` lasted12m03.657s, completed one renewal at9m16.198s and ended `conversation_finished` with provider closure confirmed. Retained captions confirm an assistant welcome-back greeting following a simple participant acknowledgment during an ongoing discussion. The participant immediately corrected the implied return; the model claimed an audio hiccup, but that claim is not transport evidence. The timing buffer dropped1177 older events and starts at9m48.695s, after renewal, so it cannot establish the exact greeting/renewal alignment. Targeted historical worker-log lookup returned no usable lifecycle/control events.

Code inspection confirms same provider call/primary media, checkpointed greeted and consumed-startup flags, standby skipping startup probe, and restored native readiness avoiding a new startup callback. No explicit repeated application greeting path was identified. A model-visible thinking checkpoint marker remains a possible behavioral influence; provider sideband docs say attaching uses an existing session, replays preceding three seconds and does not create a session; sparse session updates preserve omitted settings. This supports examining conversational behavior/control cues rather than asserting a full reset. Exact cause unproven. Recommended follow-up is content-free startup/greeting-trigger/activation diagnostics and tighter continuation guidance while preserving the ordered boundary protocol; do not silently replace it with an unproven acknowledgment-broadcast assumption. No runtime/prompt/deploy or hosted data change during this inspection, no new provider session, original tab/captions preserved. Overall conversation-quality qualification remains open even though transport renewal and normal ending passed this trial. [Evidence](evidence/milestone-11/voice-regreeting-investigation-2026-12-08.json).

## Approved continuation guidance and greeting provenance —2026-12-09 Pacific

Owner approves the proposed conversational continuity guidance and precise diagnostics after the repeated welcome-back greeting. Keep checkpoint transport unchanged; do not inject a new spoken renewal acknowledgment. Add explicit opening-only greeting/ongoing-topic guidance for internal updates and short acknowledgments, and prohibit invented connection explanations. Extract the actual greeting claim into a monotonic once-only gate, retaining the existing boolean checkpoint field for compatibility. Record UTC lifecycle/greeting stages, worker age and carried greeting state without speech, names, credentials or content. Preserve bounded control-history entries separately from high-volume caption/audio timing so renewal evidence cannot be displaced by those packets. This mitigates an observed behavior without claiming its exact historical cause is known. Verification and preview pending.

Continuation/greeting refinement verified: 28 focused tests and full **1,027 tests pass / 11 skipped**; typecheck, changed-code lint, formatting/diff and deployment build pass. E56 deploy `6b190ccdc2b1f220cc99d1ef` ready SFO, exact build `m11-e56-continuation-greeting-m11-38-2026-12-09` authenticated in Codex internal browser with native Decisions and renewal enabled. Production deployment/commit unchanged. Tests exercise replayed readiness, multiple successor checkpoints, monotonic older-state restoration, unused opening readiness, and retained bounded control events through caption floods and transfer. Custom prompt text remains saved unchanged; explicitly requested scripted greetings remain possible. No new provider evaluation, microphone session, hosted migration or account write. Original captions/tab retained. Prompt compliance and subjective conversation quality remain owner acceptance, not a deterministic guarantee; the next ordinary 12–15-minute call can exercise one renewal. [Evidence](evidence/milestone-11/voice-greeting-continuity-2026-12-09.json).

## Owner-requested visible and spoken elapsed timer —2026-12-09 Pacific

Owner requests accurate answers to duration questions and a discreet timer beneath the waveform inside the purple button. Use existing original session started_at as the authoritative shared clock, not worker age, token/audio duration or a selected historical transcript. Continue through pauses, muting and renewals; show only for an active session, hide while off, reset for a new session. Expose startup timestamp in the authenticated existing SDP response; retain compatibility with older responses. The voice delegates elapsed-time questions for an application-measured answer; atomic recognized questions resolve locally in the supervisor, other phrasing receives authoritative clock grounding in the existing Responses path. Compound canvas requests remain normal delegated work. No extra periodic provider update, microphone/service permission, schema change or new spending limit. Preview and live spoken acceptance pending.

Elapsed timer verified —2026-12-09: full **1,037 tests pass / 11 skipped**, followed by 49 focused tests after adding startup timestamp propagation and reconnect UI assertions. Types, changed-code lint, formatting/diff and deployment build pass. E56 deploy `6b1910f42369c8285996d21b` ready in SFO; exact build `m11-e56-session-elapsed-m11-39-2026-12-09` confirmed through authenticated read-only Codex internal browser metadata. Native Decisions and renewal remain enabled; production deployment/commit unchanged. Actual button rendered with production CSS and visually reviewed at 12:04, muted 100:00, reconnecting 24:11 and inactive: timer fits the existing 28px control. Tests cover invalid timestamps, nonnegative duration, total minutes past one hour, spoken units, fresh fragmented queries, historical/compound fallback, honest unavailable-clock response, startup timestamp propagation and elapsed continuity during reconnection. No microphone/provider check, migration or hosted data write. Original user tab/captions preserved. Owner live ticking/spoken-answer acceptance remains pending; an ordinary short session is sufficient. [Evidence](evidence/milestone-11/voice-session-elapsed-2026-12-09.json).

Owner spacing refinement —2026-12-09: add a 2px vertical gap between the active waveform and elapsed timer, retaining the original 28px button dimensions and centered content. No timer, session, audio or renewal behavior change. Formatting and changed-file lint verified; preview rollout and visual check pending.

Spacing refinement verified: changed-file lint/format and deployment build pass; static active/muted/reconnecting controls visually reviewed in Codex internal browser using production CSS, with the 2px gap fitting the existing button. E56 deploy `6b19199c932e26bf44607d5b`, build `m11-e56-timer-spacing-m11-40-2026-12-09`, ready in SFO; production deployment and commit unchanged. No microphone session or provider check.

## Owner live continuity acceptance —2026-12-09 Pacific

Owner reports a 19-minute session: everything worked flawlessly, no unusual interruptions or apparent context loss. The compact timer looks nice and was useful throughout the session. Record this as a successful owner live trial of the continuity refinement and visible timer. Duration is owner-reported; no server telemetry or renewal count was inspected in this turn, and the spoken elapsed-time answer was not separately described. This resolves the requested follow-up live observation for this trial without claiming every future session is guaranteed or closing Milestone 11. No further long manual test requested. [Owner acceptance evidence](evidence/milestone-11/voice-continuity-owner-acceptance-2026-12-09.json).

Owner-approved closure —2026-12-10: accepted preview milestone closed; outstanding formal qualification and release/adoption evidence transferred to Milestone 14 with unmet gates left unchecked. See [closure record](milestone-11-closeout-review-2026-12-09.md). This records scope disposition, not a passed historical benchmark.
