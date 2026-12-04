import json
from pathlib import Path
import re

path = Path("/home/davide/fase1-ai-stack/omniroute-global-nadir/.build-global-nadir/live-retry-response.json")
data = json.loads(path.read_text(encoding="utf-8"))
error = data.get("error", data.get("detail", {})) if isinstance(data, dict) else {}
if not isinstance(error, dict):
    error = {"message": str(error)}
text = json.dumps(
    {key: error.get(key) for key in ("code", "type", "message") if error.get(key) is not None},
    ensure_ascii=False,
)
patterns = [
    (r"(?i)bearer\s+[^\s,;]+", "Bearer [REDACTED]"),
    (r"(?i)(api[_-]?key|authorization|access[_-]?token)([\\\"']?\s*[:=]\s*[\\\"']?)[^\s,;\\\"'}]+", r"\1\2[REDACTED]"),
    (r"\bsk-[A-Za-z0-9_-]{8,}\b", "[REDACTED]"),
    (r"\b[A-Fa-f0-9]{32,}\b", "[REDACTED]"),
    (r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b", "[REDACTED]"),
]
for pattern, replacement in patterns:
    text = re.sub(pattern, replacement, text)
print(text[:1200])
