#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build/voice-conversation
xcrun --sdk macosx swiftc -swift-version 5 -parse-as-library \
    -module-cache-path "$PWD/.build/voice-conversation/cache" \
    BobAI/Models/ConversationMessage.swift BobAI/Models/ReplyContext.swift BobAI/Models/ReplyPresentation.swift \
    BobAI/Models/WorkspaceConnection.swift BobAI/Models/VoicePauseMeter.swift \
    BobAI/ViewModels/ConversationViewModel.swift \
    Tests/VoiceConversationTests.swift -o .build/voice-conversation/tests
.build/voice-conversation/tests
