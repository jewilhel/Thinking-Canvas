# Milestone 11 commit and merge —2026-12-10

Status: Local integration verification complete; protected merge and deployment tracked in [PR #18](https://github.com/jewilhel/Thinking-Canvas/pull/18).

Owner explicitly requests committing and merging `codex/milestone-11` after approving [preview closure](milestone-11-closeout-review-2026-12-09.md). This is separate source integration authorization. Merging main may automatically deploy the code; it does not enable currently disabled production voice, native Decisions or custom-voice flags. Do not apply a new hosted migration or change production flags as part of the merge.

## Change summary

Consolidate active inference under OpenAI Decisions and Responses with validated native voice handoff and one canvas executor. Add renewable voice supervision, context/retry/greeting continuity fixes, per-canvas instructions/voice/optional timeout, custom saved voices, quiet result handling, selection/pronoun/multi-object targeting, palette pairing, repeated undo, optional connection tone and elapsed clock. Include owner-requested inline text/edit alignment fixes and property palette layout. Retain historical TypeSafe evaluation tooling and results; active runtime TypeSafe usage is disabled. Record owner acceptance and transferred M14 qualification without certifying unmet numeric gates.

## Release preparation

- Local unit suite: **1,037 passed / 11 skipped**. Those eleven are separately enabled database-backed voice tests.
- Types and full lint pass. Full formatting passes after formatting reviewable milestone documentation and excluding immutable generated JSON evaluation receipts from Prettier. Original receipt bytes/checksums are retained.
- The large lossless checkpoint fixture hit Vitest's default five-second timeout while other checks ran concurrently. Keep all its original assertions and set a per-test 30-second ceiling for shared CI CPUs; no application behavior changed. Full unit suite passes afterward.
- High-confidence OpenAI/Supabase/private-key scan and decoded JWT scan of repository candidates found no credentials. `.env.local` remains ignored/untracked. Evidence JSON has no long transcript/caption fields; saved UI screenshots were visually reviewed for credential exposure.
- Local migration reset and all **593 SQL/RLS checks** pass. The legacy SQL regression still expected the global $20 ledger constraint removed by the approved owner-managed migration. Update that assertion to allow the shared ledger above $20 and additionally prove legacy capped admission still rejects an exhausted allowance; no migration/runtime change. All **11 database-backed voice checks** pass in a sequential run after SQL checks, and the local application build passes using only local Supabase and fake AI. Exact-head protected CI remains the merge gate; follow the linked PR for its final result. No paid provider calls or manual microphone test are required for ordinary checks.
- Remote main currently matches the original branch base `ee3c1f5e88132a9643c4ad95e08bbbf3e6fb0e36`; required protection is `quality`, with zero required approving reviews. Use a draft pull request, wait for passing exact-head CI, then mark ready and squash-merge only the reviewed head. Do not bypass protection.
- Production's existing saved replacement credentials are retained. Preserve the current production voice-off configuration and E56 preview; no branch secrets are printed or committed.

The owner-authorized workflow is draft PR → exact-head `quality` success → ready → squash merge with head matching → automatic production deployment verification. Final CI/merge receipts live on [PR #18](https://github.com/jewilhel/Thinking-Canvas/pull/18) and its linked checks. Historical closure evidence remains distinguishable from these integration checks. No protection bypass or paid provider evaluation is part of the release.

## Browser regression reconciliation

First protected run [48511433876](https://github.com/jewilhel/Thinking-Canvas/actions/runs/48511433876) passed format/lint/types, unit, SQL/RLS, database-backed voice and build, then reported 83 passing browser checks and three stale expectations. Two expected the removed global Reset to baseline control; the approved replacement resets prompts only and preserves acoustic timing. The third assumed centered sticky text despite the approved top-aligned sticky default. Update those tests to verify prompt defaults without changing idle timeout, sticky default top alignment, and explicit vertical-center editing through the actual palette. All three focused local browser tests pass, as do changed-test lint/types/format checks. No runtime source or assertion-coverage reduction; final protected CI must pass on the updated PR head before merge.
