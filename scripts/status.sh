#!/bin/sh
. "$(dirname "$0")/common.sh"
compose ps
compose exec -T db pg_isready -U adventure -d adventure
compose exec -T web wget -Y off -qO- http://127.0.0.1/health
printf '\n'
