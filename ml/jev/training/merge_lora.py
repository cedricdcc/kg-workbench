"""Merge trained LoRA adapter into base Hugging Face weights for GGUF export."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ADAPTER_DIR = REPO_ROOT / "ml" / "jev" / "artifacts" / "lora_adapter"
DEFAULT_MERGED_DIR = REPO_ROOT / "ml" / "jev" / "artifacts" / "merged_hf"


def main() -> None:
    parser = argparse.ArgumentParser(description="Merge Jev LoRA adapter into full bf16 Hugging Face model.")
    parser.add_argument("--base-model", default=None, help="Optional override; defaults to training_meta.json base_model.")
    parser.add_argument("--adapter-dir", type=Path, default=DEFAULT_ADAPTER_DIR)
    parser.add_argument("--merged-dir", type=Path, default=DEFAULT_MERGED_DIR)
    args = parser.parse_args()

    base_model_id = args.base_model
    meta_path = args.adapter_dir / "training_meta.json"
    if base_model_id is None and meta_path.exists():
        base_model_id = json.loads(meta_path.read_text(encoding="utf-8")).get("base_model")
    if not base_model_id:
        base_model_id = "Qwen/Qwen3-1.7B"

    print(f"Merging adapter {args.adapter_dir} onto {base_model_id}...")
    tokenizer = AutoTokenizer.from_pretrained(str(args.adapter_dir), trust_remote_code=True)
    base_model = AutoModelForCausalLM.from_pretrained(
        base_model_id,
        dtype=torch.bfloat16,
        device_map="cpu",
        trust_remote_code=True,
    )
    peft_model = PeftModel.from_pretrained(base_model, str(args.adapter_dir))
    merged = peft_model.merge_and_unload()

    args.merged_dir.mkdir(parents=True, exist_ok=True)
    merged.save_pretrained(str(args.merged_dir), safe_serialization=True)
    tokenizer.save_pretrained(str(args.merged_dir))
    print(f"Merged HF model written to {args.merged_dir}")


if __name__ == "__main__":
    main()
