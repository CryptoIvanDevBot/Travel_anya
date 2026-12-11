#!/bin/sh
. "$(dirname "$0")/common.sh"
./scripts/backup.sh
compose up -d --build --wait
./scripts/status.sh
