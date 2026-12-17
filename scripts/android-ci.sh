#!/usr/bin/env bash
set -euo pipefail
mkdir -p artifacts/qa/appium
export EXPO_PUBLIC_SUPABASE_URL="$SUPABASE_URL"
adb reverse tcp:54321 tcp:54321
export EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$SUPABASE_ANON_KEY"
APK="$GITHUB_WORKSPACE/apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk"
if [[ ! -f "$APK" ]]; then
  (cd apps/mobile && npx expo prebuild --platform android --no-install --non-interactive &&
    cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=x86_64)
fi
adb install -r "$APK"
adb shell pm path com.nutryza.app
adb reverse tcp:8081 tcp:8081
if ! npx appium driver list --installed --json 2>/dev/null | grep -q '"uiautomator2"'; then
  npx appium driver install uiautomator2
fi
(cd apps/mobile && CI=1 npx expo start --localhost --port 8081) > artifacts/qa/appium/metro.log 2>&1 &
npx appium --address 0.0.0.0 --port 4723 > artifacts/qa/appium/appium-server.log 2>&1 &
for attempt in $(seq 1 60); do
  if curl --fail --silent http://127.0.0.1:8081/status > /dev/null; then break; fi
  sleep 2
done
if ! curl --fail --silent http://127.0.0.1:8081/status > /dev/null; then
  tail -n 100 artifacts/qa/appium/metro.log || true
  exit 1
fi
for attempt in $(seq 1 60); do
  if curl --fail --silent http://127.0.0.1:4723/status > /dev/null; then break; fi
  sleep 2
done
if ! curl --fail --silent http://127.0.0.1:4723/status > /dev/null; then
  tail -n 100 artifacts/qa/appium/appium-server.log || true
  exit 1
fi
export APPIUM_URL=http://127.0.0.1:4723
export APPIUM_APP_PATH="$APK"
export ANDROID_SERIAL=emulator-5554
export QA_ARTIFACT_DIR=artifacts/qa/appium
adb shell settings put secure autofill_service null || true
adb shell settings put secure show_ime_with_hard_keyboard 0 || true
adb shell ime disable com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME || true
selection=()
if [[ "${ANDROID_SHARD_INDEX:-0}" != 0 ]]; then
  selection=(-k test_catalogue_search_detail_and_nutrition_value)
fi
python -m pytest "${selection[@]}" -vv tests/automation/test_appium_mobile.py \
  --tb=short --timeout=120 \
  --junitxml=artifacts/qa/appium/junit.xml || {
    adb logcat -d -t 1000 ReactNativeJS:V AndroidRuntime:E *:S > artifacts/qa/appium/android-crash-log.txt
    exit 1
  }
