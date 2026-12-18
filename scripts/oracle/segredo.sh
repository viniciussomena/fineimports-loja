#!/usr/bin/env bash
# Guarda uma chave secreta no servidor sem mostrar na tela e reinicia a loja.
# Uso: sudo bash /opt/fineimports/scripts/oracle/segredo.sh MERCADO_PAGO_ACCESS_TOKEN
# Nomes aceitos: DATABASE_URL, MERCADO_PAGO_ACCESS_TOKEN, MERCADO_PAGO_WEBHOOK_SECRET, RESEND_API_KEY, EMAIL_FROM,
#                NOTIFY_EMAIL, MELHOR_ENVIO_TOKEN, ADMIN_PASSWORD
set -euo pipefail
ENVF=/etc/fineimports.env
[ "$(id -u)" = 0 ] || { echo "Rode com sudo."; exit 1; }
NOME="${1:-}"
case "$NOME" in
  DATABASE_URL|MERCADO_PAGO_ACCESS_TOKEN|MERCADO_PAGO_WEBHOOK_SECRET|RESEND_API_KEY|EMAIL_FROM|NOTIFY_EMAIL|MELHOR_ENVIO_TOKEN|ADMIN_PASSWORD) ;;
  *) echo "Informe o nome, ex.: sudo bash $0 MERCADO_PAGO_ACCESS_TOKEN"; exit 1 ;;
esac
read -r -s -p "Cole o valor de $NOME e aperte Enter (não aparece na tela): " VALOR; echo
[ -n "$VALOR" ] || { echo "Nada foi alterado."; exit 1; }
# Gravado entre aspas simples (o systemd lê literalmente), então só não pode ter aspas simples nem quebra de linha.
case "$VALOR" in *$'\n'*|*"'"*) echo "Valor inválido (não pode ter aspas simples)."; exit 1 ;; esac
if [ "$NOME" = DATABASE_URL ]; then case "$VALOR" in postgres://*|postgresql://*) ;; *) echo "O endereço precisa começar com postgresql://"; exit 1 ;; esac; fi
if [ "$NOME" = ADMIN_PASSWORD ] && [ ${#VALOR} -lt 12 ]; then echo "A senha precisa de pelo menos 12 caracteres."; exit 1; fi
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT
grep -v "^$NOME=" "$ENVF" > "$TMP" || true
printf "%s='%s'\n" "$NOME" "$VALOR" >> "$TMP"
install -o root -g fine -m 640 "$TMP" "$ENVF"
systemctl restart fineimports
echo "$NOME salvo. Loja reiniciada."
