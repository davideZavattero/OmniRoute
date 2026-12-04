import datetime
import json
import pathlib
import sqlite3

pipe_path = pathlib.Path("/tmp/omniroute_control_plane_provenance.py")
content = pipe_path.read_text(encoding="utf-8")
if "version: 0.3.2" not in content or 'chunk.get("provider")' not in content:
    raise RuntimeError("Contenuto Pipe 0.3.2 non valido")

connection = sqlite3.connect("/app/backend/data/webui.db", timeout=30)
try:
    connection.execute("BEGIN IMMEDIATE")
    row = connection.execute(
        "SELECT content, name, updated_at FROM function WHERE id = ?",
        ("omniroute_control_plane_provenance",),
    ).fetchone()
    if row is None:
        raise RuntimeError("Funzione OpenWebUI non trovata")
    old_content, old_name, old_updated_at = row
    if old_content == content:
        print("PIPE_ALREADY_CURRENT")
        connection.rollback()
    else:
        backup_dir = pathlib.Path("/app/backend/data/function-backups")
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        backup = {
            "id": "omniroute_control_plane_provenance",
            "name": old_name,
            "content": old_content,
            "updated_at": old_updated_at,
        }
        backup_path = backup_dir / f"omniroute_control_plane_provenance.pre-0.3.2.{stamp}.json"
        backup_path.write_text(json.dumps(backup, ensure_ascii=False, indent=2), encoding="utf-8")
        new_updated_at = int(datetime.datetime.now(datetime.timezone.utc).timestamp() * 1000)
        cursor = connection.execute(
            "UPDATE function SET content = ?, name = ?, updated_at = ? WHERE id = ? AND updated_at = ?",
            (
                content,
                "OmniRoute Auto + telemetria",
                new_updated_at,
                "omniroute_control_plane_provenance",
                old_updated_at,
            ),
        )
        if cursor.rowcount != 1:
            raise RuntimeError("Aggiornamento concorrente rilevato: nessuna modifica applicata")
        connection.commit()
        print(f"PIPE_UPDATED backup={backup_path.name}")
finally:
    connection.close()
