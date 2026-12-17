#!/usr/bin/env bash
# 에뮬레이터 안에서: 시험용 앱 설치 → 자동 시험 → 기록 저장
set -x
mkdir -p out
adb install -r -g android/app/build/outputs/apk/debug/app-debug.apk
adb logcat -c
node scripts/app-test.cjs || true
adb logcat -d > out/logcat.txt || true
