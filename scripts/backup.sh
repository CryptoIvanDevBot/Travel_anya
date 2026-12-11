#!/bin/sh
. "$(dirname "$0")/common.sh"
lock
stage=$(mktemp -d "backups/.stage-$project.XXXXXX")
restart=no
cleanup() {
    rm -rf -- "$stage"
    if [ "$restart" = yes ]; then compose start api >&2; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if running_api; then
    compose stop api >&2
    restart=yes
fi
dump > "$stage/database.dump"
compose exec -T db pg_restore --list < "$stage/database.dump" >/dev/null
media export > "$stage/photos.tar"
media check < "$stage/photos.tar"
cp .env.example "$stage/env.example"
cp docker-compose.yml "$stage/compose.yml"
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
printf 'version=%s\nproject=%s\ncreated=%s\n' "$(cat VERSION)" "$project" "$timestamp" > "$stage/metadata.txt"
(cd "$stage" && sha256sum database.dump photos.tar env.example compose.yml metadata.txt > SHA256SUMS)
archive="backups/$project-$timestamp.tar.gz"
tar -C "$stage" -czf "$stage/backup.tar.gz" database.dump photos.tar env.example compose.yml metadata.txt SHA256SUMS
mv "$stage/backup.tar.gz" "$archive"
sha256sum "$archive" > "$archive.sha256"
find backups -maxdepth 1 -type f \( -name "$project-20??????T??????Z.tar.gz" -o -name "$project-20??????T??????Z.tar.gz.sha256" \) -mtime +13 -delete
printf '%s\n' "$archive"
