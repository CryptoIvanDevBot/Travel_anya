#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
if [ -e .env ]; then
    echo ".env уже существует"
    exit 1
fi
command -v openssl >/dev/null
db=$(openssl rand -hex 32)
secret=$(openssl rand -hex 48)
setup=$(openssl rand -hex 32)
(set -C; sed -e "s/^DB_PASSWORD=$/DB_PASSWORD=$db/" -e "s/^APP_SECRET=$/APP_SECRET=$secret/" \
    -e "s/^SETUP_TOKEN=$/SETUP_TOKEN=$setup/" .env.example > .env)
echo "Создан .env. Укажите APP_ORIGIN перед запуском. Код первого входа хранится в SETUP_TOKEN."
