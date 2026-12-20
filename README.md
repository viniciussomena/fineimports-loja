# FINE Imports — loja própria

Loja de perfumes, hidratantes, kits e gloss, migrada do Lovable para um sistema próprio:

- **Loja** (`/`): o mesmo visual do site antigo, com catálogo, busca, filtros, sacola e brinde.
  O cliente escolhe entre **pagar pelo site** (Pix, cartão ou boleto via Mercado Pago) ou **finalizar pelo WhatsApp**.
- **Painel** (`/admin`): pedidos (status, anotações, rastreio, link para o WhatsApp do cliente),
  produtos (preço, foto, descrição, esgotado/à venda, novos produtos) e configurações
  (tabela de preços, valor do brinde, WhatsApp, retirada, filtros do catálogo).
- **Banco de dados** Postgres na **Supabase** (projeto `fineimports`, São Paulo). As tabelas são criadas sozinhas na primeira execução (`db/schema.sql`), com os 78 produtos do site antigo. RLS ligado e chaves públicas sem acesso: só o servidor lê e grava.

## Rodar no computador

```bash
npm install
cp .env.example .env    # preencha ADMIN_PASSWORD, SESSION_SECRET e DATABASE_URL
npm start               # http://localhost:3000  ·  painel: http://localhost:3000/admin
npm test                # testes automáticos da API (usam um Postgres local: TEST_DATABASE_URL, padrão porta 5433)
```

## Controle de vendas (aba "Vendas" do painel)

A planilha "Controle de Vendas" dentro do painel: **Painel** (faturamento, custo, lucro, margem, ticket médio,
meta do mês, valores a receber, desempenho por produto e top 3), **Vendas** (registro), **Mais vendidos** e **Parâmetros**
(preço, custo de compra e de entrega por produto). As contas são as mesmas da planilha (`admin/sales-calc.js`).

- **Vendas do site** entram sozinhas quando o pedido é pago (e saem se for cancelado ou reembolsado).
- **Vendas do WhatsApp / em mãos**: botão "+ Nova venda". Pagamento parcial: preencha "Já recebido" e "Receber até".
- **Importar planilha**: traz as abas Vendas e Parâmetros do .xlsx; reimportar substitui só as vendas da importação anterior.
- **Baixar planilha**: gera um .xlsx com Painel, Vendas, Mais vendidos e Parâmetros.
- Os dados ficam só no banco (tabela `sales`), nunca no código: o repositório é público.

## Pix na tela da loja

O cliente escolhe **Pix** e vê o **código copia e cola** e o **QR Code** na própria loja, com o valor exato do
pedido (calculado no servidor). A tela fica em "Aguardando pagamento" e muda sozinha para
**"Pagamento confirmado"** quando o pagamento é confirmado; aí o cliente recebe o e-mail de confirmação.
O código Pix nunca vai por e-mail.

- **Com o Mercado Pago ligado (`MERCADO_PAGO_ACCESS_TOKEN`): Pix automático.** O Mercado Pago gera o Pix e
  avisa o site (webhook) quando o cliente paga; enquanto a tela está aberta, o site também confere a cada 15 s.
  Ninguém precisa confirmar nada. A conta Mercado Pago precisa ter uma **chave Pix cadastrada**.
  O Pix vale 24 horas; se expirar sem pagamento, o pedido é cancelado.
- **Sem o Mercado Pago: Pix na chave da loja (ex.: Nubank PJ), sem taxa.** Cadastre a chave em
  **Configurações → Pix direto na conta da loja**. O banco não avisa o site: confira no app e toque em
  **Confirmar Pix recebido** no pedido. Com o Mercado Pago ligado, essa chave não é usada.

Com Pix no site, a página do Mercado Pago fica **só com cartão**. O código manual segue o padrão BR Code do
Banco Central (`src/pix.js`).

## Como o pagamento com cartão chega na sua conta bancária

1. Crie (ou use) uma conta **Mercado Pago** no CPF ou CNPJ da loja e cadastre sua **conta bancária** lá
   (Seu perfil → Transferências / Contas bancárias).
2. Em <https://www.mercadopago.com.br/developers/panel/app> crie uma aplicação ("Checkout Pro").
3. Copie o **Access Token de produção** (começa com `APP_USR-`) para a variável `MERCADO_PAGO_ACCESS_TOKEN`
   da hospedagem. **Nunca** coloque essa chave no código nem envie por chat.
4. (Recomendado) Em *Webhooks*, cadastre `https://SEU-DOMINIO/api/webhooks/mercadopago` com o evento
   **Pagamentos** e copie a *assinatura secreta* para `MERCADO_PAGO_WEBHOOK_SECRET`.
5. Cada venda aprovada cai no saldo do Mercado Pago. Pix e débito ficam disponíveis na hora;
   cartão de crédito segue o prazo escolhido na sua conta. Você transfere para o banco quando quiser
   (ou ativa a transferência automática).

Para testar sem dinheiro real, use primeiro o Access Token **de teste** (`TEST-...`) e os cartões de teste do Mercado Pago.

**Segurança:** o navegador só envia códigos e quantidades. Preço, brinde e frete são recalculados no servidor.
Um pedido só vira "pago" depois que o servidor consulta o pagamento diretamente no Mercado Pago e confere o valor.

## Segurança e operação

- **Produção (`NODE_ENV=production`)**: o servidor não sobe se `ADMIN_PASSWORD` tiver menos de 12 caracteres,
  `SESSION_SECRET` menos de 32 ou `PUBLIC_URL` não for `https://`.
- **Webhook assinado**: em produção, avisos do Mercado Pago só são aceitos com assinatura válida
  (`MERCADO_PAGO_WEBHOOK_SECRET`). Além disso, todo pagamento é reconsultado na API do Mercado Pago e o valor é conferido.
- **Conciliação automática**: a cada 10 minutos o servidor reconsulta pedidos aguardando pagamento (últimos 3 dias).
  Se um aviso se perder, o pedido mesmo assim vira "pago".
- **Cabeçalhos de segurança**: HSTS (força HTTPS), proteção contra embutir o site em outra página, entre outros.
  O painel não é indexado por buscadores nem guardado em cache.
- **Backup diário** automático (todas as tabelas, `.json.gz`) em `DATA_DIR/backups` (14 dias), além dos backups da Supabase, e botão "Baixar cópia dos dados" em Configurações.
- **Aviso por e-mail** para a loja e para o cliente quando um pedido é pago (opcional, via Resend).

## Páginas legais

`/privacidade` (LGPD) e `/trocas` (CDC: arrependimento de 7 dias e defeitos) usam os dados da loja preenchidos em
**Painel → Configurações → Dados da loja** (nome/razão social, CPF/CNPJ, endereço e e-mail). Esses dados também aparecem
no rodapé, como exige o Decreto 7.962/2013. Os textos são um modelo: vale uma revisão por advogado.

## Cadastro de clientes (Clube FINE)

A página inicial tem o formulário **Clube FINE** (nome, WhatsApp, e-mail, preferência e mês do aniversário). No checkout do site, o cliente também pode marcar que aceita receber ofertas. A caixa vem **desmarcada**, como pede a LGPD.

- **Com o servidor no ar:** os cadastros ficam no banco (tabela `customers`). O painel ganhou a aba **Clientes**, com busca, filtro por preferência, total de aniversariantes do mês, **Exportar planilha** (só quem aceitou), cadastro manual, **Cancelar ofertas** e **Apagar cadastro** (direito de exclusão da LGPD). Um mesmo WhatsApp ou e-mail atualiza o cadastro que já existe, sem duplicar.
- **Na loja estática (GitHub Pages):** os cadastros vão para uma planilha do Google sua. Instale uma vez seguindo `scripts/google-sheets/cadastro.gs` e coloque o link `/exec` em `data/seed.json` → `"leads_endpoint"`. Depois rode `node scripts/build-demo.js --live` e copie `site-build/` para `docs/`. Enquanto o link não estiver configurado, o cadastro chega como mensagem no WhatsApp da loja.
- Cada cadastro guarda a data e a versão do texto do aceite (`src/consent.js`). Quem pedir para sair (por exemplo, respondendo SAIR) deve ser marcado em **Cancelar ofertas**. O link `/descadastrar?t=…` faz o mesmo e pode ir no rodapé dos e-mails.

## Frete (opcional)

Com `MELHOR_ENVIO_TOKEN` (conta em melhorenvio.com.br), o site cota PAC e SEDEX pelo CEP.
Sem ele, aparece só a opção de retirada/entrega local, e o resto se combina pelo WhatsApp.

## Publicar com domínio próprio

O sistema precisa de um servidor Node.js com **disco persistente** (para o banco e as fotos enviadas).
Opções simples:

| Opção | Custo aproximado | Observação |
|---|---|---|
| Railway (railway.app) | a partir de US$ 5/mês | conecta no GitHub e publica sozinho; crie um *Volume* montado em `/data` |
| Render (render.com) | a partir de US$ 7/mês | "Web Service" + "Disk" montado em `/data` |
| VPS (Hostinger, Contabo etc.) | R$ 25–50/mês | mais controle; rode com Docker (`Dockerfile` incluso) |

Em qualquer uma: defina as variáveis do `.env.example` (com `DATABASE_URL`, `DATA_DIR=/data` e `PUBLIC_URL=https://seu-dominio`). Como os dados ficam na Supabase, o disco da hospedagem só guarda fotos enviadas e cópias de segurança.

### Domínio `.com.br`

1. Registre o domínio em <https://registro.br>.
2. Na hospedagem, adicione o domínio personalizado. Ela mostra o registro DNS a criar.
3. No registro.br, em *DNS*, crie o registro indicado (para `www`, normalmente um **CNAME**).
   Para o domínio sem `www`, o registro.br aceita só registro **A** (IP). Se a hospedagem só fornecer CNAME,
   use o DNS gratuito da **Cloudflare** (troque os servidores DNS no registro.br para os da Cloudflare).
4. O HTTPS (cadeado) é emitido automaticamente pela hospedagem em alguns minutos.

## Estrutura

```
server.js            rotas da loja, checkout, webhook e painel
src/db.js            conexão com o Postgres/Supabase e carga inicial (data/seed.json)
db/schema.sql        tabelas do banco (rodam sozinhas ao ligar o servidor)
src/shop.js          regras de preço, brinde e frete
src/mercadopago.js   integração Mercado Pago
src/auth.js          login do painel
src/legal.js         páginas de privacidade e trocas
src/backup.js        backup diário do banco
src/notify.js        avisos por e-mail (Resend)
public/              loja (index.html, imagens, regras e notas olfativas)
admin/               painel administrativo
scripts/             script usado para migrar o site do Lovable
original/            cópia do HTML exportado do Lovable (backup)
```

## Backup

Pedidos, clientes, produtos e configurações ficam na Supabase (com backup da própria Supabase).
O servidor guarda ainda uma cópia diária em `DATA_DIR/backups` e as fotos enviadas pelo painel em `DATA_DIR/uploads`.

## Pagamento pelo site (Mercado Pago)

Três modos, escolhidos sozinhos pelas variáveis de ambiente:

| Modo | Quando | O que acontece |
|---|---|---|
| **Teste** | sem `MERCADO_PAGO_ACCESS_TOKEN` | Clientes finalizam pelo WhatsApp. Quem está logado no painel vê "Pagar pelo site" na loja (mesmo navegador) e paga numa página de teste (aprovar, pendente ou recusar). O pedido fica como **Teste**: não conta como venda, não gasta voucher e pode ser apagado em Configurações. |
| **Sandbox** | token começando com `TEST-` | Página real do Mercado Pago com cartões de teste. Nada é cobrado. |
| **Produção** | token de produção | Clientes pagam com Pix, cartão ou boleto. O dinheiro cai na conta Mercado Pago e vai para o banco cadastrado lá. |

Para ligar: no Mercado Pago, **Suas integrações > Criar aplicação > Credenciais de produção**, copie o *Access Token* e coloque em `MERCADO_PAGO_ACCESS_TOKEN` (no Render: Environment). Depois, em **Webhooks**, cadastre `https://SEU-ENDERECO/api/webhooks/mercadopago` (evento *Pagamentos*) e coloque a *assinatura secreta* em `MERCADO_PAGO_WEBHOOK_SECRET`. Mesmo sem o webhook, a loja reconsulta pagamentos pendentes a cada 10 minutos.

Entrega: retirada, entrega em Maceió (R$ 7 por padrão) (CEPs 57000-000 a 57099-999, preço no painel) e, com `MELHOR_ENVIO_TOKEN`, Correios/transportadoras para o Brasil.

## Hospedar no Render (grátis, sem cartão)

1. Crie a conta em render.com usando **Sign in with GitHub**.
2. **New > Blueprint**, escolha o repositório `fineimports-loja` (ele lê o `render.yaml`).
3. O Render pede dois valores, digitados só na tela dele:
   - `DATABASE_URL`: o endereço do **Session pooler** da Supabase, com a senha do banco.
   - `ADMIN_PASSWORD`: a senha do painel (12 caracteres ou mais).
   A `SESSION_SECRET` é gerada sozinha, e o endereço `https://...onrender.com` vira o `PUBLIC_URL` automaticamente.
4. **Apply**. Em 2 a 4 minutos a loja abre em `https://fineimports.onrender.com` (ou parecido); painel em `/admin`.
5. Chaves do Mercado Pago, e-mail e frete: no Render, **Environment > Add Environment Variable**.

No plano grátis o servidor "dorme" após 15 minutos sem visitas, e a primeira visita depois disso demora uns 50 segundos. O plano Starter (US$ 7/mês) fica sempre ligado. Pedidos, clientes, produtos e fotos enviadas ficam na Supabase, então nada se perde quando ele reinicia. Domínio próprio: **Settings > Custom Domains**.

## Hospedar na Oracle Cloud (grátis)

1. Crie a conta em oracle.com/cloud/free (região **Brazil East – São Paulo**).
2. Crie uma instância **Ubuntu 24.04**, formato *Always Free* (Ampere A1 ou VM.Standard.E2.1.Micro), com IP público. Na lista de segurança da sub-rede, libere entrada TCP **80** e **443**.
3. No terminal do servidor (SSH ou Cloud Shell):
   `curl -fsSL https://raw.githubusercontent.com/viniciussomena/fineimports-loja/main/scripts/oracle/instalar.sh | sudo bash`
   O fim da instalação mostra o endereço da loja, o do painel e a senha do painel (só uma vez).
4. Chaves secretas (Mercado Pago, e-mail, frete) entram pelo terminal, sem aparecer na tela:
   `sudo bash /opt/fineimports/scripts/oracle/segredo.sh MERCADO_PAGO_ACCESS_TOKEN`
5. Atualizar o site: rode o comando do passo 3 de novo. Domínio próprio: aponte o DNS (registro A) para o IP e rode com `-s -- --dominio googlefine.com.br`.

Banco de dados: o instalador pede o `DATABASE_URL` sem mostrar na tela. Pegue em Supabase > projeto **fineimports** > botão **Connect** > **Session pooler** e troque `[YOUR-PASSWORD]` pela senha do banco (Project Settings > Database > *Reset database password*, se você não tiver a senha). Para trocar depois: `sudo bash /opt/fineimports/scripts/oracle/segredo.sh DATABASE_URL`.

Trocar de hospedagem depois: os dados já estão na Supabase. Leve só `/etc/fineimports.env` e a pasta `/var/lib/fineimports/uploads` (fotos enviadas) para o novo servidor.

## Conta do cliente (cadastro com senha)

- O convite para criar conta (nome, WhatsApp, e-mail, senha) aparece depois de uns 20 segundos na loja, nunca por cima de um produto aberto. Quem tenta pôr na sacola ou favoritar vê o cadastro na hora.
- Com "Exigir cadastro para comprar" ligado (Configurações → Cadastro na loja), favoritar, pôr na sacola e finalizar só funcionam com a conta. O catálogo continua aberto para todos.
- Receber ofertas é opcional e separado (LGPD). Só quem aceita ganha o voucher de boas-vindas.
- A senha fica guardada como hash scrypt. O painel nunca mostra a senha.
- Esqueceu a senha: o cliente chama no WhatsApp, e a loja abre Clientes → cliente → "Gerar senha provisória". O cliente troca depois em "Minha conta".

## Cupons de desconto (aba "Cupons" do painel)

- Crie códigos como NATAL30 ou VIP50: desconto em % (até 90%) ou em R$, compra mínima, validade (último dia), limite total de usos e "1 por cliente".
- O cliente digita o código na sacola ("Tenho um cupom de desconto") ou abre o link `/?cupom=CODIGO`, que já aplica o desconto. O painel tem os botões "Copiar link" e "Mandar no WhatsApp".
- O servidor recalcula o desconto em toda compra. Um uso conta quando o pedido é pago. Se dois pedidos pagos passarem do limite ao mesmo tempo, o segundo fica em "verificar valor".
- Vale um cupom por pedido. O voucher de boas-vindas (FINE-XXXXXX) continua em Configurações.

## Quiz, sacolas esquecidas e prévia do link

- **Descubra seu perfume:** um quiz de 5 passos (para quem/presente, até 2 estilos, intensidade, ocasião e, opcional, um perfume que a pessoa já ama) indica as 3 referências que mais combinam, com % de combinação, os motivos, foto e botões de tamanho que já colocam na sacola. Mostra mais 4 "também pode gostar", guarda o último resultado no aparelho e tem botão de WhatsApp e de compartilhar o link `/quiz`. Regras em `public/quiz-engine.js` (testes em `test/quiz.test.js`), notas em `public/perfume-notes.js`. Fica no topo da loja e no menu.
- **Sacolas esquecidas:** a sacola de quem está logado fica guardada na conta. Em Pedidos aparece um aviso com quem deixou produtos há mais de 1 hora sem fazer pedido, com o botão "Chamar no WhatsApp" (mensagem pronta e cupom opcional) e o botão "Dispensar".
- **Prévia do link:** título, descrição, imagem `public/og.jpg` e dados da loja (schema.org) para o link ficar bonito no WhatsApp, Instagram e Google.

## Experiência do cliente (`public/experience.js`)

- **Link de um perfume:** `/?p=CODIGO` (ex.: `/?p=M01`) abre a loja direto na página do perfume. Bom para stories, bio e WhatsApp. Na página do perfume, o botão "Compartilhar" manda esse link (no celular abre o menu de compartilhar).
- **Parecidos com este:** a página do perfume mostra até 4 referências do mesmo público com família e notas parecidas (de `public/perfume-notes.js`).
- **Brinde e entrega à vista:** abaixo dos tamanhos aparece o valor que dá direito ao brinde e as formas de entrega ligadas em Configurações.
- **Sacola:** cada item mostra a foto. Quando falta pouco para o brinde, a sacola mostra o caminho mais barato (mais um 15 ml, ou trocar um 15 ml por 50 ml com um toque).
