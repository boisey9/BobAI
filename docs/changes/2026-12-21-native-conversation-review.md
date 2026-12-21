# Native conversation review

December 21, 2026 · Step 1.3.9 · Review candidate

The iPhone app should give a brief answer to a direct question and stay on topic when interrupted. Keep the original response and its evidence available even when presentation or playback changes.

## App and service

- The [conversation model](../../BobAI/ViewModels/ConversationViewModel.swift) sends up to nine recent answered pairs and a question. It excludes setup text and unanswered turns. A workspace change clears the conversation. The [client](../../BobAI/Services/BobCoreClient.swift) verifies workspace access and drops oldest whole exchanges when the encoded body would exceed 32 KiB. Oversized typed questions stay editable. Replies over the 4,000 UTF-16 unit message limit stay visible with a notice and end context carryover.
- The [presentation helper](../../BobAI/Models/ReplyPresentation.swift) removes common Markdown from the copy used for the reply bubble, accessibility and speech. It preserves the original response for follow-ups. Ambiguous text, numbered steps, URLs and code can remain literal. No length cutoff removes a caveat.
- The blue Core becomes smaller after the first question. Tapping it during playback starts a new turn after speech stops. Stop ends playback. Typing silences current or pending playback. The recognizer waits for a final transcript and requires quiet audio as well as stable text before automatic submission.
- A workspace check describes observed access. Each [source sheet](../../BobAI/Views/ReplySources.swift) retains its own revision, availability, check time, latest change and incomplete evidence. A recent check can return old records.
- The [chat route](../../Core/src/app.ts) adds [spoken guidance](../../Core/src/prompts/bob.ts) to identified, project-bound BobAI chat with chat scope and shared context. This includes typed questions and eligible older clients. Both provider adapters use the same guidance. Prefer one to three short sentences, expand on request and avoid assumptions about identity, device, dates or task status. A model can still make mistakes.
- No new access, model, database migration, request fields, microphone entitlement or persistent profile. The Web configuration change holds automatic deployment for the review branch.

## Verification

The offline Swift harnesses cover answer sources, invalid responses, workspace changes, formatting, audio interruption and follow-ups. The [Core tests](../../Core/tests/bobai-spoken-chat.test.ts) use fake provider responses, newer task evidence, an older handoff, scoped clients and denials. They verify provider requests and contracts. Live answer quality requires separate testing.

The [validation project](../../project.validation.yml) includes two UI tests. One launches the real app in Demo mode, checks settings and relaunches after typing an unsent draft. The other links the same views and conversation model with a separate fictional service and simulated audio. It checks interruption, a second turn, Stop and both partial source sheets. The app project includes none of the test services.

Use only a fresh, empty iPhone simulator. Wait until boot and the install service both complete. Run installation, smoke checks and tests serially. Confirm installed code and resource files, including the Debug dynamic library when present. The CI script requires an Xcode result with both named UI cases executed and passing.

```sh
sh scripts/test_reply_context.sh
sh scripts/test_reply_presentation.sh
sh scripts/test_voice_conversation.sh
sh scripts/test_simulator.sh "$SIMULATOR_DEVICE" "$RUNNER_TEMP/voice-review"
```

Early local Simulator runs stalled around installation before the UI runner could start. A component preview or launcher process alone cannot establish acceptance. Use current CI and local receipts to determine readiness. Keep release, recovery and on-device verification separate. Verify a real two-turn exchange, accurate sourcing, uncertainty, playback and interruption before declaring live acceptance. Retain the preceding server deployment and app build as rollback references.
