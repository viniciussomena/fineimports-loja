#!/usr/bin/env python3
"""Recorte de produtos do agente de fotos da FINE Imports (versão 2, 21/12/2026).

O que mudou em relação ao recorte antigo (máscara dura + erosão):
  * borda suave de verdade: a transparência da borda vem da distância de cor ao fundo e da máscara
    da IA, em vez de encolher a máscara (que comia tampas finas, filetes dourados e cantos de caixa);
  * limpeza de halo: os pixels da borda têm a cor do fundo descontada (sem contorno branco/claro
    quando o produto vai para um fundo escuro);
  * peças soltas: textos e sujeiras são descartados por tamanho E distância do produto principal;
  * vários produtos numa foto (kit): `separar()` devolve cada peça com sua própria máscara, sem
    "fantasma" da peça vizinha (o problema dos glosses tirados da foto do kit);
  * conferência automática: cada recorte volta com uma lista de avisos (produto cortado na foto,
    corte reto de retângulo, borda transparente demais, foto pequena, sobra de fundo).

Uso na linha de comando (gera o recorte em originais/ e uma folha de conferência):
  python3 tools/estudio/recorte.py foto.jpg --codigo F90          # -> originais/F90.webp
  python3 tools/estudio/recorte.py kit.jpg --separar --prefixo L   # -> um PNG por peça (L01, L02...)
  python3 tools/estudio/recorte.py originais/ --conferir           # só confere recortes prontos
"""
import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
from scipy import ndimage

AQUI = Path(__file__).resolve().parent
USAR_IA = True
_SESSAO_IA = None
LADO_MIN = 600  # abaixo disso (maior lado do produto) a foto fica mole quando ampliada


# ---------------------------------------------------------------- IA
def mascara_ia(im):
    """Máscara suave (0..1) da IA de remoção de fundo (rembg/ISNet), ou None se não estiver instalada."""
    global _SESSAO_IA
    if not USAR_IA:
        return None
    try:
        from rembg import new_session, remove
    except ImportError:
        return None
    if _SESSAO_IA is None:
        _SESSAO_IA = new_session("isnet-general-use")
    m = remove(im, session=_SESSAO_IA, only_mask=True, post_process_mask=False)
    return np.asarray(m.convert("L"), dtype=np.float32) / 255.0


# ---------------------------------------------------------------- fundo
def ler_fundo(a):
    """Cor do fundo (mediana da borda), ruído da borda e fração da borda que é 'lisa'."""
    borda = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]]).astype(np.int16)
    cor = np.median(borda, axis=0)
    ruido = np.abs(borda - cor).max(1)
    return cor, ruido


def _pecas_validas(fg, min_parte=0.04, distancia=0.12):
    """Mantém a peça maior e as que são grandes o bastante e próximas dela.
    Letras do catálogo e sujeira ficam de fora mesmo quando são 'grandes' mas estão longe."""
    lab, n = ndimage.label(fg)
    if n == 0:
        return fg
    tam = ndimage.sum(fg, lab, range(1, n + 1))
    principal = int(np.argmax(tam)) + 1
    h, w = fg.shape
    raio = int(distancia * max(h, w))
    perto = ndimage.binary_dilation(lab == principal, iterations=max(raio, 1)) if raio else lab == principal
    manter = [principal]
    for i, t in enumerate(tam, start=1):
        if i == principal:
            continue
        if t >= min_parte * tam.max() and perto[lab == i].any():
            manter.append(i)
    return np.isin(lab, manter)


def _descontaminar(rgb, alpha, fundo):
    """Tira a cor do fundo que 'vazou' na borda: I = a*C + (1-a)*B  =>  C = (I - (1-a)*B) / a."""
    a = alpha[..., None]
    borda = (alpha > 0.02) & (alpha < 0.98)
    c = rgb.astype(np.float32)
    limpo = (c - (1 - a) * fundo[None, None, :]) / np.maximum(a, 0.02)
    c[borda] = np.clip(limpo[borda], 0, 255)
    return c.astype(np.uint8)


# ---------------------------------------------------------------- recorte
def recortar(im, tol=None, relatorio=None, margem=2):
    """Devolve RGBA só com o(s) produto(s), borda suave e sem halo.

    relatorio: lista opcional; recebe os avisos de conferência deste recorte.
    """
    im = ImageOps.exif_transpose(im).convert("RGB")
    a = np.asarray(im)
    h, w, _ = a.shape
    fundo, ruido = ler_fundo(a)
    if tol is None:  # fundo limpo -> tolerância baixa, para não comer caixa/tampa branca
        tol = int(np.clip(2 * np.percentile(ruido, 95) + 5, 5, 18))
    liso = (ruido < max(tol, 14)).mean() >= 0.6
    ia = mascara_ia(im)

    if liso:
        dist = np.abs(a.astype(np.int16) - fundo).max(2)
        cand = dist < tol
        lab, _ = ndimage.label(cand)
        toca = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
        fg = ~np.isin(lab, toca[toca > 0])
        if ia is not None:
            fg |= ia > 0.5
        # alfa pela cor: 0 no fundo, 1 a partir de ~3x a tolerância (borda antisserrilhada da foto)
        alfa_cor = np.clip((dist - tol * 0.5) / (tol * 2.5), 0, 1).astype(np.float32)
    else:
        if ia is None:
            sys.exit("Foto com fundo não liso: instale o rembg (pip install 'rembg[cpu]') ou use foto em fundo branco.")
        fg = ia > 0.5
        alfa_cor = None

    # filetes de 1-2 px (reflexo entre caixa e frasco) e letras soltas
    fg = ndimage.binary_opening(fg, iterations=1)
    fg = _pecas_validas(fg)
    fg = ndimage.binary_fill_holes(fg)
    if not fg.any():
        raise ValueError("nenhum produto encontrado na foto")

    # trimap: miolo certo = 1, longe = 0, faixa da borda = suave
    r = max(2, round(max(w, h) / 500))
    miolo = ndimage.binary_erosion(fg, iterations=r)
    faixa = ndimage.binary_dilation(fg, iterations=r) & ~miolo
    alpha = miolo.astype(np.float32)
    if alfa_cor is not None and ia is not None:
        suave = np.maximum(alfa_cor, ia)
    elif alfa_cor is not None:
        suave = alfa_cor
    else:
        suave = ia
    alpha[faixa] = suave[faixa]
    # a faixa só pode suavizar perto da máscara: tira o que a IA acha fora das peças válidas
    alpha *= ndimage.binary_dilation(fg, iterations=r)

    rgb = _descontaminar(a, alpha, fundo.astype(np.float32)) if liso else a
    out = Image.fromarray(np.dstack([rgb, (alpha * 255).round().astype(np.uint8)]), "RGBA")
    caixa = out.getbbox()
    if relatorio is not None:
        relatorio.extend(conferir(out, toca_borda=_toca_borda(fg), origem=(w, h)))
    if caixa is None:
        raise ValueError("nenhum produto encontrado na foto")
    x0, y0, x1, y1 = caixa
    return out.crop((max(x0 - margem, 0), max(y0 - margem, 0), min(x1 + margem, w), min(y1 + margem, h)))


def recortar_ia(im, relatorio=None):
    """Fundo não liso (mesa, parede): só a IA. Mantido por compatibilidade; recortar() já decide sozinho."""
    return recortar(im, tol=0, relatorio=relatorio)


def separar(im, relatorio=None, min_parte=0.15):
    """Foto com vários produtos lado a lado (ex.: kit de glosses). Devolve [RGBA, ...] da esquerda
    para a direita. Cada peça leva só a própria máscara: o pedaço da vizinha que aparece no retângulo
    fica transparente (no recorte por retângulo ele virava 'fantasma' na foto)."""
    im = ImageOps.exif_transpose(im).convert("RGB")
    a = np.asarray(im)
    fundo, _ = ler_fundo(a)
    ia = mascara_ia(im)
    dist = np.abs(a.astype(np.int16) - fundo).max(2)
    fg = (ia > 0.5) if ia is not None else dist > 14
    fg = ndimage.binary_fill_holes(ndimage.binary_opening(fg, iterations=2))
    lab, n = ndimage.label(fg)
    tam = ndimage.sum(fg, lab, range(1, n + 1)) if n else []
    pecas = [i + 1 for i, t in enumerate(tam) if t >= min_parte * max(tam)]
    if len(pecas) <= 1:
        if relatorio is not None:
            relatorio.append("só uma peça encontrada (produtos encostados?): recorte inteiro devolvido")
        return [recortar(im, margem=0)]
    larguras = []
    saida = []
    objs = ndimage.find_objects(lab)
    for i in sorted(pecas, key=lambda i: objs[i - 1][1].start):
        m = lab == i
        sl = objs[i - 1]
        larguras.append(sl[1].stop - sl[1].start)
        r = max(2, round(max(a.shape) / 500))
        miolo = ndimage.binary_erosion(m, iterations=r)
        faixa = ndimage.binary_dilation(m, iterations=r) & ~miolo
        alpha = miolo.astype(np.float32)
        suave = ia if ia is not None else np.clip((dist - 7) / 35, 0, 1).astype(np.float32)
        alpha[faixa] = suave[faixa]
        rgb = _descontaminar(a, alpha, fundo.astype(np.float32))
        peca = Image.fromarray(np.dstack([rgb, (alpha * 255).round().astype(np.uint8)]), "RGBA")
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        peca = peca.crop((max(x0 - 2, 0), max(y0 - 2, 0), x1 + 2, y1 + 2))
        aviso = conferir(peca, toca_borda=_toca_borda(m), origem=im.size)
        if relatorio is not None:
            relatorio.extend(f"peça {len(saida) + 1}: {x}" for x in aviso)
        saida.append(peca)
    med = float(np.median(larguras))
    for k, lg in enumerate(larguras):
        if lg > 1.6 * med and relatorio is not None:
            relatorio.append(f"peça {k + 1} é bem mais larga que as outras: podem ser 2 produtos encostados")
    return saida


# ---------------------------------------------------------------- conferência
def _toca_borda(fg):
    lados = {"topo": fg[0].mean(), "base": fg[-1].mean(), "esquerda": fg[:, 0].mean(), "direita": fg[:, -1].mean()}
    return [k for k, v in lados.items() if v > 0.02]


def conferir(rgba, toca_borda=(), origem=None):
    """Avisos sobre um recorte (lista vazia = tudo certo)."""
    avisos = []
    al = np.asarray(rgba.getchannel("A")).astype(np.float32) / 255
    h, w = al.shape
    cheio = al > 0.5
    if not cheio.any():
        return ["recorte vazio"]
    for lado in toca_borda:
        avisos.append(f"produto encostado na borda ({lado}) da foto de origem: pode estar cortado")
    # corte reto: coluna/linha da borda do recorte com muito pixel opaco em sequência = cortado por retângulo
    for nome, linha in (("esquerda", cheio[:, 0]), ("direita", cheio[:, -1]), ("topo", cheio[0]), ("base", cheio[-1])):
        seq = _maior_sequencia(linha)
        if nome != "base" and seq > 0.35 * len(linha):  # base reta é normal (caixa apoiada)
            avisos.append(f"corte reto na {nome} ({seq}px): recorte por retângulo ou produto cortado")
    # borda 'fantasma': muita área semitransparente em relação ao contorno
    semi = ((al > 0.08) & (al < 0.85)).sum()
    contorno = cheio.sum() - ndimage.binary_erosion(cheio).sum()
    if contorno and semi > 6 * contorno:
        avisos.append("muita área semitransparente: sobra de fundo ou peça vizinha (fantasma)")
    if max(w, h) < LADO_MIN:
        avisos.append(f"recorte pequeno ({w}x{h}): procure foto maior para não ficar mole")
    # fundo claro que sobrou dentro do recorte (cantos internos)
    rgb = np.asarray(rgba.convert("RGB")).astype(np.int16)
    claro = (rgb.min(2) > 245) & cheio
    borda_int = cheio & ~ndimage.binary_erosion(cheio, iterations=3)
    if borda_int.any() and claro[borda_int].mean() > 0.5:
        avisos.append("contorno quase todo branco: confira se sobrou fundo (ou é caixa branca)")
    return avisos


def _maior_sequencia(v):
    melhor = atual = 0
    for x in v:
        atual = atual + 1 if x else 0
        melhor = max(melhor, atual)
    return melhor


def xadrez(size, q=12):
    """Fundo xadrez (padrão de transparência) para enxergar sobras e halos."""
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w]
    v = np.where(((xx // q) + (yy // q)) % 2, 200, 235).astype(np.uint8)
    return Image.fromarray(np.dstack([v, v, v, np.full_like(v, 255)]), "RGBA")


def folha_conferencia(itens, destino, tw=260, th=300):
    """itens: [(nome, RGBA, avisos)]. Cada recorte aparece sobre xadrez, preto e branco
    (halo claro aparece no preto, halo escuro no branco), com os avisos embaixo."""
    if not itens:
        return
    cols = 3
    cel_w, cel_h = tw * 3, th + 64
    linhas = (len(itens) + cols - 1) // cols
    folha = Image.new("RGB", (cel_w * cols, cel_h * linhas), "white")
    d = ImageDraw.Draw(folha)
    try:
        fonte = ImageFont.load_default(size=13)  # com acentos (ç, ã)
    except TypeError:
        fonte = ImageFont.load_default()
    for i, (nome, rgba, avisos) in enumerate(itens):
        x, y = (i % cols) * cel_w, (i // cols) * cel_h
        p = rgba.copy()
        p.thumbnail((tw - 16, th - 16), Image.LANCZOS)
        for j, bg in enumerate((xadrez((tw, th)), Image.new("RGBA", (tw, th), (0, 0, 0, 255)),
                                Image.new("RGBA", (tw, th), (255, 255, 255, 255)))):
            bg.alpha_composite(p, ((tw - p.width) // 2, (th - p.height) // 2))
            folha.paste(bg.convert("RGB"), (x + j * tw, y))
        cor = "black" if not avisos else (190, 0, 0)
        d.text((x + 6, y + th + 4), f"{nome}  {'OK' if not avisos else ''}", fill=cor, font=fonte)
        for k, av in enumerate(avisos[:4]):
            d.text((x + 6, y + th + 18 + k * 11), "- " + av[:110], fill=(190, 0, 0), font=fonte)
    folha.save(destino, quality=88)


# ---------------------------------------------------------------- linha de comando
def main():
    global USAR_IA
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("entrada", nargs="+", help="fotos ou pastas")
    ap.add_argument("--codigo", help="código do produto (uma foto só): grava originais/CODIGO.webp")
    ap.add_argument("--separar", action="store_true", help="foto com vários produtos: um recorte por peça")
    ap.add_argument("--prefixo", default="P", help="com --separar: nome das peças (P01, P02...)")
    ap.add_argument("--saida", default=str(AQUI / "originais"))
    ap.add_argument("--conferir", action="store_true", help="só confere recortes prontos (PNG/WEBP com transparência)")
    ap.add_argument("--sem-ia", action="store_true")
    ap.add_argument("--folha", default=str(AQUI / "conferencia-recortes.jpg"))
    args = ap.parse_args()
    USAR_IA = not args.sem_ia

    arquivos = []
    for e in map(Path, args.entrada):
        arquivos += sorted(x for x in e.iterdir() if x.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")) if e.is_dir() else [e]
    saida = Path(args.saida)
    saida.mkdir(parents=True, exist_ok=True)
    itens = []
    for f in arquivos:
        im = Image.open(f)
        n_antes = len(itens)
        if args.conferir:
            avisos = conferir(im.convert("RGBA"))
            itens.append((f.stem, im.convert("RGBA"), avisos))
        elif args.separar:
            avisos = []
            for k, peca in enumerate(separar(im, avisos), start=1):
                nome = f"{args.prefixo}{k:02d}"
                peca.save(saida / f"{nome}.png")
                itens.append((nome, peca, [a for a in avisos if a.startswith(f"peça {k}:")]))
            for a in avisos:
                if not a.startswith("peça "):
                    print("AVISO", f.name, a)
        else:
            avisos = []
            rec = recortar(im, relatorio=avisos)
            nome = (args.codigo or f.stem).upper() if len(arquivos) == 1 else f.stem.upper()
            rec.save(saida / f"{nome}.webp", quality=95)
            itens.append((nome, rec, avisos))
        for nome, _, avisos in itens[n_antes:]:
            print(("ok   " if not avisos else "VER  ") + nome + ("" if not avisos else ": " + "; ".join(avisos)))
    folha_conferencia(itens, args.folha)
    print(f"Folha de conferência: {args.folha}")


if __name__ == "__main__":
    main()
