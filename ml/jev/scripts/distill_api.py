"""Optional headless API distillation runner for Gemini or OpenAI-compatible endpoints.

Reads any prompt markdown file (such as a Hydrogen batch prompt), calls the API,
strips optional code fences, validates each JSONL line against decision_schema.py,
and writes clean rows to the target JSONL output.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.jev.schemas import validate_training_record  # noqa: E402


def _call_gemini(prompt_text: str, model: str, api_key: str) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "contents": [{"role": "user", "parts": [{"text": prompt_text}]}],
        "generationConfig": {"temperature": 0.4, "maxOutputTokens": 8192},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
    return "".join(p.get("text", "") for p in parts)


def _call_openai_compat(prompt_text: str, model: str, base_url: str, api_key: str) -> str:
    url = f"{base_url.rstrip('/')}/chat/completions"
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": prompt_text}],
        "temperature": 0.4,
    }
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["choices"][0]["message"]["content"]


def parse_and_validate_jsonl(raw_text: str, source_tag: str) -> tuple[list[dict[str, Any]], int]:
    valid_rows: list[dict[str, Any]] = []
    rejected = 0
    for line in raw_text.splitlines():
        cleaned = line.strip()
        if not cleaned or cleaned.startswith("```"):
            continue
        try:
            obj = json.loads(cleaned)
        except json.JSONDecodeError:
            rejected += 1
            continue
        if validate_training_record(obj):
            rejected += 1
            continue
        obj.setdefault("source", source_tag)
        valid_rows.append(obj)
    return valid_rows, rejected


def main() -> None:
    parser = argparse.ArgumentParser(description="Optional API runner for Carbon/Hydrogen prompt packs.")
    parser.add_argument("--prompt-file", type=Path, required=True)
    parser.add_argument("--out-file", type=Path, required=True)
    parser.add_argument("--provider", choices=("gemini", "openai"), default="gemini")
    parser.add_argument("--model", required=True)
    parser.add_argument("--base-url", default="https://api.openai.com/v1")
    parser.add_argument("--source-tag", default="distilled")
    args = parser.parse_args()

    prompt_text = args.prompt_file.read_text(encoding="utf-8")
    if args.provider == "gemini":
        api_key = os.environ.get("GEMINI_API_KEY", "")
        if not api_key:
            raise SystemExit("GEMINI_API_KEY is required when --provider=gemini")
        raw = _call_gemini(prompt_text, args.model, api_key)
    else:
        api_key = os.environ.get("OPENAI_API_KEY", "")
        raw = _call_openai_compat(prompt_text, args.model, args.base_url, api_key)

    valid_rows, rejected = parse_and_validate_jsonl(raw, args.source_tag)
    args.out_file.parent.mkdir(parents=True, exist_ok=True)
    with args.out_file.open("w", encoding="utf-8") as handle:
        for row in valid_rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    print(f"Saved {len(valid_rows)} valid rows to {args.out_file} (rejected {rejected} lines)")


if __name__ == "__main__":
    main()
