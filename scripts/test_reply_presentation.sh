#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build/reply-presentation
xcrun --sdk macosx swiftc -swift-version 5 -parse-as-library \
    -module-cache-path "$PWD/.build/reply-presentation/cache" \
    BobAI/Models/ReplyPresentation.swift Tests/ReplyPresentationTests.swift \
    -o .build/reply-presentation/tests
.build/reply-presentation/tests
