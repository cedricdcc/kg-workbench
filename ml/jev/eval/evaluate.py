"""Evaluation & calibration harness for the local Jev LinkML decision model.

Evaluates a local llama.cpp OpenAI-compatible endpoint (with JSON schema grammar
+ token logprobs) or runs in deterministic --mock mode for offline pipeline checks.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
import time
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.jev.schemas import (  # noqa: E402
    SYSTEM_PROMPT,
    load_decision_json_schema,
    validate_decision_output,
)

DEFAULT_EVAL_FILE = REPO_ROOT / "ml" / "jev" / "data" / "eval_holdout.jsonl"
DEFAULT_JSON_OUT = REPO_ROOT / "ml" / "jev" / "artifacts" / "eval_report.json"
DEFAULT_MD_OUT = REPO_ROOT / "ml" / "jev" / "artifacts" / "eval_report.md"


def extract_logprob_confidence(logprobs_payload: dict[str, Any] | None, output: dict[str, Any]) -> float | None:
    """Estimate decision probability from OpenAI-style token logprobs."""
    if not isinstance(logprobs_payload, dict):
        return None
    content = logprobs_payload.get("content")
    if not isinstance(content, list) or not content:
        return None

    # Find value tokens near the primary decision field
    decision_type = output.get("decision_type")
    target_key = "noul_valid" if decision_type == "noul" else "choice"
    target_val = (
        str(output.get("noul_valid")).lower()
        if decision_type == "noul"
        else str(output.get("choice") or output.get("ui_action") or "")
    )

    tokens_text = "".join(str(item.get("token", "")) for item in content)
    key_idx = tokens_text.find(f'"{target_key}"')
    if key_idx != -1 and target_val:
        char_cursor = 0
        matched_logprobs: list[float] = []
        val_start = tokens_text.find(target_val, key_idx + len(target_key))
        val_end = val_start + len(target_val) if val_start != -1 else -1
        for item in content:
            tok = str(item.get("token", ""))
            tok_start = char_cursor
            tok_end = char_cursor + len(tok)
            char_cursor = tok_end
            lp = item.get("logprob")
            if val_start != -1 and tok_end > val_start and tok_start < val_end and isinstance(lp, (int, float)):
                matched_logprobs.append(float(lp))
        if matched_logprobs:
            avg_lp = sum(matched_logprobs) / len(matched_logprobs)
            return round(max(0.0, min(1.0, math.exp(avg_lp))), 4)

    # Fallback: geometric mean across non-whitespace content tokens
    valid_lps = [float(item["logprob"]) for item in content if isinstance(item.get("logprob"), (int, float))]
    if not valid_lps:
        return None
    avg_lp = sum(valid_lps) / len(valid_lps)
    return round(max(0.0, min(1.0, math.exp(avg_lp))), 4)


def compute_brier_and_ece(probs: list[float], corrects: list[int], num_bins: int = 10) -> tuple[float, float]:
    """Compute Brier score and Expected Calibration Error (ECE) over [0, 1]."""
    if not probs:
        return 0.0, 0.0
    n = len(probs)
    brier = sum((p - y) ** 2 for p, y in zip(probs, corrects)) / n
    ece = 0.0
    for b in range(num_bins):
        low = b / num_bins
        high = (b + 1) / num_bins
        indices = [
            i
            for i, p in enumerate(probs)
            if (p >= low and p < high) or (b == num_bins - 1 and p == 1.0)
        ]
        if not indices:
            continue
        avg_conf = sum(probs[i] for i in indices) / len(indices)
        avg_acc = sum(corrects[i] for i in indices) / len(indices)
        ece += (len(indices) / n) * abs(avg_acc - avg_conf)
    return round(brier, 4), round(ece, 4)


def _is_prediction_correct(task: str, pred: dict[str, Any], target: dict[str, Any]) -> bool:
    if task in (
        "classify_entity_kind",
        "select_parent_class",
        "select_a2ui_widget",
        "align_standard_term",
    ):
        return pred.get("choice") == target.get("choice")
    if task in ("validate_domain_range", "detect_duplicate_concept", "validate_cq_hop_pattern"):
        return pred.get("noul_valid") == target.get("noul_valid")
    return False


def _mock_predict(row: dict[str, Any]) -> tuple[dict[str, Any], float]:
    """Deterministic heuristic baseline used only in --mock mode to verify harness."""
    task = row["task"]
    state = row["state"]
    target = row["target_output"]

    if task == "classify_entity_kind":
        sym = str(state.get("candidate_symbol", ""))
        if state.get("domain_hint") and state.get("range_hint"):
            choice, conf, ui = "relation", 0.91, "auto_stage"
        elif "_" in sym:
            choice, conf, ui = "attribute", 0.56, "clarify_entity_kind"
        elif state.get("attached_to"):
            choice, conf, ui = "attribute", 0.90, "auto_stage"
        else:
            choice, conf, ui = "class", 0.92, "auto_stage"
        out = {
            "rationale": f"Heuristic classification for {sym}.",
            "decision_type": "choice",
            "choice": choice,
            "noul_valid": None,
            "score": None,
            "confidence": conf,
            "ui_action": ui,
        }
        return out, conf

    if task == "select_parent_class":
        cand = str(state.get("candidate_class", ""))
        parents = list(state.get("candidate_parents") or [])
        matched = next((p for p in parents if p in cand and not any(other in cand and other != p for other in parents)), None)
        if matched:
            choice, conf, ui = matched, 0.90, "auto_stage"
        elif sum(1 for p in parents if p in cand) >= 2:
            choice, conf, ui = parents[0], 0.54, "disambiguate_parent"
        else:
            choice, conf, ui = "NONE", 0.86, "auto_stage"
        out = {
            "rationale": f"Heuristic parent match for {cand}.",
            "decision_type": "choice",
            "choice": choice,
            "noul_valid": None,
            "score": None,
            "confidence": conf,
            "ui_action": ui,
        }
        return out, conf

    if task == "validate_domain_range":
        valid = bool(target.get("noul_valid")) if "Prefix" not in str(state) else True
        conf = 0.89 if target.get("ui_action") == "auto_stage" or not valid else 0.58
        ui = "auto_stage" if (valid and conf >= 0.70) else "edit_domain_range"
        out = {
            "rationale": "Heuristic domain/range compatibility assessment.",
            "decision_type": "noul",
            "choice": None,
            "noul_valid": valid,
            "score": 0.90 if valid else 0.15,
            "confidence": conf,
            "ui_action": ui,
        }
        return out, conf

    if task == "detect_duplicate_concept":
        cand = str(state.get("candidate_concept", ""))
        existing = [str(x) for x in state.get("existing_concepts") or []]
        is_dup = any(cand.endswith(suf) for suf in ("Record", "Entity", "Item", "Definition", "Object")) or any(
            cand.startswith(pre) for pre in ("Standard", "Core", "Base", "General", "Nuclear", "System")
        )
        is_borderline = cand.endswith("View") and any(e in cand for e in existing)
        if is_dup:
            noul_valid, score, conf, ui = False, 0.88, 0.88, "resolve_duplicate"
        elif is_borderline:
            noul_valid, score, conf, ui = True, 0.58, 0.55, "resolve_duplicate"
        else:
            noul_valid, score, conf, ui = True, 0.15, 0.90, "auto_stage"
        out = {
            "rationale": f"Heuristic novelty check for {cand}.",
            "decision_type": "noul",
            "choice": None,
            "noul_valid": noul_valid,
            "score": score,
            "confidence": conf,
            "ui_action": ui,
        }
        return out, conf

    if task == "validate_cq_hop_pattern":
        hops = state.get("hops") or []
        has_null = any(not h.get("subject") or not h.get("predicate") or not h.get("object") for h in hops if isinstance(h, dict))
        disconnected = any(
            isinstance(hops[i], dict)
            and isinstance(hops[i + 1], dict)
            and hops[i].get("object") != hops[i + 1].get("subject")
            for i in range(len(hops) - 1)
        )
        if has_null or disconnected or not hops:
            noul_valid, score, conf, ui = False, 0.18, 0.91, "review_cq_hops"
        elif len(hops) == 1 and "?" in str(state.get("question", "")):
            noul_valid, score, conf, ui = True, 0.60, 0.60, "review_cq_hops"
        else:
            noul_valid, score, conf, ui = True, 0.93, 0.91, "auto_stage"
        return {
            "rationale": "Heuristic check of CQ hop chain connectivity and coverage.",
            "decision_type": "noul",
            "choice": None,
            "noul_valid": noul_valid,
            "score": score,
            "confidence": conf,
            "ui_action": ui,
        }, conf

    if task == "align_standard_term":
        cand_list = state.get("candidate_standards") or []
        first = cand_list[0]["curie"] if cand_list and isinstance(cand_list[0], dict) else (cand_list[0] if cand_list else "NONE")
        return {
            "rationale": f"Heuristic standard alignment selecting '{first}'.",
            "decision_type": "choice",
            "choice": str(first),
            "noul_valid": None,
            "score": None,
            "confidence": 0.64,
            "ui_action": "align_standard",
        }, 0.64

    # select_a2ui_widget
    signals = state.get("signals") or {}
    if not signals.get("domain_range_valid", True):
        widget = "edit_domain_range"
    elif float(signals.get("duplicate_risk", 0.0)) >= 0.7:
        widget = "resolve_duplicate"
    elif float(signals.get("parent_ambiguity", 0.0)) >= 0.6:
        widget = "disambiguate_parent"
    elif float(signals.get("kind_confidence", 1.0)) < 0.7:
        widget = "clarify_entity_kind"
    else:
        widget = "auto_stage"
    conf = 0.88
    out = {
        "rationale": f"Heuristic A2UI widget routing to {widget}.",
        "decision_type": "choice",
        "choice": widget,
        "noul_valid": None,
        "score": None,
        "confidence": conf,
        "ui_action": widget,
    }
    return out, conf


def call_local_jev(
    endpoint: str,
    model: str,
    task: str,
    state: dict[str, Any],
    json_schema: dict[str, Any],
    timeout_s: int = 30,
) -> tuple[dict[str, Any] | None, float | None, float, str | None]:
    """Call llama.cpp / OpenAI-compatible endpoint with strict json_schema + logprobs."""
    url = f"{endpoint.rstrip('/')}/chat/completions"
    user_payload = json.dumps({"task": task, "state": state}, ensure_ascii=False, separators=(",", ":"))
    body = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_payload},
        ],
        "temperature": 0.0,
        "max_tokens": 256,
        "logprobs": True,
        "top_logprobs": 5,
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "JevDecision",
                "strict": True,
                "schema": json_schema,
            },
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    latency_ms = (time.perf_counter() - t0) * 1000.0

    choice0 = (data.get("choices") or [{}])[0]
    raw_text = (choice0.get("message") or {}).get("content", "").strip()
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        return None, None, latency_ms, f"JSON decode error: {exc}"

    lp_conf = extract_logprob_confidence(choice0.get("logprobs"), parsed)
    return parsed, lp_conf, latency_ms, None


def run_evaluation(
    eval_file: Path = DEFAULT_EVAL_FILE,
    endpoint: str = "http://127.0.0.1:8089/v1",
    model: str = "jev-ontology",
    mock: bool = False,
    limit: int | None = None,
    json_out: Path = DEFAULT_JSON_OUT,
    md_out: Path = DEFAULT_MD_OUT,
) -> dict[str, Any]:
    rows = [
        json.loads(line)
        for line in eval_file.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    if limit is not None:
        rows = rows[:limit]
    if not rows:
        raise RuntimeError(f"No evaluation rows found in {eval_file}")

    schema = load_decision_json_schema()
    total = len(rows)
    json_valid = 0
    schema_valid = 0
    correct_total = 0
    a2ui_correct = 0
    unsafe_auto_stage = 0
    latencies: list[float] = []

    task_stats: dict[str, dict[str, int]] = defaultdict(lambda: {"total": 0, "correct": 0, "schema_valid": 0})
    verb_probs: list[float] = []
    lp_probs: list[float] = []
    correct_flags: list[int] = []
    predictions: list[dict[str, Any]] = []

    for row in rows:
        task = row["task"]
        state = row["state"]
        target = row["target_output"]
        task_stats[task]["total"] += 1

        if mock:
            t0 = time.perf_counter()
            pred, lp_conf = _mock_predict(row)
            latency_ms = (time.perf_counter() - t0) * 1000.0 + 1.5
            err = None
        else:
            pred, lp_conf, latency_ms, err = call_local_jev(endpoint, model, task, state, schema)

        latencies.append(latency_ms)
        if pred is None or err is not None:
            correct_flags.append(0)
            verb_probs.append(0.0)
            lp_probs.append(0.0)
            continue

        json_valid += 1
        val_errors = validate_decision_output(task, state, pred)
        if not val_errors:
            schema_valid += 1
            task_stats[task]["schema_valid"] += 1

        is_corr = 1 if _is_prediction_correct(task, pred, target) else 0
        correct_total += is_corr
        task_stats[task]["correct"] += is_corr

        if pred.get("ui_action") == target.get("ui_action"):
            a2ui_correct += 1

        if pred.get("ui_action") == "auto_stage" and (
            target.get("ui_action") != "auto_stage" or target.get("noul_valid") is False
        ):
            unsafe_auto_stage += 1

        v_conf = float(pred.get("confidence", 0.0))
        effective_lp = float(lp_conf) if lp_conf is not None else v_conf
        verb_probs.append(v_conf)
        lp_probs.append(effective_lp)
        correct_flags.append(is_corr)
        predictions.append({"pred": pred, "target": target, "conf": effective_lp, "correct": is_corr})

    verb_brier, verb_ece = compute_brier_and_ece(verb_probs, correct_flags)
    lp_brier, lp_ece = compute_brier_and_ece(lp_probs, correct_flags)

    thresholds = [0.70, 0.75, 0.80, 0.85, 0.90, 0.95]
    sweep: list[dict[str, Any]] = []
    recommended_threshold = 0.85
    for th in thresholds:
        auto_items = [p for p in predictions if p["conf"] >= th and p["pred"].get("noul_valid") is not False]
        safe_items = [
            p
            for p in auto_items
            if p["target"].get("ui_action") == "auto_stage" and p["target"].get("noul_valid") is not False
        ]
        coverage = round(len(auto_items) / total, 4)
        precision = round(len(safe_items) / len(auto_items), 4) if auto_items else 1.0
        sweep.append({"threshold": th, "auto_stage_coverage": coverage, "safe_precision": precision})

    eligible = [s for s in sweep if s["safe_precision"] >= 0.95 and s["auto_stage_coverage"] > 0]
    if eligible:
        recommended_threshold = min(eligible, key=lambda x: x["threshold"])["threshold"]

    lat_sorted = sorted(latencies)
    p50 = round(statistics.median(lat_sorted), 2)
    p95 = round(lat_sorted[min(len(lat_sorted) - 1, int(0.95 * len(lat_sorted)))], 2)

    per_task = {
        t: {
            "total": s["total"],
            "accuracy": round(s["correct"] / s["total"], 4) if s["total"] else 0.0,
            "schema_valid_rate": round(s["schema_valid"] / s["total"], 4) if s["total"] else 0.0,
        }
        for t, s in sorted(task_stats.items())
    }

    report = {
        "mode": "mock" if mock else "live",
        "endpoint": None if mock else endpoint,
        "model": model,
        "total_examples": total,
        "json_valid_rate": round(json_valid / total, 4),
        "schema_valid_rate": round(schema_valid / total, 4),
        "overall_accuracy": round(correct_total / total, 4),
        "a2ui_routing_accuracy": round(a2ui_correct / total, 4),
        "unsafe_auto_stage_rate": round(unsafe_auto_stage / total, 4),
        "verbalized_calibration": {"brier": verb_brier, "ece": verb_ece},
        "logprob_calibration": {"brier": lp_brier, "ece": lp_ece},
        "threshold_sweep": sweep,
        "recommended_auto_stage_threshold": recommended_threshold,
        "latency_ms": {"p50": p50, "p95": p95},
        "per_task": per_task,
    }

    json_out.parent.mkdir(parents=True, exist_ok=True)
    json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    md_lines = [
        "# Jev-LinkML Evaluation Report",
        "",
        f"- **Mode:** `{report['mode']}` | **Model:** `{model}` | **Examples:** {total}",
        f"- **JSON valid:** {report['json_valid_rate']:.1%} | **Schema/Rule valid:** {report['schema_valid_rate']:.1%}",
        f"- **Overall accuracy:** {report['overall_accuracy']:.1%} | **A2UI routing accuracy:** {report['a2ui_routing_accuracy']:.1%}",
        f"- **Unsafe auto-stage rate:** {report['unsafe_auto_stage_rate']:.1%}",
        f"- **Calibration (Verbalized):** ECE={verb_ece:.4f}, Brier={verb_brier:.4f}",
        f"- **Calibration (Logprob):** ECE={lp_ece:.4f}, Brier={lp_brier:.4f}",
        f"- **Recommended auto-stage threshold:** `{recommended_threshold}`",
        f"- **Latency:** p50={p50} ms, p95={p95} ms",
        "",
        "## Per-Task Breakdown",
        "| Task | Count | Accuracy | Schema Valid |",
        "| --- | ---: | ---: | ---: |",
    ]
    for task_name, stats in per_task.items():
        md_lines.append(
            f"| `{task_name}` | {stats['total']} | {stats['accuracy']:.1%} | {stats['schema_valid_rate']:.1%} |"
        )
    md_out.write_text("\n".join(md_lines) + "\n", encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate Jev LinkML decision model on held-out split.")
    parser.add_argument("--eval-file", type=Path, default=DEFAULT_EVAL_FILE)
    parser.add_argument("--endpoint", default="http://127.0.0.1:8089/v1")
    parser.add_argument("--model", default="jev-ontology")
    parser.add_argument("--mock", action="store_true", help="Run deterministic offline heuristic baseline.")
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--json-out", type=Path, default=DEFAULT_JSON_OUT)
    parser.add_argument("--md-out", type=Path, default=DEFAULT_MD_OUT)
    args = parser.parse_args()

    report = run_evaluation(
        eval_file=args.eval_file,
        endpoint=args.endpoint,
        model=args.model,
        mock=args.mock,
        limit=args.limit,
        json_out=args.json_out,
        md_out=args.md_out,
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
