#!/usr/bin/env bash
# 에뮬레이터 안에서: 시험용 앱 설치 → 자동 시험 → 기록 저장
set -x
mkdir -p out
adb install -r -g android/app/build/outputs/apk/debug/app-debug.apk
adb logcat -c
# 기록을 계속 파일로 받아 둠 (에뮬레이터가 멈춰도 그 전까지 남게)
adb logcat -v time > out/logcat.txt 2>&1 &
LOGPID=$!
node scripts/app-test.cjs || true
sleep 2; kill $LOGPID 2>/dev/null || true
