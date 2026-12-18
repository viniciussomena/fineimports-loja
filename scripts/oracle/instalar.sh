#!/usr/bin/env bash
# Instala (ou atualiza) a loja FINE Imports num servidor Ubuntu (Oracle Cloud "Always Free").
#
# Primeira vez, no terminal do servidor:
#   curl -fsSL https://raw.githubusercontent.com/viniciussomena/fineimports-loja/main/scripts/oracle/instalar.sh | sudo bash
# Atualizar o site depois de mudanças no GitHub: rode o mesmo comando de novo.
# Quando tiver domínio próprio (DNS já apontando para o IP do servidor):
#   curl -fsSL .../instalar.sh | sudo bash -s -- --dominio googlefine.com.br
#
# O que ele faz: instala Node 22 e o Caddy (HTTPS automático e gratuito), baixa a loja do GitHub,
# cria a senha do painel, abre as portas 80/443 e deixa tudo ligando sozinho se o servidor reiniciar.
# Os dados (pedidos, clientes, produtos) ficam no banco Postgres da Supabase. O instalador pede o
# endereço do banco (DATABASE_URL) sem mostrar na tela. Fotos enviadas e cópias diárias ficam em /var/lib/fineimports.
set -euo pipefail

REPO="https://github.com/viniciussomena/fineimports-loja.git"
APP=/opt/fineimports
DATA=/var/lib/fineimports
ENVF=/etc/fineimports.env
DOMINIO=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dominio) DOMINIO="${2:-}"; shift 2 ;;
    *) echo "Opção desconhecida: $1"; exit 1 ;;
  esac
done

[ "$(id -u)" = 0 ] || { echo "Rode com sudo."; exit 1; }
. /etc/os-release
[ "${ID:-}" = ubuntu ] || { echo "Este instalador é para Ubuntu (escolha a imagem Ubuntu ao criar o servidor)."; exit 1; }
export DEBIAN_FRONTEND=noninteractive
passo() { printf '\n\033[1;33m==> %s\033[0m\n' "$1"; }

passo "Pacotes do sistema"
apt-get update -y
apt-get install -y ca-certificates curl gnupg git build-essential openssl iptables-persistent debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  passo "Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  passo "Caddy (HTTPS automático)"
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

passo "Usuário e pastas"
id fine >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin fine
install -d -o fine -g fine -m 750 "$DATA"

passo "Baixando a loja do GitHub"
if [ -d "$APP/.git" ]; then
  git -C "$APP" fetch --depth 1 origin main && git -C "$APP" reset --hard origin/main
else
  git clone --depth 1 "$REPO" "$APP"
fi
chown -R fine:fine "$APP"
sudo -u fine -H bash -c "cd '$APP' && npm ci --omit=dev --no-audit --no-fund"

# Endereço público: domínio próprio, ou um endereço grátis baseado no IP (ex.: 129-1-2-3.sslip.io).
IP=$(curl -4 -fsS https://api.ipify.org || true)
ATUAL=$(sed -n 's#^PUBLIC_URL=https://##p' "$ENVF" 2>/dev/null || true)
if [ -n "$DOMINIO" ]; then HOST="$DOMINIO"
elif [ -n "$ATUAL" ]; then HOST="$ATUAL"
elif [ -n "$IP" ]; then HOST="${IP//./-}.sslip.io"
else echo "Não consegui descobrir o IP público. Rode de novo com --dominio."; exit 1; fi

passo "Configuração e senha do painel"
SENHA_NOVA=""
if [ ! -f "$ENVF" ]; then
  SENHA_NOVA=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 20)
  umask 077
  cat > "$ENVF" <<CONF
NODE_ENV=production
PORT=3000
TRUST_PROXY=1
DATA_DIR=$DATA
PUBLIC_URL=https://$HOST
SESSION_SECRET=$(openssl rand -hex 32)
ADMIN_PASSWORD=$SENHA_NOVA
CONF
fi
sed -i "s#^PUBLIC_URL=.*#PUBLIC_URL=https://$HOST#" "$ENVF"

# Endereço do banco (Supabase > botão "Connect" > "Session pooler"), com a senha do banco no lugar de [YOUR-PASSWORD].
if ! grep -q '^DATABASE_URL=' "$ENVF"; then
  if [ -r /dev/tty ]; then
    echo
    echo "Cole o endereço do banco da Supabase (Connect > Session pooler), já com a senha do banco."
    echo "Ele não aparece na tela. Aperte Enter no final."
    read -r -s -p "DATABASE_URL: " DBURL < /dev/tty; echo
  fi
  case "${DBURL:-}" in
    *"'"*) echo "Endereço inválido (tem aspas simples). Depois rode: sudo bash $APP/scripts/oracle/segredo.sh DATABASE_URL" ;;
    postgres://*|postgresql://*) printf "DATABASE_URL='%s'\n" "$DBURL" >> "$ENVF" ;;
    *) echo "Endereço do banco não informado. Depois rode: sudo bash $APP/scripts/oracle/segredo.sh DATABASE_URL" ;;
  esac
  unset DBURL
fi
chown root:fine "$ENVF"; chmod 640 "$ENVF"

passo "Serviço da loja (liga sozinho)"
cat > /etc/systemd/system/fineimports.service <<UNIT
[Unit]
Description=FINE Imports (loja)
After=network-online.target
Wants=network-online.target

[Service]
User=fine
Group=fine
WorkingDirectory=$APP
EnvironmentFile=$ENVF
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable fineimports >/dev/null
systemctl restart fineimports

passo "HTTPS ($HOST)"
SITES="$HOST"
case "$HOST" in *.sslip.io) ;; www.*) ;; *) SITES="$HOST, www.$HOST" ;; esac
cat > /etc/caddy/Caddyfile <<CADDY
$SITES {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
CADDY
systemctl enable caddy >/dev/null
systemctl reload caddy 2>/dev/null || systemctl restart caddy

passo "Abrindo as portas 80 e 443 no firewall do servidor"
for p in 80 443; do
  iptables -C INPUT -p tcp --dport "$p" -m state --state NEW -j ACCEPT 2>/dev/null \
    || iptables -I INPUT 5 -p tcp --dport "$p" -m state --state NEW -j ACCEPT
done
netfilter-persistent save >/dev/null 2>&1 || true

sleep 3
if curl -fsS -o /dev/null http://127.0.0.1:3000/api/catalog; then OK="a loja está rodando"; else OK="ATENÇÃO: a loja não respondeu; veja: sudo journalctl -u fineimports -n 50"; fi

printf '\n\033[1;32m==== Pronto: %s ====\033[0m\n' "$OK"
echo "Loja:   https://$HOST"
echo "Painel: https://$HOST/admin"
if [ -n "$SENHA_NOVA" ]; then
  echo
  echo "SENHA DO PAINEL (aparece só agora, anote num lugar seguro e não mande para ninguém):"
  echo "    $SENHA_NOVA"
fi
echo
echo "Se o site não abrir em 2 minutos, confira no painel da Oracle se as portas 80 e 443 estão liberadas"
echo "(Rede virtual > Sub-rede > Lista de segurança > Regras de entrada)."
