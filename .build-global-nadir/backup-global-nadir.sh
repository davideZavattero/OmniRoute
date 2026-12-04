#!/bin/sh
set -eu
cd /home/davide/fase1-ai-stack
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
backup_dir="/home/davide/fase1-ai-stack/omniroute-backups/$timestamp"
rollback_tag="omniroute:rollback-global-nadir-$timestamp"
temporary_db="/app/data/global-nadir-predeploy.sqlite"
install -d -m 700 "$backup_dir"
cp -a docker-compose.yml .env "$backup_dir/"
chmod 600 "$backup_dir/.env"
image_id=$(docker inspect omniroute --format '{{.Image}}')
docker tag "$image_id" "$rollback_tag"
trap 'docker exec omniroute rm -f /app/data/global-nadir-predeploy.sqlite >/dev/null 2>&1 || true' EXIT
docker exec omniroute node -e '
const db = require("better-sqlite3")("/app/data/storage.sqlite", { readonly: true });
db.backup("/app/data/global-nadir-predeploy.sqlite")
  .then(() => db.close())
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "SQLite backup failed");
    process.exit(1);
  });
'
docker cp "omniroute:$temporary_db" "$backup_dir/storage.sqlite" >/dev/null
docker run --rm --network none --entrypoint node \
  -v "$backup_dir:/backup:ro" "$rollback_tag" -e '
const db = require("better-sqlite3")("/backup/storage.sqlite", { readonly: true });
const result = db.pragma("integrity_check");
db.close();
if (result.length !== 1 || result[0].integrity_check !== "ok") process.exit(1);
console.log("SQLITE_INTEGRITY_OK");
'
printf 'BACKUP_DIR=%s\nROLLBACK_TAG=%s\n' "$backup_dir" "$rollback_tag"
