"""アイコン生成スクリプト（Pillow が必要）。

    python3 tools/make_icons.py

icons/ に PNG を出力する。デザインを変えたいときはこのファイルを編集して再実行する。
iOS が角を自動で丸めるので、背景は角丸にせず全面塗りにしている。
マスク対応のため、図柄は中央 約 70% の安全領域に収めている。
"""
from pathlib import Path
from PIL import Image, ImageDraw

SIZE = 1024  # 大きめに描いて縮小する（アンチエイリアス）
BG = (17, 20, 24)
RING_TRACK = (45, 51, 59)
RING = (255, 77, 61)
BOLT = (255, 255, 255)

OUT = Path(__file__).resolve().parent.parent / "icons"


def draw_master() -> Image.Image:
    img = Image.new("RGB", (SIZE, SIZE), BG)
    d = ImageDraw.Draw(img)
    c = SIZE / 2
    r = SIZE * 0.34          # リング中心線の半径
    w = SIZE * 0.075         # リングの太さ
    box = [c - r - w / 2, c - r - w / 2, c + r + w / 2, c + r + w / 2]

    # 土台のリング → 進捗を表す赤い弧（12 時の位置から 270 度）
    d.ellipse(box, outline=RING_TRACK, width=int(w))
    d.arc(box, start=-90, end=180, fill=RING, width=int(w))
    # 弧の両端を丸くする
    import math
    for deg in (-90, 180):
        a = math.radians(deg)
        x, y = c + r * math.cos(a), c + r * math.sin(a)
        d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=RING)

    # 稲妻（全体の中心に置く）
    s = SIZE
    bolt = [
        (0.555, 0.265), (0.395, 0.535), (0.495, 0.535),
        (0.445, 0.745), (0.615, 0.455), (0.510, 0.455), (0.600, 0.265),
    ]
    d.polygon([(x * s, y * s) for x, y in bolt], fill=BOLT)
    return img


def main() -> None:
    OUT.mkdir(exist_ok=True)
    master = draw_master()
    for name, px in (("apple-touch-icon.png", 180), ("icon-192.png", 192), ("icon-512.png", 512)):
        master.resize((px, px), Image.LANCZOS).save(OUT / name, optimize=True)
        print("wrote", OUT / name)


if __name__ == "__main__":
    main()
