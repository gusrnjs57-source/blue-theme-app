"""불필요한 파일 화면: 종류별로 찾아서 보여 주고, 내가 체크한 것만 삭제."""
from __future__ import annotations

import os
from dataclasses import asdict

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QCheckBox, QGridLayout, QHBoxLayout, QHeaderView, QLabel, QMessageBox, QProgressBar,
    QSpinBox, QTreeWidget, QTreeWidgetItem, QVBoxLayout, QWidget,
)

from . import scanner
from .scanner import JUNK_CATEGORIES, JunkItem, JunkOptions, human_size
from .widgets import FolderList, Worker, button, card, fmt_time, label, reveal

CATEGORY_HELP = {
    "temp": "*.tmp, ~$로 시작하는 오피스 임시 파일, *.bak, Thumbs.db 등",
    "partial": "*.crdownload, *.part 처럼 받다가 끊긴 파일",
    "empty_file": "내용이 하나도 없는 파일",
    "empty_dir": "안에 파일이 하나도 없는 폴더",
    "installer": "다운로드 폴더에 남아 있는 오래된 .exe / .msi",
    "old_large": "오랫동안 고치지 않은 큰 파일 (꼭 확인 후 삭제)",
    "system_temp": "윈도우가 쓰고 남긴 임시 파일 (%TEMP%)",
}


def _spin(lo: int, hi: int, value: int, suffix: str) -> QSpinBox:
    s = QSpinBox()
    s.setRange(lo, hi)
    s.setValue(value)
    s.setSuffix(suffix)
    s.setFixedWidth(100)
    return s


class JunkPage(QWidget):
    deleted = Signal(str, list, int)

    def __init__(self, store, delete_fn, parent=None):
        super().__init__(parent)
        self.store = store
        self.delete_fn = delete_fn
        self.items: list[JunkItem] = []
        self.worker: Worker | None = None
        self._syncing = False

        saved = JunkOptions(**{k: v for k, v in (store.get("junk") or {}).items()
                               if k in JunkOptions.__dataclass_fields__})

        root = QVBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(12)

        top = card()
        tl = QHBoxLayout(top)
        tl.setContentsMargins(18, 14, 18, 14)
        tl.setSpacing(18)
        left = QVBoxLayout()
        left.addWidget(label("불필요한 파일 찾기", "section"))
        left.addWidget(label("지워도 되는 경우가 많은 파일을 찾아요. 찾기만 하고, 지우는 건 직접 고른 것만 지웁니다.", "hint"))
        folders = store.get("junk_folders")
        if folders is None:
            home = os.path.expanduser("~")
            folders = [p for p in (os.path.join(home, "Downloads"), os.path.join(home, "Desktop")) if os.path.isdir(p)]
        self.folders = FolderList(folders)
        self.folders.changed.connect(lambda f: store.set("junk_folders", f))
        left.addWidget(self.folders)
        tl.addLayout(left, 3)

        opts = QVBoxLayout()
        opts.setSpacing(4)
        opts.addWidget(label("찾을 종류", "section"))
        grid = QGridLayout()
        grid.setVerticalSpacing(4)
        self.checks: dict[str, QCheckBox] = {}
        self.installer_days = _spin(1, 3650, saved.installer_days, " 일 지난")
        self.large_mb = _spin(1, 1_000_000, saved.large_mb, " MB 이상")
        self.large_days = _spin(1, 36500, saved.large_days, " 일 지난")
        extra = {"installer": [self.installer_days], "old_large": [self.large_mb, self.large_days]}
        for row, (key, name) in enumerate(JUNK_CATEGORIES.items()):
            cb = QCheckBox(name)
            cb.setChecked(getattr(saved, key))
            cb.setToolTip(CATEGORY_HELP[key])
            cb.toggled.connect(self._save_options)
            self.checks[key] = cb
            grid.addWidget(cb, row, 0)
            box = QHBoxLayout()
            for w in extra.get(key, []):
                box.addWidget(w)
                w.valueChanged.connect(self._save_options)
            box.addStretch(1)
            grid.addLayout(box, row, 1)
        opts.addLayout(grid)
        btns = QHBoxLayout()
        self.start_btn = button("▶  검사 시작", "primary", self.start)
        self.start_btn.setMinimumHeight(40)
        self.stop_btn = button("■  멈추기", slot=self.stop)
        self.stop_btn.setEnabled(False)
        btns.addWidget(self.start_btn, 2)
        btns.addWidget(self.stop_btn, 1)
        opts.addLayout(btns)
        tl.addLayout(opts, 3)
        root.addWidget(top)

        self.progress = QProgressBar()
        self.progress.setVisible(False)
        self.status = label("폴더와 찾을 종류를 고르고 검사를 시작하세요.", "hint")
        root.addWidget(self.progress)
        root.addWidget(self.status)

        res = card()
        rl = QVBoxLayout(res)
        rl.setContentsMargins(14, 12, 14, 12)
        head = QHBoxLayout()
        self.summary = label("결과 없음", "section")
        head.addWidget(self.summary)
        head.addStretch(1)
        head.addWidget(button("전체 선택", slot=lambda: self._check_all(True)))
        head.addWidget(button("전체 해제", slot=lambda: self._check_all(False)))
        rl.addLayout(head)
        rl.addWidget(label("종류 이름 옆 체크로 그 종류 전체를 고를 수 있어요. 더블클릭하면 파일 위치를 열어요.", "hint"))
        self.tree = QTreeWidget()
        self.tree.setHeaderLabels(["이름", "크기", "수정한 날짜", "위치"])
        self.tree.setAlternatingRowColors(True)
        hdr = self.tree.header()
        hdr.setSectionResizeMode(0, QHeaderView.Interactive)
        hdr.setSectionResizeMode(1, QHeaderView.ResizeToContents)
        hdr.setSectionResizeMode(2, QHeaderView.ResizeToContents)
        hdr.setSectionResizeMode(3, QHeaderView.Stretch)
        self.tree.setColumnWidth(0, 320)
        self.tree.itemChanged.connect(self._changed)
        self.tree.itemDoubleClicked.connect(self._double_clicked)
        rl.addWidget(self.tree, 1)
        root.addWidget(res, 1)

        bottom = card()
        bl = QHBoxLayout(bottom)
        bl.setContentsMargins(18, 10, 18, 10)
        self.selected_label = label("선택한 파일 없음", "section")
        bl.addWidget(self.selected_label)
        bl.addStretch(1)
        self.delete_btn = button("🗑  선택한 항목 삭제", "danger", self.delete_checked)
        self.delete_btn.setMinimumHeight(38)
        self.delete_btn.setEnabled(False)
        bl.addWidget(self.delete_btn)
        root.addWidget(bottom)

    # ------------------------------------------------------------ 옵션
    def options(self) -> JunkOptions:
        o = JunkOptions()
        for key, cb in self.checks.items():
            setattr(o, key, cb.isChecked())
        o.installer_days = self.installer_days.value()
        o.large_mb = self.large_mb.value()
        o.large_days = self.large_days.value()
        return o

    def _save_options(self, *_):
        self.store.set("junk", asdict(self.options()))

    # ------------------------------------------------------------ 검사
    def start(self) -> None:
        folders = self.folders.folders()
        opts = self.options()
        if not folders and not opts.system_temp:
            QMessageBox.information(self, "폴더 없음", "검사할 폴더를 추가하거나 '윈도우 임시 폴더'를 켜 주세요.")
            return
        if not any(getattr(opts, k) for k in JUNK_CATEGORIES):
            QMessageBox.information(self, "종류 없음", "찾을 종류를 하나 이상 골라 주세요.")
            return
        self.worker = Worker(scanner.find_junk, folders, opts, self.store.get("excludes"))
        self.worker.progress.connect(self._on_progress)
        self.worker.done.connect(self._on_done)
        self.worker.failed.connect(lambda m: (self._busy(False), self.status.setText("문제가 생겼어요: " + m)))
        self.worker.cancelled.connect(lambda: (self._busy(False), self.status.setText("검사를 멈췄어요.")))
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
        self.status.setText(f"{phase}… {done:,}개 확인" if done else f"{phase}…")

    def _on_done(self, items: list[JunkItem]) -> None:
        self._busy(False)
        self.items = items
        self.populate()
        total = sum(i.size for i in items)
        self.status.setText(f"검사 완료 · {len(items):,}개 찾음 · 모두 지우면 {human_size(total)} 확보"
                            if items else "검사 완료 · 정리할 파일이 없어요 ✨")

    # ------------------------------------------------------------ 결과
    def populate(self) -> None:
        self._syncing = True
        self.tree.clear()
        by_cat: dict[str, list[JunkItem]] = {}
        for it in self.items:
            by_cat.setdefault(it.category, []).append(it)
        for key, name in JUNK_CATEGORIES.items():
            group = by_cat.get(key)
            if not group:
                continue
            size = sum(i.size for i in group)
            top = QTreeWidgetItem([f"{name}  ({len(group):,}개)", human_size(size), "", CATEGORY_HELP[key]])
            top.setFlags(top.flags() | Qt.ItemIsUserCheckable | Qt.ItemIsAutoTristate)
            top.setCheckState(0, Qt.Unchecked)
            f = top.font(0)
            f.setBold(True)
            top.setFont(0, f)
            top.setData(0, Qt.UserRole, None)
            for it in group:
                icon = "📁 " if it.is_dir else ""
                ch = QTreeWidgetItem([icon + os.path.basename(it.path), human_size(it.size),
                                      fmt_time(it.mtime), os.path.dirname(it.path)])
                ch.setFlags(ch.flags() | Qt.ItemIsUserCheckable)
                ch.setCheckState(0, Qt.Unchecked)
                ch.setData(0, Qt.UserRole, it.path)
                ch.setToolTip(0, it.path)
                ch.setToolTip(3, it.path)
                top.addChild(ch)
            self.tree.addTopLevelItem(top)
            top.setExpanded(len(group) <= 200)
        self._syncing = False
        self.summary.setText(f"찾은 항목 {len(self.items):,}개" if self.items else "결과 없음")
        self._update_selected()

    def _leaf_items(self):
        for i in range(self.tree.topLevelItemCount()):
            top = self.tree.topLevelItem(i)
            for j in range(top.childCount()):
                yield top.child(j)

    def checked_paths(self) -> list[str]:
        return [ch.data(0, Qt.UserRole) for ch in self._leaf_items() if ch.checkState(0) == Qt.Checked]

    def _check_all(self, value: bool) -> None:
        state = Qt.Checked if value else Qt.Unchecked
        self._syncing = True
        for i in range(self.tree.topLevelItemCount()):
            self.tree.topLevelItem(i).setCheckState(0, state)
        self._syncing = False
        self._update_selected()

    def _changed(self, _item, col: int) -> None:
        if not self._syncing and col == 0:
            self._update_selected()

    def _double_clicked(self, item, _col) -> None:
        path = item.data(0, Qt.UserRole)
        if path:
            reveal(path)

    def _update_selected(self) -> None:
        paths = set(self.checked_paths())
        size = sum(i.size for i in self.items if i.path in paths)
        self.selected_label.setText(f"삭제할 항목 {len(paths):,}개 · {human_size(size)}" if paths else "선택한 파일 없음")
        self.delete_btn.setEnabled(bool(paths))

    def delete_checked(self) -> None:
        paths = self.checked_paths()
        if not paths:
            return
        chosen = set(paths)
        size = sum(i.size for i in self.items if i.path in chosen)
        if any(i.category == "old_large" for i in self.items if i.path in chosen):
            ans = QMessageBox.warning(
                self, "큰 파일 포함",
                "'오래된 큰 파일'은 필요한 파일일 수도 있어요. 하나씩 확인하셨나요?",
                QMessageBox.Yes | QMessageBox.No, QMessageBox.No)
            if ans != QMessageBox.Yes:
                return
        result = self.delete_fn(self, "불필요한 파일", paths, size)
        if result is None:
            return
        gone = set(result.deleted)
        self.items = [i for i in self.items if i.path not in gone]
        self.populate()
