#!/bin/sh
set -eu
cd /home/davide/fase1-ai-stack
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
backup_dir="/home/davide/fase1-ai-stack/openwebui-backups/$timestamp"
temporary_db="/app/backend/data/openwebui-pre-global.sqlite"
install -d -m 700 "$backup_dir"
cp -a docker-compose.yml .env "$backup_dir/"
chmod 600 "$backup_dir/.env"
trap 'docker exec open-webui rm -f /app/backend/data/openwebui-pre-global.sqlite >/dev/null 2>&1 || true' EXIT
docker exec open-webui python -c '
import sqlite3
source = sqlite3.connect("/app/backend/data/webui.db")
target = sqlite3.connect("/app/backend/data/openwebui-pre-global.sqlite")
source.backup(target)
target.close()
source.close()
'
docker cp "open-webui:$temporary_db" "$backup_dir/webui.db" >/dev/null
BACKUP_DB="$backup_dir/webui.db" python3 -c '
import os
import sqlite3
path = os.environ["BACKUP_DB"]
connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
result = connection.execute("PRAGMA integrity_check").fetchall()
connection.close()
assert result == [("ok",)], result
print("OPENWEBUI_SQLITE_INTEGRITY_OK")
'
printf 'OPENWEBUI_BACKUP_DIR=%s\n' "$backup_dir"
