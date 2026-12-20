# Agente de fotos de estúdio

Transforma fotos de perfume (frasco + caixa em fundo branco) na foto padrão do site:
900×1200, parede e chão de estúdio, sombra no chão.

| Gênero | Fundo |
|---|---|
| Feminino (`F..`) | rosa claro |
| Masculino (`M..`) | azul-marinho (igual às fotos masculinas que já estavam no site) |

## Uso

```bash
pip install -r tools/estudio/requirements.txt

# 1. Fotos novas: salve como CODIGO.jpg (ex.: F90.jpg) em tools/estudio/fontes/ e rode:
python3 tools/estudio/estudio.py tools/estudio/fontes

# Refazer todas (ex.: mudou a cor do fundo):
python3 tools/estudio/estudio.py tools/estudio/fontes --forcar

# Forçar um fundo:
python3 tools/estudio/estudio.py foto.jpg --fundo rosa      # ou marinho

# 2. Tirar as fotos do PDF do catálogo (tabela de referências olfativas):
python3 tools/estudio/extrair_pdf.py Catalogo.pdf --paginas 1,2,3
```

O que acontece:

- a foto pronta vai para `public/perfumes/CODIGO.jpg`;
- o produto ganha `photo` em `data/seed.json`;
- **no servidor**, ao iniciar, produtos sem foto pegam a foto nova sozinhos (`src/db.js`).
  Foto escolhida pelo painel nunca é trocada;
- fotos que já existem são puladas (use `--forcar` para refazer);
- `tools/estudio/revisao.jpg` mostra todas as fotos feitas, para conferir de uma vez.

Depois de gerar, rode também `node scripts/build-demo.js --live` se for atualizar a cópia estática (`docs/`).

## Como o recorte funciona

1. A cor do fundo é lida nas bordas da foto. Fundo liso: tudo o que tem essa cor e encosta na borda sai.
   A tolerância se ajusta ao ruído da foto (fundo limpo = tolerância baixa, para não comer caixa branca).
2. Peças pequenas e soltas (letras do catálogo, sujeira) são descartadas; buracos dentro do produto são preenchidos.
3. Fundo que não é liso (foto em mesa, parede): usa IA (`rembg`), que precisa ser instalada à parte.

## Ajustes

Cores e posição do fundo: `PRESETS` em `estudio.py` (parede, chão, sombra e onde a parede vira chão).
Tamanho do produto na foto: `max_w`, `max_h` e `base` em `compor()`.

## Dicas para fotos novas

Fundo branco liso, frasco e caixa inteiros (sem cortar), luz uniforme, maior resolução possível.
As fotos tiradas do PDF têm cerca de 450 px; uma foto original maior fica mais nítida.
