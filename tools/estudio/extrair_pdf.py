#!/usr/bin/env python3
"""Tira as fotos dos produtos do PDF "Catálogo FINE Feminino e Masculino" (tabela de
referências olfativas) e salva cada uma como tools/estudio/fontes/CODIGO.jpg.

O PDF é feito de páginas-imagem: cada página tem 2 colunas e linhas separadas por filetes
cinza. A foto do produto fica à esquerda de cada quadro; o texto à direita é descartado
depois pelo estudio.py (letras são peças pequenas e soltas).

Uso: python3 tools/estudio/extrair_pdf.py CATALOGO.pdf [--paginas 1,2,3,5]
Se o catálogo mudar de ordem, ajuste CODIGOS abaixo (página -> códigos, da esquerda p/ direita).
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent / "fontes"

# página (começando em 1) -> códigos na ordem de leitura (linha a linha, esquerda e direita)
CODIGOS = {
    1: "F21 F22 F29 F34 F35 F36 F39 F42 F44 F49 F50 F53",
    2: "F54 F56 F57 F60 F61 F62 F63 F64 F66 F69 F72 F73",
    3: "F74 F75 F78 F79 F81 F82 F83 F85 F87",
    4: "M01 M02 M03 M05 M06 M08 M09 M13 M17 M19 M43 M48",
    5: "M51 M52 M55 M58 M59 M65 M67 M68 M70 M71 M76 M77",
    6: "M80 M84 M86 M88",
}


def filetes(g, x0, x1):
    """Linhas horizontais cinza (separadores dos quadros) dentro da faixa x0..x1."""
    seg = g[:, x0:x1]
    ys = np.where(((seg > 120) & (seg < 238)).mean(1) > 0.9)[0]
    grupos = []
    for y in ys:
        if grupos and y - grupos[-1][-1] <= 3:
            grupos[-1].append(y)
        else:
            grupos.append([y])
    return [int(np.mean(gr)) for gr in grupos]


def corta_texto(tem, ini, fim):
    """Acha onde começa o bloco de texto: vindo da direita, a primeira faixa vazia de 10+ colunas.
    Se a foto encosta no texto (laço, fita), não há faixa: devolve o quadro inteiro e o
    estudio.py descarta as letras soltas."""
    vazio, x = 0, fim
    while x > ini:
        vazio = vazio + 1 if not tem[x] else 0
        if vazio >= 10:
            while x > ini and not tem[x]:
                x -= 1
            return x + 1 if x - ini > 0.3 * (fim - ini) else fim + 1
        x -= 1
    return fim + 1


def main():
    import pymupdf  # pip install pymupdf

    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("--paginas", default="", help="ex.: 1,2,3 (padrão: todas do mapa)")
    args = ap.parse_args()
    paginas = [int(p) for p in args.paginas.split(",") if p] or list(CODIGOS)
    OUT.mkdir(exist_ok=True)
    doc = pymupdf.open(args.pdf)
    for pg in paginas:
        pix = doc[pg - 1].get_pixmap(matrix=pymupdf.Matrix(1, 1))
        im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        a = np.asarray(im)
        g = a.min(2)
        w = a.shape[1]
        colunas = [(int(w * 0.072), int(w * 0.466)), (int(w * 0.540), int(w * 0.935))]
        linhas = {lado: filetes(g, x0 + 15, x1 - 15) for lado, (x0, x1) in enumerate(colunas)}
        for i, cod in enumerate(CODIGOS[pg].split()):
            lado, r = i % 2, i // 2
            ys = linhas[lado]
            if r + 1 >= len(ys):
                print(f"aviso: quadro de {cod} não encontrado na página {pg}")
                continue
            x0, x1 = colunas[lado]
            y0, y1 = ys[r] + 8, ys[r + 1] - 8
            quadro = g[y0:y1, x0:x1] < 235
            tem = quadro.sum(0) > 2
            xs = np.where(tem)[0]
            fim = corta_texto(tem, xs[0], xs[-1])
            yy = np.where(quadro[:, xs[0]:fim].sum(1) > 1)[0]
            pad = 30
            corte = im.crop((x0 + xs[0] - pad, y0 + yy[0] - pad, x0 + fim + pad, y0 + yy[-1] + pad))
            corte.save(OUT / f"{cod}.jpg", quality=95)
            print(cod, corte.size)


if __name__ == "__main__":
    main()
