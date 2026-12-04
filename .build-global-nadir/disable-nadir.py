import os
from pathlib import Path

path = Path("/home/davide/fase1-ai-stack/omniroute-control-plane/.env")
lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
output = []
seen = False
for line in lines:
    if line.startswith("NADIR_ENABLED=") and not line.startswith("#"):
        if not seen:
            output.append("NADIR_ENABLED=false\n")
            seen = True
        continue
    output.append(line)
if not seen:
    if output and not output[-1].endswith("\n"):
        output[-1] += "\n"
    output.append("NADIR_ENABLED=false\n")
temporary = path.with_name(".env.global-nadir.tmp")
fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as handle:
    handle.writelines(output)
os.replace(temporary, path)
os.chmod(path, 0o600)
print("NADIR_ENABLED=false")
