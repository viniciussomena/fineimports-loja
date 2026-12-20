#!/usr/bin/env python3
"""Agente de fotos de estúdio da FINE Imports.

Recebe fotos de perfumes (frasco + caixa, de preferência em fundo branco), recorta os
produtos e monta a foto no padrão do site: 900x1200, parede + chão de estúdio e sombra.

  Feminino  -> fundo rosa claro
  Masculino -> fundo azul-marinho (mesmo padrão das fotos masculinas que já estão no site)

Uso:
  python3 tools/estudio/estudio.py FOTOS...            # cada arquivo se chama CODIGO.jpg/png (ex.: F74.jpg)
  python3 tools/estudio/estudio.py pasta/ --forcar      # refaz fotos que já existem
  python3 tools/estudio/estudio.py F74.jpg --fundo rosa # força o fundo (rosa | marinho)

As fotos prontas vão para public/perfumes/CODIGO.jpg e o campo "photo" do produto é
preenchido em data/seed.json. No servidor, produtos sem foto pegam a nova foto sozinhos
na próxima inicialização (src/db.js). Também é gerada uma folha de revisão com todas.
"""
import argparse
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter, ImageOps
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[2]
W, H = 900, 1200

PRESETS = {
    # parede, chão, cor da sombra, onde a parede começa a virar chão e onde termina (fração da altura)
    "rosa": dict(wall=(238, 203, 213), floor=(228, 216, 219), shadow=(95, 45, 60), t0=0.48, t1=0.72, glow=0.035),
    "marinho": dict(wall=(14, 21, 39), floor=(168, 169, 171), shadow=(15, 15, 25), t0=0.47, t1=0.64, glow=0.0),
}
GENDER_PRESET = {"F": "rosa", "M": "marinho"}


# ---------------------------------------------------------------- recorte
USAR_IA = True
_SESSAO_IA = None


def mascara_ia(im):
    """Máscara da IA de remoção de fundo (rembg/ISNet), ou None se não estiver instalada.
    Ela acerta partes brancas (tampa branca, caixa branca) que o recorte por cor confunde com o fundo."""
    global _SESSAO_IA
    if not USAR_IA:
        return None
    try:
        from rembg import new_session, remove
    except ImportError:
        return None
    if _SESSAO_IA is None:
        _SESSAO_IA = new_session("isnet-general-use")
    return np.asarray(remove(im, session=_SESSAO_IA, only_mask=True)) > 128


def recortar(im, tol=None, min_parte=0.06):
    """Devolve RGBA só com os produtos. Fundo liso (branco ou outra cor única) é removido
    por preenchimento a partir das bordas; com a IA instalada, junta a máscara dela (o que
    qualquer uma das duas achar que é produto fica). Textos e sujeiras pequenas são descartados."""
    im = ImageOps.exif_transpose(im).convert("RGB")
    a = np.asarray(im).astype(np.int16)
    h, w, _ = a.shape
    borda = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    fundo = np.median(borda, axis=0)
    dist = np.abs(a - fundo).max(2)
    ruido = np.abs(borda - fundo).max(1)
    if tol is None:  # fundo bem limpo -> tolerância baixa, para não comer caixas brancas
        tol = int(np.clip(2 * np.percentile(ruido, 95) + 5, 5, 18))
    liso = (ruido < max(tol, 14)).mean()
    if liso < 0.6:  # borda quase toda de uma cor só = fundo liso
        return recortar_ia(im)

    cand = dist < tol
    lab, _ = ndimage.label(cand)
    toca = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    fg = ~np.isin(lab, toca[toca > 0])
    ia = mascara_ia(im)
    if ia is not None:
        fg |= ia
    # tira filetes finos (reflexos na junção caixa/frasco) e letras soltas
    fg = ndimage.binary_opening(fg, iterations=2)
    lab, n = ndimage.label(fg)
    if n == 0:
        raise ValueError("nenhum produto encontrado na foto")
    tam = ndimage.sum(fg, lab, range(1, n + 1))
    manter = [i + 1 for i, t in enumerate(tam) if t >= min_parte * tam.max()]
    fg = np.isin(lab, manter)
    fg = ndimage.binary_fill_holes(fg)
    fg = ndimage.binary_erosion(fg, iterations=max(1, round(max(w, h) / 700)))  # tira o halo claro
    alpha = Image.fromarray((fg * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.7))
    out = im.convert("RGBA")
    out.putalpha(alpha)
    return out.crop(out.getbbox())


def recortar_ia(im):
    """Fundo não liso (foto tirada em mesa, parede etc.): usa IA de remoção de fundo."""
    try:
        from rembg import new_session, remove
    except ImportError:
        sys.exit("Foto com fundo não liso: instale o rembg (pip install rembg onnxruntime) ou use foto em fundo branco.")
    out = remove(im, session=new_session("isnet-general-use"))
    return out.crop(out.getbbox())


# ---------------------------------------------------------------- composição
def fundo(p):
    y = np.arange(H)[:, None].astype(float)
    x = np.arange(W)[None, :].astype(float)
    t = np.clip((y - p["t0"] * H) / ((p["t1"] - p["t0"]) * H), 0, 1)
    t = t * t * (3 - 2 * t)
    wall, floor = np.array(p["wall"], float), np.array(p["floor"], float)
    img = wall * (1 - t[..., None]) + floor * t[..., None]
    vinheta = 1 - 0.06 * (((x - W / 2) / (W / 2)) ** 2) * t
    brilho = 1 + p["glow"] * np.exp(-(((x - W * 0.55) / (W * 0.45)) ** 2 + ((y - H * 0.35) / (H * 0.35)) ** 2)) * (1 - t)
    img = img * (vinheta * brilho)[..., None]
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert("RGBA")


def escurecer(canvas, mask, cor):
    camada = Image.new("RGBA", canvas.size, tuple(cor) + (255,))
    camada.putalpha(mask)
    canvas.alpha_composite(camada)


def compor(prod, preset):
    p = PRESETS[preset]
    max_w, max_h, base = 0.80 * W, 0.60 * H, int(0.875 * H)
    s = min(max_w / prod.width, max_h / prod.height)
    prod = prod.resize((round(prod.width * s), round(prod.height * s)), Image.LANCZOS)
    if s > 1.2:  # foto pequena ampliada: devolve um pouco de nitidez
        rgb = prod.convert("RGB").filter(ImageFilter.UnsharpMask(radius=2, percent=70, threshold=2))
        rgb.putalpha(prod.getchannel("A"))
        prod = rgb
    x0, y0 = (W - prod.width) // 2, base - prod.height
    canvas = fundo(p)
    alpha = np.asarray(prod.getchannel("A")) > 128

    # sombra de contato: rente à base de cada coluna do produto
    contato = np.zeros((H, W), np.uint8)
    cols = np.where(alpha.any(0))[0]
    for cx in cols:
        yb = y0 + np.where(alpha[:, cx])[0][-1]
        contato[max(yb - 4, 0): min(yb + 5, H), x0 + cx] = 255
    contato = Image.fromarray(contato).filter(ImageFilter.GaussianBlur(5))
    # sombra suave no chão, puxada para a esquerda (luz vindo de cima/direita)
    pegada = prod.getchannel("A").resize((prod.width, max(int(prod.height * 0.07), 8)))
    solo = Image.new("L", (W, H), 0)
    solo.paste(pegada, (x0 - 35, base - pegada.height // 2 + 6))
    solo = solo.filter(ImageFilter.GaussianBlur(26))
    m = np.maximum(np.asarray(solo).astype(float) * 0.55, np.asarray(contato).astype(float) * 0.7)
    escurecer(canvas, Image.fromarray(m.clip(0, 255).astype(np.uint8)), p["shadow"])

    canvas.alpha_composite(prod, (x0, y0))
    return canvas.convert("RGB")


# ---------------------------------------------------------------- catálogo
def carregar_seed(path):
    return json.loads(path.read_text("utf8")) if path.exists() else {"products": []}


def codigo_do_arquivo(f):
    m = re.match(r"^([FM]\d{2,3})\b", f.stem.upper())
    return m.group(1) if m else None


def folha_revisao(itens, destino):
    """itens: [(codigo, Image)]"""
    if not itens:
        return
    tw, th, n = 225, 300, 6
    linhas = (len(itens) + n - 1) // n
    folha = Image.new("RGB", (tw * n, (th + 28) * linhas), "white")
    from PIL import ImageDraw
    d = ImageDraw.Draw(folha)
    for i, (cod, img) in enumerate(itens):
        x, y = (i % n) * tw, (i // n) * (th + 28)
        folha.paste(img.resize((tw, th), Image.LANCZOS), (x, y))
        d.text((x + 8, y + th + 6), cod, fill="black")
    folha.save(destino, quality=88)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("entrada", nargs="+", help="fotos (CODIGO.jpg/png) ou pastas com fotos")
    ap.add_argument("--fundo", choices=["auto", *PRESETS], default="auto", help="auto = rosa p/ feminino, marinho p/ masculino")
    ap.add_argument("--saida", default=str(ROOT / "public" / "perfumes"))
    ap.add_argument("--seed", default=str(ROOT / "data" / "seed.json"))
    ap.add_argument("--forcar", action="store_true", help="refaz mesmo se a foto já existir")
    ap.add_argument("--revisao", default=str(ROOT / "tools" / "estudio" / "revisao.jpg"))
    ap.add_argument("--sem-seed", action="store_true", help="não altera data/seed.json")
    ap.add_argument("--sem-ia", action="store_true", help="só recorte por cor (sem rembg)")
    args = ap.parse_args()
    global USAR_IA
    USAR_IA = not args.sem_ia

    arquivos = []
    for e in map(Path, args.entrada):
        arquivos += sorted(x for x in e.iterdir() if x.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")) if e.is_dir() else [e]

    seed_path = Path(args.seed)
    seed = carregar_seed(seed_path)
    produtos = {p["code"]: p for p in seed["products"]}
    saida = Path(args.saida)
    saida.mkdir(parents=True, exist_ok=True)

    feitos, pulados, erros = [], [], []
    for f in arquivos:
        cod = codigo_do_arquivo(f)
        if not cod:
            erros.append(f"{f.name}: nome precisa começar com o código (ex.: F74.jpg)")
            continue
        destino = saida / f"{cod}.jpg"
        if destino.exists() and not args.forcar:
            pulados.append(cod)
            continue
        preset = args.fundo
        if preset == "auto":
            g = (produtos.get(cod) or {}).get("gender") or cod[0]
            preset = GENDER_PRESET.get(g, "rosa")
        try:
            img = compor(recortar(Image.open(f)), preset)
        except Exception as ex:  # noqa: BLE001 - segue com as outras fotos
            erros.append(f"{f.name}: {ex}")
            continue
        img.save(destino, quality=90, optimize=True, progressive=True)
        if cod in produtos:
            produtos[cod]["photo"] = f"/perfumes/{cod}.jpg"
        feitos.append((cod, img))
        print(f"ok  {cod}  ({preset})  -> {destino.relative_to(ROOT) if destino.is_relative_to(ROOT) else destino}")

    if feitos and not args.sem_seed and seed_path.exists():
        seed_path.write_text(json.dumps(seed, ensure_ascii=False, indent=2) + "\n", "utf8")
    folha_revisao(feitos, args.revisao)
    if pulados:
        print(f"já existiam (use --forcar para refazer): {', '.join(pulados)}")
    for e in erros:
        print("ERRO", e)
    print(f"\n{len(feitos)} foto(s) pronta(s). Folha de revisão: {args.revisao}")


if __name__ == "__main__":
    main()
