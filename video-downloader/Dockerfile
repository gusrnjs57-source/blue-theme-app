# 인터넷 서버(Render 등)에 올릴 때 쓰는 설정
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
ENV PORT=8000
# 켤 때마다 yt-dlp를 새것으로 (유튜브가 바뀌어도 다시 켜지면 고쳐짐)
CMD ["sh", "-c", "pip install -q -U yt-dlp; python app.py"]
