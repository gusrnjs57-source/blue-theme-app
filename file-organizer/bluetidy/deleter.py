"""파일 삭제: 기본은 휴지통으로 보내기, 시스템 폴더는 절대 지우지 않음."""
from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field

from .scanner import is_protected

try:
    from send2trash import send2trash
except ImportError:  # pragma: no cover
    send2trash = None


@dataclass
class DeleteResult:
    deleted: list[str] = field(default_factory=list)
    failed: list[tuple[str, str]] = field(default_factory=list)
    freed: int = 0


def _size_of(path: str) -> int:
    if os.path.isdir(path):
        total = 0
        for root, _dirs, files in os.walk(path):
            for f in files:
                try:
                    total += os.path.getsize(os.path.join(root, f))
                except OSError:
                    pass
        return total
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def delete_paths(paths: list[str], to_trash: bool = True, progress=None, stop=None) -> DeleteResult:
    result = DeleteResult()
    # 안쪽 경로부터 지워야 빈 폴더 삭제가 꼬이지 않음
    ordered = sorted(set(paths), key=lambda p: -len(p))
    for i, path in enumerate(ordered, 1):
        if stop and stop():
            break
        if progress:
            progress("삭제하는 중", i, len(ordered))
        if is_protected(path):
            result.failed.append((path, "시스템 폴더라서 지우지 않았어요"))
            continue
        if not os.path.lexists(path):
            result.failed.append((path, "이미 없는 파일이에요"))
            continue
        size = _size_of(path)
        try:
            if to_trash:
                if send2trash is None:
                    raise OSError("휴지통 기능(send2trash)을 쓸 수 없어요")
                send2trash(path)
            elif os.path.isdir(path) and not os.path.islink(path):
                shutil.rmtree(path)
            else:
                os.remove(path)
        except Exception as e:  # noqa: BLE001 - 파일마다 이유를 보여 주려고
            result.failed.append((path, str(e) or e.__class__.__name__))
            continue
        result.deleted.append(path)
        result.freed += size
    return result
