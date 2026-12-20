#!/usr/bin/env python3
"""Busca fotos em alta resolução (1000 px) na Época Cosméticos para o agente de estúdio.

Passo 1 - candidatas: baixa as fotos dos produtos encontrados e monta uma folha por código,
          com o número de cada foto:
    python3 tools/estudio/buscar_fotos.py candidatas F44 F54 ...   (sem códigos = todos de TERMOS)
Passo 2 - escolha: anote em escolhas.json o número da foto que mostra frasco + caixa em fundo
          branco, ex.: {"F54": 2}. Código sem foto boa: deixe fora (fica a foto do PDF).
Passo 3 - baixar: copia as escolhidas para fontes/CODIGO.jpg (substitui a do PDF):
    python3 tools/estudio/buscar_fotos.py baixar
Depois rode estudio.py com --forcar nos códigos trocados.

Precisa dos domínios www.epocacosmeticos.com.br e epocacosmeticos.vteximg.com.br liberados.
"""
import gzip
import io
import json
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw

AQUI = Path(__file__).resolve().parent
CAND = AQUI / "candidatas"
ESCOLHAS = AQUI / "escolhas.json"
API = "https://www.epocacosmeticos.com.br/api/catalog_system/pub/products/search?ft={}&_from=0&_to=11"

# código -> (busca, palavras que precisam estar no nome do produto)
TERMOS = {
    "F21": ("dolce gabbana feminino eau de toilette", ["dolce"]),
    "F22": ("angel mugler eau de parfum", ["angel"]),
    "F29": ("212 sexy carolina herrera", ["212 sexy"]),
    "F34": ("gabriela sabatini eau de toilette", ["sabatini"]),
    "F35": ("jadore dior eau de parfum", ["adore"]),
    "F36": ("fantasy britney spears", ["fantasy"]),
    "F39": ("marina de bourbon rouge royal", ["rouge royal"]),
    "F42": ("coco mademoiselle chanel", ["mademoiselle"]),
    "F44": ("la vie est belle lancome eau de parfum", ["vie est belle"]),
    "F49": ("good girl carolina herrera eau de parfum", ["good girl"]),
    "F50": ("si giorgio armani eau de parfum", ["armani"]),
    "F53": ("scandal jean paul gaultier eau de parfum", ["scandal"]),
    "F54": ("chloe eau de parfum feminino", ["chlo"]),
    "F56": ("idole lancome eau de parfum", ["idole", "idôle"]),
    "F57": ("good girl velvet fatale", ["velvet"]),
    "F60": ("burberry london feminino", ["london"]),
    "F61": ("jo malone english pear freesia", ["pear"]),
    "F62": ("acqua di gioia armani", ["gioia"]),
    "F63": ("la nuit tresor lancome", ["tresor", "trésor"]),
    "F64": ("212 vip rose carolina herrera", ["vip ros"]),
    "F66": ("light blue dolce gabbana feminino", ["light blue"]),
    "F69": ("libre yves saint laurent eau de parfum", ["libre"]),
    "F72": ("fame paco rabanne", ["fame"]),
    "F73": ("angel nova mugler", ["nova"]),
    "F74": ("baccarat rouge 540", ["baccarat"]),
    "F75": ("rose prick tom ford", ["rose prick"]),
    "F78": ("paradoxe prada", ["paradoxe"]),
    "F79": ("la bomba carolina herrera", ["bomba"]),
    "F81": ("delina parfums de marly", ["delina"]),
    "F82": ("eclaire lattafa", ["eclaire"]),
    "F83": ("royal amber orientica", ["royal amber"]),
    "F85": ("chance chanel", ["chance"]),
    "F87": ("athenais parfums de marly", ["athena", "athéna"]),
    "M55": ("invictus aqua paco rabanne", ["aqua"]),
}


def sem_acento(s):
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()


def baixar(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept-Encoding": "identity"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    return gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data


def candidatas(codigos):
    CAND.mkdir(exist_ok=True)
    indice = json.loads((CAND / "indice.json").read_text()) if (CAND / "indice.json").exists() else {}
    for cod in codigos:
        busca, chaves = TERMOS[cod]
        try:
            prods = json.loads(baixar(API.format(urllib.parse.quote(busca))))
        except Exception as ex:  # noqa: BLE001
            print(f"{cod}: erro na busca ({ex})")
            continue
        urls = []
        for p in prods:
            nome = sem_acento(p["productName"])
            if not any(sem_acento(k) in nome for k in chaves):
                continue
            for it in p["items"][:1]:
                for img in it["images"]:
                    u = img["imageUrl"].split("?")[0]
                    if u not in urls:
                        urls.append(u)
        urls = urls[:18]
        indice[cod] = urls
        fotos = []
        for i, u in enumerate(urls):
            try:
                fotos.append((i, Image.open(io.BytesIO(baixar(u))).convert("RGB")))
            except Exception:  # noqa: BLE001
                pass
        folha(cod, fotos)
        print(f"{cod}: {len(urls)} foto(s)")
        time.sleep(0.5)
    (CAND / "indice.json").write_text(json.dumps(indice, indent=1))


def folha(cod, fotos, t=220, n=6):
    linhas = max(1, (len(fotos) + n - 1) // n)
    f = Image.new("RGB", (t * n, (t + 22) * linhas + 30), "white")
    d = ImageDraw.Draw(f)
    d.text((6, 6), cod, fill="black")
    for k, (i, im) in enumerate(fotos):
        im.thumbnail((t - 6, t - 6))
        x, y = (k % n) * t, 30 + (k // n) * (t + 22)
        f.paste(im, (x + 3, y))
        d.text((x + 6, y + t - 2), str(i), fill="red")
    f.save(CAND / f"{cod}.jpg", quality=85)


def baixar_escolhidas():
    indice = json.loads((CAND / "indice.json").read_text())
    escolhas = json.loads(ESCOLHAS.read_text())
    for cod, i in escolhas.items():
        u = indice[cod][i]
        im = Image.open(io.BytesIO(baixar(u))).convert("RGB")
        im.save(AQUI / "fontes" / f"{cod}.jpg", quality=95)
        print(f"{cod}: {im.size[0]}x{im.size[1]}  {u}")


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in ("candidatas", "baixar"):
        sys.exit(__doc__)
    if sys.argv[1] == "candidatas":
        candidatas(sys.argv[2:] or list(TERMOS))
    else:
        baixar_escolhidas()
