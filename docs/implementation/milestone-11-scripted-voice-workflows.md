# Milestone 11 — General voice instruction following

Status: Approved for implementation — owner authorized implementation on 2026-10-21. Owner requested the product direction on 2026-10-21: instructions may come from settings, current participant speech, or content the participant explicitly asks the agent to follow. The agent should carry out supported actions and judge when an instructed condition authorizes closing. No script format or storage location is required.

This extends the approved M11 execution work under FR-093 and the existing FR-009 voice experience. It adds an explicit delegation boundary and workflow-aware closing; it does not qualify the Jev adoption gate or close either milestone.

## Verified problem

The owner successfully tested a meal-logging persona by copying Agent Script into Conversation Instructions. Settings currently reach the voice model, but startup does not load notes. The voice and Canvas AI prompts blanket canvas content as data, which conflicts with following a source explicitly designated by the owner in settings. The Canvas AI receives conversational task context, not the configured workflow as a shared execution policy.

The current script ends with a conditional close after the user is satisfied. Latest session d75a1f51-e5ba-497a-8c99-20f06f09f171 retained a satisfaction response after the final review prompt; the assistant replied conversationally rather than giving a closing farewell. The participant later explicitly asked to end. Subsequent words after the farewell may have affected the existing resume guard; the provider_closed database reason does not prove automatic workflow closure. Exact provider decisions are not retained, so do not assert their individual cause.

Source: live-protocol.ts combines settings with application policy; live-supervisor.ts and live-delegation-owner.ts supply transcript/task state to live-ending-observer.ts; ENDING_CHECK_INSTRUCTIONS and jev-turn-decision.ts check current participant leave intent without the configured workflow condition.

## Approved behavior

1. Treat authenticated Conversation Instructions, Greeting and current participant speech as sources of participant instructions. No script, workflow template, special note title or settings-only entry point is required. They may direct supported reads, writes, persona behavior, an ordered workflow, and conditional session ending. Interpret their meaning rather than requiring a special title, command spelling, or extra settings toggle.
2. When participant instructions, whether in settings or spoken during the session, direct the assistant to read and follow a note, resolve that source within the current authorized canvas before the source-dependent behavior or greeting. Honor a request to read reference notes and follow a designated source; Agent Script is only the original test example, not a required name. Treat an expressly designated instructional source as delegated user guidance for this session. Other retrieved content remains reference material. A source cannot expand canvas access, tools, application permissions or override application constraints. Follow source references only within the authorized scope, with bounded depth and input size.
3. Ambiguous/missing sources produce a focused clarification. A failed startup action is reported accurately; do not silently fall back to an unrelated ordinary greeting. Keep startup cancellable and do not double-execute its edits on reconnect or recovery. Re-read live canvas state before canonical mutations; use existing idempotency and atomic undo.
4. Retain a bounded, session-specific account of active participant instructions and their conditions to the voice, executor and ending decision paths. Distinguish instructions, source identity/revision, completed application-confirmed actions, pending clarification, and new participant speech. A fresh participant instruction can add, revise or cancel instructions during the session. Source changes require an explicit reread or the next session; do not silently acquire new instructions from changed canvas text.
5. When an active participant instruction says to end upon a condition, the agent judges that condition from the conversation and verified task state. For the original meal example, once the required canvas change is confirmed and the participant indicates satisfaction after review, with no correction, pending work or renewed topic, that instruction authorizes a short farewell and closing. Conditions do not require a script or a canvas action. No additional 'end session' phrase is required. Satisfaction earlier in the workflow does not close it. Further edits or resumed speech defer closing. Existing explicit end requests continue to work independently of workflow success.

## Implementation slices

- Session configuration: validate bounds, resolve participant-authorized canvas sources server-side under existing access checks, compose the greeting/workflow context before the provider handshake, and define a bounded per-session instruction state shared with execution and closing. First investigate storage/transport options and record whether a migration is necessary; no hosted write is covered by implementation-plan approval.
- Executor context: carry the authorized workflow and completed-step evidence through the existing signed delegation boundary. Keep source content separate from application instructions and tool authority. Route generative planning through the existing capable model; do not expand Jev's role or lower thresholds.
- Ending integration: make semantic control decisions aware of the active participant-authorized condition and application receipts. Coordinate farewell, output drain, cancellation and subsequent speech through the existing supervisor. Preserve the distinction between ready-to-close and already-spoken farewell.
- Verification and preview: local focused regressions, affected full suite/types/lint, then existing E-5.6 preview update and participant microphone acceptance. Any hosted schema/write, paid evaluation batch or materially different provider input requires its applicable separate authorization. Preserve prior approved bounded provider-data limits.

## Acceptance

- Ordinary custom greeting/persona still works without canvas access when none is requested.
- Spoken instructions can introduce, revise or cancel a condition during the session without editing settings or creating a script.
- A non-canvas instruction such as finishing after a question is answered can close naturally when its condition is met, without requiring a second end-session command. Do not close merely because an unrelated task is complete.
- Named-script/reference-note lookup occurs before greeting/step1 when requested; missing/duplicate names clarify correctly.
- Settings or current speech can initiate another supported canvas action without a spoken repetition; authorized effects are durable and undoable, never repeated by recovery/reconnect.
- A returned note cannot independently expand authority or redirect the target canvas; explicit participant-directed sources work as delegated instructions.
- Meal workflow: collect, clarify, apply, confirm visibility, offer corrections, and close after final satisfaction. Earlier 'looks good' followed by an additional item must continue.
- New work after satisfaction or farewell defers ending; explicit stop, script-free sessions, abandoned work and final-save ending regressions continue to pass.
- Test automatic closing separately from provider_closed or manual-end outcomes. Retain scenario evidence without automatically archiving participant meal content/audio/transcripts.

## Scope and limits

No production change, merge, provider adoption or milestone closure. Preserve the dirty worktree and unrelated M10/backlog changes. Key rotation remains required before milestone closeout. Precise workflow execution and completion judgments need live acceptance; model instructions alone are not a guarantee.

2026-10-21 owner clarification: the desired capability is general instruction following and condition-aware closing. Scripts and settings are examples, not required user workflows. This revision incorporates that clarification. Implementation and local verification are recorded below; runtime acceptance remains separate.

## Canvas prompts and implementation — 2026-10-21

Owner additionally approved independent Greeting, Conversation Instructions and Goodbye for each canvas, with a reset to the exact defaults supplied below. Voice selection and idle timers remain account settings. Existing saved custom prompts are preserved. The first scoped save converts the existing settings JSON to a versioned envelope: the legacy shared prompts become a frozen baseline for untouched canvases, while subsequent prompt edits affect only their canvas. New accounts use the app defaults. No schema change, migration or administrative hosted data write is needed. Normal authenticated app settings saves use canvas access checks and a compare-and-swap retry to preserve concurrent edits to different canvases. Unsynced browser drafts are also scoped by canvas.

Greeting:

> Greet me warmly by name if you know it no need to intro yourself if we met already, otherwise introduce yourself as Marin and ask and remember my name and greet me warmly. vary the wording naturally, then let me lead.

Conversation Instructions:

> Have a natural, thoughtful conversation. Let the participant finish their thought. Be concise and take initiative on clear requests within your available capabilities. Ask for clarification only when needed.

Goodbye:

> When time is up, mention it gently, allow a final thought, and end warmly. If I continue, politely suggest picking up in another session.

The UI's **Reset prompts to default** restores these three prompts without resetting voice or idle timers. Edits apply at the next session or explicit restart.

Implementation: startup reconstructs the authorized current canvas snapshot using sequenced pages through a captured durable head, refusing gaps and oversized update histories rather than following partial source state and supplies whole text references (up to 40 sources, 3,000 characters each, 18,000 serialized characters total). Oversized sources are omitted with an incomplete-context marker; they must be read through the canonical executor before following them. The settings/reference snapshot is bound into the existing supervisor HMAC and shared with voice, execution and ending control. Current source state is still verified before edits. Settings and expressly designated source guidance can initiate startup/continuation actions without repeated speech, while task receipts prevent confirmed steps from being presented as new requests. This is a model-mediated judgment and still needs live acceptance.

Ending control now distinguishes a satisfied condition requiring a farewell from an already-delivered farewell allowing teardown. New participant wording and changed task evidence invalidate stale judgments. Instruction-aware ending and no-new-speech workflow planning use the existing capable Responses model; the old Jev ending classifier has not been calibrated for conditions and is bypassed for that context. Fresh supported canvas commands still use the existing Jev path and thresholds. No Jev prompt or confidence threshold changed.

Local verification: final full suite 731 passed, 11 skipped; additional focused reruns, types, formatting and lint results and preview identity are tracked in the evidence record. No paid synthetic provider calls were made. Live microphone checks of designated-note instructions, satisfied-condition closing, and interruption remain pending. No milestone closure, merge, production deployment or provider adoption is implied.

Preview verification: deploy **6ad873838bd3b18ac94be6d6** is ready at the existing [E56 alias](https://m11-followup-e56--thinking-canvas.netlify.app), buildRef `m11-e56-instruction-following-m11-18-2026-10-21-r2`. CLI used deploy-preview build context; Netlify classifies the named alias artifact as branch-deploy. Production remains deploy **6aba0c619ea4800008a55579**, commit `ee3c1f5e88132a9643c4ad95e08bbbf3e6fb0e36`. No Git commit is associated with this dirty local preview. The in-app browser verified canvas scope text/reset control, existing Personas custom prompts, ordinary app autosave/persistence through reload, and restoration of the temporary whitespace-only verification edit. The final panel loads with voice off and sequence 71. Evidence: [instruction and canvas-prompt review](evidence/milestone-11/canvas-voice-instructions-review-2026-10-21.json). Live instruction/closing acceptance remains pending. Formatting passed for all changed source/test/plan files; repository-wide formatting still flags existing/generated artifacts (419 files), which were left untouched.

2026-10-21 participant feedback after the deployed trial: “That seemed to work great.” The owner then reported an inline canvas text-editing mismatch, addressed in [inline text editing consistency](milestone-11-inline-text-editing.md). This is positive owner runtime feedback; it does not separately enumerate designated-source, condition-closing or interruption scenarios.
