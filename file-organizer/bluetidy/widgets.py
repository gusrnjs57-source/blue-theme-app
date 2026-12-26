"""여러 화면에서 같이 쓰는 위젯과 도우미."""
from __future__ import annotations

import os
import subprocess
import sys
import threading
import time

from PySide6.QtCore import QThread, QUrl, Qt, Signal
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QFileDialog, QFrame, QGraphicsDropShadowEffect, QHBoxLayout, QLabel, QListWidget,
    QListWidgetItem, QMenu, QPushButton, QVBoxLayout, QWidget,
)
from PySide6.QtGui import QColor

from .scanner import Cancelled


def card(parent=None, shadow: bool = True) -> QFrame:
    f = QFrame(parent)
    f.setObjectName("card")
    if shadow:
        eff = QGraphicsDropShadowEffect(f)
        eff.setBlurRadius(22)
        eff.setOffset(0, 4)
        eff.setColor(QColor(30, 80, 150, 40))
        f.setGraphicsEffect(eff)
    return f


def label(text: str, name: str = "", wrap: bool = False) -> QLabel:
    lb = QLabel(text)
    if name:
        lb.setObjectName(name)
    lb.setWordWrap(wrap)
    return lb


def button(text: str, name: str = "", slot=None) -> QPushButton:
    b = QPushButton(text)
    if name:
        b.setObjectName(name)
    b.setCursor(Qt.PointingHandCursor)
    if slot:
        b.clicked.connect(slot)
    return b


def fmt_time(ts: float) -> str:
    if not ts:
        return "-"
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ts))


def open_file(path: str) -> None:
    QDesktopServices.openUrl(QUrl.fromLocalFile(path))


def reveal(path: str) -> None:
    """탐색기에서 파일 위치를 열고 그 파일을 선택해 둠."""
    if sys.platform == "win32":
        subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
    else:
        folder = path if os.path.isdir(path) else os.path.dirname(path)
        QDesktopServices.openUrl(QUrl.fromLocalFile(folder))


def open_recycle_bin() -> None:
    if sys.platform == "win32":
        subprocess.Popen(["explorer", "shell:RecycleBinFolder"])


def known_folders() -> list[tuple[str, str]]:
    home = os.path.expanduser("~")
    items = [
        ("다운로드", os.path.join(home, "Downloads")),
        ("바탕화면", os.path.join(home, "Desktop")),
        ("문서", os.path.join(home, "Documents")),
        ("사진", os.path.join(home, "Pictures")),
        ("동영상", os.path.join(home, "Videos")),
        ("음악", os.path.join(home, "Music")),
    ]
    onedrive = os.environ.get("OneDrive")
    if onedrive:
        items.append(("OneDrive", onedrive))
    return [(n, p) for n, p in items if os.path.isdir(p)]


class Worker(QThread):
    """오래 걸리는 작업을 화면이 멈추지 않게 따로 돌림."""

    progress = Signal(str, int, int)
    done = Signal(object)
    failed = Signal(str)
    cancelled = Signal()

    def __init__(self, fn, *args, **kwargs):
        super().__init__()
        self.fn = fn
        self.args = args
        self.kwargs = kwargs
        self._stop = threading.Event()

    def stop(self) -> None:
        self._stop.set()

    def run(self) -> None:
        try:
            result = self.fn(*self.args, progress=self._emit, stop=self._stop.is_set, **self.kwargs)
        except Cancelled:
            self.cancelled.emit()
        except Exception as e:  # noqa: BLE001
            self.failed.emit(f"{e.__class__.__name__}: {e}")
        else:
            self.done.emit(result)

    def _emit(self, phase: str, done: int, total: int) -> None:
        self.progress.emit(phase, done, total)


class FolderList(QWidget):
    """검사할 폴더 목록 (추가/빼기/자주 쓰는 폴더)."""

    changed = Signal(list)

    def __init__(self, folders: list[str], parent=None):
        super().__init__(parent)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(6)
        self.list = QListWidget()
        self.list.setMinimumHeight(64)
        self.list.setMaximumHeight(92)
        self.list.setToolTip("검사할 폴더. 폴더를 끌어다 놓아도 돼요.")
        lay.addWidget(self.list)
        row = QHBoxLayout()
        row.setSpacing(6)
        row.addWidget(button("＋ 폴더 추가", slot=self.add_dialog))
        quick = button("★ 자주 쓰는 폴더")
        menu = QMenu(quick)
        for name, path in known_folders():
            menu.addAction(name, lambda p=path: self.add(p))
        if menu.isEmpty():
            menu.addAction("(찾은 폴더 없음)").setEnabled(False)
        quick.setMenu(menu)
        row.addWidget(quick)
        row.addWidget(button("－ 빼기", slot=self.remove_selected))
        row.addStretch(1)
        lay.addLayout(row)
        self.setAcceptDrops(True)
        for f in folders:
            self.add(f, emit=False)

    def folders(self) -> list[str]:
        return [self.list.item(i).data(Qt.UserRole) for i in range(self.list.count())]

    def add(self, path: str, emit: bool = True) -> None:
        path = os.path.normpath(path)
        if not os.path.isdir(path) or path in self.folders():
            return
        it = QListWidgetItem("📁  " + path)
        it.setData(Qt.UserRole, path)
        self.list.addItem(it)
        if emit:
            self.changed.emit(self.folders())

    def add_dialog(self) -> None:
        path = QFileDialog.getExistingDirectory(self, "검사할 폴더 고르기")
        if path:
            self.add(path)

    def remove_selected(self) -> None:
        for it in self.list.selectedItems():
            self.list.takeItem(self.list.row(it))
        self.changed.emit(self.folders())

    def dragEnterEvent(self, e):
        if e.mimeData().hasUrls():
            e.acceptProposedAction()

    def dropEvent(self, e):
        for url in e.mimeData().urls():
            p = url.toLocalFile()
            if os.path.isdir(p):
                self.add(p)
