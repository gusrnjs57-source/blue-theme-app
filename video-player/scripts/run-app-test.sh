#!/usr/bin/env bash
# 에뮬레이터 안에서: 앱 설치 → 영상 넣기 → 시험 → 화면 사진 모으기
set -x
cd "$(dirname "$0")/.."
P=com.bluetheme.player
mkdir -p out
adb install -r -g app/build/outputs/apk/debug/app-debug.apk
adb install -r -g app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell mkdir -p /sdcard/Movies
adb push media/. /sdcard/Movies/
adb shell content call --uri content://media --method scan_volume --arg external_primary
sleep 5
adb logcat -c
timeout 900 adb shell am instrument -w $P.test/androidx.test.runner.AndroidJUnitRunner | tee out/result.txt
adb logcat -d -v time > out/logcat.txt
adb pull /sdcard/Android/data/$P/files/shots out/shots
grep -q '^OK (' out/result.txt
