#!/bin/sh
# The caller supplies a disposable simulator and a new result directory.
set -eu
cd "$(dirname "$0")/.."
device=${1:?Provide the UUID of an empty booted iPhone simulator}
out=${2:?Provide a new directory for the test result}
mkdir -p "$out"
out=$(cd "$out" && pwd)
test ! -e "$out/review.xcresult"
xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = [d for group in json.load(sys.stdin)["devices"].values() for d in group
           if d["udid"] == sys.argv[1] and d["state"] == "Booted"
           and "iPhone" in d.get("deviceTypeIdentifier","")]
if len(devices) != 1:
    sys.exit("Expected one booted iPhone simulator")
print("Testing", devices[0]["name"])' "$device"
xcodegen generate --spec project.validation.yml
xcodebuild test -project BobAIValidation.xcodeproj -scheme BobAIChecks \
  -destination "platform=iOS Simulator,id=$device" -destination-timeout 180 \
  -derivedDataPath "$out/DerivedData" -resultBundlePath "$out/review.xcresult" \
  -parallel-testing-enabled NO -jobs 1 -disableAutomaticPackageResolution \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO
xcrun xcresulttool get test-results summary --path "$out/review.xcresult" > "$out/summary.json"
xcrun xcresulttool get test-results tests --path "$out/review.xcresult" > "$out/tests.json"
python3 - "$out" <<'PY'
from pathlib import Path
import json, sys
base = Path(sys.argv[1])
summary = json.loads((base/"summary.json").read_text())
tests = json.loads((base/"tests.json").read_text())
def walk(item):
    if isinstance(item, dict):
        if item.get("nodeType") == "Test Case":
            yield item
        for child in item.values():
            yield from walk(child)
    elif isinstance(item, list):
        for child in item:
            yield from walk(child)
passed = {row["name"].split("(")[0] for row in walk(tests) if row.get("result") == "Passed"}
expected = {"testDemoHomeAndRelaunch", "testTwoTurns"}
if (summary.get("result") != "Passed" or summary.get("passedTests") != 2
    or summary.get("failedTests") != 0 or summary.get("skippedTests") != 0
    or not expected.issubset(passed)):
    sys.exit(f"Expected both simulator checks to run and pass. Found {sorted(passed)}")
print("Verified in the Xcode result bundle", sorted(passed))
PY
