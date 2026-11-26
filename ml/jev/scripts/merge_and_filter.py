"""Merge, strictly validate, deduplicate, and split Jev training datasets into ChatML JSONL."""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.jev.schemas import to_chatml_messages, validate_training_record  # noqa: E402

DATA_DIR = REPO_ROOT / "ml" / "jev" / "data"
DEFAULT_SPLITS_DIR = DATA_DIR / "splits"


def _canonical_state_hash(record: dict[str, Any]) -> str:
    payload = json.dumps(
        {"task": record.get("task"), "state": record.get("state")},
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _load_jsonl(path: Path, default_source: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if not path.exists():
        return rows
    for line_no, raw_line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        cleaned = raw_line.strip()
        if not cleaned or cleaned.startswith("```"):
            continue
        try:
            obj = json.loads(cleaned)
        except json.JSONDecodeError:
            rows.append({"__parse_error__": f"{path.name}:{line_no}"})
            continue
        if isinstance(obj, dict) and "source" not in obj:
            obj["source"] = default_source
        rows.append(obj)
    return rows


def merge_and_split(
    data_dir: Path = DATA_DIR,
    splits_dir: Path = DEFAULT_SPLITS_DIR,
    gold_weight: int = 3,
    feedback_weight: int = 2,
    val_ratio: float = 0.1,
    seed: int = 42,
) -> dict[str, Any]:
    """Load all available data sources, filter rigorously, and emit stratified train/val ChatML."""
    eval_path = data_dir / "eval_holdout.jsonl"
    eval_hashes: set[str] = set()
    for row in _load_jsonl(eval_path, "eval_holdout"):
        if "__parse_error__" not in row and not validate_training_record(row):
            eval_hashes.add(_canonical_state_hash(row))

    source_specs: list[tuple[Path, str, int]] = [
        (data_dir / "seed_gold.jsonl", "carbon_high_gold", gold_weight),
        (data_dir / "sandbox_feedback.jsonl", "sandbox_feedback", feedback_weight),
        (data_dir / "cq_standards_train.jsonl", "cq_and_standards", 1),
        (data_dir / "synthetic_hydrogen.jsonl", "hydrogen_synthetic", 1),
    ]
    batches_dir = data_dir / "synthetic_batches"
    if batches_dir.exists():
        for batch_file in sorted(batches_dir.glob("*.jsonl")):
            source_specs.append((batch_file, "hydrogen_synthetic", 1))
    source_specs.append((data_dir / "perturbations_train.jsonl", "perturbation", 1))

    drops: Counter[str] = Counter()
    source_counts: Counter[str] = Counter()
    seen_hashes: set[str] = set()
    unique_records: list[tuple[dict[str, Any], int]] = []

    for file_path, source_name, weight in source_specs:
        for row in _load_jsonl(file_path, source_name):
            if "__parse_error__" in row:
                drops["json_parse_error"] += 1
                continue
            errors = validate_training_record(row)
            if errors:
                first_err = errors[0]
                if first_err.startswith("Contradiction:"):
                    drops["contradiction"] += 1
                else:
                    drops["schema_or_rule_error"] += 1
                continue
            state_hash = _canonical_state_hash(row)
            if state_hash in eval_hashes:
                drops["eval_holdout_overlap"] += 1
                continue
            if state_hash in seen_hashes:
                drops["duplicate_state"] += 1
                continue
            seen_hashes.add(state_hash)
            row["source"] = source_name
            source_counts[source_name] += 1
            unique_records.append((row, weight))

    # Stratified 90/10 split by task BEFORE applying upsampling weights to train only
    rng = random.Random(seed)
    by_task: dict[str, list[tuple[dict[str, Any], int]]] = defaultdict(list)
    for rec, weight in unique_records:
        by_task[rec["task"]].append((rec, weight))

    train_chatml: list[dict[str, Any]] = []
    val_chatml: list[dict[str, Any]] = []
    task_counts: dict[str, dict[str, int]] = {}

    for task_name, items in sorted(by_task.items()):
        rng.shuffle(items)
        val_count = max(1, int(round(len(items) * val_ratio))) if len(items) >= 5 else 0
        val_items = items[:val_count]
        train_items = items[val_count:]

        for rec, _ in val_items:
            val_chatml.append(to_chatml_messages(rec, include_assistant=True))
        for rec, weight in train_items:
            msg = to_chatml_messages(rec, include_assistant=True)
            for _ in range(max(1, weight)):
                train_chatml.append(msg)

        task_counts[task_name] = {
            "unique_total": len(items),
            "train_rows_weighted": sum(max(1, w) for _, w in train_items),
            "val_rows": len(val_items),
        }

    rng.shuffle(train_chatml)
    rng.shuffle(val_chatml)

    splits_dir.mkdir(parents=True, exist_ok=True)
    train_path = splits_dir / "train.jsonl"
    val_path = splits_dir / "val.jsonl"
    stats_path = splits_dir / "dataset_stats.json"

    with train_path.open("w", encoding="utf-8") as handle:
        for row in train_chatml:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    with val_path.open("w", encoding="utf-8") as handle:
        for row in val_chatml:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    stats = {
        "unique_accepted": len(unique_records),
        "train_rows": len(train_chatml),
        "val_rows": len(val_chatml),
        "eval_holdout_rows": len(eval_hashes),
        "sources": dict(source_counts),
        "drops": dict(drops),
        "by_task": task_counts,
    }
    stats_path.write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")
    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Merge, filter, deduplicate, and split Jev datasets.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--splits-dir", type=Path, default=DEFAULT_SPLITS_DIR)
    parser.add_argument("--gold-weight", type=int, default=3)
    parser.add_argument("--feedback-weight", type=int, default=2)
    parser.add_argument("--val-ratio", type=float, default=0.1)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    stats = merge_and_split(
        data_dir=args.data_dir,
        splits_dir=args.splits_dir,
        gold_weight=args.gold_weight,
        feedback_weight=args.feedback_weight,
        val_ratio=args.val_ratio,
        seed=args.seed,
    )
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
