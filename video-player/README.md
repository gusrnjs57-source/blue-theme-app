# 🎬 내 플레이어

광고 없는 안드로이드 동영상 플레이어. 인터넷 권한이 아예 없어서 광고도, 밖으로 나가는 정보도 없어요.
업무일지 앱과는 따로 된 앱이에요 (`com.bluetheme.player`, 안드로이드 11 이상).

- 재생 속도 0.25~4.00배, **0.05 단위** (`Speed`: 정수 칸으로 셈)
- 자막 srt·smi·ass·vtt, 한글 예전 방식(CP949)도 읽음. 싱크 0.1초 단위 (`Subtitles.kt`)
- 이어보기, 구간 반복, 화면 잠금, 작은 창, 소리만 듣기, 잠자기 예약, 장면 저장, 소리 200%까지 키우기
- 플립을 반쯤 접으면 위쪽은 영상, 아래쪽은 단추

## 만들기
`./gradlew assembleRelease` (안드로이드 SDK 필요). 서명 키는 저장소에 없음: 환경 변수 `PLAYER_KEYSTORE`, `PLAYER_KEY_PASSWORD`.
media3와 ffmpeg 소리 해독기(Jellyfin, GPL-3.0)는 버전을 꼭 맞춘다.

## 시험
- `./gradlew testDebugUnitTest`: 자막·속도·이어보기 계산
- 개발 브랜치에 올리면 `.github/workflows/video-player-test.yml`이 에뮬레이터에서 `AppFlowTest`를 돌림
