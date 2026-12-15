"""설정과 정리 기록을 JSON 파일로 저장 (윈도우: %APPDATA%\\BlueTidy)."""
from __future__ import annotations

import json
import os
import time

from .scanner import default_excludes


def data_dir() -> str:
    base = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), ".config")
    path = os.path.join(base, "BlueTidy")
    os.makedirs(path, exist_ok=True)
    return path


DEFAULTS = {
    "background": "sky",          # sky / halo / grid / sunset / plain / image
    "background_image": "",
    "image_veil": 55,             # 사용자 이미지 위에 덮는 흰색 막(%), 글씨가 잘 보이도록
    "accent": "blue",
    "to_trash": True,             # 휴지통으로 보내기 (끄면 완전 삭제)
    "folders": [],
    "excludes": default_excludes(),
    "dup_min_kb": 1,
    "dup_extensions": "",
    "junk": {},
}


class Store:
    def __init__(self, folder: str | None = None):
        self.folder = folder or data_dir()
        self.settings_path = os.path.join(self.folder, "settings.json")
        self.history_path = os.path.join(self.folder, "history.json")
        self.settings = dict(DEFAULTS)
        self.settings.update(self._load(self.settings_path, {}))
        self.history: list[dict] = self._load(self.history_path, [])

    @staticmethod
    def _load(path: str, fallback):
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, type(fallback)) else fallback
        except (OSError, ValueError):
            return fallback

    @staticmethod
    def _save(path: str, data) -> None:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.replace(tmp, path)

    def get(self, key: str):
        return self.settings.get(key, DEFAULTS.get(key))

    def set(self, key: str, value) -> None:
        self.settings[key] = value
        self._save(self.settings_path, self.settings)

    def add_history(self, kind: str, count: int, size: int, to_trash: bool, paths: list[str]) -> None:
        self.history.insert(0, {
            "time": time.time(),
            "kind": kind,
            "count": count,
            "size": size,
            "to_trash": to_trash,
            "paths": paths[:500],
        })
        del self.history[300:]
        self._save(self.history_path, self.history)

    def total_freed(self) -> int:
        return sum(int(h.get("size", 0)) for h in self.history)
