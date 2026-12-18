# Blue Tidy · 파일 정리 프로그램 (윈도우)

맑은 하늘색과 헤일로(고리) 장식으로 꾸민 블루 테마의 파일 정리 프로그램. 캐릭터 그림 없이 배경과 도형만 쓰고, 배경은 사람마다 바꿔 쓸 수 있어요.

![홈](docs/home.png)

## 할 수 있는 것
| 메뉴 | 내용 |
|---|---|
| 👯 중복 파일 | 내용이 똑같은 파일을 찾음(이름이 달라도 찾음). 묶음을 고르면 사본들을 **나란히 비교**(사진 미리보기, 글 파일 앞부분, 위치, 크기, 수정·만든 날짜, "가장 오래됨/최근/경로 짧음" 표시). 지울 파일은 직접 체크. 자동 선택(오래된 것만 남기기 등)도 있지만 체크만 해 주고 삭제는 직접 눌러야 함 |
| 🧹 불필요한 파일 | 임시·백업 파일(*.tmp, ~$오피스 임시, *.bak, Thumbs.db…), 받다 만 파일(*.crdownload, *.part), 빈 파일, 빈 폴더, 다운로드 폴더의 오래된 설치 파일(.exe/.msi), 오래된 큰 파일, 윈도우 임시 폴더(%TEMP%). 종류별로 묶어서 보여 주고 체크한 것만 삭제 |
| 📜 정리 기록 | 언제 무엇을 얼마나 지웠는지. 휴지통 바로 열기 |
| ⚙ 설정 | 배경(맑은 하늘 / 헤일로 / 작전 지도 / 노을 / 깔끔한 흰색 / 내 사진), 강조색 5가지, 삭제 방식, 검사에서 뺄 폴더 |

![중복 파일](docs/duplicates.png)

## 안전장치
- 기본은 **휴지통으로 보내기** → 실수해도 휴지통에서 복원 가능 (설정에서 완전 삭제로 바꿀 수 있음)
- 삭제 전에 항상 개수·용량·목록을 보여 주고 한 번 더 물어봄
- 중복 묶음의 사본을 **전부** 체크하면 경고 (하나도 안 남는 것 방지)
- `C:\Windows`, `Program Files`, `ProgramData`는 무엇을 골라도 지우지 않음
- 기본으로 `AppData`, `.git`, `node_modules` 등은 검사에서 뺌, 시스템 파일·바로가기 링크·OneDrive 온라인 전용 파일(내려받기 방지)도 건너뜀
- 지금 쓰는 중일 수 있는 2일 이내 임시 파일은 윈도우 임시 폴더 검사에서 제외

## 설치 / 받기
GitHub의 **Actions → "Blue Tidy - Windows exe"** 에서 가장 최근 실행을 열고, 아래 **Artifacts**의 `BlueTidy-windows`를 받아 압축을 풀면 두 가지가 있어요.

- `BlueTidy-Setup-x.x.x.exe` : 설치 프로그램. 시작 메뉴·바탕화면 아이콘, 제어판에서 제거 가능. 관리자 권한 없이 내 계정에 설치됨(설치할 때 "모든 사용자"도 고를 수 있음). 다른 사람에게 줄 때도 이걸 주면 됨
- `BlueTidy-Portable.exe` : 설치 없이 바로 실행되는 파일 하나짜리 (USB에 넣어 다니기 좋음, 처음 켤 때 몇 초 걸림)

> 서명되지 않은 프로그램이라 처음 실행할 때 "Windows의 PC 보호" 창이 뜰 수 있어요. **추가 정보 → 실행**을 누르면 됩니다.

`tidy-v1.0.0`처럼 태그를 올리면 GitHub Releases에도 자동으로 올라가서, 다른 사람에게 링크로 나눠 주기 좋아요.

### 내 PC에서 직접 빌드
Python 3.10 이상(그리고 설치 파일까지 만들려면 [Inno Setup 6](https://jrsoftware.org/isdl.php))을 깔고 `build.bat`을 더블클릭 → `dist` 폴더에 생김.

### 개발용 실행
```
pip install -r requirements.txt
python main.py
python -m pytest -q      # 검사 로직 테스트
```

## 설정 저장 위치
`%APPDATA%\BlueTidy\settings.json`(배경·폴더·옵션), `history.json`(정리 기록). 사람마다(윈도우 계정마다) 따로 저장돼서 각자 다른 배경을 쓸 수 있어요.

## 파일 구성
| 파일 | 역할 |
|---|---|
| `bluetidy/scanner.py` | 중복 찾기(크기 → 앞뒤 일부 해시 → 전체 해시), 불필요한 파일 찾기 |
| `bluetidy/deleter.py` | 휴지통/완전 삭제, 시스템 폴더 보호 |
| `bluetidy/theme.py` | 색, 배경 그리기, 비스듬한 메뉴 버튼, 헤일로 로고 |
| `bluetidy/page_duplicates.py` · `page_junk.py` · `app.py` | 화면 |
| `installer.iss` | 설치 프로그램(Inno Setup) |
| `.github/workflows/blue-tidy-windows.yml` | GitHub에서 exe·설치 파일 자동 빌드 |
