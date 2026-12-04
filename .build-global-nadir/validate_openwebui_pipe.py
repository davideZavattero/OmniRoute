import asyncio
import runpy

namespace = runpy.run_path("/tmp/omniroute_control_plane_provenance.py")
pipe_class = namespace["Pipe"]


async def main():
    pipe = pipe_class()
    footers = []
    async for chunk in pipe.pipe({
        "messages": [{"role": "user", "content": "Rispondi soltanto: OK"}],
        "max_tokens": 8,
    }):
        for choice in chunk.get("choices", []):
            content = str(choice.get("delta", {}).get("content") or "")
            if "Modello:" in content:
                footers.append(content)
    if len(footers) != 1:
        raise AssertionError(f"Footer non univoco: {len(footers)}")
    footer = footers[0]
    for label in ("Modello:", "Provider:", "Token:", "Costo:"):
        if label not in footer:
            raise AssertionError(f"Campo mancante: {label}; footer={footer}")
    model_line = next(line for line in footer.splitlines() if "Modello:" in line)
    normalized = model_line.lower()
    for invalid in ("modello: auto", "openrouter/auto", "non disponibile"):
        if invalid in normalized:
            raise AssertionError(f"Modello non risolto: {model_line}")
    print(footer)
    print("OPENWEBUI_PIPE_VALIDATION_OK")


asyncio.run(main())
