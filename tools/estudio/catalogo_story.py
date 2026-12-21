#!/usr/bin/env python3
"""Troca as miniaturas de um story de catálogo (1080x1920, cards dourados) pelas fotos em alta.

O layout do story continua igual (textos, cards, preços): só o quadradinho da foto de cada card é
redesenhado a partir do recorte em alta do perfume (tools/estudio/originais/CODIGO.webp), em fundo
branco com cantos arredondados, nítido no tamanho exato em que aparece.

Uso:
  python3 tools/estudio/catalogo_story.py STORY.png --codigos "M01 M02 M03 ..." [--saida novo.png]
  (códigos na ordem de leitura: linha a linha, da esquerda para a direita)

Como acha as miniaturas: detecta os cards pela moldura dourada; a posição e o tamanho da foto dentro
do card são medidos nos cards com foto branca e aplicados a todos (os cards com foto escura também).
"""
import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

AQUI = Path(__file__).resolve().parent
ORIGINAIS = AQUI / "originais"
SS = 4  # supersampling para cantos e redução sem serrilhado


def achar_cards(a):
    """Retângulos (x0, y0, x1, y1) dos cards: contorno dourado com cara de card."""
    r, g, b = a[..., 0].astype(int), a[..., 1].astype(int), a[..., 2].astype(int)
    ouro = (r > 120) & (g > 85) & (r - b > 50) & (r >= g)
    lab, n = ndimage.label(ouro)
    cards = []
    for sl in ndimage.find_objects(lab):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        if 300 < w < 700 and 90 < h < 260:
            cards.append((sl[1].start, sl[0].start, sl[1].stop, sl[0].stop))
    # leitura: por linha (y), depois x
    cards.sort(key=lambda c: (round(c[1] / 40), c[0]))
    return cards


def medir_foto(a, card):
    """Quadrado claro da foto dentro do card, ou None se a foto for escura."""
    x0, y0, x1, y1 = card
    m = 6
    sub = a[y0 + m:y1 - m, x0 + m:x0 + (x1 - x0) // 2]
    claro = sub.max(2) > 150
    claro = ndimage.binary_opening(claro, iterations=2)
    if claro.mean() < 0.15:
        return None
    lab, n = ndimage.label(claro)
    tam = ndimage.sum(claro, lab, range(1, n + 1))
    sl = ndimage.find_objects(lab)[int(np.argmax(tam))]
    fx0, fy0 = x0 + m + sl[1].start, y0 + m + sl[0].start
    fw, fh = sl[1].stop - sl[1].start, sl[0].stop - sl[0].start
    if abs(fw - fh) > 0.15 * max(fw, fh) or fw < 60:
        return None
    return fx0 - x0, fy0 - y0, (fw + fh) // 2


def miniatura(produto, lado, raio, cor_card):
    """Quadrado branco arredondado com o produto centrado (renderizado em SS x e reduzido)."""
    L = lado * SS
    base = Image.new("RGBA", (L, L), cor_card + (255,))
    mask = Image.new("L", (L, L), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, L - 1, L - 1), radius=raio * SS, fill=255)
    branco = Image.new("RGBA", (L, L), (255, 255, 255, 255))
    base.paste(branco, (0, 0), mask)

    pad = int(0.07 * L)
    p = produto.copy()
    k = min((L - 2 * pad) / p.width, (L - 2 * pad) / p.height)
    p = p.resize((max(1, round(p.width * k)), max(1, round(p.height * k))), Image.LANCZOS)
    x, y = (L - p.width) // 2, L - pad - p.height + int(0.02 * L)
    # sombra leve no chão, dá contorno a caixa branca sobre fundo branco
    sombra = Image.new("L", (L, L), 0)
    pegada = p.getchannel("A").resize((p.width, max(p.height // 12, 4)))
    sombra.paste(pegada, (x, y + p.height - pegada.height // 2))
    sombra = sombra.filter(ImageFilter.GaussianBlur(L * 0.02)).point(lambda v: int(v * 0.25))
    cinza = Image.new("RGBA", (L, L), (60, 60, 70, 255))
    cinza.putalpha(Image.fromarray(np.minimum(np.asarray(sombra), np.asarray(mask))))
    base.alpha_composite(cinza)
    camada = Image.new("RGBA", (L, L), (0, 0, 0, 0))
    camada.alpha_composite(p, (x, y))
    camada.putalpha(Image.fromarray(np.minimum(np.asarray(camada.getchannel("A")), np.asarray(mask))))
    base.alpha_composite(camada)
    return base.resize((lado, lado), Image.LANCZOS)


def refazer(story_path, codigos, saida, raio=None):
    story = Image.open(story_path).convert("RGB")
    a = np.asarray(story)
    cards = achar_cards(a)
    if len(cards) != len(codigos):
        sys.exit(f"{story_path}: achei {len(cards)} cards e recebi {len(codigos)} códigos")
    medidas = [m for m in (medir_foto(a, c) for c in cards) if m]
    if not medidas:
        sys.exit(f"{story_path}: não achei nenhuma foto clara para medir a posição")
    dx, dy, lado = (int(np.median([m[i] for m in medidas])) for i in range(3))
    raio = raio or max(6, round(lado * 0.085))
    out = story.copy()
    faltando = []
    for card, cod in zip(cards, codigos):
        f = ORIGINAIS / f"{cod}.webp"
        if not f.exists():
            faltando.append(cod)
            continue
        x, y = card[0] + dx, card[1] + dy
        # cor do card logo à esquerda da foto (para os cantos arredondados)
        cor = tuple(int(v) for v in np.median(a[y + lado // 2 - 3:y + lado // 2 + 3, card[0] + 5:x - 2].reshape(-1, 3), 0))
        out.paste(miniatura(Image.open(f).convert("RGBA"), lado, raio, cor).convert("RGB"), (x, y))
    out.save(saida)
    print(f"ok {Path(saida).name}: {len(cards) - len(faltando)} fotos trocadas (foto {lado}px, card +{dx},+{dy})")
    if faltando:
        print("  sem recorte em originais/ (ficou a foto antiga):", " ".join(faltando))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("story")
    ap.add_argument("--codigos", required=True, help='ex.: "M01 M02 M03" na ordem de leitura')
    ap.add_argument("--saida")
    ap.add_argument("--raio", type=int, help="raio dos cantos da foto (px)")
    args = ap.parse_args()
    saida = args.saida or str(Path(args.story).with_name(Path(args.story).stem + "-alta.png"))
    refazer(args.story, args.codigos.upper().split(), saida, args.raio)


if __name__ == "__main__":
    main()
