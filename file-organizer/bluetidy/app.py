"""메인 창: 상단 바 + 왼쪽 비스듬한 메뉴 + 화면들(홈, 중복, 불필요, 기록, 설정)."""
from __future__ import annotations

import os
import sys
import time

from PySide6.QtCore import QEventLoop, QRectF, QSize, Qt
from PySide6.QtGui import QColor, QFont, QIcon, QPainter, QPixmap
from PySide6.QtWidgets import (
    QApplication, QButtonGroup, QFileDialog, QGridLayout, QHBoxLayout, QLabel, QListWidget,
    QListWidgetItem, QMainWindow, QMessageBox, QPlainTextEdit, QProgressDialog, QRadioButton,
    QScrollArea, QSlider, QSplitter, QStackedWidget, QToolButton, QVBoxLayout, QWidget,
)

from . import __version__
from .deleter import DeleteResult, delete_paths
from .page_duplicates import DuplicatesPage
from .page_junk import JunkPage
from .scanner import default_excludes, human_size
from .storage import Store
from .theme import (
    ACCENT_NAMES, ACCENTS, BACKGROUND_NAMES, Background, Logo, SkewButton, StatPill, draw_logo,
    paint_background, stylesheet,
)
from .widgets import Worker, button, card, fmt_time, label, open_recycle_bin, reveal


def resource_path(*parts: str) -> str:
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    return os.path.join(base, *parts)


def app_icon() -> QIcon:
    ico = resource_path("assets", "icon.ico")
    if os.path.exists(ico):
        return QIcon(ico)
    pm = QPixmap(256, 256)
    pm.fill(Qt.transparent)
    p = QPainter(pm)
    p.setRenderHint(QPainter.Antialiasing)
    draw_logo(p, QRectF(0, 0, 256, 256))
    p.end()
    return QIcon(pm)


# ---------------------------------------------------------------- 홈

class HomePage(QWidget):
    def __init__(self, store: Store, go, parent=None):
        super().__init__(parent)
        self.store = store
        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(14)

        hero = card()
        hl = QHBoxLayout(hero)
        hl.setContentsMargins(26, 22, 26, 22)
        text = QVBoxLayout()
        hello = label("오늘도 정리해 볼까요?", "title")
        text.addWidget(hello)
        text.addWidget(label("중복 파일과 필요 없는 파일을 찾아 드려요. 무엇을 지울지는 직접 확인하고 고르면 됩니다.\n"
                             "기본 설정은 휴지통으로 보내기라서, 실수해도 휴지통에서 되살릴 수 있어요.", "subtitle"))
        text.addStretch(1)
        hl.addLayout(text, 1)
        big = Logo(96)
        self.logo = big
        hl.addWidget(big)
        lay.addWidget(hero)

        tiles = QHBoxLayout()
        tiles.setSpacing(14)
        tiles.addWidget(self._tile("👯", "중복 파일 찾기", "내용이 같은 파일을 찾아\n나란히 비교하고 골라서 삭제", lambda: go(1)))
        tiles.addWidget(self._tile("🧹", "불필요한 파일 찾기", "임시 파일, 빈 폴더, 받다 만 파일,\n오래된 설치 파일 등을 찾기", lambda: go(2)))
        tiles.addWidget(self._tile("🎨", "배경 바꾸기", "하늘, 헤일로, 작전 지도, 노을,\n내 사진 중에서 고르기", lambda: go(4)))
        lay.addLayout(tiles)

        stats = card()
        sl = QHBoxLayout(stats)
        sl.setContentsMargins(26, 18, 26, 18)
        self.freed = label("0 B", "bigNumber")
        self.count = label("0", "bigNumber")
        self.last = label("-", "bigNumber")
        for title, w in (("지금까지 정리한 용량", self.freed), ("정리한 횟수", self.count), ("마지막 정리", self.last)):
            box = QVBoxLayout()
            box.addWidget(label(title, "hint"))
            box.addWidget(w)
            sl.addLayout(box, 1)
        lay.addWidget(stats)
        lay.addStretch(1)
        self.refresh()

    def _tile(self, emoji: str, title: str, desc: str, slot) -> QWidget:
        c = card()
        c.setCursor(Qt.PointingHandCursor)
        l = QVBoxLayout(c)
        l.setContentsMargins(22, 20, 22, 20)
        e = QLabel(emoji)
        e.setStyleSheet("font-size:34px;")
        l.addWidget(e)
        l.addWidget(label(title, "section"))
        l.addWidget(label(desc, "hint"))
        l.addStretch(1)
        b = button("바로 가기  ›", "primary", slot)
        l.addWidget(b)
        c.mousePressEvent = lambda _e: slot()
        return c

    def refresh(self) -> None:
        h = self.store.history
        self.freed.setText(human_size(self.store.total_freed()))
        self.count.setText(f"{len(h):,}")
        self.last.setText(time.strftime("%m/%d %H:%M", time.localtime(h[0]["time"])) if h else "-")


# ---------------------------------------------------------------- 기록

class HistoryPage(QWidget):
    def __init__(self, store: Store, parent=None):
        super().__init__(parent)
        self.store = store
        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        c = card()
        cl = QVBoxLayout(c)
        cl.setContentsMargins(18, 14, 18, 14)
        head = QHBoxLayout()
        head.addWidget(label("정리 기록", "section"))
        head.addStretch(1)
        if sys.platform == "win32":
            head.addWidget(button("♻ 휴지통 열기", slot=open_recycle_bin))
        cl.addLayout(head)
        cl.addWidget(label("휴지통으로 보낸 파일은 휴지통에서 '복원'하면 원래 자리로 돌아가요.", "hint"))
        split = QSplitter(Qt.Horizontal)
        self.list = QListWidget()
        self.list.currentRowChanged.connect(self._show)
        self.paths = QListWidget()
        self.paths.itemDoubleClicked.connect(lambda it: reveal(it.text()) if os.path.exists(it.text()) else None)
        split.addWidget(self.list)
        split.addWidget(self.paths)
        split.setSizes([360, 600])
        cl.addWidget(split, 1)
        lay.addWidget(c)
        self.refresh()

    def refresh(self) -> None:
        self.list.clear()
        for h in self.store.history:
            how = "휴지통" if h.get("to_trash") else "완전 삭제"
            QListWidgetItem(f"{fmt_time(h['time'])}  ·  {h['kind']}\n"
                            f"{h['count']:,}개 · {human_size(h['size'])} · {how}", self.list)
        if not self.store.history:
            QListWidgetItem("아직 정리한 기록이 없어요.", self.list)
        self.paths.clear()

    def _show(self, row: int) -> None:
        self.paths.clear()
        if 0 <= row < len(self.store.history):
            self.paths.addItems(self.store.history[row].get("paths", []))


# ---------------------------------------------------------------- 설정

class Swatch(QToolButton):
    """배경 미리보기 버튼."""

    def __init__(self, key: str, name: str, accent_name: str, image: str = ""):
        super().__init__()
        self.key = key
        self.setCheckable(True)
        self.setCursor(Qt.PointingHandCursor)
        self.setToolButtonStyle(Qt.ToolButtonTextUnderIcon)
        self.setText(name)
        self.setIconSize(QSize(150, 92))
        self.setStyleSheet("QToolButton{border:2px solid transparent;border-radius:10px;padding:4px;"
                           "background:rgba(255,255,255,0.7);font-weight:700;}"
                           "QToolButton:checked{border-color:#128CFF;background:white;}")
        self.render(accent_name, image)

    def render(self, accent_name: str, image: str = "") -> None:
        pm = QPixmap(300, 184)
        pm.fill(QColor("white"))
        p = QPainter(pm)
        p.setRenderHint(QPainter.Antialiasing)
        img = QPixmap(image) if (self.key == "image" and image) else None
        if self.key == "image" and (img is None or img.isNull()):
            p.fillRect(pm.rect(), QColor("#EEF3FA"))
            p.setPen(QColor("#7A879A"))
            f = QFont()
            f.setPointSize(16)
            p.setFont(f)
            p.drawText(pm.rect(), Qt.AlignCenter, "＋ 사진 고르기")
        p.end()
        if not (self.key == "image" and (img is None or img.isNull())):
            big = QPixmap(1200, 736)
            bp = QPainter(big)
            bp.setRenderHint(QPainter.Antialiasing)
            paint_background(bp, QRectF(0, 0, 1200, 736), self.key, accent_name, img)
            bp.end()
            pm = big.scaled(300, 184, Qt.IgnoreAspectRatio, Qt.SmoothTransformation)
        self.setIcon(QIcon(pm))


class SettingsPage(QWidget):
    def __init__(self, store: Store, on_theme, parent=None):
        super().__init__(parent)
        self.store = store
        self.on_theme = on_theme
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        host = QWidget()
        lay = QVBoxLayout(host)
        lay.setContentsMargins(0, 0, 6, 0)
        lay.setSpacing(14)
        scroll.setWidget(host)
        outer.addWidget(scroll)

        # 배경
        bg = card()
        bl = QVBoxLayout(bg)
        bl.setContentsMargins(18, 14, 18, 14)
        bl.addWidget(label("배경", "section"))
        bl.addWidget(label("같은 프로그램이라도 사람마다 배경을 다르게 쓸 수 있어요.", "hint"))
        grid = QGridLayout()
        self.swatches: dict[str, Swatch] = {}
        group = QButtonGroup(self)
        for i, (key, name) in enumerate(BACKGROUND_NAMES.items()):
            sw = Swatch(key, name, store.get("accent"), store.get("background_image"))
            sw.setChecked(store.get("background") == key)
            sw.clicked.connect(lambda _=False, k=key: self.pick_background(k))
            group.addButton(sw)
            self.swatches[key] = sw
            grid.addWidget(sw, i // 3, i % 3)
        bl.addLayout(grid)
        veil = QHBoxLayout()
        veil.addWidget(QLabel("내 사진 밝게 덮기"))
        self.veil = QSlider(Qt.Horizontal)
        self.veil.setRange(0, 90)
        self.veil.setValue(int(store.get("image_veil")))
        self.veil.valueChanged.connect(lambda v: (store.set("image_veil", v), on_theme()))
        veil.addWidget(self.veil, 1)
        veil.addWidget(button("다른 사진 고르기", slot=self.choose_image))
        bl.addLayout(veil)
        lay.addWidget(bg)

        # 강조색
        ac = card()
        al = QVBoxLayout(ac)
        al.setContentsMargins(18, 14, 18, 14)
        al.addWidget(label("강조색", "section"))
        row = QHBoxLayout()
        agroup = QButtonGroup(self)
        for key, name in ACCENT_NAMES.items():
            rb = QRadioButton(name)
            rb.setStyleSheet(f"QRadioButton{{font-weight:800;color:{ACCENTS[key][0]};}}")
            rb.setChecked(store.get("accent") == key)
            rb.toggled.connect(lambda on, k=key: on and self.pick_accent(k))
            agroup.addButton(rb)
            row.addWidget(rb)
        row.addStretch(1)
        al.addLayout(row)
        lay.addWidget(ac)

        # 삭제 방식
        dc = card()
        dl = QVBoxLayout(dc)
        dl.setContentsMargins(18, 14, 18, 14)
        dl.addWidget(label("삭제 방식", "section"))
        self.trash = QRadioButton("휴지통으로 보내기 (추천 · 나중에 되살릴 수 있음)")
        self.perm = QRadioButton("완전히 삭제 (되살릴 수 없음)")
        (self.trash if store.get("to_trash") else self.perm).setChecked(True)
        self.trash.toggled.connect(lambda on: store.set("to_trash", on))
        dl.addWidget(self.trash)
        dl.addWidget(self.perm)
        lay.addWidget(dc)

        # 제외 폴더
        ec = card()
        el = QVBoxLayout(ec)
        el.setContentsMargins(18, 14, 18, 14)
        el.addWidget(label("검사에서 뺄 폴더", "section"))
        el.addWidget(label("한 줄에 하나. 이름만 적으면 어디에 있든 그 이름의 폴더를 건너뛰고, "
                           "전체 경로(C:\\...)를 적으면 그 폴더만 건너뛰어요. 윈도우·Program Files 폴더는 항상 보호돼요.",
                           "hint", wrap=True))
        self.excludes = QPlainTextEdit("\n".join(store.get("excludes")))
        self.excludes.setFixedHeight(140)
        self.excludes.textChanged.connect(
            lambda: store.set("excludes", [x.strip() for x in self.excludes.toPlainText().splitlines() if x.strip()]))
        el.addWidget(self.excludes)
        reset = button("기본값으로", slot=lambda: self.excludes.setPlainText("\n".join(default_excludes())))
        el.addWidget(reset, 0, Qt.AlignLeft)
        lay.addWidget(ec)

        info = card()
        il = QVBoxLayout(info)
        il.setContentsMargins(18, 14, 18, 14)
        il.addWidget(label(f"Blue Tidy {__version__}", "section"))
        il.addWidget(label(f"설정·기록 저장 위치: {store.folder}", "hint", wrap=True))
        lay.addWidget(info)
        lay.addStretch(1)

    def pick_background(self, key: str) -> None:
        if key == "image" and not self.store.get("background_image"):
            if not self.choose_image():
                self.swatches[self.store.get("background")].setChecked(True)
                return
        self.store.set("background", key)
        self.on_theme()

    def choose_image(self) -> bool:
        path, _ = QFileDialog.getOpenFileName(self, "배경 사진 고르기", "",
                                              "사진 (*.png *.jpg *.jpeg *.bmp *.webp *.gif)")
        if not path:
            return False
        self.store.set("background_image", path)
        self.store.set("background", "image")
        self.swatches["image"].render(self.store.get("accent"), path)
        self.swatches["image"].setChecked(True)
        self.on_theme()
        return True

    def pick_accent(self, key: str) -> None:
        self.store.set("accent", key)
        for sw in self.swatches.values():
            sw.render(key, self.store.get("background_image"))
        self.on_theme()


# ---------------------------------------------------------------- 메인 창

class MainWindow(QMainWindow):
    MENU = [("🏠", "홈"), ("👯", "중복 파일"), ("🧹", "불필요한 파일"), ("📜", "정리 기록"), ("⚙", "설정")]

    def __init__(self, store: Store | None = None):
        super().__init__()
        self.store = store or Store()
        self.setWindowTitle("Blue Tidy · 파일 정리")
        self.setWindowIcon(app_icon())
        self.resize(1240, 820)
        self.setMinimumSize(1060, 700)

        self.bg = Background()
        self.setCentralWidget(self.bg)
        root = QVBoxLayout(self.bg)
        root.setContentsMargins(22, 16, 22, 18)
        root.setSpacing(14)

        # 상단 바
        bar = QHBoxLayout()
        self.logo = Logo(46)
        bar.addWidget(self.logo)
        tbox = QVBoxLayout()
        tbox.setSpacing(0)
        t = label("BLUE TIDY", "title")
        t.setStyleSheet("font-size:24px;font-weight:900;letter-spacing:2px;")
        tbox.addWidget(t)
        tbox.addWidget(label("파일 정리 · 중복 찾기 · 불필요한 파일 삭제", "subtitle"))
        bar.addLayout(tbox)
        bar.addStretch(1)
        self.pill_freed = StatPill("정리함")
        self.pill_mode = StatPill("삭제")
        bar.addWidget(self.pill_mode)
        bar.addWidget(self.pill_freed)
        root.addLayout(bar)

        body = QHBoxLayout()
        body.setSpacing(18)
        nav = QVBoxLayout()
        nav.setSpacing(8)
        self.nav_buttons: list[SkewButton] = []
        group = QButtonGroup(self)
        group.setExclusive(True)
        for i, (icon, text) in enumerate(self.MENU):
            b = SkewButton(text, icon)
            b.setFixedWidth(190)
            b.clicked.connect(lambda _=False, k=i: self.go(k))
            group.addButton(b)
            nav.addWidget(b)
            self.nav_buttons.append(b)
        nav.addStretch(1)
        body.addLayout(nav)

        self.stack = QStackedWidget()
        self.home = HomePage(self.store, self.go)
        self.dups = DuplicatesPage(self.store, self.run_delete)
        self.junk = JunkPage(self.store, self.run_delete)
        self.history = HistoryPage(self.store)
        self.settings = SettingsPage(self.store, self.apply_theme)
        for page in (self.home, self.dups, self.junk, self.history, self.settings):
            self.stack.addWidget(page)
        body.addWidget(self.stack, 1)
        root.addLayout(body, 1)

        self.apply_theme()
        self.go(0)

    def go(self, index: int) -> None:
        self.stack.setCurrentIndex(index)
        self.nav_buttons[index].setChecked(True)
        if index == 0:
            self.home.refresh()
        if index == 3:
            self.history.refresh()

    def apply_theme(self) -> None:
        s = self.store
        accent_name = s.get("accent")
        QApplication.instance().setStyleSheet(stylesheet(accent_name))
        self.bg.configure(s.get("background"), accent_name, s.get("background_image"), int(s.get("image_veil")))
        for w in [self.logo, self.home.logo, self.pill_freed, self.pill_mode, *self.nav_buttons]:
            w.accent_name = accent_name
            w.update()
        self.refresh_stats()

    def refresh_stats(self) -> None:
        self.pill_freed.set_value(human_size(self.store.total_freed()))
        self.pill_mode.set_value("휴지통으로" if self.store.get("to_trash") else "완전 삭제")

    # ------------------------------------------------------------ 삭제 공통 처리
    def run_delete(self, parent: QWidget, kind: str, paths: list[str], size: int) -> DeleteResult | None:
        to_trash = bool(self.store.get("to_trash"))
        how = "휴지통으로 보낼까요?" if to_trash else "완전히 삭제할까요? (되살릴 수 없어요)"
        preview = "\n".join("  · " + p for p in paths[:8])
        if len(paths) > 8:
            preview += f"\n  … 외 {len(paths) - 8:,}개"
        box = QMessageBox(QMessageBox.Warning if not to_trash else QMessageBox.Question,
                          "삭제 확인", f"{len(paths):,}개 · {human_size(size)}를 {how}\n\n{preview}",
                          QMessageBox.Yes | QMessageBox.No, parent)
        box.setDefaultButton(QMessageBox.No)
        box.button(QMessageBox.Yes).setText("삭제" if not to_trash else "휴지통으로")
        box.button(QMessageBox.No).setText("취소")
        if box.exec() != QMessageBox.Yes:
            return None

        dlg = QProgressDialog("삭제하는 중…", "멈추기", 0, len(paths), parent)
        dlg.setWindowTitle("Blue Tidy")
        dlg.setWindowModality(Qt.WindowModal)
        dlg.setMinimumDuration(300)
        worker = Worker(delete_paths, paths, to_trash)
        loop = QEventLoop()
        holder: dict = {}
        worker.progress.connect(lambda _ph, d, _t: dlg.setValue(d))
        worker.done.connect(lambda r: holder.setdefault("r", r))
        worker.failed.connect(lambda m: holder.setdefault("err", m))
        worker.finished.connect(loop.quit)
        dlg.canceled.connect(worker.stop)
        worker.start()
        loop.exec()
        dlg.close()

        result: DeleteResult = holder.get("r") or DeleteResult()
        if "err" in holder:
            QMessageBox.critical(parent, "삭제 실패", holder["err"])
        if result.deleted:
            self.store.add_history(kind, len(result.deleted), result.freed, to_trash, result.deleted)
        msg = f"{len(result.deleted):,}개를 정리했어요 · {human_size(result.freed)} 확보"
        if to_trash and result.deleted:
            msg += "\n(휴지통을 비워야 디스크 공간이 실제로 늘어나요)"
        if result.failed:
            msg += f"\n\n지우지 못한 항목 {len(result.failed):,}개:\n" + "\n".join(
                f"  · {os.path.basename(p)} — {why}" for p, why in result.failed[:10])
            QMessageBox.warning(parent, "정리 결과", msg)
        else:
            QMessageBox.information(parent, "정리 완료", msg)
        self.refresh_stats()
        return result


def main() -> int:
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("BlueTidy.FileOrganizer")
        except Exception:  # noqa: BLE001
            pass
    app = QApplication(sys.argv)
    app.setApplicationName("Blue Tidy")
    app.setWindowIcon(app_icon())
    f = app.font()
    f.setPointSizeF(10)
    app.setFont(f)
    win = MainWindow()
    win.show()
    return app.exec()
