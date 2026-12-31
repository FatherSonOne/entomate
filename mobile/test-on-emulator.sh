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

# The build people install: does it start, show the live site, and take a return link?
adb install -r app/build/outputs/apk/release/app-release.apk || exit 1
adb logcat -c
command adb logcat > "$out/release-logcat.txt" &
log=$!
adb shell am start -n $app/.MainActivity
sleep 2; shot 1-start
sleep 18; shot 2-loaded
adb shell am start -a android.intent.action.VIEW -d "'$app://open?path=/privacy'"
sleep 8; shot 3-return-link
adb shell cmd connectivity airplane-mode enable
adb shell am force-stop $app; adb shell am start -n $app/.MainActivity
sleep 8; shot 4-offline
adb shell cmd connectivity airplane-mode disable
sleep 12; shot 5-back-online
kill $log
grep -A20 "FATAL EXCEPTION" "$out/release-logcat.txt" && exit 1
adb uninstall $app

adb emu avd hostmicon
adb logcat -c
command adb logcat > "$out/test-logcat.txt" &
log=$!
timeout 480 ./gradlew connectedDebugAndroidTest --no-daemon
result=$?
kill $log
grep RecordingProbe "$out/test-logcat.txt"
exit $result
