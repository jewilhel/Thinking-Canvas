# Milestone 11 commit and merge —2026-12-10

Status: Preparing reviewed branch for protected CI and owner-authorized merge.

Owner explicitly requests committing and merging `codex/milestone-11` after approving [preview closure](milestone-11-closeout-review-2026-12-09.md). This is separate source integration authorization. Merging main may automatically deploy the code; it does not enable currently disabled production voice, native Decisions or custom-voice flags. Do not apply a new hosted migration or change production flags as part of the merge.

## Change summary

Consolidate active inference under OpenAI Decisions and Responses with validated native voice handoff and one canvas executor. Add renewable voice supervision, context/retry/greeting continuity fixes, per-canvas instructions/voice/optional timeout, custom saved voices, quiet result handling, selection/pronoun/multi-object targeting, palette pairing, repeated undo, optional connection tone and elapsed clock. Include owner-requested inline text/edit alignment fixes and property palette layout. Retain historical TypeSafe evaluation tooling and results; active runtime TypeSafe usage is disabled. Record owner acceptance and transferred M14 qualification without certifying unmet numeric gates.

## Release preparation

- Local unit suite: **1,037 passed / 11 skipped**. Those eleven are separately enabled database-backed voice tests.
- Types and full lint pass. Full formatting passes after formatting reviewable milestone documentation and excluding immutable generated JSON evaluation receipts from Prettier. Original receipt bytes/checksums are retained.
- The large lossless checkpoint fixture hit Vitest's default five-second timeout while other checks ran concurrently. Keep all its original assertions and set a per-test 30-second ceiling for shared CI CPUs; no application behavior changed. Full unit suite passes afterward.
- High-confidence OpenAI/Supabase/private-key scan and decoded JWT scan of repository candidates found no credentials. `.env.local` remains ignored/untracked. Evidence JSON has no long transcript/caption fields; saved UI screenshots were visually reviewed for credential exposure.
- Local migration reset succeeds. The legacy SQL regression still expected the global $20 ledger constraint removed by the approved owner-managed migration. Update that assertion to allow the shared ledger above $20 and additionally prove legacy capped admission still rejects an exhausted allowance; no migration/runtime change. Final database-backed checks, build and exact-head protected CI remain pending at this checkpoint. No paid provider calls or manual microphone test are required for ordinary checks.
- Remote main currently matches the original branch base `ee3c1f5e88132a9643c4ad95e08bbbf3e6fb0e36`; required protection is `quality`, with zero required approving reviews. Use a draft pull request, wait for passing exact-head CI, then mark ready and squash-merge only the reviewed head. Do not bypass protection.
- Production's existing saved replacement credentials are retained. Preserve the current production voice-off configuration and E56 preview; no branch secrets are printed or committed.

Merge/CI/deployment results will be appended after completion. Historical closure evidence remains distinguishable from the new integration checks.
