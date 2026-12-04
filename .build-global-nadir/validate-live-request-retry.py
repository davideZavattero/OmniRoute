from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import urllib.error
import urllib.request

work = Path("/home/davide/fase1-ai-stack/omniroute-global-nadir/.build-global-nadir")
marker = work / "live-request-retry-attempted"
response_path = work / "live-retry-response.json"
if marker.exists():
    raise SystemExit("The authorized retry was already attempted; refusing another request")

api_key = subprocess.check_output(
    ["docker", "exec", "open-webui", "printenv", "OMNIROUTE_API_KEY"],
    text=True,
).strip()
if not api_key:
    raise SystemExit("OMNIROUTE_API_KEY is missing")

payload = {
    "model": "auto-intelligente",
    "messages": [{"role": "user", "content": "Rispondi soltanto: OK"}],
    "max_tokens": 8,
    "stream": False,
}
request = urllib.request.Request(
    "http://127.0.0.1:20128/v1/chat/completions",
    data=json.dumps(payload).encode("utf-8"),
    headers={
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    },
    method="POST",
)
marker.write_text(datetime.now(timezone.utc).isoformat() + "\n", encoding="utf-8")
os.chmod(marker, 0o600)

metadata_headers = {
    "HEADER_MODEL": "x-omniroute-model",
    "HEADER_PROVIDER": "x-omniroute-provider",
    "HEADER_TOKENS_IN": "x-omniroute-tokens-in",
    "HEADER_TOKENS_OUT": "x-omniroute-tokens-out",
    "HEADER_COST_USD": "x-omniroute-response-cost",
}

def save_response(body: bytes) -> None:
    response_path.write_bytes(body)
    os.chmod(response_path, 0o600)

try:
    with urllib.request.urlopen(request, timeout=180) as response:
        status = response.status
        headers = response.headers
        body = response.read()
except urllib.error.HTTPError as error:
    print(f"HTTP_STATUS={error.code}")
    for label, header in metadata_headers.items():
        if error.headers.get(header) is not None:
            print(f"{label}={error.headers.get(header)}")
    save_response(error.read())
    raise SystemExit(1)

save_response(body)
print(f"HTTP_STATUS={status}")
for label, header in metadata_headers.items():
    if headers.get(header) is not None:
        print(f"{label}={headers.get(header)}")

data = json.loads(body)
usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
input_tokens = usage.get("input_tokens", usage.get("prompt_tokens"))
output_tokens = usage.get("output_tokens", usage.get("completion_tokens"))
print(f"RESPONSE_MODEL={data.get('model') or 'unavailable'}")
print(f"USAGE_INPUT_TOKENS={input_tokens if input_tokens is not None else 'unavailable'}")
print(f"USAGE_OUTPUT_TOKENS={output_tokens if output_tokens is not None else 'unavailable'}")
print(f"USAGE_TOTAL_TOKENS={usage.get('total_tokens', 'unavailable')}")
print(f"USAGE_COST_USD={usage.get('cost', 'unavailable')}")
choices = data.get("choices") if isinstance(data.get("choices"), list) else []
finish_reason = choices[0].get("finish_reason") if choices and isinstance(choices[0], dict) else None
content = choices[0].get("message", {}).get("content") if choices and isinstance(choices[0], dict) else None
print(f"FINISH_REASON={finish_reason or 'unavailable'}")
print(f"CONTENT_PRESENT={bool(content)}")
