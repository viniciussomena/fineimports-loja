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

# 3. Trocar por fotos em alta (1000 px) da Época Cosméticos:
python3 tools/estudio/buscar_fotos.py candidatas F44 F54   # folhas em tools/estudio/candidatas/
#    anote em escolhas.json o número da foto com frasco + caixa em fundo branco
python3 tools/estudio/buscar_fotos.py baixar               # grava em fontes/CODIGO.jpg
```

Fonte de cada foto hoje: os códigos em `escolhas.json` vieram da Época (800 a 1500 px);
os demais vieram do PDF do catálogo (cerca de 450 px), porque a Época não vende o produto
(Chanel, Parfums de Marly...) ou só tem foto do frasco sem caixa.

O que acontece:

- a foto pronta vai para `public/perfumes/CODIGO.jpg`;
- o produto ganha `photo` em `data/seed.json`;
- **no servidor**, ao iniciar, produtos sem foto pegam a foto nova sozinhos (`src/db.js`).
  Foto escolhida pelo painel nunca é trocada;
- fotos que já existem são puladas (use `--forcar` para refazer);
- `tools/estudio/revisao.jpg` mostra todas as fotos feitas, para conferir de uma vez.

Depois de gerar, rode também `node scripts/build-demo.js --live` se for atualizar a cópia estática (`docs/`).

## Como o recorte funciona (recorte.py, versão 2 de 21/12/2026)

1. A cor do fundo é lida nas bordas da foto. Fundo liso: tudo o que tem essa cor e encosta na borda sai.
   A tolerância se ajusta ao ruído da foto (fundo limpo = tolerância baixa, para não comer caixa branca).
   Com a IA instalada (`rembg`), a máscara dela é somada (salva tampas e caixas brancas). Fundo que não é
   liso (mesa, parede): só a IA. `--sem-ia` desliga.
2. Peças soltas (letras do catálogo, sujeira) saem por tamanho **e** por distância do produto principal.
3. A borda é suave de verdade (antes era máscara dura encolhida, que comia tampas finas e cantos):
   a transparência da borda vem da cor e da IA, e a cor do fundo é descontada dos pixels da borda,
   então não fica contorno claro quando o produto vai para fundo escuro.
4. **Conferência automática**: cada recorte volta com avisos (produto encostado na borda da foto,
   corte reto de retângulo, área semitransparente demais/"fantasma", recorte pequeno, contorno branco).
   `estudio.py` imprime `VER` nesses e gera `conferencia-recortes.jpg` (cada recorte sobre xadrez, preto e branco).

```bash
python3 tools/estudio/recorte.py foto.jpg --codigo F90           # -> originais/F90.webp + folha
python3 tools/estudio/recorte.py kit.jpg --separar --prefixo L    # kit: um PNG por peça, sem pedaço da vizinha
python3 tools/estudio/recorte.py tools/estudio/gloss --conferir   # só confere recortes prontos
```

Foto com vários produtos (kit): use `--separar`, nunca recorte por retângulo. Cada peça leva só a própria
máscara; se duas peças estiverem encostadas, o aviso diz que uma ficou bem mais larga que as outras.

## Ajustes

Cores e posição do fundo: `PRESETS` em `estudio.py` (parede, chão, sombra e onde a parede vira chão).
Tamanho do produto na foto: `max_w`, `max_h` e `base` em `compor()`.

## Dicas para fotos novas

Fundo branco liso, frasco e caixa inteiros (sem cortar), luz uniforme, maior resolução possível.
As fotos tiradas do PDF têm cerca de 450 px; uma foto original maior fica mais nítida.

## Modelo "frasco FINE na frente" (desde 20/12/2026)

As fotos do site mostram o frasco FINE de 100 ml na frente e o perfume original atrás, escurecido e
desfocado. `frasco_fine.py` monta tudo a partir de:

- `originais/CODIGO.webp`: recorte do original (fundo transparente). Para um perfume novo, recorte com
  `estudio.recortar()` (ou `recortar_ia()` se a foto não tiver fundo liso) e salve aqui;
- `frasco-fine-100ml.png`: o frasco FINE de 100 ml, remontado a partir da foto real (vidro e líquido redesenhados, tampa e rótulo da foto);
  para trocar, salve outro PNG com fundo transparente no lugar e rode de novo.

```bash
python3 tools/estudio/frasco_fine.py            # todas
python3 tools/estudio/frasco_fine.py F49 M01    # só algumas
```

Depois de refazer fotos que já existiam, aumente `STUDIO_PHOTOS_VERSION` em `src/db.js`: no próximo
deploy o servidor troca a foto no banco (com `?v=` novo, para o navegador não mostrar a antiga do cache).
Na primeira inicialização de cada versão a foto nova substitui também a enviada pelo painel; depois disso, a do painel é respeitada.

## Stories do catálogo (catalogo_story.py)

Troca as miniaturas dos stories do catálogo (1080x1920, cards dourados) pelos recortes em alta de
`originais/`, sem mexer no resto da arte. Os cards são achados pela moldura dourada; a posição da foto é
medida nos cards com foto clara e aplicada a todos.

```bash
python3 tools/estudio/catalogo_story.py Story.png --codigos "M01 M02 M03 ..." --saida Story-alta.png
```

Códigos na ordem de leitura (linha a linha, esquerda para a direita). Código sem recorte em `originais/`
mantém a foto antiga e aparece no aviso.
