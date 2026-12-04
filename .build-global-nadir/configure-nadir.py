from datetime import datetime, timezone
import os
from pathlib import Path
import shutil

root = Path("/home/davide/fase1-ai-stack/omniroute-control-plane")
env_path = root / ".env"
compose_path = root / "compose.yaml"
lines = env_path.read_text(encoding="utf-8").splitlines(keepends=True)

key_values = [
    line.partition("=")[2].strip().strip("\"'")
    for line in lines
    if line.startswith("NADIR_API_KEY=") and not line.startswith("#")
]
if len(key_values) != 1 or not key_values[0] or key_values[0] == "la_tua_chiave":
    raise SystemExit("NADIR_API_KEY must be configured exactly once with a non-placeholder value")

stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
backup = root.parent / "control-plane-backups" / f"pre-nadir-{stamp}"
backup.mkdir(parents=True, mode=0o700, exist_ok=False)
shutil.copy2(env_path, backup / ".env")
shutil.copy2(compose_path, backup / "compose.yaml")
os.chmod(backup / ".env", 0o600)
os.chmod(backup / "compose.yaml", 0o600)

output = []
enabled_seen = False
for line in lines:
    if line.startswith("NADIR_ENABLED=") and not line.startswith("#"):
        if not enabled_seen:
            output.append("NADIR_ENABLED=true\n")
            enabled_seen = True
        continue
    output.append(line)
if not enabled_seen:
    if output and not output[-1].endswith("\n"):
        output[-1] += "\n"
    output.append("NADIR_ENABLED=true\n")

fd = os.open(root / ".env.global-nadir.tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.writelines(output)
        handle.flush()
        os.fsync(handle.fileno())
finally:
    os.chmod(root / ".env.global-nadir.tmp", 0o600)
os.replace(root / ".env.global-nadir.tmp", env_path)
os.chmod(env_path, 0o600)

print("NADIR_API_KEY_PRESENT=True")
print("NADIR_ENABLED=true")
print(f"BACKUP={backup}")
