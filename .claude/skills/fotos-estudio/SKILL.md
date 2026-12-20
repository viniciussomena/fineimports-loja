---
name: fotos-estudio
description: Gera as fotos de produto da FINE Imports no padrão de estúdio (frasco + caixa recortados em fundo rosa claro para femininos e azul-marinho para masculinos, 900x1200). Use quando o usuário mandar fotos de perfumes para "recortar", "botar no fundo de estúdio", "fazer a foto do site/catálogo", ou mandar um PDF de catálogo com fotos.
---

# Fotos de estúdio (FINE Imports)

O agente fica em `tools/estudio/` (leia `tools/estudio/LEIAME.md`).

1. Descubra o código de cada perfume (`F..`/`M..`) em `data/seed.json` pelo nome. Nomes repetidos
   (Ferrari Black M01/M19, Burberry London F60/M70, Dolce & Gabbana F21/M02): confirme com o usuário.
2. Salve cada foto recebida como `tools/estudio/fontes/CODIGO.jpg`. PDF do catálogo:
   `python3 tools/estudio/extrair_pdf.py ARQUIVO.pdf --paginas ...` (ajuste `CODIGOS` se a ordem mudou).
   Para foto em alta: `python3 tools/estudio/buscar_fotos.py candidatas CODIGOS`, olhe as folhas em
   `tools/estudio/candidatas/`, anote em `escolhas.json` só fotos do MESMO produto com frasco + caixa em
   fundo branco, e rode `buscar_fotos.py baixar`.
3. Rode `python3 tools/estudio/estudio.py tools/estudio/fontes` (`--forcar` para refazer as que já existem;
   `--fundo rosa|marinho` para forçar a cor).
4. Abra `tools/estudio/revisao.jpg` e confira cada foto: bordas comidas em caixa branca, texto do catálogo
   sobrando, produto cortado na foto de origem. Mostre a folha ao usuário antes de salvar no repositório.
5. Copie as fotos novas para `docs/perfumes/` e preencha `photo` em `docs/catalog.json` (cópia estática).
   No servidor elas entram sozinhas nos produtos sem foto (`src/db.js`, `linkStudioPhotos`).
6. Depois de trocar ou adicionar fotos em `public/perfumes/`, rode `python3 scripts/thumbs.py` para gerar as
   miniaturas do catálogo (`public/perfumes/sm/`). O `npm test` avisa se alguma ficou desatualizada.
