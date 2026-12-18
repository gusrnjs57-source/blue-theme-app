"""동영상 받기 — 주소를 넣으면 그 페이지의 동영상을 찾아 내려받는 작은 웹 프로그램.

yt-dlp(https://github.com/yt-dlp/yt-dlp)로 영상을 찾고 받는다.
실행: python app.py  →  브라우저에서 http://localhost:8000

환경 변수
  PORT          서버 포트 (기본 8000)
  APP_PASSWORD  정하면 화면에서 이 비밀번호를 넣어야 쓸 수 있음 (인터넷에 올릴 때 꼭 정하기)
  ALLOW_LOCAL   1 이면 내부 주소(127.0.0.1 등)도 허용 (시험용)
"""
import ipaddress
import os
import re
import shutil
import socket
import tempfile
import threading
import time
import uuid
from urllib.parse import quote, unquote, urlparse

from flask import Flask, abort, jsonify, request, send_file, send_from_directory

import yt_dlp

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(HERE, "static")
PASSWORD = os.environ.get("APP_PASSWORD", "")
ALLOW_LOCAL = os.environ.get("ALLOW_LOCAL") == "1"
HAS_FFMPEG = shutil.which("ffmpeg") is not None
JOB_TTL = 30 * 60          # 받은 파일은 30분 뒤 지움
MAX_JOBS = 3               # 동시에 받는 개수
WORK = os.path.join(tempfile.gettempdir(), "video-downloader")
os.makedirs(WORK, exist_ok=True)

app = Flask(__name__, static_folder=None)
jobs = {}
jobs_lock = threading.Lock()


# ---------- 공통 ----------

def err(msg, code=400):
    resp = jsonify({"error": msg})
    resp.status_code = code
    return resp


def check_password():
    if PASSWORD and unquote(request.headers.get("X-Password", "")) != PASSWORD:
        abort(err("비밀번호가 맞지 않아요.", 401))


def check_url(url):
    """http/https 주소만, 내부망 주소는 막는다."""
    url = (url or "").strip()
    m = re.search(r"https?://\S+", url)   # 공유하기로 들어온 '제목 + 주소' 글도 받기
    if not m:
        return None, "주소는 http:// 또는 https:// 로 시작해야 해요."
    url = m.group(0)
    host = urlparse(url).hostname
    if not host:
        return None, "주소를 알아볼 수 없어요."
    if not ALLOW_LOCAL:
        try:
            for info in socket.getaddrinfo(host, None):
                ip = ipaddress.ip_address(info[4][0])
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    return None, "이 주소는 받을 수 없어요."
        except socket.gaierror:
            return None, "주소를 찾을 수 없어요. 철자를 확인해 주세요."
    return url, None


def friendly(e):
    """yt-dlp 오류를 쉬운 말로."""
    s = re.sub(r"\x1b\[[0-9;]*m", "", str(e))
    low = s.lower()
    if "sign in to confirm" in low or "not a bot" in low:
        return "사이트가 서버를 로봇으로 보고 막았어요. 휴대폰에서 직접 켜는 방법(Termux)을 써 보세요."
    if "private" in low:
        return "비공개 영상이라 받을 수 없어요."
    if "unsupported url" in low or "no video formats" in low:
        return "이 페이지에서 동영상을 찾지 못했어요."
    if "http error 404" in low:
        return "페이지가 없어요 (404)."
    if "http error 403" in low:
        return "사이트가 접근을 막았어요 (403)."
    if "age" in low and "confirm" in low:
        return "나이 확인이 필요한 영상이라 받을 수 없어요."
    if "drm" in low:
        return "복사 방지(DRM)가 걸린 영상이라 받을 수 없어요."
    return "받지 못했어요: " + s.replace("ERROR: ", "")[:300]


def base_opts():
    return {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": 20,
        "retries": 3,
    }


# ---------- 화질 고르기 ----------

def fmt_for(choice):
    """choice: best | 1080 | 720 | 480 | 360 | audio  →  yt-dlp 형식 문자열과 추가 옵션"""
    if choice == "audio":
        return "ba[ext=m4a]/ba/b", {}
    h = "" if choice == "best" else f"[height<={int(choice)}]"
    if HAS_FFMPEG:
        # 휴대폰에서 잘 열리는 mp4(H.264+AAC)를 먼저, 없으면 아무거나 합쳐서 mp4로
        fmt = (f"bv*{h}[ext=mp4][vcodec^=avc]+ba[ext=m4a]/"
               f"bv*{h}[ext=mp4]+ba[ext=m4a]/bv*{h}+ba/b{h}/b")
        return fmt, {"merge_output_format": "mp4"}
    # ffmpeg가 없으면 소리·화면이 이미 합쳐진 파일만
    return f"b{h}[ext=mp4]/b{h}/b", {}


def choices_from(info):
    heights = set()
    has_audio_only = False
    for f in info.get("formats") or []:
        if f.get("vcodec") not in (None, "none") and f.get("height"):
            if HAS_FFMPEG or f.get("acodec") not in (None, "none"):
                heights.add(f["height"])
        if f.get("vcodec") == "none" and f.get("acodec") not in (None, "none"):
            has_audio_only = True
    if not info.get("formats") and info.get("height"):
        heights.add(info["height"])
    out = [{"id": "best", "label": "가장 좋은 화질"}]
    for h in (1080, 720, 480, 360):
        if any(x >= h for x in heights) and max(heights) > h:
            out.append({"id": str(h), "label": f"{h}p"})
    if has_audio_only:
        out.append({"id": "audio", "label": "소리만 (m4a)"})
    return out


# ---------- 받기 작업 ----------

def cleanup():
    now = time.time()
    with jobs_lock:
        for jid in [j for j, v in jobs.items() if now - v["created"] > JOB_TTL]:
            shutil.rmtree(jobs[jid]["dir"], ignore_errors=True)
            del jobs[jid]


def run_job(jid, url, choice):
    job = jobs[jid]

    def hook(d):
        if d["status"] == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            done = d.get("downloaded_bytes") or 0
            job["done"], job["total"] = done, total
            job["speed"] = d.get("speed") or 0
            if total:
                job["percent"] = min(99.0, done * 100.0 / total)
        elif d["status"] == "finished":
            job["stage"] = "합치는 중"

    fmt, extra = fmt_for(choice)
    opts = base_opts() | extra | {
        "format": fmt,
        "outtmpl": os.path.join(job["dir"], "%(title).120B.%(ext)s"),
        "progress_hooks": [hook],
        "restrictfilenames": False,
        "windowsfilenames": True,
    }
    try:
        job["stage"] = "받는 중"
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.extract_info(url, download=True)
        files = [f for f in os.listdir(job["dir"])
                 if not f.endswith((".part", ".ytdl")) and ".temp." not in f]
        if not files:
            raise RuntimeError("파일이 만들어지지 않았어요.")
        files.sort(key=lambda f: os.path.getsize(os.path.join(job["dir"], f)), reverse=True)
        job["file"] = files[0]
        job["size"] = os.path.getsize(os.path.join(job["dir"], files[0]))
        job["percent"] = 100.0
        job["stage"] = "완료"
    except Exception as e:  # noqa: BLE001
        job["stage"] = "실패"
        job["error"] = friendly(e)


# ---------- 주소 ----------

@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.get("/<path:name>")
def static_files(name):
    if name in ("manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png", "icon.svg"):
        return send_from_directory(STATIC, name)
    abort(404)


@app.get("/api/status")
def status():
    return jsonify({"needPassword": bool(PASSWORD), "ffmpeg": HAS_FFMPEG,
                    "ytdlp": yt_dlp.version.__version__})


@app.post("/api/info")
def api_info():
    check_password()
    url, problem = check_url((request.get_json(silent=True) or {}).get("url"))
    if problem:
        return err(problem)
    try:
        with yt_dlp.YoutubeDL(base_opts()) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as e:  # noqa: BLE001
        return err(friendly(e))
    if info.get("_type") == "playlist":
        entries = [e for e in (info.get("entries") or []) if e]
        if not entries:
            return err("이 페이지에서 동영상을 찾지 못했어요.")
        info = entries[0]
    return jsonify({
        "url": info.get("webpage_url") or url,
        "title": info.get("title") or "제목 없음",
        "thumbnail": info.get("thumbnail"),
        "duration": info.get("duration"),
        "uploader": info.get("uploader") or info.get("channel"),
        "site": info.get("extractor_key"),
        "choices": choices_from(info),
    })


@app.post("/api/download")
def api_download():
    check_password()
    cleanup()
    body = request.get_json(silent=True) or {}
    url, problem = check_url(body.get("url"))
    if problem:
        return err(problem)
    choice = str(body.get("choice") or "best")
    if choice not in ("best", "1080", "720", "480", "360", "audio"):
        return err("화질 값이 이상해요.")
    with jobs_lock:
        busy = sum(1 for j in jobs.values() if j["stage"] in ("준비", "받는 중", "합치는 중"))
        if busy >= MAX_JOBS:
            return err("지금 받는 영상이 많아요. 잠시 뒤에 다시 해 주세요.", 429)
        jid = uuid.uuid4().hex
        jobs[jid] = {"created": time.time(), "dir": tempfile.mkdtemp(dir=WORK),
                     "stage": "준비", "percent": 0.0, "done": 0, "total": 0, "speed": 0}
    threading.Thread(target=run_job, args=(jid, url, choice), daemon=True).start()
    return jsonify({"job": jid})


def get_job(jid):
    if not re.fullmatch(r"[0-9a-f]{32}", jid or ""):
        abort(404)
    job = jobs.get(jid)
    if not job:
        abort(err("작업을 찾을 수 없어요. 처음부터 다시 해 주세요.", 404))
    return job


@app.get("/api/job/<jid>")
def api_job(jid):
    job = get_job(jid)
    return jsonify({k: job.get(k) for k in
                    ("stage", "percent", "done", "total", "speed", "file", "size", "error")})


@app.get("/api/file/<jid>")
def api_file(jid):
    # 파일 받기는 링크로 열리므로 비밀번호는 주소의 p 값으로도 받는다
    if PASSWORD and request.args.get("p", "") != PASSWORD:
        abort(401)
    job = get_job(jid)
    if not job.get("file"):
        abort(404)
    name = job["file"]
    ext = os.path.splitext(name)[1] or ".mp4"
    resp = send_file(os.path.join(job["dir"], name))
    # 한글 이름은 filename*, 옛 브라우저용 이름은 영어로
    resp.headers["Content-Disposition"] = (
        f'attachment; filename="video{ext}"; filename*=UTF-8\'\'{quote(name)}')
    return resp


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    print(f"동영상 받기 준비 완료 → 브라우저에서 http://localhost:{port} 을 여세요")
    print(f"(ffmpeg {'있음' if HAS_FFMPEG else '없음 — 고화질은 합칠 수 없어 낮은 화질만'})")
    app.run(host="0.0.0.0", port=port, threaded=True)
