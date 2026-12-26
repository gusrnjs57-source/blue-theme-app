"""블루 아카이브 느낌의 테마: 맑은 하늘색, 흰 카드, 비스듬한 버튼, 헤일로(고리) 장식.
캐릭터 그림 없이 도형과 그라데이션만으로 그림."""
from __future__ import annotations

import math
import random

from PySide6.QtCore import QPointF, QRectF, Qt, Signal
from PySide6.QtGui import (
    QBrush, QColor, QFont, QLinearGradient, QPainter, QPainterPath, QPen, QPixmap,
    QRadialGradient,
)
from PySide6.QtWidgets import QAbstractButton, QSizePolicy, QWidget

ACCENTS = {
    "blue": ("#128CFF", "#0A5FD8", "#E6F3FF"),
    "cyan": ("#14B8E6", "#0B86AD", "#E3F8FF"),
    "mint": ("#19BFA0", "#0E8C75", "#E2FAF4"),
    "pink": ("#F2679B", "#C93D73", "#FFEAF2"),
    "violet": ("#7B6CF6", "#5546D6", "#EFEDFF"),
}
ACCENT_NAMES = {"blue": "블루", "cyan": "시안", "mint": "민트", "pink": "핑크", "violet": "바이올렛"}
BACKGROUND_NAMES = {
    "sky": "맑은 하늘",
    "halo": "헤일로",
    "grid": "작전 지도",
    "sunset": "노을",
    "plain": "깔끔한 흰색",
    "image": "내 사진",
}

YELLOW = "#FFD23F"
NAVY = "#2B3A55"


def accent(name: str) -> tuple[str, str, str]:
    return ACCENTS.get(name, ACCENTS["blue"])


def arrow_images(accent_name: str) -> dict[str, str]:
    """스핀박스·콤보박스용 작은 화살표 그림을 만들어 임시 폴더에 저장."""
    import os
    import tempfile

    main = accent(accent_name)[0]
    folder = os.path.join(tempfile.gettempdir(), "BlueTidy-ui")
    os.makedirs(folder, exist_ok=True)
    out = {}
    for name, pts in (("up", [(2, 13), (16, 13), (9, 5)]), ("down", [(2, 5), (16, 5), (9, 13)])):
        path = os.path.join(folder, f"{name}-{accent_name}.png").replace("\\", "/")
        if not os.path.exists(path):
            pm = QPixmap(18, 18)
            pm.fill(Qt.transparent)
            p = QPainter(pm)
            p.setRenderHint(QPainter.Antialiasing)
            p.setPen(Qt.NoPen)
            p.setBrush(QColor(main))
            tri = QPainterPath()
            tri.moveTo(*pts[0])
            tri.lineTo(*pts[1])
            tri.lineTo(*pts[2])
            tri.closeSubpath()
            p.drawPath(tri)
            p.end()
            pm.save(path)
        out[name] = path
    check = os.path.join(folder, "check.png").replace("\\", "/")
    if not os.path.exists(check):
        pm = QPixmap(16, 16)
        pm.fill(Qt.transparent)
        p = QPainter(pm)
        p.setRenderHint(QPainter.Antialiasing)
        pen = QPen(QColor("white"))
        pen.setWidthF(2.4)
        pen.setCapStyle(Qt.RoundCap)
        pen.setJoinStyle(Qt.RoundJoin)
        p.setPen(pen)
        p.drawPolyline([QPointF(3.5, 8.5), QPointF(6.8, 11.6), QPointF(12.5, 4.5)])
        p.end()
        pm.save(check)
    out["check"] = check
    return out


def stylesheet(accent_name: str) -> str:
    main, dark, soft = accent(accent_name)
    arrows = arrow_images(accent_name)
    return f"""
    * {{ font-family: 'Pretendard', 'Malgun Gothic', '맑은 고딕', 'Noto Sans CJK KR', sans-serif; color: {NAVY}; }}
    QToolTip {{ background: white; border: 1px solid {main}; padding: 4px; }}
    QFrame#card {{ background: rgba(255,255,255,0.86); border: 1px solid rgba(255,255,255,0.95);
                   border-radius: 14px; }}
    QLabel#title {{ font-size: 22px; font-weight: 800; color: {NAVY}; }}
    QLabel#subtitle {{ font-size: 12px; color: #6B7A90; }}
    QLabel#section {{ font-size: 15px; font-weight: 800; color: {NAVY}; }}
    QLabel#bigNumber {{ font-size: 26px; font-weight: 900; color: {main}; }}
    QLabel#hint {{ color: #7A879A; font-size: 12px; }}
    QPushButton {{ background: white; border: 1px solid #C9D9EC; border-radius: 8px;
                   padding: 7px 14px; font-weight: 700; }}
    QPushButton:hover {{ border-color: {main}; background: {soft}; }}
    QPushButton:disabled {{ color: #A9B4C2; background: #F2F5F9; }}
    QPushButton#primary {{ background: {main}; color: white; border: none; }}
    QPushButton#primary:hover {{ background: {dark}; }}
    QPushButton#primary:disabled {{ background: #A9C8EA; color: white; }}
    QPushButton#danger {{ background: #FF5C6C; color: white; border: none; }}
    QPushButton#danger:hover {{ background: #E33B4C; }}
    QPushButton#danger:disabled {{ background: #F3B3BA; }}
    QPushButton#yellow {{ background: {YELLOW}; color: {NAVY}; border: none; }}
    QPushButton#yellow:hover {{ background: #F5C210; }}
    QLineEdit, QSpinBox, QComboBox, QPlainTextEdit {{ background: white; border: 1px solid #C9D9EC;
                   border-radius: 7px; padding: 5px 8px; selection-background-color: {main}; }}
    QLineEdit:focus, QSpinBox:focus, QComboBox:focus, QPlainTextEdit:focus {{ border-color: {main}; }}
    QComboBox QAbstractItemView {{ background: white; selection-background-color: {soft}; selection-color: {NAVY}; }}
    QTreeWidget, QListWidget, QTableWidget {{ background: rgba(255,255,255,0.95); border: 1px solid #D7E3F1;
                   border-radius: 10px; alternate-background-color: #F6FAFF; outline: 0; }}
    QTreeWidget::item, QListWidget::item {{ padding: 4px 2px; }}
    QTreeWidget::item:selected, QListWidget::item:selected {{ background: {soft}; color: {NAVY}; }}
    QHeaderView::section {{ background: {soft}; border: none; border-bottom: 2px solid {main};
                   padding: 6px; font-weight: 800; }}
    QProgressBar {{ background: #E3ECF7; border: none; border-radius: 6px; height: 12px; text-align: center;
                   font-size: 10px; color: {NAVY}; }}
    QProgressBar::chunk {{ border-radius: 6px; background: qlineargradient(x1:0,y1:0,x2:1,y2:0,
                   stop:0 {main}, stop:1 #6FD0FF); }}
    QTreeWidget::indicator {{ width: 14px; height: 14px; border-radius: 4px; border: 2px solid #A8BCD4;
                   background: white; }}
    QTreeWidget::indicator:hover {{ border-color: {main}; }}
    QTreeWidget::indicator:checked {{ background: #FF5C6C; border-color: #FF5C6C; image: url({arrows['check']}); }}
    QTreeWidget::indicator:indeterminate {{ background: #FFC2C8; border-color: #FF5C6C; }}
    QSpinBox::up-button, QSpinBox::down-button {{ width: 18px; border: none; background: transparent; }}
    QSpinBox::up-arrow {{ image: url({arrows['up']}); width: 10px; height: 10px; }}
    QSpinBox::down-arrow {{ image: url({arrows['down']}); width: 10px; height: 10px; }}
    QComboBox::drop-down {{ border: none; width: 22px; }}
    QComboBox::down-arrow {{ image: url({arrows['down']}); width: 10px; height: 10px; }}
    QSlider::groove:horizontal {{ height: 6px; background: #DCE7F4; border-radius: 3px; }}
    QSlider::sub-page:horizontal {{ background: {main}; border-radius: 3px; }}
    QSlider::handle:horizontal {{ background: white; border: 2px solid {main}; width: 14px; height: 14px;
                   margin: -6px 0; border-radius: 9px; }}
    QScrollArea {{ background: transparent; border: none; }}
    QScrollArea > QWidget > QWidget {{ background: transparent; }}
    QScrollBar:vertical {{ background: transparent; width: 10px; margin: 2px; }}
    QScrollBar::handle:vertical {{ background: #BFD3EA; border-radius: 4px; min-height: 30px; }}
    QScrollBar::handle:vertical:hover {{ background: {main}; }}
    QScrollBar::add-line, QScrollBar::sub-line {{ height: 0; width: 0; }}
    QScrollBar:horizontal {{ background: transparent; height: 10px; margin: 2px; }}
    QScrollBar::handle:horizontal {{ background: #BFD3EA; border-radius: 4px; min-width: 30px; }}
    QSplitter::handle {{ background: transparent; }}
    QTabWidget::pane {{ border: none; }}
    """


# ---------------------------------------------------------------- 배경

class Background(QWidget):
    """창 전체 배경. 선택한 스타일을 직접 그림."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.style_name = "sky"
        self.accent_name = "blue"
        self.image: QPixmap | None = None
        self.veil = 55
        self._seed = 7

    def configure(self, style: str, accent_name: str, image_path: str = "", veil: int = 55) -> None:
        self.style_name = style
        self.accent_name = accent_name
        self.veil = veil
        self.image = None
        if style == "image" and image_path:
            pm = QPixmap(image_path)
            self.image = pm if not pm.isNull() else None
        self.update()

    def paintEvent(self, _event) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        paint_background(p, QRectF(self.rect()), self.style_name, self.accent_name,
                         self.image, self.veil, self._seed)
        p.end()


def paint_background(p: QPainter, r: QRectF, style: str, accent_name: str,
                     image: QPixmap | None = None, veil: int = 55, seed: int = 7) -> None:
    main, _dark, soft = accent(accent_name)
    rnd = random.Random(seed)
    w, h = r.width(), r.height()

    if style == "image" and image is not None:
        scaled = image.scaled(int(w), int(h), Qt.KeepAspectRatioByExpanding, Qt.SmoothTransformation)
        p.drawPixmap(int((w - scaled.width()) / 2), int((h - scaled.height()) / 2), scaled)
        p.fillRect(r, QColor(255, 255, 255, int(255 * veil / 100)))
        _stripes(p, r, main, 18)
        return

    if style == "plain":
        p.fillRect(r, QColor("#F7FAFE"))
        _corner_triangles(p, r, main)
        return

    if style == "sunset":
        g = QLinearGradient(0, 0, 0, h)
        g.setColorAt(0, QColor("#FFC9A8"))
        g.setColorAt(0.55, QColor("#FBE3F0"))
        g.setColorAt(1, QColor("#E9E6FF"))
        p.fillRect(r, g)
        _clouds(p, r, rnd, QColor(255, 255, 255, 120))
        _halo(p, QPointF(w * 0.82, h * 0.22), min(w, h) * 0.22, QColor(255, 215, 130, 150))
        _stripes(p, r, "#FF9DB8", 22)
        return

    if style == "grid":
        p.fillRect(r, QColor("#F3F8FF"))
        pen = QPen(QColor(main))
        pen.setWidthF(1)
        c = QColor(main)
        c.setAlpha(26)
        pen.setColor(c)
        p.setPen(pen)
        step = 32
        x = 0.0
        while x < w:
            p.drawLine(QPointF(x, 0), QPointF(x, h))
            x += step
        y = 0.0
        while y < h:
            p.drawLine(QPointF(0, y), QPointF(w, y))
            y += step
        # 작전 지도 느낌의 큰 원과 십자선
        c.setAlpha(45)
        pen.setColor(c)
        pen.setWidthF(2)
        p.setPen(pen)
        center = QPointF(w * 0.78, h * 0.68)
        for rad in (80, 150, 230):
            p.drawEllipse(center, rad, rad)
        p.drawLine(QPointF(center.x() - 260, center.y()), QPointF(center.x() + 260, center.y()))
        p.drawLine(QPointF(center.x(), center.y() - 260), QPointF(center.x(), center.y() + 260))
        _corner_triangles(p, r, main)
        return

    # sky (기본) / halo
    g = QLinearGradient(0, 0, 0, h)
    if style == "halo":
        g.setColorAt(0, QColor(soft))
        g.setColorAt(1, QColor("#FFFFFF"))
    else:
        g.setColorAt(0, QColor("#6CC8FF"))
        g.setColorAt(0.45, QColor("#B9E6FF"))
        g.setColorAt(1, QColor("#F2FAFF"))
    p.fillRect(r, g)

    if style == "halo":
        col = QColor(main)
        for i, (fx, fy, fr) in enumerate([(0.85, 0.2, 0.28), (0.1, 0.85, 0.2), (0.6, 0.95, 0.12)]):
            col.setAlpha(70 - i * 15)
            _halo(p, QPointF(w * fx, h * fy), min(w, h) * fr, col)
        _dots(p, r, rnd, main)
    else:
        _clouds(p, r, rnd, QColor(255, 255, 255, 170))
        _halo(p, QPointF(w * 0.86, h * 0.16), min(w, h) * 0.16, QColor(255, 255, 255, 150))
    _stripes(p, r, main, 16)


def _clouds(p: QPainter, r: QRectF, rnd: random.Random, color: QColor) -> None:
    w, h = r.width(), r.height()
    p.setPen(Qt.NoPen)
    for _ in range(9):
        cx, cy = rnd.uniform(0, w), rnd.uniform(h * 0.05, h * 0.6)
        rad = rnd.uniform(90, 220)
        g = QRadialGradient(QPointF(cx, cy), rad)
        g.setColorAt(0, color)
        transparent = QColor(color)
        transparent.setAlpha(0)
        g.setColorAt(1, transparent)
        p.setBrush(QBrush(g))
        p.drawEllipse(QPointF(cx, cy), rad * 1.6, rad)


def _halo(p: QPainter, center: QPointF, radius: float, color: QColor) -> None:
    """헤일로: 두꺼운 고리 + 바깥 얇은 고리 + 작은 마름모 장식."""
    p.save()
    p.setBrush(Qt.NoBrush)
    pen = QPen(color)
    pen.setWidthF(max(4.0, radius * 0.08))
    p.setPen(pen)
    p.drawEllipse(center, radius, radius * 0.38)
    thin = QColor(color)
    thin.setAlpha(max(0, color.alpha() - 40))
    pen = QPen(thin)
    pen.setWidthF(2)
    p.setPen(pen)
    p.drawEllipse(center, radius * 1.18, radius * 0.48)
    p.setPen(Qt.NoPen)
    p.setBrush(color)
    for k in range(6):
        a = k / 6 * 2 * math.pi
        pt = QPointF(center.x() + math.cos(a) * radius * 1.18, center.y() + math.sin(a) * radius * 0.48)
        s = max(3.0, radius * 0.04)
        diamond = QPainterPath()
        diamond.moveTo(pt.x(), pt.y() - s)
        diamond.lineTo(pt.x() + s, pt.y())
        diamond.lineTo(pt.x(), pt.y() + s)
        diamond.lineTo(pt.x() - s, pt.y())
        diamond.closeSubpath()
        p.drawPath(diamond)
    p.restore()


def _dots(p: QPainter, r: QRectF, rnd: random.Random, main: str) -> None:
    c = QColor(main)
    p.setPen(Qt.NoPen)
    for _ in range(40):
        c.setAlpha(rnd.randint(25, 70))
        p.setBrush(c)
        s = rnd.uniform(2, 5)
        p.drawEllipse(QPointF(rnd.uniform(0, r.width()), rnd.uniform(0, r.height())), s, s)


def _stripes(p: QPainter, r: QRectF, main: str, alpha: int) -> None:
    """오른쪽 아래 비스듬한 띠."""
    w, h = r.width(), r.height()
    c = QColor(main)
    c.setAlpha(alpha)
    p.setPen(Qt.NoPen)
    p.setBrush(c)
    for i in range(3):
        off = i * 46
        path = QPainterPath()
        path.moveTo(w - 380 + off, h)
        path.lineTo(w - 300 + off, h)
        path.lineTo(w + 60 + off, h - 360)
        path.lineTo(w - 20 + off, h - 360)
        path.closeSubpath()
        p.drawPath(path)
    _corner_triangles(p, r, main)


def _corner_triangles(p: QPainter, r: QRectF, main: str) -> None:
    c = QColor(main)
    c.setAlpha(40)
    p.setPen(Qt.NoPen)
    p.setBrush(c)
    tri = QPainterPath()
    tri.moveTo(0, r.height())
    tri.lineTo(0, r.height() - 140)
    tri.lineTo(140, r.height())
    tri.closeSubpath()
    p.drawPath(tri)
    y = QColor(YELLOW)
    y.setAlpha(170)
    p.setBrush(y)
    small = QPainterPath()
    small.moveTo(0, r.height())
    small.lineTo(0, r.height() - 46)
    small.lineTo(46, r.height())
    small.closeSubpath()
    p.drawPath(small)


# ---------------------------------------------------------------- 비스듬한 버튼 / 로고

class SkewButton(QAbstractButton):
    """평행사변형 모양 메뉴 버튼."""

    def __init__(self, text: str, icon_text: str = "", parent=None):
        super().__init__(parent)
        self.setText(text)
        self.icon_text = icon_text
        self.accent_name = "blue"
        self.setCheckable(True)
        self.setCursor(Qt.PointingHandCursor)
        self.setMinimumHeight(48)
        self.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Fixed)
        self._hover = False

    def enterEvent(self, e):
        self._hover = True
        self.update()
        super().enterEvent(e)

    def leaveEvent(self, e):
        self._hover = False
        self.update()
        super().leaveEvent(e)

    def paintEvent(self, _e) -> None:
        main, dark, soft = accent(self.accent_name)
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        w, h = self.width(), self.height()
        k = 12
        path = QPainterPath()
        path.moveTo(k, 2)
        path.lineTo(w - 2, 2)
        path.lineTo(w - 2 - k, h - 2)
        path.lineTo(2, h - 2)
        path.closeSubpath()
        if self.isChecked():
            g = QLinearGradient(0, 0, w, 0)
            g.setColorAt(0, QColor(main))
            g.setColorAt(1, QColor(dark))
            p.fillPath(path, g)
            text_color = QColor("white")
            p.setBrush(QColor(YELLOW))
            p.setPen(Qt.NoPen)
            mark = QPainterPath()
            mark.moveTo(w - 2, 2)
            mark.lineTo(w - 2, 18)
            mark.lineTo(w - 2 - 16, 2)
            mark.closeSubpath()
            p.drawPath(mark)
        else:
            p.fillPath(path, QColor(255, 255, 255, 235 if self._hover else 200))
            p.setPen(QPen(QColor(soft if not self._hover else main), 1.5))
            p.drawPath(path)
            text_color = QColor(NAVY)
        f = QFont(self.font())
        f.setPointSizeF(10.5)
        f.setBold(True)
        p.setFont(f)
        p.setPen(text_color)
        label = f"{self.icon_text}  {self.text()}" if self.icon_text else self.text()
        p.drawText(QRectF(20, 0, w - 30, h), Qt.AlignVCenter | Qt.AlignLeft, label)
        p.end()


class Logo(QWidget):
    """헤일로 모양 로고."""

    def __init__(self, size: int = 44, parent=None):
        super().__init__(parent)
        self.accent_name = "blue"
        self.setFixedSize(size, size)

    def paintEvent(self, _e) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        draw_logo(p, QRectF(self.rect()), self.accent_name)
        p.end()


def draw_logo(p: QPainter, r: QRectF, accent_name: str = "blue") -> None:
    main, dark, _soft = accent(accent_name)
    s = min(r.width(), r.height())
    rect = QRectF(r.x(), r.y(), s, s).adjusted(s * 0.04, s * 0.04, -s * 0.04, -s * 0.04)
    g = QLinearGradient(rect.topLeft(), rect.bottomRight())
    g.setColorAt(0, QColor(main))
    g.setColorAt(1, QColor(dark))
    p.setPen(Qt.NoPen)
    p.setBrush(g)
    p.drawRoundedRect(rect, s * 0.24, s * 0.24)
    c = rect.center()
    pen = QPen(QColor("white"))
    pen.setWidthF(s * 0.075)
    p.setPen(pen)
    p.setBrush(Qt.NoBrush)
    p.drawEllipse(QPointF(c.x(), c.y() - s * 0.1), s * 0.27, s * 0.11)
    # 아래쪽 반짝이(정리 완료 느낌)
    p.setPen(Qt.NoPen)
    p.setBrush(QColor(YELLOW))
    star = QPainterPath()
    cx, cy, a, b = c.x(), c.y() + s * 0.15, s * 0.16, s * 0.05
    star.moveTo(cx, cy - a)
    star.lineTo(cx + b, cy - b)
    star.lineTo(cx + a, cy)
    star.lineTo(cx + b, cy + b)
    star.lineTo(cx, cy + a)
    star.lineTo(cx - b, cy + b)
    star.lineTo(cx - a, cy)
    star.lineTo(cx - b, cy - b)
    star.closeSubpath()
    p.drawPath(star)


class StatPill(QWidget):
    """상단 바의 비스듬한 정보 표시 (게임 UI의 재화 표시 느낌)."""

    clicked = Signal()

    def __init__(self, label: str, value: str = "", parent=None):
        super().__init__(parent)
        self.label = label
        self.value = value
        self.accent_name = "blue"
        self.setFixedHeight(34)
        self.setMinimumWidth(190)

    def set_value(self, v: str) -> None:
        self.value = v
        self.update()

    def paintEvent(self, _e) -> None:
        main, _dark, _soft = accent(self.accent_name)
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        w, h = self.width(), self.height()
        k = 10
        path = QPainterPath()
        path.moveTo(k, 1)
        path.lineTo(w - 1, 1)
        path.lineTo(w - 1 - k, h - 1)
        path.lineTo(1, h - 1)
        path.closeSubpath()
        p.fillPath(path, QColor(NAVY))
        tag = QPainterPath()
        tag.moveTo(k, 1)
        tag.lineTo(k + 74, 1)
        tag.lineTo(74, h - 1)
        tag.lineTo(1, h - 1)
        tag.closeSubpath()
        p.fillPath(tag, QColor(main))
        f = QFont(self.font())
        f.setBold(True)
        f.setPointSizeF(9)
        p.setFont(f)
        p.setPen(QColor("white"))
        p.drawText(QRectF(8, 0, 74, h), Qt.AlignCenter, self.label)
        f.setPointSizeF(10.5)
        p.setFont(f)
        p.drawText(QRectF(84, 0, w - 100, h), Qt.AlignVCenter | Qt.AlignRight, self.value)
        p.end()
