# 업무일지 PWA — 작업 규칙

회사 업무용 개인 업무일지 앱. 사용자 한 명이 안드로이드(갤럭시 플립7, 크롬)에서 홈 화면에 설치해 씀.
**사용자에게는 항상 한국어로, 쉬운 말로 답한다.** 앱 화면 문구도 쉬운 한국어(존댓말 '~요').

## 구조
- 빌드 없는 바닐라 JS PWA. 데이터는 전부 브라우저 localStorage (기기 한 대에만 저장).
- 스크립트 순서: `native.js` → `app.js` → `attend.js` → `field.js` → `quote.js` → `snap.js` → `export.js` → `ship.js` → `visit.js` → `voice.js` → `import.js` → `assist.js` → `home.js` (전역 공유). 첫 `render()`는 app.js 끝에서, 주소 실행(`runLaunchAction`)은 DOMContentLoaded 뒤.
  - `app.js`: 상태·저장·홈·수리/생산·일지·캘린더·출퇴근 계산(`isLeave`, `leaveMinutes`, `liveWorked`, `workCap`, `attStatus`)·업무 보고서·자동 출퇴근(`autoClock`)
  - `attend.js`: 출퇴근 달력·날짜 시트·플렉스 자동 출퇴근 안내·중계(ntfy.sh) 가져오기
  - `field.js`: 현장(생산 납품 + 수리를 현장 하나로)
  - `quote.js`: 견적서
  - `snap.js`: 자동 복사본(IndexedDB) — 하루 한 번 + 지우기 직전(`snapBefore`). 설정에서 보고 되살리기
  - `export.js`: 전체 엑셀 파일(.xlsx, 시트별) — JSZip으로 직접 만듦. 수리·생산 시트는 `recordsRows`(CSV와 같은 표)
  - `ship.js`: 출고 안내(문구 + 견적서 PDF 공유, `rec.shipNotice`), 고객용 장비 보고서 PDF(여러 쪽), 무상기간 끝나는 제품(`warrantyEnding`: 제품 30일·수리 보증 7일 전)
  - `visit.js`: 현장 도착 인식(GPS). 위치는 `state.field.meta[현장].geo`, 방문은 일지 `entry.visits`. 위치 권한을 이미 허락했을 때만, 앱이 열려 있을 때만 확인
  - `voice.js`: 말로 일지 쓰기(크롬 음성 인식). "내일" 뒤는 내일 할 일로(`splitVoice`)
  - `import.js`: 엑셀(.xlsx)·CSV로 일지 한꺼번에 올리기. 제목 줄·칸을 짐작(`IMP_KEYS`) → 사용자가 확인·고침 → 미리 보기 → 가져오기(`snapBefore`). 날짜별로 합치고, 있던 일지는 덧붙이기/건너뛰기/바꾸기. 현장·거래처는 메모에 📍로. 출퇴근 시각은 빈 날에만. .xls는 못 읽음
  - `assist.js`: 업무 비서(위쪽 로봇 단추·메뉴). 기간·연차·근무·현장·수리·찾기·적기는 기록에서 바로 계산(`asRule`), 나머지 질문과 글 다듬기만 샬레 로비의 AI에게(`asAskAi`, 필요한 기록만 `asFacts`로 추려 보냄). 적기는 [적기]를 눌러야 들어가고 되돌리기 있음. 출퇴근은 찍지 않음. 대화는 저장하지 않음
  - `home.js`: 싯딤의 상자(홈 앱)에 보여 줄 오늘의 모습(`homeData`: 출퇴근 시각, 할 일 **제목**만)과 하루 끝 편지(`openLetter`). 편지는 사용자가 열 때만 쓰고, 로비의 AI가 없으면 기록으로 바로 씀(`letterPlain`). 오늘 것 하나만 `settings.letter`에 보관
  - `native.js`: 안드로이드 앱에서만 동작(`IS_APP`). 파일 저장(다운로드/업무일지, `SaveFilePlugin`)·공유 창·음성 인식·휴대폰 알림(`appNotiPlan`). 웹에서는 아무것도 안 함
- **파일을 바꾸면 `sw.js`의 `CACHE` 버전을 꼭 올린다** (`worklog-vNN`). 새 JS 파일을 만들면 `sw.js` ASSETS, `index.html`, `scripts/build-www.mjs`(FILES)에도 추가. 새 폴더(예: `fonts/`)는 build-www.mjs DIRS에.

## 안드로이드 앱 (Capacitor)
- 같은 웹 파일을 앱으로 포장. `npm run build:www`가 웹 파일을 `www/`로 복사 → `npx cap sync android` (Capacitor CLI는 Node 24 이상).
- 휴대폰 알림 예약은 `isExactNotification: false` (빼면 예약할 때마다 '알람 및 리마인더' 설정 화면이 튀어나옴).
- 안드로이드 뒤로가기는 `@capacitor/app`의 backButton → `handleBack()` (빼면 뒤로가기에 앱이 그냥 꺼짐).
- `android/`는 커밋함(권한·아이콘 등 직접 고침). 앱 ID `com.bluetheme.worklog`.
- main에 올리면 GitHub Actions(`.github/workflows/android.yml`)가 APK를 만들어 Releases `app-latest`에 올림. 실패하면 Releases `app-build-log`에 기록(`build-log.txt`). 이 환경에서는 Actions API가 막혀 있어 Releases로 결과를 확인.
- 서명 키 `android/app/release.keystore`는 비밀번호로 잠겨 커밋돼 있고, 비밀번호는 깃허브 Secrets `ANDROID_KEY_PASSWORD`에만. **키를 바꾸면 휴대폰에서 덮어 설치가 안 되니 절대 새로 만들지 않는다.**
- 앱은 크롬과 저장 공간이 따로라 처음엔 백업 파일로 옮겨야 함. 웹(GitHub Pages)도 계속 유지.
- 앱 자동 시험: 개발 브랜치(`claude/…`)에 올리면 `.github/workflows/android-test.yml`이 에뮬레이터에 시험용 앱을 깔고 `scripts/app-test.cjs`로 83가지를 눌러 봄. 결과는 Releases `app-test`(summary.txt, screens.zip). 앱 기능을 바꾸면 여기에도 시험을 더한다.
- 앱 단계: 1) 포장·파일·공유·휴대폰 알림 ✅ 2) 플렉스 알림 직접 읽기 ✅ (`FlexListener`·`FlexStore`·`FlexBridgePlugin` 자바 → `native.js` `flexPull`. 문구 "근무 기록을 시작"/"근무를 종료" + 앱 이름·패키지에 flex) 3) 꺼져 있을 때 현장 도착 알림 ✅ (`SiteFence` 지오펜스, play-services-location, 위치 '항상 허용' 필요) 4) 홈 화면 위젯 ✅ (`WorkWidget`, 퇴근은 5초 안에 두 번 누름). 자바 쪽은 모두 '휴대폰에 보관 → 앱 열 때 native.js가 가져와 기록' 방식 (웹 저장소는 앱이 켜져 있을 때만 쓸 수 있어서) 5) 커버 화면 위젯 ✅ (`CoverWork`, Z 플립. 내용은 `HomeDoor.day`, 출퇴근은 `WorkWidget.clock`. 잠긴 채로도 보이므로 할 일은 개수만, 제목은 `settings.coverTodo`를 켠 때만. 잠겨 있으면 찍지 않음. `CoverSayActivity`: 말로 오늘 일지 쓰기, 저장을 눌러야 `LobbyInbox`(src `cover`)에 들어가고 `lobbyPull`이 `splitVoice`로 나눠 넣음)

- 샬레 로비(따로 만든 앱 `com.schale.lobby`)에서 말로 적은 일지 받기: `LobbyInbox`(ContentProvider, 부르는 앱의 이름과 서명 SHA-256을 확인) → 휴대폰에 보관 → 앱 열 때 `native.js` `lobbyPull`이 그날 일지 밑에 덧붙임(같은 줄은 건너뜀). 출퇴근은 받지 않는다.
- 싯딤의 상자(따로 만든 홈 앱 `com.schale.mobile`)와 연결(사용자 결정, 2026-12-28): `HomeDoor`(ContentProvider). 홈이 `HomeAllowActivity`를 열고 사용자가 [연결]을 눌러야 이어지며, 그때의 서명을 기억해 두었다가 서명이 바뀌면 다시 물어봄. 건네는 것은 출퇴근 시각·할 일 제목·수리 중 건수뿐이고 **일지의 나머지 내용·현장·거래처는 건네지 않는다.** 홈에서 누른 출퇴근은 위젯과 같은 길(`WorkWidget.clock` → `widgetPull`), 끝낸 할 일은 `LobbyInbox`(src `home`)로 들어옴. 시험: `android/app/src/test`의 `HomeDoorTest`, `CoverWorkTest`
- 로비의 AI 빌려 쓰기(사용자 결정, 2026-12-27): `LobbyPlugin.aiAsk` → 로비의 `BrainDoor`(ContentProvider, 서로 이름과 서명을 확인). 사용자가 비서에게 묻거나 편지를 열었을 때만, 그 물음에 필요한 기록만 같은 휴대폰의 로비 앱에 건넨다. **그 밖에는 일지 내용을 다른 앱이나 인터넷으로 내보내지 않는다.** 로비에서 업무일지에 대해 물으면 물은 말만 넘어오고(`LobbyInbox` `ask`) 답은 업무일지 화면에서 보여 준다. 앱 서명 키가 바뀌면 로비의 `BrainDoor.CERT`도 고쳐야 한다.

## 작업 흐름
- **새 버전을 올릴 때마다 `app.js`의 `WHATS_NEW` 맨 앞에 그 버전(`v`: 다음 APK 번호)과 바뀐 것을 쉬운 말로 더한다.** 안 본 안내는 🔔·홈 '확인할 것' 맨 위에 뜨고(`whatsNewUnseen`), 설정 › 📣 새 기능 안내에서 다시 봄. 기록이 없는 새 사용자에게는 안 띄움.
- 개발 브랜치 `claude/sweet-edison-y2wzts` → Playwright로 시험 → 커밋 → 브랜치 push → `main`을 fast-forward로 올림 (GitHub Pages로 바로 반영). 끝난 변경은 항상 main까지 올린다.
- 시험: `python3 -m http.server 8765`로 띄우고 Playwright(크로미움 설치돼 있음)로 화면을 눌러 확인. 큰 변경 뒤에는 기존 시험을 전부 다시 돌린다.
- 이 저장소는 **공개**. 개인 정보·비밀값을 커밋하지 않는다.

## 정해진 것 (바꾸지 말 것)
- **견적서 양식(템플릿) 데이터는 절대 커밋하지 않는다.** 견적서 파일 이름: `견적서 현장명_YY_MM_DD`.
- 입사일 2026-10-12 (연차 계산 기준). 주간 근무 기준 40시간, 월~일.
- 점검 = 수리 기록 + 메모에 "점검". 라우터 시리얼은 전체에서 하나뿐. 완료된 수리는 출고일이 항상 있음.
- 현장명: **대소문자가 다르면 다른 현장**, 띄어쓰기만 다르면 같은 현장.
- 생산 납품은 생산 완료일이 지나야 현장으로 들어감. NVR FEN은 설치 뒤에 현장에서 적을 수 있음.
- 업무일지에는 **출퇴근 시간 칸이 없다.** 출퇴근은 버튼이나 플렉스 자동 출퇴근으로만 찍고, 일지에서는 읽기 전용으로만 보여 준다.
- 잔업: 잔업 체크를 안 한 날은 하루 목표(기본 8시간, 연차 시간 빼고)까지만 근무로 계산. **지난 기록에도 적용.**
- 플렉스 자동 출퇴근: MacroDroid가 플렉스 알림을 보면 HTTP 요청으로 `https://ntfy.sh/<비밀 주제>/publish?message=clock-in|clock-out`을 보내고, 앱이 열릴 때 가져와서 받은 시각으로 기록. 주소의 `src`는 `flex`만 받는다(보안). 예전 방식(`?action=clock-in&src=flex&t=…` 주소 열기)도 계속 동작.
- 공휴일: 2026·2027 법정 공휴일은 처음 한 번 자동으로 넣음(`seedKrHolidays`, `krHolVer`). 사용자가 지운 건 다시 넣지 않는다.
- 연차: 입사 1년 미만에 생긴 연차(최대 11일)는 **없어지지 않고 다음 해로 넘어감** (`leaveInfo`의 `carry`).
- 잔업수당은 시급 × 1.5 (대략). 주 52시간 경고는 실제 근무(잔업 체크 안 한 날은 8시간) 기준.
- 무언가를 지우는 기능을 새로 만들면 지우기 직전에 `snapBefore('…삭제 전')`을 부른다.
- 출퇴근 화면(달력) 아래 🏢 회사 다닌 기록(`careerHTML`/`careerStats`): 입사일부터 며칠째, 총 근무일(출근 기록 있는 날), 근무·잔업 합계, 주말·공휴일 근무, 평균 출퇴근, 월별 표.
- 일지 안 쓴 날 알림: 주말·공휴일은 기본으로 안 띄움 (`skipLogRemind`, 설정 › 업무일지 스위치 · `weekendLogRemind`가 true면 띄움). 알림창·휴대폰 알림 모두.
- 앱 자동 백업 파일: 일주일마다 앱을 열 때 다운로드/업무일지에 `backup_auto_…json` 저장(`appAutoBackup`, 설정 `autoBackup` 기본 켬). 앱에서 플렉스 알림 읽기가 꺼져 있으면 🔔에 '플렉스 자동 출퇴근이 꺼져 있어요'(`flexOffNotice`, 숨기면 그달엔 안 뜸).
- 백업 알림: 설정 › 백업 파일 저장에서 기간을 고름(`backupRemindDays`: 끔·3·7·14·30일 또는 직접 입력 1~365일, 기본 7). 알림창·앱 휴대폰 알림(12:30) 모두 이 기간을 따름.
- 다이어리 종이 무늬는 그라데이션 줄무늬 말고 SVG 반복 그림·테두리로 그린다 (줄무늬 그라데이션에서 에뮬레이터가 통째로 멈춘 적 있음).
- 일지 모양: 기본은 📔 다이어리처럼 보기(`body.diary`, 설정에서 끌 수 있음). 종이 5가지(`diaryPaper`: cream·grid·kraft·pink·night → `body[data-paper]`, CSS 변수로 색). 손글씨 글꼴 Gaegu는 `fonts/`에 자주 쓰는 한글 2350자만 잘라 넣음(OFL). 보기만 바뀌고 기능은 그대로.
- 달력 숫자 색: 🎨를 누르면 색 코드(#RRGGBB·#RGB) 입력 칸이 열림. 써 본 색은 `calColorRecent`(최대 8개)로 남음.
- 하지 않기로 한 것: 라우터 QR, 현장 QR 스티커(보류), ntfy 휴대폰 알림, 예비 부품 재고 관리, 수리에 유심 칸, 기기 동기화·서버(나중에), 메모 라벨 변경, 일지 자주 쓰는 문구 버튼, 현장 점검 주기 알림. 수리 사진 첨부는 나중에.
- "API 설계 구조는 유지". 현장 제품 추가의 개통일 안내 "모르면 비워 두세요"는 그대로.

## 코드 습관
- 저장은 `upsertEntry` / `saveEntries` / `saveSettings` / `saveSites`를 거친다 (다른 창에서 바뀐 기록 감지에 필요).
- 시간 계산은 `toMin` / `fromMin` / `spanMin` / `addMinHM` / `dayTargetMin`, 오늘 근무 중 시간은 `liveWorked`, 출퇴근 상태 문구는 `attStatus`를 쓴다. 같은 계산을 새로 만들지 않는다.
- 빈 기록 지우기는 `cleanupEntry`, 연차 여부는 `isLeave` (재택·출장은 근무).
- 화면에 넣는 사용자 값은 `escapeHTML`. 주소로 들어오는 값은 정해진 값만 받는다.
