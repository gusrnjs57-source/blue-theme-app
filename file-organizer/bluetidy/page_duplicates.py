"""중복 파일 화면: 찾기 → 묶음별로 나란히 비교 → 내가 골라서 삭제."""
from __future__ import annotations

import os

from PySide6.QtCore import QFileInfo, QSize, Qt, Signal
from PySide6.QtGui import QImageReader, QPixmap
from PySide6.QtWidgets import (
    QCheckBox, QComboBox, QFileDialog, QFrame, QGridLayout, QHBoxLayout, QHeaderView,
    QLabel, QLineEdit, QMessageBox, QProgressBar, QScrollArea, QSpinBox, QSplitter,
    QTreeWidget, QTreeWidgetItem, QVBoxLayout, QWidget, QFileIconProvider,
)

from . import scanner
from .scanner import DuplicateGroup, FileInfo, human_size
from .widgets import FolderList, Worker, button, card, fmt_time, label, open_file, reveal

IMAGE_EXT = {"." + bytes(f).decode().lower() for f in QImageReader.supportedImageFormats()}
TEXT_EXT = {".txt", ".md", ".csv", ".log", ".json", ".xml", ".ini", ".py", ".js", ".html",
            ".css", ".yaml", ".yml", ".bat", ".ps1", ".c", ".cpp", ".h", ".java", ".sql"}

RULES = [
    ("", "자동 선택…"),
    ("keep_oldest", "가장 오래된 파일만 남기기"),
    ("keep_newest", "가장 최근 파일만 남기기"),
    ("keep_shortest", "경로가 가장 짧은 파일만 남기기"),
    ("keep_in", "특정 폴더에 있는 파일 남기기…"),
    ("clear", "선택 모두 해제"),
]


class FileCard(QFrame):
    """비교 화면의 파일 한 장."""

    toggled = Signal(str, bool)

    def __init__(self, fi: FileInfo, marked: bool, badges: list[str], parent=None):
        super().__init__(parent)
        self.fi = fi
        self.setObjectName("card")
        self.setFixedWidth(250)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(12, 12, 12, 12)
        lay.setSpacing(6)

        preview = QLabel()
        preview.setFixedSize(226, 120)
        preview.setAlignment(Qt.AlignCenter)
        preview.setStyleSheet("background:#EEF5FD;border-radius:8px;")
        self._fill_preview(preview)
        lay.addWidget(preview)

        if badges:
            b = QLabel("  ".join(badges))
            b.setStyleSheet("color:#0A5FD8;font-weight:800;font-size:11px;")
            lay.addWidget(b)

        name = label(os.path.basename(fi.path), wrap=True)
        name.setStyleSheet("font-weight:800;font-size:13px;")
        name.setTextInteractionFlags(Qt.TextSelectableByMouse)
        lay.addWidget(name)
        folder = label(os.path.dirname(fi.path), "hint", wrap=True)
        folder.setTextInteractionFlags(Qt.TextSelectableByMouse)
        lay.addWidget(folder)

        info = QGridLayout()
        info.setHorizontalSpacing(8)
        rows = [("크기", human_size(fi.size)), ("수정", fmt_time(fi.mtime)), ("만듦", fmt_time(fi.ctime))]
        for i, (k, v) in enumerate(rows):
            info.addWidget(label(k, "hint"), i, 0)
            info.addWidget(QLabel(v), i, 1)
        lay.addLayout(info)

        btns = QHBoxLayout()
        btns.addWidget(button("열기", slot=lambda: open_file(fi.path)))
        btns.addWidget(button("위치 열기", slot=lambda: reveal(fi.path)))
        lay.addLayout(btns)

        self.check = QCheckBox("이 파일 삭제")
        self.check.setChecked(marked)
        self.check.setStyleSheet("font-weight:800;color:#E33B4C;")
        self.check.toggled.connect(lambda v: self.toggled.emit(fi.path, v))
        lay.addWidget(self.check)
        lay.addStretch(1)
        self._apply_style(marked)
        self.check.toggled.connect(self._apply_style)

    def _apply_style(self, marked: bool) -> None:
        border = "#FF5C6C" if marked else "rgba(255,255,255,0.95)"
        self.setStyleSheet(f"QFrame#card{{border:2px solid {border};}}")

    def _fill_preview(self, target: QLabel) -> None:
        ext = os.path.splitext(self.fi.path)[1].lower()
        if ext in IMAGE_EXT and self.fi.size < 80 * 1024 * 1024:
            reader = QImageReader(self.fi.path)
            reader.setAutoTransform(True)
            sz = reader.size()
            if sz.isValid():
                sz.scale(QSize(226, 120), Qt.KeepAspectRatio)
                reader.setScaledSize(sz)
            img = reader.read()
            if not img.isNull():
                target.setPixmap(QPixmap.fromImage(img))
                return
        if ext in TEXT_EXT:
            try:
                with open(self.fi.path, encoding="utf-8", errors="replace") as f:
                    text = f.read(1200)
                target.setText(text)
                target.setAlignment(Qt.AlignTop | Qt.AlignLeft)
                target.setWordWrap(True)
                target.setStyleSheet("background:#EEF5FD;border-radius:8px;padding:6px;"
                                     "font-family:Consolas,monospace;font-size:10px;")
                return
            except OSError:
                pass
        icon = QFileIconProvider().icon(QFileInfo(self.fi.path))
        target.setPixmap(icon.pixmap(64, 64))
        target.setToolTip(ext.upper().lstrip(".") or "파일")


class DuplicatesPage(QWidget):
    deleted = Signal(str, list, int)  # 종류, 지운 경로, 확보한 용량

    def __init__(self, store, delete_fn, parent=None):
        super().__init__(parent)
        self.store = store
        self.delete_fn = delete_fn
        self.groups: list[DuplicateGroup] = []
        self.marked: set[str] = set()
        self.worker: Worker | None = None
        self._syncing = False

        root = QVBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(12)

        # ---- 검사 설정 카드
        top = card()
        tl = QHBoxLayout(top)
        tl.setContentsMargins(18, 14, 18, 14)
        tl.setSpacing(18)
        left = QVBoxLayout()
        left.addWidget(label("중복 파일 찾기", "section"))
        left.addWidget(label("내용이 똑같은 파일을 찾아요. 이름이 달라도 내용이 같으면 찾아냅니다.", "hint"))
        self.folders = FolderList(store.get("folders"))
        self.folders.changed.connect(lambda f: store.set("folders", f))
        left.addWidget(self.folders)
        tl.addLayout(left, 3)

        opts = QVBoxLayout()
        opts.setSpacing(6)
        opts.addWidget(label("조건", "section"))
        g = QGridLayout()
        g.addWidget(QLabel("최소 크기"), 0, 0)
        self.min_kb = QSpinBox()
        self.min_kb.setRange(0, 10_000_000)
        self.min_kb.setSuffix(" KB")
        self.min_kb.setValue(int(store.get("dup_min_kb")))
        self.min_kb.valueChanged.connect(lambda v: store.set("dup_min_kb", v))
        g.addWidget(self.min_kb, 0, 1)
        g.addWidget(QLabel("확장자"), 1, 0)
        self.exts = QLineEdit(store.get("dup_extensions"))
        self.exts.setPlaceholderText("비우면 전체 (예: jpg, png, mp4)")
        self.exts.textChanged.connect(lambda v: store.set("dup_extensions", v))
        g.addWidget(self.exts, 1, 1)
        opts.addLayout(g)
        opts.addStretch(1)
        self.start_btn = button("▶  검사 시작", "primary", self.start)
        self.start_btn.setMinimumHeight(40)
        self.stop_btn = button("■  멈추기", slot=self.stop)
        self.stop_btn.setEnabled(False)
        opts.addWidget(self.start_btn)
        opts.addWidget(self.stop_btn)
        tl.addLayout(opts, 2)
        root.addWidget(top)

        self.progress = QProgressBar()
        self.progress.setVisible(False)
        self.status = label("폴더를 고르고 검사를 시작하세요.", "hint")
        root.addWidget(self.progress)
        root.addWidget(self.status)

        # ---- 결과
        split = QSplitter(Qt.Horizontal)
        split.setHandleWidth(10)

        lcard = card()
        ll = QVBoxLayout(lcard)
        ll.setContentsMargins(14, 12, 14, 12)
        head = QHBoxLayout()
        self.summary = label("결과 없음", "section")
        head.addWidget(self.summary)
        head.addStretch(1)
        self.rule = QComboBox()
        for key, text in RULES:
            self.rule.addItem(text, key)
        self.rule.activated.connect(self.apply_rule)
        head.addWidget(self.rule)
        ll.addLayout(head)
        self.tree = QTreeWidget()
        self.tree.setHeaderLabels(["파일 이름", "크기", "수정한 날짜", "위치"])
        self.tree.setAlternatingRowColors(True)
        hdr = self.tree.header()
        hdr.setSectionResizeMode(0, QHeaderView.Interactive)
        hdr.setSectionResizeMode(1, QHeaderView.ResizeToContents)
        hdr.setSectionResizeMode(2, QHeaderView.ResizeToContents)
        hdr.setStretchLastSection(True)
        self.tree.setColumnWidth(0, 210)
        self.tree.itemChanged.connect(self._tree_changed)
        self.tree.currentItemChanged.connect(self._show_current)
        self.tree.itemDoubleClicked.connect(self._double_clicked)
        ll.addWidget(self.tree)
        split.addWidget(lcard)

        rcard = card()
        rl = QVBoxLayout(rcard)
        rl.setContentsMargins(14, 12, 14, 12)
        self.compare_title = label("나란히 비교", "section")
        rl.addWidget(self.compare_title)
        self.compare_hint = label("내용은 모두 같아요. 위치·이름·날짜를 보고 남길 파일을 정하세요.",
                                  "hint", wrap=True)
        rl.addWidget(self.compare_hint)
        self.cards_area = QScrollArea()
        self.cards_area.setWidgetResizable(True)
        self.cards_host = QWidget()
        self.cards_layout = QHBoxLayout(self.cards_host)
        self.cards_layout.setContentsMargins(2, 2, 2, 2)
        self.cards_layout.setSpacing(12)
        self.cards_layout.addStretch(1)
        self.cards_area.setWidget(self.cards_host)
        rl.addWidget(self.cards_area, 1)
        split.addWidget(rcard)
        split.setSizes([520, 560])
        root.addWidget(split, 1)

        # ---- 아래 실행 줄
        bottom = card()
        bl = QHBoxLayout(bottom)
        bl.setContentsMargins(18, 10, 18, 10)
        self.selected_label = label("선택한 파일 없음", "section")
        bl.addWidget(self.selected_label)
        bl.addStretch(1)
        self.delete_btn = button("🗑  선택한 파일 삭제", "danger", self.delete_marked)
        self.delete_btn.setMinimumHeight(38)
        self.delete_btn.setEnabled(False)
        bl.addWidget(self.delete_btn)
        root.addWidget(bottom)

    # ------------------------------------------------------------ 검사
    def start(self) -> None:
        folders = self.folders.folders()
        if not folders:
            QMessageBox.information(self, "폴더 없음", "검사할 폴더를 먼저 추가해 주세요.")
            return
        exts = [x.strip() for x in self.exts.text().replace(";", ",").split(",") if x.strip()]
        self.worker = Worker(
            scanner.find_duplicates, folders, self.store.get("excludes"),
            min_size=max(1, self.min_kb.value() * 1024), extensions=exts,
        )
        self.worker.progress.connect(self._on_progress)
        self.worker.done.connect(self._on_done)
        self.worker.failed.connect(self._on_failed)
        self.worker.cancelled.connect(self._on_cancelled)
        self._busy(True)
        self.worker.start()

    def stop(self) -> None:
        if self.worker:
            self.worker.stop()
            self.status.setText("멈추는 중…")

    def _busy(self, busy: bool) -> None:
        self.start_btn.setEnabled(not busy)
        self.stop_btn.setEnabled(busy)
        self.progress.setVisible(busy)
        self.progress.setRange(0, 0)
        if busy:
            self.status.setText("검사 준비 중…")

    def _on_progress(self, phase: str, done: int, total: int) -> None:
        if total:
            self.progress.setRange(0, total)
            self.progress.setValue(done)
            self.status.setText(f"{phase}… {done:,} / {total:,}")
        else:
            self.progress.setRange(0, 0)
            self.status.setText(f"{phase}… {done:,}개 확인")

    def _on_done(self, groups: list[DuplicateGroup]) -> None:
        self._busy(False)
        self.groups = groups
        self.marked.clear()
        self.populate()
        wasted = sum(g.wasted for g in groups)
        if groups:
            self.status.setText(f"검사 완료 · 중복 묶음 {len(groups):,}개 · 사본을 정리하면 최대 {human_size(wasted)} 확보")
        else:
            self.status.setText("검사 완료 · 중복 파일이 없어요 ✨")

    def _on_failed(self, msg: str) -> None:
        self._busy(False)
        self.status.setText("검사 중 문제가 생겼어요: " + msg)

    def _on_cancelled(self) -> None:
        self._busy(False)
        self.status.setText("검사를 멈췄어요.")

    # ------------------------------------------------------------ 결과 표시
    def populate(self) -> None:
        self._syncing = True
        self.tree.clear()
        for gi, g in enumerate(self.groups):
            top = QTreeWidgetItem([
                f"묶음 {gi + 1}  ·  사본 {len(g.files)}개 × {human_size(g.size)}  ·  "
                f"{human_size(g.wasted)} 낭비  ·  {os.path.basename(g.files[0].path)}"
            ])
            top.setData(0, Qt.UserRole, ("group", gi))
            f = top.font(0)
            f.setBold(True)
            top.setFont(0, f)
            top.setFlags(top.flags() & ~Qt.ItemIsUserCheckable)
            for fi in g.files:
                child = QTreeWidgetItem([os.path.basename(fi.path), human_size(fi.size),
                                         fmt_time(fi.mtime), os.path.dirname(fi.path)])
                child.setData(0, Qt.UserRole, ("file", fi.path))
                child.setFlags(child.flags() | Qt.ItemIsUserCheckable)
                child.setCheckState(0, Qt.Checked if fi.path in self.marked else Qt.Unchecked)
                child.setToolTip(0, fi.path)
                child.setToolTip(3, fi.path)
                top.addChild(child)
            self.tree.addTopLevelItem(top)
            top.setFirstColumnSpanned(True)
            if gi < 30:
                top.setExpanded(True)
        self._syncing = False
        self.summary.setText(f"중복 묶음 {len(self.groups):,}개" if self.groups else "결과 없음")
        if self.groups:
            self.tree.setCurrentItem(self.tree.topLevelItem(0))
        else:
            self._show_group(None)
        self._update_selected()

    def _group_of_item(self, item: QTreeWidgetItem | None) -> int | None:
        if item is None:
            return None
        if item.parent() is not None:
            item = item.parent()
        kind, gi = item.data(0, Qt.UserRole)
        return gi if kind == "group" else None

    def _show_current(self, cur, _prev) -> None:
        gi = self._group_of_item(cur)
        self._show_group(gi)

    def _double_clicked(self, item: QTreeWidgetItem, _col: int) -> None:
        data = item.data(0, Qt.UserRole)
        if data and data[0] == "file":
            reveal(data[1])

    def _show_group(self, gi: int | None) -> None:
        while self.cards_layout.count() > 1:
            w = self.cards_layout.takeAt(0).widget()
            if w:
                w.deleteLater()
        self._shown_group = gi
        if gi is None or gi >= len(self.groups):
            self.compare_title.setText("나란히 비교")
            return
        g = self.groups[gi]
        self.compare_title.setText(f"묶음 {gi + 1} · 각 {human_size(g.size)} · 사본 {len(g.files)}개")
        oldest = min(g.files, key=lambda f: f.mtime)
        newest = max(g.files, key=lambda f: f.mtime)
        shortest = min(g.files, key=lambda f: len(f.path))
        for i, fi in enumerate(g.files):
            badges = []
            if fi is oldest:
                badges.append("⏳ 가장 오래됨")
            if fi is newest and len(g.files) > 1 and newest is not oldest:
                badges.append("✨ 가장 최근")
            if fi is shortest:
                badges.append("📍 경로 짧음")
            c = FileCard(fi, fi.path in self.marked, badges)
            c.toggled.connect(self._card_toggled)
            self.cards_layout.insertWidget(i, c)

    # ------------------------------------------------------------ 선택
    def _tree_changed(self, item: QTreeWidgetItem, col: int) -> None:
        if self._syncing or col != 0:
            return
        data = item.data(0, Qt.UserRole)
        if not data or data[0] != "file":
            return
        self._set_marked(data[1], item.checkState(0) == Qt.Checked)

    def _card_toggled(self, path: str, value: bool) -> None:
        self._set_marked(path, value)

    def _set_marked(self, path: str, value: bool) -> None:
        if value:
            self.marked.add(path)
        else:
            self.marked.discard(path)
        self._sync_views()

    def _sync_views(self) -> None:
        self._syncing = True
        for i in range(self.tree.topLevelItemCount()):
            top = self.tree.topLevelItem(i)
            for j in range(top.childCount()):
                ch = top.child(j)
                want = Qt.Checked if ch.data(0, Qt.UserRole)[1] in self.marked else Qt.Unchecked
                if ch.checkState(0) != want:
                    ch.setCheckState(0, want)
        for i in range(self.cards_layout.count()):
            w = self.cards_layout.itemAt(i).widget()
            if isinstance(w, FileCard):
                want = w.fi.path in self.marked
                if w.check.isChecked() != want:
                    w.check.blockSignals(True)
                    w.check.setChecked(want)
                    w.check.blockSignals(False)
                    w._apply_style(want)
        self._syncing = False
        self._update_selected()

    def _update_selected(self) -> None:
        size = 0
        for g in self.groups:
            size += sum(f.size for f in g.files if f.path in self.marked)
        n = len(self.marked)
        self.selected_label.setText(f"삭제할 파일 {n:,}개 · {human_size(size)}" if n else "선택한 파일 없음")
        self.delete_btn.setEnabled(n > 0)

    def apply_rule(self, index: int) -> None:
        key = self.rule.itemData(index)
        self.rule.setCurrentIndex(0)
        if not key or not self.groups:
            return
        if key == "clear":
            self.marked.clear()
        else:
            rule = key
            if key == "keep_in":
                folder = QFileDialog.getExistingDirectory(self, "남길 파일이 있는 폴더 고르기")
                if not folder:
                    return
                rule = "keep_in:" + folder
            for g in self.groups:
                for f in g.files:
                    self.marked.discard(f.path)
                self.marked |= scanner.auto_select(g, rule)
        self._sync_views()

    # ------------------------------------------------------------ 삭제
    def delete_marked(self) -> None:
        paths = sorted(self.marked)
        if not paths:
            return
        all_gone = [g for g in self.groups if all(f.path in self.marked for f in g.files)]
        if all_gone:
            ans = QMessageBox.warning(
                self, "모든 사본이 선택됨",
                f"{len(all_gone)}개 묶음은 사본이 전부 선택되어 하나도 남지 않아요.\n그래도 계속할까요?",
                QMessageBox.Yes | QMessageBox.No, QMessageBox.No)
            if ans != QMessageBox.Yes:
                return
        size = sum(f.size for g in self.groups for f in g.files if f.path in self.marked)
        result = self.delete_fn(self, "중복 파일", paths, size)
        if result is None:
            return
        gone = set(result.deleted)
        self.marked -= gone
        for g in self.groups:
            g.files = [f for f in g.files if f.path not in gone]
        self.groups = [g for g in self.groups if len(g.files) > 1]
        self.marked &= {f.path for g in self.groups for f in g.files}
        self.populate()
