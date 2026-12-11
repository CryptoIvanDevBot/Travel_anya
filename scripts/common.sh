#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
compose() { docker compose "$@"; }
project=${COMPOSE_PROJECT_NAME:-our-next-adventure}
case "$project" in ""|[-_]*|*[!a-z0-9_-]*) echo "Некорректное имя Compose-проекта." >&2; exit 1 ;; esac
lock() {
    mkdir -p backups
    exec 9>"backups/.$project.lock"
    flock -n 9 || { echo "Для $project уже выполняется операция с данными."; exit 1; }
}
running_api() { [ -n "$(compose ps --status running -q api)" ]; }
media() { compose run --rm --no-deps -T api python -m app.backup_media "$1"; }
dump() { compose exec -T db pg_dump -Fc -U adventure adventure; }
load_db() {
    compose exec -T db pg_restore -U adventure -d adventure --clean --if-exists --exit-on-error --single-transaction --no-owner --no-acl
}
