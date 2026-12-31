#!/usr/bin/env bash
# 시험용 동영상과 자막 만들기: 두 번째 값은 넣을 폴더
set -e
D="${1:?폴더}"; mkdir -p "$D"
FF="ffmpeg -v error -y -f lavfi"
V="-c:v libx264 -preset ultrafast -pix_fmt yuv420p"
$FF -i testsrc2=s=1280x720:r=30:d=60 -f lavfi -i sine=440:d=60 $V -b:v 2M -c:a aac "$D/여행 1화.mp4"
$FF -i testsrc=s=640x360:r=24:d=30 -f lavfi -i sine=880:d=30 $V -c:a dca -strict -2 -ac 2 -ar 48000 "$D/여행 10화.mkv"
$FF -i smptebars=s=360x640:r=30:d=20 -f lavfi -i sine=300:d=20 $V -c:a aac "$D/세로 영상.mp4"
# 한글 자막은 예전 방식(CP949)으로
printf '<SAMI><BODY>\n<SYNC Start=0><P Class=KRCC>안녕하세요\n<SYNC Start=30000><P Class=KRCC>두 번째 자막<br>둘째 줄\n<SYNC Start=60000><P Class=KRCC>&nbsp;\n</BODY></SAMI>\n' | iconv -f UTF-8 -t CP949 > "$D/여행 1화.smi"
