#!/usr/bin/env bash
# Opens a probe project (scripts/probe-project.ts) in a Tendril app on a running emulator and says whether it loaded.
#   scripts/probe-emulator.sh <apk> <probe-dir>
# The project is served by Metro on this machine and reached through `adb reverse`, the same way a developer's phone reaches a dev server.
set -u
APK="$1"; DIR="$2"
PACKAGE=in.co.tendril.preview

adb install -r "$APK" || exit 1
adb reverse tcp:8081 tcp:8081
adb logcat -c

# Stopped on the way out, or the step would wait for it forever.
(cd "$DIR" && exec env CI=1 npx expo start --port 8081 > metro.log 2>&1 < /dev/null) &
METRO=$!
trap 'kill $METRO 2>/dev/null' EXIT
for _ in $(seq 1 60); do curl -sf http://localhost:8081/status > /dev/null && break; sleep 2; done

adb shell am start -a android.intent.action.VIEW -d "tendril://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" "$PACKAGE" > /dev/null

for _ in $(seq 1 90); do
  LOG=$(adb logcat -d -s ReactNativeJS)
  if echo "$LOG" | grep -q TENDRIL_PROBE_OK; then echo "Probe loaded."; exit 0; fi
  if echo "$LOG" | grep -q TENDRIL_PROBE_FAILED; then echo "$LOG" | grep TENDRIL_PROBE_FAILED; exit 1; fi
  sleep 3
done
echo "The probe project never reported. Metro said:"; tail -20 "$DIR/metro.log"; adb logcat -d -b crash | tail -20
exit 1
