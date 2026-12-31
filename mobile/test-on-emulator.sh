#!/usr/bin/env bash
# Runs from mobile/android with an emulator up (see .github/workflows/android.yml).
set -uo pipefail
out=../results
app=com.qntmecos.entomate
mkdir -p "$out"

# A stuck adb call must fail here, not hold the runner.
adb() { timeout 60 adb "$@"; }
set -x
# The emulator's crash reporter outlives it and keeps the workflow step open.
trap 'kill $(jobs -p) 2>/dev/null; killall -INT crashpad_handler || true' EXIT

# Stop at once, with a clear reason, if the emulator itself has gone.
alive() { [ "$(adb get-state 2>/dev/null)" = device ] || { echo "The emulator died"; tail -60 "$out/release-logcat.txt"; exit 1; }; }
shot() { alive; adb exec-out screencap -p > "$out/$1.png"; }

adb logcat -c
command adb logcat > "$out/test-logcat.txt" &
log=$!
timeout 420 node ../test-sign-in.mjs
result=$?
kill $log
exit $result
