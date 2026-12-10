# Milestone 11 — TypeSafe provider data review

Status: Owner approved bounded participant data in preview under published standard terms on 2026-09-29. Policies inspected 2026-09-29.

The [published privacy policy](https://typesafe.ai/legal/privacy-policy) states that TypeSafe does not train or fine tune on API input and limits input disclosure to service providers. It retains personal data as reasonably necessary for service/business purposes; no finite request-retention interval is stated. The [DPA](https://typesafe.ai/legal/data-processing) also describes retention by necessity rather than a fixed duration. The [legal documentation](https://docs.typesafe.ai/legal) offers zero data retention for enterprise customers; entitlement for this account has not been established.

Approved disposition: bounded participant data may be used in TypeSafe preview trials under the published standard terms. This approval does not establish enterprise zero retention, enable runtime flags, approve production use, or authorize hosted accounting writes. Synthetic replay and local fake-provider work can continue independently.

For approved preview processing, restrict input to the current bounded turn context, candidate IDs/labels/relationships, current task state and source-session metadata. Do not send microphone audio, images, service credentials, complete transcript source solely for session selection, or automatic transcript archives. Keep SDK logging disabled. Canonical full transcript saving remains in application code. Treat IDs and labels as participant data as well as transcript text; it is not anonymized just because names are omitted.

The runtime requires both the master enable flag and `THINKING_CANVAS_JEV_DATA_APPROVED`, with separate ending/family flags. All currently default off. Shadow calls carry the same data-policy requirements as active calls. Provider-data approval is recorded above; provider adoption remains unapproved.

Account-specific retention, subprocessor contractual details, and zero-retention entitlement remain unverified. Production enablement remains a Milestone 14 decision.
