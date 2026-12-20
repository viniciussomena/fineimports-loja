#!/usr/bin/env python3
"""Fotos no modelo "frasco FINE na frente, original sombreado atrás".

Monta a foto do site (900x1200) com:
  - fundo de estúdio do padrão (rosa claro nos femininos, azul-marinho nos masculinos);
  - o perfume original (frasco + caixa, recortado) atrás, escurecido e desfocado,
    reconhecível mas em segundo plano;
  - o frasco FINE de 100 ml na frente, nítido, com sombra no chão.

Entradas:
  tools/estudio/originais/CODIGO.webp   recorte (fundo transparente) do original
  tools/estudio/frasco-fine-100ml.png           frasco FINE dos masculinos (tampa preta)
  tools/estudio/frasco-fine-100ml-feminino.png  frasco FINE dos femininos (tampa branca)

Uso:
  python3 tools/estudio/frasco_fine.py              # todos os códigos de originais/
  python3 tools/estudio/frasco_fine.py F49 M01      # só alguns

As fotos vão para public/perfumes/CODIGO.jpg, o campo "photo" de data/seed.json é preenchido
e a folha tools/estudio/revisao.jpg mostra todas. Depois de rodar, aumente STUDIO_PHOTOS_VERSION
em src/db.js para o servidor trocar as fotos no banco e os navegadores não usarem a antiga do cache.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
from estudio import GENDER_PRESET, H, PRESETS, ROOT, W, escurecer, folha_revisao, fundo  # noqa: E402

DIR = ROOT / "tools" / "estudio"
FRASCO = DIR / "frasco-fine-100ml.png"            # masculinos (tampa preta)
FRASCO_F = DIR / "frasco-fine-100ml-feminino.png"  # femininos (tampa branca)

# Original ao fundo: opacidade, brilho (1 = igual) e desfoque, por fundo.
ALTURA_FRASCO = 0.56  # altura do frasco FINE (fração da foto)
SOMBRA = {"marinho": dict(opac=0.75, brilho=0.45, desfoque=4.0), "rosa": dict(opac=0.65, brilho=0.72, desfoque=4.0)}


def sombra_chao(canvas, alfa, x0, y0, base, p, forca=1.0):
    a = np.asarray(alfa) > 128
    contato = np.zeros((H, W), np.uint8)
    for cx in np.where(a.any(0))[0]:
        yb = y0 + np.where(a[:, cx])[0][-1]
        if 0 <= x0 + cx < W:
            contato[max(yb - 4, 0): min(yb + 5, H), x0 + cx] = 255
    contato = Image.fromarray(contato).filter(ImageFilter.GaussianBlur(5))
    pegada = alfa.resize((alfa.width, max(int(alfa.height * 0.07), 8)))
    solo = Image.new("L", (W, H), 0)
    solo.paste(pegada, (x0 - 35, base - pegada.height // 2 + 6))
    solo = solo.filter(ImageFilter.GaussianBlur(26))
    m = np.maximum(np.asarray(solo) * 0.55, np.asarray(contato) * 0.7) * forca
    escurecer(canvas, Image.fromarray(m.clip(0, 255).astype(np.uint8)), p["shadow"])


def compor(original, frasco, preset):
    p, s = PRESETS[preset], SOMBRA[preset]
    canvas = fundo(p)

    # 1) original atrás: grande, escurecido e desfocado
    # Original estreito (só o frasco): fica à direita e o FINE à esquerda, para os dois aparecerem.
    lateral = original.width / original.height < 0.9
    if lateral:
        k = min(0.48 * W / original.width, 0.64 * H / original.height)
    else:
        k = min(0.94 * W / original.width, 0.62 * H / original.height)
    o = original.resize((round(original.width * k), round(original.height * k)), Image.LANCZOS)
    base_o = int(0.80 * H)
    cx_o = 0.69 * W if lateral else W / 2
    xo, yo = int(cx_o - o.width / 2), base_o - o.height
    sombra_chao(canvas, o.getchannel("A"), xo, yo, base_o, p, 0.6)
    rgb = ImageEnhance.Color(ImageEnhance.Brightness(o.convert("RGB")).enhance(s["brilho"])).enhance(0.8)
    oo = rgb.convert("RGBA")
    oo.putalpha(o.getchannel("A").point(lambda v: int(v * s["opac"])))
    canvas.alpha_composite(oo.filter(ImageFilter.GaussianBlur(s["desfoque"])), (xo, yo))

    # 2) frasco FINE na frente
    k = ALTURA_FRASCO * H / frasco.height
    f = frasco.resize((round(frasco.width * k), round(frasco.height * k)), Image.LANCZOS)
    if k > 1.2:  # imagem pequena ampliada: devolve nitidez
        rgb = f.convert("RGB").filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))
        rgb.putalpha(f.getchannel("A"))
        f = rgb
    base = int(0.90 * H)
    cx_f = 0.37 * W if lateral else W / 2
    x0, y0 = int(cx_f - f.width / 2), base - f.height
    halo = Image.new("L", (W, H), 0)  # sombra suave atrás do frasco, separa do original
    halo.paste(f.getchannel("A"), (x0, y0))
    escurecer(canvas, halo.filter(ImageFilter.GaussianBlur(28)).point(lambda v: int(v * 0.55)), (0, 0, 0))
    sombra_chao(canvas, f.getchannel("A"), x0, y0, base, p, 1.0)
    canvas.alpha_composite(f, (x0, y0))
    return canvas.convert("RGB")


def main():
    pedidos = {c.upper() for c in sys.argv[1:]}
    seed_path = ROOT / "data" / "seed.json"
    seed = json.loads(seed_path.read_text("utf8"))
    produtos = {p["code"]: p for p in seed["products"]}
    frascos = {"M": Image.open(FRASCO).convert("RGBA"), "F": Image.open(FRASCO_F).convert("RGBA")}
    saida = ROOT / "public" / "perfumes"
    feitos = []
    for f in sorted((DIR / "originais").glob("*.webp")):
        cod = f.stem.upper()
        if pedidos and cod not in pedidos:
            continue
        g = (produtos.get(cod) or {}).get("gender") or cod[0]
        img = compor(Image.open(f).convert("RGBA"), frascos.get(g, frascos["F"]), GENDER_PRESET.get(g, "rosa"))
        img.save(saida / f"{cod}.jpg", quality=90, optimize=True, progressive=True)
        if cod in produtos:
            produtos[cod]["photo"] = f"/perfumes/{cod}.jpg"
        feitos.append((cod, img))
        print("ok", cod)
    seed_path.write_text(json.dumps(seed, ensure_ascii=False, indent=2) + "\n", "utf8")
    folha_revisao(feitos, DIR / "revisao.jpg")
    print(f"{len(feitos)} foto(s). Folha: tools/estudio/revisao.jpg")


if __name__ == "__main__":
    main()
