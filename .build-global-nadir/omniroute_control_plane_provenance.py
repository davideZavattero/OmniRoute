"""
title: OmniRoute Auto + Telemetria
author: OpenWebUI local integration
version: 0.3.2
"""

import json
import math
import os
from typing import AsyncGenerator

import aiohttp
from pydantic import BaseModel, Field


def _number(value):
    try:
        result = float(value)
        return result if math.isfinite(result) and result >= 0 else None
    except (TypeError, ValueError):
        return None


def _usage_tokens(usage: dict) -> tuple[int | None, int | None, int | None]:
    input_tokens = _number(usage.get("input_tokens", usage.get("prompt_tokens")))
    output_tokens = _number(usage.get("output_tokens", usage.get("completion_tokens")))
    total_tokens = _number(usage.get("total_tokens"))
    if total_tokens is None and input_tokens is not None and output_tokens is not None:
        total_tokens = input_tokens + output_tokens
    normalize = lambda value: int(value) if value is not None else None
    return normalize(input_tokens), normalize(output_tokens), normalize(total_tokens)


def _format_cost(value) -> str | None:
    number = _number(value)
    if number is None:
        return None
    return f"{number:.10f}".rstrip("0").rstrip(".")


def _footer(metadata: dict, usage: dict) -> str:
    model = metadata.get("model") or "non disponibile"
    parts = [f"Modello: {model}"]
    if metadata.get("provider"):
        parts.append(f"Provider: {metadata['provider']}")
    header_usage = {
        "input_tokens": metadata.get("tokens_in"),
        "output_tokens": metadata.get("tokens_out"),
    }
    merged_usage = dict(usage)
    aliases = {"input_tokens": "prompt_tokens", "output_tokens": "completion_tokens"}
    for key, value in header_usage.items():
        has_usage_value = _number(merged_usage.get(key)) is not None or _number(
            merged_usage.get(aliases[key])
        ) is not None
        if _number(value) is not None and (_number(value) > 0 or not has_usage_value):
            merged_usage[key] = value
    input_tokens, output_tokens, total_tokens = _usage_tokens(merged_usage)
    if total_tokens is not None:
        parts.append(
            f"Token: {input_tokens or 0} in / {output_tokens or 0} out "
            f"({total_tokens} totali)"
        )
    cost_value = metadata.get("cost") if _number(metadata.get("cost")) is not None else usage.get("cost")
    cost = _format_cost(cost_value)
    if cost is not None:
        parts.append(f"Costo: {cost} USD")
    return "\n\n---\n⚡ " + " · ".join(parts)


class Pipe:
    class Valves(BaseModel):
        OMNIROUTE_BASE_URL: str = Field(default="http://omniroute:20128/v1")
        OMNIROUTE_API_KEY: str = Field(default="")
        DEFAULT_MODEL: str = Field(default="auto")

    def __init__(self):
        self.type = "pipe"
        self.id = "omniroute_control_plane_provenance"
        self.name = "OmniRoute Auto + telemetria"
        self.valves = self.Valves()

    async def pipe(self, body: dict, __user__=None) -> AsyncGenerator:
        omniroute_key = os.getenv("OMNIROUTE_API_KEY") or self.valves.OMNIROUTE_API_KEY
        selected_model = self.valves.DEFAULT_MODEL
        timeout = aiohttp.ClientTimeout(total=320, connect=10)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            payload = {
                **body,
                "model": selected_model,
                "stream": True,
                "stream_options": {**(body.get("stream_options") or {}), "include_usage": True},
            }
            headers = {
                "Authorization": f"Bearer {omniroute_key}",
                "Content-Type": "application/json",
            }
            async with session.post(
                self.valves.OMNIROUTE_BASE_URL.rstrip("/") + "/chat/completions",
                json=payload,
                headers=headers,
            ) as response:
                if response.status >= 400:
                    raise RuntimeError(f"OmniRoute ha restituito HTTP {response.status}")
                response_headers = {key.lower(): value for key, value in response.headers.items()}

                def model_name(value):
                    text = str(value or "").strip()
                    return text if text and text.lower() != "keepalive" else None

                decision = {}
                for part in response_headers.get("x-omniroute-decision", "").split(";"):
                    key, separator, value = part.strip().partition("=")
                    if separator:
                        decision[key] = value

                header_model = response_headers.get("x-omniroute-model")
                metadata = {
                    "model": model_name(header_model),
                    "provider": response_headers.get("x-omniroute-provider") or decision.get("provider"),
                    "tokens_in": response_headers.get("x-omniroute-tokens-in"),
                    "tokens_out": response_headers.get("x-omniroute-tokens-out"),
                    "cost": response_headers.get("x-omniroute-response-cost"),
                }
                placeholder_model = bool(header_model) and not metadata["model"]
                usage = {}
                async for raw_line in response.content:
                    line = raw_line.strip()
                    if line.startswith(b":"):
                        comment = line[1:].decode("utf-8", errors="replace").strip()
                        name, separator, value = comment.partition("=")
                        if separator and name.startswith("x-omniroute-"):
                            key = name.removeprefix("x-omniroute-").replace("-", "_")
                            if key in {"model", "provider", "tokens_in", "tokens_out", "response_cost"}:
                                target = "cost" if key == "response_cost" else key
                                if target == "model":
                                    value = model_name(value)
                                    if value is None:
                                        placeholder_model = True
                                        continue
                                metadata[target] = value
                        continue
                    if not line.startswith(b"data:"):
                        continue
                    data = line[5:].strip()
                    if data == b"[DONE]":
                        continue
                    try:
                        chunk = json.loads(data)
                    except ValueError:
                        continue
                    if isinstance(chunk.get("usage"), dict):
                        usage.update(chunk["usage"])
                    chunk_model = model_name(chunk.get("model"))
                    if chunk.get("model") and not chunk_model:
                        placeholder_model = True
                    if not metadata.get("model") and chunk_model:
                        metadata["model"] = chunk_model
                    chunk_provider = str(chunk.get("provider") or "").strip()
                    if chunk_provider and not metadata.get("provider"):
                        metadata["provider"] = chunk_provider
                    yield chunk

                if placeholder_model and not metadata.get("model"):
                    metadata["model"] = selected_model
                yield {
                    "choices": [{
                        "index": 0,
                        "delta": {"content": _footer(metadata, usage)},
                    }]
                }

