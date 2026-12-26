"""파일 검사 로직 (화면과 분리되어 있어 테스트하기 쉽게 만듦).

- find_duplicates: 크기 → 앞·뒤 일부 해시 → 전체 해시 순으로 좁혀 가며 내용이 같은 파일을 찾음
- find_junk: 임시 파일, 빈 파일, 빈 폴더, 오래된 큰 파일 등 정리 후보를 찾음
"""
from __future__ import annotations

import fnmatch
import hashlib
import os
import stat
import time
from dataclasses import dataclass, field
from typing import Callable, Iterable, Iterator

CHUNK = 1024 * 1024
PARTIAL = 64 * 1024

ProgressFn = Callable[[str, int, int], None]
StopFn = Callable[[], bool]


class Cancelled(Exception):
    """사용자가 검사를 멈춤."""


@dataclass
class FileInfo:
    path: str
    size: int
    mtime: float
    atime: float = 0.0
    ctime: float = 0.0


@dataclass
class DuplicateGroup:
    digest: str
    size: int
    files: list[FileInfo] = field(default_factory=list)

    @property
    def wasted(self) -> int:
        """사본 하나만 남기면 확보되는 용량."""
        return self.size * (len(self.files) - 1)


# ---------------------------------------------------------------- 경로 도우미

def norm(path: str) -> str:
    return os.path.normcase(os.path.normpath(os.path.abspath(path)))


def is_under(path: str, parent: str) -> bool:
    p, q = norm(path), norm(parent)
    return p == q or p.startswith(q.rstrip("\\/") + os.sep)


def unique_roots(roots: Iterable[str]) -> list[str]:
    """겹치는 폴더(한 폴더가 다른 폴더 안에 있는 경우)를 하나로 합침."""
    cleaned = sorted({norm(r) for r in roots if r and os.path.isdir(r)}, key=len)
    result: list[str] = []
    for r in cleaned:
        if not any(is_under(r, kept) for kept in result):
            result.append(r)
    return result


def default_excludes() -> list[str]:
    """기본으로 건너뛰는 폴더 이름(어느 위치에 있든 이름이 같으면 제외)."""
    return [
        "Windows", "Program Files", "Program Files (x86)", "ProgramData",
        "$Recycle.Bin", "System Volume Information", "AppData",
        ".git", "node_modules", "__pycache__",
    ]


def protected_roots() -> list[str]:
    """어떤 경우에도 지우지 않는 시스템 폴더."""
    if os.name != "nt":
        return ["/bin", "/boot", "/etc", "/lib", "/proc", "/sbin", "/sys", "/usr"]
    env = os.environ
    roots = [
        env.get("SystemRoot", r"C:\Windows"),
        env.get("ProgramFiles", r"C:\Program Files"),
        env.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
        env.get("ProgramData", r"C:\ProgramData"),
    ]
    return [r for r in roots if r]


def is_protected(path: str) -> bool:
    return any(is_under(path, r) for r in protected_roots())


def _is_system_or_link(entry: os.DirEntry) -> bool:
    try:
        if entry.is_symlink():
            return True
        is_junction = getattr(entry, "is_junction", None)
        if is_junction and is_junction():
            return True
        st = entry.stat(follow_symlinks=False)
        attrs = getattr(st, "st_file_attributes", 0)
        # 윈도우 시스템 파일, 재분석 지점(OneDrive 온라인 전용 파일 등)은 건너뜀
        if attrs & getattr(stat, "FILE_ATTRIBUTE_SYSTEM", 0x4):
            return True
        if attrs & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400):
            return True
        if attrs & 0x00400000:  # FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS (클라우드 전용)
            return True
    except OSError:
        return True
    return False


def walk_files(
    roots: Iterable[str],
    excludes: Iterable[str] = (),
    stop: StopFn | None = None,
    on_dir: Callable[[str], None] | None = None,
) -> Iterator[FileInfo]:
    """폴더 안의 모든 파일을 돌려줌. 링크·시스템 파일·제외 폴더는 건너뜀."""
    exclude_names = {e.lower() for e in excludes if e and not os.path.isabs(e)}
    exclude_paths = [e for e in excludes if e and os.path.isabs(e)]
    for root in unique_roots(roots):
        stack = [root]
        while stack:
            if stop and stop():
                raise Cancelled()
            current = stack.pop()
            if on_dir:
                on_dir(current)
            try:
                with os.scandir(current) as it:
                    entries = list(it)
            except OSError:
                continue
            for e in entries:
                if _is_system_or_link(e):
                    continue
                try:
                    if e.is_dir(follow_symlinks=False):
                        if e.name.lower() in exclude_names:
                            continue
                        if any(is_under(e.path, x) for x in exclude_paths):
                            continue
                        stack.append(e.path)
                    elif e.is_file(follow_symlinks=False):
                        st = e.stat(follow_symlinks=False)
                        ctime = getattr(st, "st_birthtime", st.st_ctime)
                        yield FileInfo(e.path, st.st_size, st.st_mtime, st.st_atime, ctime)
                except OSError:
                    continue


# ---------------------------------------------------------------- 해시

def _hash_file(path: str, size: int, partial: bool, stop: StopFn | None) -> str | None:
    h = hashlib.blake2b(digest_size=20)
    try:
        with open(path, "rb") as f:
            if partial:
                h.update(f.read(PARTIAL))
                if size > PARTIAL * 2:
                    f.seek(-PARTIAL, os.SEEK_END)
                    h.update(f.read(PARTIAL))
            else:
                while True:
                    if stop and stop():
                        raise Cancelled()
                    block = f.read(CHUNK)
                    if not block:
                        break
                    h.update(block)
    except OSError:
        return None
    return h.hexdigest()


def find_duplicates(
    roots: Iterable[str],
    excludes: Iterable[str] = (),
    min_size: int = 1,
    extensions: Iterable[str] = (),
    progress: ProgressFn | None = None,
    stop: StopFn | None = None,
) -> list[DuplicateGroup]:
    """내용이 완전히 같은 파일 묶음을 찾음 (낭비 용량이 큰 순서)."""
    exts = {("." + x.lower().lstrip(".")) for x in extensions if x.strip()}
    report = progress or (lambda *_: None)

    # 1) 크기별로 모으기
    by_size: dict[int, list[FileInfo]] = {}
    count = 0
    for fi in walk_files(roots, excludes, stop):
        count += 1
        if count % 500 == 0:
            report("파일 목록 읽는 중", count, 0)
        if fi.size < max(min_size, 1):
            continue
        if exts and os.path.splitext(fi.path)[1].lower() not in exts:
            continue
        by_size.setdefault(fi.size, []).append(fi)
    report("파일 목록 읽는 중", count, 0)

    candidates = [g for g in by_size.values() if len(g) > 1]

    # 2) 앞·뒤 일부만 해시
    total = sum(len(g) for g in candidates)
    done = 0
    second: list[list[FileInfo]] = []
    for group in candidates:
        buckets: dict[str, list[FileInfo]] = {}
        for fi in group:
            if stop and stop():
                raise Cancelled()
            d = _hash_file(fi.path, fi.size, True, stop)
            done += 1
            if done % 50 == 0 or done == total:
                report("빠른 비교 중", done, total)
            if d is not None:
                buckets.setdefault(d, []).append(fi)
        second.extend(b for b in buckets.values() if len(b) > 1)

    # 3) 전체 해시 (작은 파일은 2단계에서 이미 전체를 읽었으므로 그대로 확정)
    total = sum(len(g) for g in second)
    done = 0
    groups: list[DuplicateGroup] = []
    for group in second:
        size = group[0].size
        if size <= PARTIAL:  # 앞부분 해시가 곧 전체 내용
            d = _hash_file(group[0].path, size, False, stop) or ""
            groups.append(DuplicateGroup(d, size, sorted(group, key=lambda f: f.path.lower())))
            done += len(group)
            report("정밀 비교 중", done, total)
            continue
        buckets = {}
        for fi in group:
            d = _hash_file(fi.path, fi.size, False, stop)
            done += 1
            report("정밀 비교 중", done, total)
            if d is not None:
                buckets.setdefault(d, []).append(fi)
        for d, files in buckets.items():
            if len(files) > 1:
                groups.append(DuplicateGroup(d, size, sorted(files, key=lambda f: f.path.lower())))

    groups.sort(key=lambda g: (-g.wasted, g.files[0].path.lower()))
    return groups


# ---------------------------------------------------------------- 자동 선택 규칙

def auto_select(group: DuplicateGroup, rule: str) -> set[str]:
    """규칙에 따라 '삭제할' 파일 경로를 고름. 언제나 하나는 남김."""
    files = list(group.files)
    if len(files) < 2:
        return set()
    if rule == "keep_oldest":
        keep = min(files, key=lambda f: (f.mtime, f.path))
    elif rule == "keep_newest":
        keep = max(files, key=lambda f: (f.mtime, f.path))
    elif rule == "keep_shortest":
        keep = min(files, key=lambda f: (len(f.path), f.path))
    elif rule.startswith("keep_in:"):
        folder = rule[len("keep_in:"):]
        inside = [f for f in files if is_under(f.path, folder)]
        if not inside:
            return set()
        keep = min(inside, key=lambda f: (len(f.path), f.path))
    else:
        return set()
    return {f.path for f in files if f is not keep}


# ---------------------------------------------------------------- 불필요한 파일

JUNK_CATEGORIES = {
    "temp": "임시·백업 파일",
    "partial": "다운로드 실패·미완성 파일",
    "empty_file": "빈 파일 (0바이트)",
    "empty_dir": "빈 폴더",
    "installer": "오래된 설치 파일 (다운로드 폴더)",
    "old_large": "오래된 큰 파일",
    "system_temp": "윈도우 임시 폴더",
}

TEMP_PATTERNS = [
    "*.tmp", "*.temp", "~$*", "*.~*", "~*.tmp", "*.bak", "*.old", "*.chk",
    "*.dmp", "thumbs.db", "ehthumbs.db", ".ds_store", "._*", "*.swp",
]
PARTIAL_PATTERNS = ["*.crdownload", "*.part", "*.partial", "*.download", "*.opdownload"]
INSTALLER_PATTERNS = ["*.exe", "*.msi", "*.msix", "*.appx"]


@dataclass
class JunkItem:
    path: str
    size: int
    mtime: float
    category: str
    is_dir: bool = False


@dataclass
class JunkOptions:
    temp: bool = True
    partial: bool = True
    empty_file: bool = True
    empty_dir: bool = True
    installer: bool = True
    installer_days: int = 30
    old_large: bool = True
    large_mb: int = 500
    large_days: int = 365
    system_temp: bool = False
    system_temp_days: int = 2


def _match(name: str, patterns: list[str]) -> bool:
    low = name.lower()
    return any(fnmatch.fnmatchcase(low, p) for p in patterns)


def downloads_dir() -> str:
    return os.path.join(os.path.expanduser("~"), "Downloads")


def system_temp_dir() -> str:
    import tempfile

    return tempfile.gettempdir()


def find_empty_dirs(
    roots: Iterable[str], excludes: Iterable[str] = (), stop: StopFn | None = None
) -> list[str]:
    """파일이 하나도 없는 폴더 중 가장 바깥 폴더들만 돌려줌 (검사 폴더 자체는 제외)."""
    exclude_names = {e.lower() for e in excludes if e and not os.path.isabs(e)}
    result: list[str] = []

    def visit(path: str) -> bool:
        if stop and stop():
            raise Cancelled()
        try:
            with os.scandir(path) as it:
                entries = list(it)
        except OSError:
            return False
        empty_children: list[str] = []
        all_empty = True
        for e in entries:
            try:
                if _is_system_or_link(e):
                    all_empty = False
                    continue
                if e.is_dir(follow_symlinks=False):
                    if e.name.lower() in exclude_names:
                        all_empty = False
                        continue
                    if visit(e.path):
                        empty_children.append(e.path)
                    else:
                        all_empty = False
                else:
                    all_empty = False
            except OSError:
                all_empty = False
        if not all_empty:
            result.extend(empty_children)
        return all_empty

    for root in unique_roots(roots):
        if visit(root):
            # 검사한 폴더 자체가 비었으면 그 안의 하위 폴더만 후보로
            try:
                with os.scandir(root) as it:
                    result.extend(e.path for e in it if e.is_dir(follow_symlinks=False))
            except OSError:
                pass
    return sorted(result, key=str.lower)


def find_junk(
    roots: Iterable[str],
    options: JunkOptions,
    excludes: Iterable[str] = (),
    progress: ProgressFn | None = None,
    stop: StopFn | None = None,
    now: float | None = None,
) -> list[JunkItem]:
    report = progress or (lambda *_: None)
    now = now or time.time()
    day = 86400
    roots = list(roots)
    items: list[JunkItem] = []
    dl = norm(downloads_dir())

    count = 0
    for fi in walk_files(roots, excludes, stop):
        count += 1
        if count % 500 == 0:
            report("파일 살펴보는 중", count, 0)
        name = os.path.basename(fi.path)
        cat = None
        if options.partial and _match(name, PARTIAL_PATTERNS):
            cat = "partial"
        elif options.temp and _match(name, TEMP_PATTERNS):
            cat = "temp"
        elif options.empty_file and fi.size == 0:
            cat = "empty_file"
        elif (
            options.installer
            and _match(name, INSTALLER_PATTERNS)
            and is_under(fi.path, dl)
            and now - fi.mtime > options.installer_days * day
        ):
            cat = "installer"
        elif (
            options.old_large
            and fi.size >= options.large_mb * 1024 * 1024
            and now - fi.mtime > options.large_days * day
        ):
            cat = "old_large"
        if cat:
            items.append(JunkItem(fi.path, fi.size, fi.mtime, cat))
    report("파일 살펴보는 중", count, 0)

    if options.empty_dir:
        report("빈 폴더 찾는 중", 0, 0)
        for d in find_empty_dirs(roots, excludes, stop):
            try:
                mtime = os.path.getmtime(d)
            except OSError:
                mtime = 0
            items.append(JunkItem(d, 0, mtime, "empty_dir", True))

    if options.system_temp:
        report("윈도우 임시 폴더 살펴보는 중", 0, 0)
        tmp = system_temp_dir()
        seen = {norm(i.path) for i in items}
        for fi in walk_files([tmp], (), stop):
            if now - fi.mtime < options.system_temp_days * day:
                continue  # 지금 쓰고 있을 수 있는 최근 파일은 제외
            if norm(fi.path) in seen:
                continue
            items.append(JunkItem(fi.path, fi.size, fi.mtime, "system_temp"))

    items = [i for i in items if not is_protected(i.path)]
    order = list(JUNK_CATEGORIES)
    items.sort(key=lambda i: (order.index(i.category), -i.size, i.path.lower()))
    return items


# ---------------------------------------------------------------- 표시 도우미

def human_size(n: float) -> str:
    units = ["B", "KB", "MB", "GB", "TB"]
    i = 0
    while n >= 1024 and i < len(units) - 1:
        n /= 1024
        i += 1
    return f"{int(n)} {units[i]}" if i == 0 else f"{n:.1f} {units[i]}"
