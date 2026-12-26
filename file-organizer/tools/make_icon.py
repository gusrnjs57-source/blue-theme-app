"""앱 아이콘(assets/icon.ico, icon.png)을 코드로 그려서 만듦. 실행: python tools/make_icon.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PIL import Image  # noqa: E402
from PySide6.QtCore import QRectF, Qt  # noqa: E402
from PySide6.QtGui import QGuiApplication, QImage, QPainter  # noqa: E402

from bluetidy.theme import draw_logo  # noqa: E402

app = QGuiApplication(sys.argv)
out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")
os.makedirs(out, exist_ok=True)
img = QImage(512, 512, QImage.Format_ARGB32)
img.fill(Qt.transparent)
p = QPainter(img)
p.setRenderHint(QPainter.Antialiasing)
draw_logo(p, QRectF(0, 0, 512, 512))
p.end()
png = os.path.join(out, "icon.png")
img.save(png)
Image.open(png).save(os.path.join(out, "icon.ico"),
                     sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("saved", out)
