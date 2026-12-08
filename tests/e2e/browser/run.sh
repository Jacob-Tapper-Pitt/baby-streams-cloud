#!/bin/bash
# Runs one browser test against the harness: ./tests/e2e/browser/run.sh sync_e2e.py [latencyMs] [jitterMs]
# Needs Python Playwright with Chromium, and fixtures from make-fixtures.sh in /tmp/e2e/videos.
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
mkdir -p /tmp/e2e
# A harness left behind by an interrupted run would hold the port; stop exactly that process.
[ -f /tmp/e2e/harness.pid ] && kill "$(cat /tmp/e2e/harness.pid)" 2>/dev/null && sleep 0.3
[ -d /tmp/e2e/videos ] || "$ROOT/tests/e2e/browser/make-fixtures.sh"
# The harness's temporary folders go in one of their own, removed at the end (D-177).
RUNTMP="$(mktemp -d /tmp/bs-e2e-XXXXXX)"
TMPDIR="$RUNTMP" node --disable-warning=ExperimentalWarning "$ROOT/tests/e2e/harness-server.js" /tmp/e2e/videos 4100 "${2:-0}" "${3:-0}" > /tmp/e2e/harness.log 2>&1 &
HP=$!
echo $HP > /tmp/e2e/harness.pid
trap 'kill $HP 2>/dev/null; sleep 0.2; rm -rf "$RUNTMP"' EXIT   # always stop the harness (and tidy), even when a test fails
for i in $(seq 1 50); do grep -q ready /tmp/e2e/harness.log 2>/dev/null && break; sleep 0.1; done
cd "$ROOT/tests/e2e/browser" && timeout 250 python3 "$1"
