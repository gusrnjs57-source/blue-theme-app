#!/usr/bin/env bash
# 에뮬레이터 안에서: 앱 설치 → 영상 넣기 → 시험 → 화면 사진 모으기
set -x
cd "$(dirname "$0")/.."
P=com.bluetheme.player
mkdir -p out
adb install -r -g app/build/outputs/apk/debug/app-debug.apk
adb install -r -g app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
# 전체 화면 안내창이 첫 터치를 가로채지 않게
adb shell settings put secure immersive_mode_confirmations confirmed
# 그래픽 칩 없이 그리므로 화면을 작게 해서 버벅임을 줄임
adb shell wm size 720x1600
adb shell wm density 280
adb shell mkdir -p /sdcard/Movies
adb push media/. /sdcard/Movies/
adb shell content call --uri content://media --method scan_volume --arg external_primary
sleep 5
adb logcat -c
timeout 900 adb shell am instrument -w $P.test/androidx.test.runner.AndroidJUnitRunner | tee out/result.txt
adb logcat -d -v time > out/logcat.txt
adb pull /sdcard/Android/data/$P/files/shots out/shots
grep -q '^OK (' out/result.txt; FLOW=$?

# 실제로 나눠 줄 배포판(코드 줄인 것)도 켜서 DTS 소리 영상을 틀어 봄
adb uninstall $P.test; adb uninstall $P
adb install -g app/build/outputs/apk/release/app-release.apk
adb logcat -c
ID=$(adb shell "content query --uri content://media/external/video/media --projection _id:mime_type" | grep matroska | head -1 | sed 's/.*_id=\([0-9]*\).*/\1/')
adb shell am start -W -a android.intent.action.VIEW -t video/x-matroska -d "content://media/external/video/media/$ID" $P/.PlayerActivity
sleep 8
adb exec-out screencap -p > out/shots/20-release.png
adb logcat -d -v time > out/logcat-release.txt
adb shell dumpsys media_session | grep -A12 "$P" > out/release-session.txt
adb shell dumpsys media.audio_flinger > out/release-audio.txt
if grep -q 'FATAL EXCEPTION' out/logcat-release.txt || ! grep -q 'state=PLAYING' out/release-session.txt; then echo '배포판 실패' | tee -a out/result.txt; exit 1; fi
echo "배포판 재생됨 (영상 $ID)" | tee -a out/result.txt
exit $FLOW
