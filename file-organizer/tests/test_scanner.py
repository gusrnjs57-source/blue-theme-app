import os
import time

from bluetidy import scanner
from bluetidy.deleter import delete_paths
from bluetidy.scanner import JunkOptions, auto_select, find_duplicates, find_junk


def write(path, data: bytes, age_days: float = 0):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
    if age_days:
        t = time.time() - age_days * 86400
        os.utime(path, (t, t))
    return path


def test_duplicates_found_by_content(tmp_path):
    a = write(str(tmp_path / "a" / "photo.jpg"), b"x" * 5000)
    b = write(str(tmp_path / "b" / "copy of photo.jpg"), b"x" * 5000)
    write(str(tmp_path / "b" / "other.jpg"), b"y" * 5000)  # 크기만 같고 내용 다름
    groups = find_duplicates([str(tmp_path)])
    assert len(groups) == 1
    assert {f.path for f in groups[0].files} == {a, b}
    assert groups[0].wasted == 5000


def test_large_files_same_head_and_tail_but_different_middle(tmp_path):
    size = 3 * 1024 * 1024
    base = bytearray(b"a" * size)
    other = bytearray(base)
    other[size // 2] = ord("b")
    write(str(tmp_path / "1.bin"), bytes(base))
    write(str(tmp_path / "2.bin"), bytes(other))
    write(str(tmp_path / "3.bin"), bytes(base))
    groups = find_duplicates([str(tmp_path)])
    assert len(groups) == 1
    assert sorted(os.path.basename(f.path) for f in groups[0].files) == ["1.bin", "3.bin"]


def test_medium_files_differing_after_first_chunk(tmp_path):
    # 64KB~128KB 사이: 앞부분만 같으면 안 됨
    write(str(tmp_path / "1.bin"), b"a" * 70000 + b"1" * 30000)
    write(str(tmp_path / "2.bin"), b"a" * 70000 + b"2" * 30000)
    assert find_duplicates([str(tmp_path)]) == []


def test_overlapping_roots_and_excludes(tmp_path):
    write(str(tmp_path / "x" / "f.txt"), b"same")
    write(str(tmp_path / "x" / "node_modules" / "f.txt"), b"same")
    write(str(tmp_path / "y" / "f.txt"), b"same")
    groups = find_duplicates([str(tmp_path), str(tmp_path / "x")], excludes=["node_modules"])
    assert len(groups) == 1 and len(groups[0].files) == 2


def test_extension_and_min_size_filter(tmp_path):
    write(str(tmp_path / "a.png"), b"p" * 100)
    write(str(tmp_path / "b.png"), b"p" * 100)
    write(str(tmp_path / "a.txt"), b"t" * 100)
    write(str(tmp_path / "b.txt"), b"t" * 100)
    assert len(find_duplicates([str(tmp_path)], extensions=["png"])) == 1
    assert find_duplicates([str(tmp_path)], min_size=1000) == []


def test_auto_select_always_keeps_one(tmp_path):
    old = write(str(tmp_path / "old" / "f"), b"z" * 10, age_days=10)
    new = write(str(tmp_path / "new" / "deeper" / "f"), b"z" * 10)
    g = find_duplicates([str(tmp_path)])[0]
    assert auto_select(g, "keep_oldest") == {new}
    assert auto_select(g, "keep_newest") == {old}
    assert auto_select(g, "keep_shortest") == {new}
    assert auto_select(g, "keep_in:" + str(tmp_path / "new")) == {old}
    assert auto_select(g, "keep_in:" + str(tmp_path / "nowhere")) == set()


def test_junk_categories(tmp_path):
    write(str(tmp_path / "doc.tmp"), b"1")
    write(str(tmp_path / "~$report.docx"), b"1")
    write(str(tmp_path / "movie.mp4.crdownload"), b"1")
    write(str(tmp_path / "empty.txt"), b"")
    write(str(tmp_path / "keep.txt"), b"hello")
    os.makedirs(tmp_path / "empty_dir" / "inner")
    os.makedirs(tmp_path / "full_dir")
    write(str(tmp_path / "full_dir" / "a.txt"), b"a")
    write(str(tmp_path / "big.iso"), b"b" * 2048, age_days=400)
    opts = JunkOptions(large_mb=0, large_days=365)
    items = find_junk([str(tmp_path)], opts)
    cats = {os.path.basename(i.path): i.category for i in items}
    assert cats["doc.tmp"] == "temp"
    assert cats["~$report.docx"] == "temp"
    assert cats["movie.mp4.crdownload"] == "partial"
    assert cats["empty.txt"] == "empty_file"
    assert cats["empty_dir"] == "empty_dir"
    assert "inner" not in cats  # 바깥 빈 폴더만
    assert "full_dir" not in cats and "keep.txt" not in cats
    assert cats["big.iso"] == "old_large"


def test_installer_only_in_downloads(tmp_path, monkeypatch):
    dl = tmp_path / "Downloads"
    monkeypatch.setattr(scanner, "downloads_dir", lambda: str(dl))
    write(str(dl / "setup.exe"), b"x", age_days=60)
    write(str(dl / "new_setup.exe"), b"x")
    write(str(tmp_path / "apps" / "tool.exe"), b"x", age_days=60)
    items = find_junk([str(tmp_path)], JunkOptions(old_large=False))
    names = {os.path.basename(i.path) for i in items if i.category == "installer"}
    assert names == {"setup.exe"}


def test_delete_permanently(tmp_path):
    f = write(str(tmp_path / "a.tmp"), b"123")
    d = tmp_path / "empty"
    d.mkdir()
    r = delete_paths([f, str(d), str(tmp_path / "missing")], to_trash=False)
    assert set(r.deleted) == {f, str(d)}
    assert r.freed == 3
    assert len(r.failed) == 1
    assert not os.path.exists(f) and not d.exists()


def test_protected_paths_are_never_deleted(monkeypatch, tmp_path):
    f = write(str(tmp_path / "sys" / "x.dll"), b"1")
    monkeypatch.setattr("bluetidy.deleter.is_protected", lambda p: True)
    r = delete_paths([f], to_trash=False)
    assert r.deleted == [] and os.path.exists(f)
