#!/usr/bin/env python3
"""Miniaturas das fotos dos perfumes para o catálogo (grade de 2 colunas no celular).

A foto original (900x1200) continua na página do perfume; a grade usa public/perfumes/sm/CODIGO.webp
(600x800, ~1/3 do peso). Rode depois de trocar ou adicionar fotos em public/perfumes:

    python3 scripts/thumbs.py

O manifest.json guarda o resumo (sha1) de cada original: o teste avisa se uma foto mudou sem miniatura nova.
"""
import hashlib, json, pathlib
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent / "public" / "perfumes"
OUT = ROOT / "sm"
OUT.mkdir(exist_ok=True)
manifest = {}
for src in sorted(ROOT.glob("*.jpg")):
    data = src.read_bytes()
    manifest[src.stem] = hashlib.sha1(data).hexdigest()
    with Image.open(src) as im:
        im = im.convert("RGB")
        im.thumbnail((600, 800), Image.LANCZOS)
        im.save(OUT / (src.stem + ".webp"), "WEBP", quality=78, method=6)
for old in OUT.glob("*.webp"):
    if old.stem not in manifest:
        old.unlink()
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
print(f"{len(manifest)} miniaturas em {OUT}")
