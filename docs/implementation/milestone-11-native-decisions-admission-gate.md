# Native GPT-Live Decisions admission gate — 2026-10-22

Status: Historical financial gate retired by owner on 2026-10-22. Native handoff is implemented and enabled in E56 after two approved synthetic contract checks and the separately approved hosted usage migration on 2026-10-23. Actual spoken performance/accuracy acceptance remains pending. Findings below are historical; see the current implementation amendment for rollout evidence.

The owner now explicitly removes application spending caps in favor of owner-managed OpenAI controls. Requirements below to prove bounded native monetary exposure no longer block the approved private preview. Retain this report as historical evidence; the updated plan governs. Native contract/state/executor/permission tests remain required, without inventing a new financial gate.
Approved work: [Milestone 11 implementation amendment](milestone-11-openai-decisions-and-custom-voices.md).

## Verified contract and distinction

The current official [Live creation reference](https://developers.openai.com/api/reference/resources/live/methods/create) defines native Decisions delegation with `type`, `decisions.model`, `decisions.questions` and `acknowledgement_delay_ms`. The inspected contract exposes no per-session decision-count, input-token-budget or native-evaluation admission callback. Transcript triggers run independently of delegation and can be disabled, but disabling triggers is not a limit on native delegations. These findings are about the inspected public contract; they do not prove that OpenAI has no additional account-level control.

The [native integration guide](https://developers.openai.com/api/docs/guides/decisions-voice) says Live invokes Decisions directly. That removes an app round trip but also starts billable work before this app's `reserve_voice_classification`/`reserve_voice_delegation` admission point. A counter updated on `decision.completed`, a late session close, or a confidence threshold is not a reservation before the provider request. No count/rate/concurrency bound on outstanding native evaluations was verified. Do not invent such a bound from conversational pacing or the current sample app.

The installed OpenAI SDK is7.15.0 and its Live delegation union lacks the new Decisions variant. Its custom-voice object is already supported. The metered server Decisions adapter uses the documented REST contract and does not depend on an unverified SDK upgrade. The read-only `/v1/models/gpt-6-luna` check returned200 with the existing project key; this does not establish `api.decisions.write` access or native usage event availability. No paid native spike was run.

## Current bounded implementation

The new active application route uses server-mediated OpenAI Decisions under the existing admission RPC, request bounds, one-second deadline, usage settlement and single validated executor. The rate is $0.10/M input tokens; the adapter reserves a conservative64,000-input-token allowance before dispatch, below the existing one-cent decision headroom. Unknown provider outcomes retain the conservative charge; no automatic transport retry is introduced. Generative/uncertain work goes to the existing OpenAI Responses backend. TypeSafe is not a runtime fallback.

This is a real provider replacement and a bounded alternative, but it is **not native voice-to-Decisions handoff**. GPT-Live remains configured with `delegation.type=client`. New metadata uses the `OpenAI-Decisions` arm label, not a native claim.

## Required before implementing/enabling the native slice

1. Establish a documented, provider-enforced maximum exposure for native evaluations within a session, including outstanding requests and context growth, or establish verified project-level controls that yield a conservative maximum for this exact native endpoint. Do not assume a dashboard spending alert is an immediate hard cap or that limits apply to native calls without evidence.
2. Implement and locally test a session-level shared reservation covering that maximum plus the unchanged voice and Responses allowance. Include provider usage reconciliation, duplicate/native event IDs, uncertain usage, cancellation, scene/selection changes and final teardown.
3. Verify native event schemas and the exact project permission through a separately agreed, metered synthetic spike; no microphone is needed for that spike. Preserve raw content only in volatile memory.
4. Demonstrate that native results reach the existing executor exactly once with current state, without a redundant server Decisions request. Verify state-update acknowledgments and unchanged permissions.
5. Obtain separate approval before hosted accounting migrations or OpenAI project administration. The approved plan does not authorize weakening the shared $20 Pacific-day policy to make the native feature appear complete.

## Implementation status

Slice C remains pending this gate. No native configuration switch, simulated native result or arbitrary new budget parameter has been shipped. The new application can be reviewed with OpenAI-only server-mediated routing while this native contract/control question is resolved. Existing performance and microphone acceptance gates remain open; no relative speed or accuracy claim follows from the mock tests.
