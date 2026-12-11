#!/bin/sh
. "$(dirname "$0")/common.sh"
lock
archive=${1:-}
[ -f "$archive" ] || { echo "Использование: scripts/restore.sh /путь/к/backup.tar.gz"; exit 1; }
printf 'Восстановление заменит базу и фотографии проекта %s. Введите его имя для подтверждения: ' "$project"
read -r confirmation
[ "$confirmation" = "$project" ] || { echo "Восстановление отменено."; exit 1; }
stage=$(mktemp -d "backups/.restore-$project.XXXXXX")
restart=no
keep=no
cleanup() {
    if [ "$keep" = yes ]; then
        printf 'Текущая резервная копия оставлена в %s. API остановлен.\n' "$stage" >&2
    else
        rm -rf -- "$stage"
        if [ "$restart" = yes ]; then compose start api >&2; fi
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Extract only the fixed regular files and verify their manifest.
docker compose run --rm --no-deps -T api python -c '
import sys, tarfile
required = {"database.dump", "photos.tar", "env.example", "compose.yml", "metadata.txt", "SHA256SUMS"}
seen = set()
with tarfile.open(fileobj=sys.stdin.buffer, mode="r|gz") as archive:
    for entry in archive:
        if entry.name not in required or entry.name in seen or not entry.isfile():
            raise SystemExit("Некорректный формат резервной копии")
        seen.add(entry.name)
    if seen != required:
        raise SystemExit("Неполная резервная копия")
' < "$archive"
for name in database.dump photos.tar env.example compose.yml metadata.txt SHA256SUMS; do
    tar -xOzf "$archive" -- "$name" > "$stage/$name"
done
(
    cd "$stage"
    for name in database.dump photos.tar env.example compose.yml metadata.txt; do
        checksum=$(sha256sum "$name")
        test "$(awk -v name="$name" '$2 == name {print $1 "  " $2}' SHA256SUMS)" = "$checksum"
    done
)
compose up -d --wait db >&2
compose exec -T db pg_restore --list < "$stage/database.dump" >/dev/null
media check < "$stage/photos.tar"
if running_api; then
    compose stop api >&2
    restart=yes
fi
dump > "$stage/previous.dump"
media export > "$stage/previous-photos.tar"
keep=yes
if load_db < "$stage/database.dump" && media restore < "$stage/photos.tar"; then
    keep=no
    echo "База данных и фотографии восстановлены."
elif load_db < "$stage/previous.dump" && media restore < "$stage/previous-photos.tar"; then
    keep=no
    echo "Восстановление не удалось. Возвращены исходные данные." >&2
    exit 1
else
    echo "Автоматический возврат исходных данных не удался." >&2
    exit 1
fi
