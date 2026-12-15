@echo off
rem Blue Tidy 윈도우용 빌드 (내 PC에서 직접 만들 때)
rem 필요: Python 3.10 이상, (설치 파일까지 만들려면) Inno Setup 6
chcp 65001 >nul
cd /d %~dp0

python -m pip install -r requirements.txt pyinstaller || goto :error

rem 1) 설치용 폴더 버전 (dist\BlueTidy\BlueTidy.exe)
python -m PyInstaller --noconfirm --clean --windowed --name BlueTidy ^
  --icon assets\icon.ico --add-data "assets;assets" main.py || goto :error

rem 2) 설치 없이 바로 쓰는 파일 하나짜리 (dist\BlueTidy-Portable.exe)
python -m PyInstaller --noconfirm --onefile --windowed --name BlueTidy-Portable ^
  --icon assets\icon.ico --add-data "assets;assets" main.py || goto :error

rem 3) 설치 프로그램 (dist\BlueTidy-Setup-x.x.x.exe)
set ISCC="%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if exist %ISCC% (
  for /f %%v in ('python -c "import bluetidy;print(bluetidy.__version__)"') do set VER=%%v
  %ISCC% /DAppVersion=%VER% installer.iss || goto :error
) else (
  echo Inno Setup 6이 없어서 설치 프로그램은 건너뜀. https://jrsoftware.org/isdl.php
)

echo.
echo 완료! dist 폴더를 확인하세요.
pause
exit /b 0

:error
echo 빌드 중 오류가 났어요.
pause
exit /b 1
