#!/usr/bin/env python3
"""Fotos dos hidratantes labiais (gloss): bisnaga recortada em fundo off-white, 900x1200.

Entrada: tools/estudio/gloss/CODIGO.png (bisnaga recortada, fundo transparente).
Saída:   public/img/gloss-CODIGO.jpg. Depois de refazer, aumente STUDIO_PHOTOS_VERSION em src/db.js.
Uso: python3 tools/estudio/gloss.py [L01 L02 ...]
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
W, H = 900, 1200
FUNDO = (245, 242, 235)  # off-white


def compor(prod):
    y = np.arange(H)[:, None] / H
    base = np.array(FUNDO, float)
    img = base * (1 - 0.05 * np.clip((y - 0.55) / 0.45, 0, 1))[..., None] * np.ones((1, W, 1))
    canvas = Image.fromarray(img.clip(0, 255).astype(np.uint8)).convert("RGBA")
    k = min(0.80 * H / prod.height, 0.70 * W / prod.width)
    p = prod.resize((round(prod.width * k), round(prod.height * k)), Image.LANCZOS)
    chao = int(0.91 * H)
    x0, y0 = (W - p.width) // 2, chao - p.height
    sombra = Image.new("L", (W, H), 0)
    pegada = p.getchannel("A").resize((p.width, max(p.height // 14, 10)))
    sombra.paste(pegada, (x0 + 10, chao - pegada.height // 2 + 4))
    sombra = sombra.filter(ImageFilter.GaussianBlur(22)).point(lambda v: int(v * 0.45))
    preto = Image.new("RGBA", (W, H), (60, 50, 40, 255))
    preto.putalpha(sombra)
    canvas.alpha_composite(preto)
    canvas.alpha_composite(p, (x0, y0))
    return canvas.convert("RGB")


def main():
    pedidos = {c.upper() for c in sys.argv[1:]}
    for f in sorted((ROOT / "tools" / "estudio" / "gloss").glob("*.png")):
        if pedidos and f.stem.upper() not in pedidos:
            continue
        destino = ROOT / "public" / "img" / f"gloss-{f.stem.upper()}.jpg"
        compor(Image.open(f).convert("RGBA")).save(destino, quality=90, optimize=True, progressive=True)
        print("ok", destino.relative_to(ROOT))


if __name__ == "__main__":
    main()
