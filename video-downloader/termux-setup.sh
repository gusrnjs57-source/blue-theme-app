#!/data/data/com.termux/files/usr/bin/bash
# 휴대폰(Termux)에 '동영상 받기'를 설치한다. 한 번만 하면 된다.
set -e
pkg update -y
pkg install -y python ffmpeg git
pip install -U flask yt-dlp
cd ~
if [ -d blue-theme-app ]; then (cd blue-theme-app && git pull); else git clone --depth 1 https://github.com/gusrnjs57-source/blue-theme-app.git; fi
cat > ~/video <<'X'
#!/data/data/com.termux/files/usr/bin/bash
pip install -q -U yt-dlp
cd ~/blue-theme-app/video-downloader && python app.py
X
chmod +x ~/video
echo ""
echo "설치 끝! 앞으로는 Termux에서  ./video  만 치면 켜져요."
echo "그다음 크롬에서 http://localhost:8000 을 여세요."
