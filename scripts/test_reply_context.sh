#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build/reply-context
xcrun --sdk macosx swiftc -swift-version 5 -parse-as-library \
    -module-cache-path "$PWD/.build/reply-context/cache" \
    BobAI/Models/ConversationMessage.swift BobAI/Models/ReplyContext.swift BobAI/Models/ReplyPresentation.swift \
    BobAI/Models/WorkspaceConnection.swift BobAI/Services/BobCoreConfiguration.swift \
    BobAI/Services/BobCoreClient.swift BobAI/Services/BobService.swift \
    Tests/ReplyContextTests.swift -o .build/reply-context/tests
.build/reply-context/tests
