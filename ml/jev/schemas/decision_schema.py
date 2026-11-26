"""Canonical decision primitives, JSON schema loader, and consistency validators.

Pure Python stdlib so it works identically on Windows Python 3.15, WSL2 ROCm
training environments, and CI without third-party dependencies.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

JSON_SCHEMA_PATH = Path(__file__).resolve().parent / "decision_schema.json"

DECISION_TASKS: tuple[str, ...] = (
    "classify_entity_kind",
    "select_parent_class",
    "validate_domain_range",
    "detect_duplicate_concept",
    "select_a2ui_widget",
    "validate_cq_hop_pattern",
    "align_standard_term",
)

DECISION_TYPES: tuple[str, ...] = ("choice", "noul", "score")

ENTITY_KINDS: tuple[str, ...] = ("class", "attribute", "relation")

UI_ACTIONS: tuple[str, ...] = (
    "auto_stage",
    "disambiguate_parent",
    "edit_domain_range",
    "resolve_duplicate",
    "clarify_entity_kind",
    "review_cq_hops",
    "align_standard",
)

TASK_SPECS: dict[str, dict[str, Any]] = {
    "classify_entity_kind": {
        "decision_type": "choice",
        "description": "Classify a candidate ontology symbol as LinkML class, attribute, or relation.",
        "allowed_choices": list(ENTITY_KINDS),
        "fallback_ui_action": "clarify_entity_kind",
    },
    "select_parent_class": {
        "decision_type": "choice",
        "description": "Pick the best LinkML is_a parent from state.candidate_parents or NONE.",
        "fallback_ui_action": "disambiguate_parent",
    },
    "validate_domain_range": {
        "decision_type": "noul",
        "description": "Verify whether a LinkML slot domain and range pair is semantically valid.",
        "fallback_ui_action": "edit_domain_range",
    },
    "detect_duplicate_concept": {
        "decision_type": "noul",
        "description": "Judge whether a candidate concept is distinct/safe to add (noul_valid=true) or duplicates an existing concept (noul_valid=false).",
        "fallback_ui_action": "resolve_duplicate",
    },
    "select_a2ui_widget": {
        "decision_type": "choice",
        "description": "Route a staged ontology proposal to auto_stage or a targeted A2UI disambiguation surface.",
        "allowed_choices": list(UI_ACTIONS),
        "fallback_ui_action": "clarify_entity_kind",
    },
    "validate_cq_hop_pattern": {
        "decision_type": "noul",
        "description": "Verify whether a Competency Question's ordered multi-hop SPO graph pattern covers the question with valid connected hops.",
        "fallback_ui_action": "review_cq_hops",
    },
    "align_standard_term": {
        "decision_type": "choice",
        "description": "Select the best matching OHI or user-added reference standard CURIE (<curie>, subClassOf:<curie>, or NONE) for a candidate ontology concept.",
        "fallback_ui_action": "align_standard",
    },
}

SYSTEM_PROMPT = (
    "You are Jev-LinkML, a fast System-1 ontology decision engine for kg-workbench. "
    "Evaluate the LinkML subgraph state and task, and return ONLY a single compact JSON object "
    "with keys: rationale (1 short sentence, <=240 chars), decision_type, choice, noul_valid, "
    "score, confidence, and ui_action. Never emit markdown, prose outside JSON, or contradictory "
    "auto_stage actions when validity is false or confidence < 0.70."
)

REQUIRED_OUTPUT_KEYS: tuple[str, ...] = (
    "rationale",
    "decision_type",
    "choice",
    "noul_valid",
    "score",
    "confidence",
    "ui_action",
)


def load_decision_json_schema() -> dict[str, Any]:
    """Load the strict JSON schema used by llama.cpp and output validation."""
    with JSON_SCHEMA_PATH.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def _is_unit_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0.0 <= float(value) <= 1.0


def validate_decision_output(task: str, state: dict[str, Any], output: Any) -> list[str]:
    """Validate model/target output structure and cross-field semantic consistency."""
    errors: list[str] = []
    if task not in TASK_SPECS:
        return [f"Unknown task '{task}'"]
    if not isinstance(state, dict):
        return ["state must be a dict"]
    if not isinstance(output, dict):
        return ["output must be a JSON object"]

    for key in REQUIRED_OUTPUT_KEYS:
        if key not in output:
            errors.append(f"Missing required key '{key}'")
    extra_keys = set(output.keys()) - set(REQUIRED_OUTPUT_KEYS)
    if extra_keys:
        errors.append(f"Unexpected keys: {sorted(extra_keys)}")
    if errors:
        return errors

    rationale = output["rationale"]
    if not isinstance(rationale, str) or not rationale.strip():
        errors.append("rationale must be a non-empty string")
    elif len(rationale) > 240:
        errors.append(f"rationale exceeds 240 chars ({len(rationale)})")

    decision_type = output["decision_type"]
    if decision_type not in DECISION_TYPES:
        errors.append(f"Invalid decision_type '{decision_type}'")
    else:
        expected_dt = TASK_SPECS[task]["decision_type"]
        if decision_type != expected_dt:
            errors.append(f"Task '{task}' requires decision_type '{expected_dt}', got '{decision_type}'")

    choice = output["choice"]
    if choice is not None and not isinstance(choice, str):
        errors.append("choice must be a string or null")

    noul_valid = output["noul_valid"]
    if noul_valid is not None and not isinstance(noul_valid, bool):
        errors.append("noul_valid must be a boolean or null")

    score = output["score"]
    if score is not None and not _is_unit_number(score):
        errors.append("score must be a float in [0.0, 1.0] or null")

    confidence = output["confidence"]
    if not _is_unit_number(confidence):
        errors.append("confidence must be a float in [0.0, 1.0]")

    ui_action = output["ui_action"]
    if ui_action not in UI_ACTIONS:
        errors.append(f"Invalid ui_action '{ui_action}'")

    if errors:
        return errors

    conf_val = float(confidence)
    if noul_valid is False and ui_action == "auto_stage":
        errors.append("Contradiction: noul_valid=false cannot pair with ui_action='auto_stage'")
    if conf_val < 0.70 and ui_action == "auto_stage":
        errors.append(f"Contradiction: confidence {conf_val:.2f} < 0.70 cannot pair with ui_action='auto_stage'")

    if task == "classify_entity_kind":
        if choice not in ENTITY_KINDS:
            errors.append(f"classify_entity_kind choice must be in {ENTITY_KINDS}, got '{choice}'")
    elif task == "select_parent_class":
        candidates = state.get("candidate_parents")
        if not isinstance(candidates, list) or not all(isinstance(c, str) for c in candidates):
            errors.append("select_parent_class requires state.candidate_parents list[str]")
        elif choice not in [*candidates, "NONE"]:
            errors.append(f"select_parent_class choice '{choice}' not in candidate_parents or 'NONE'")
    elif task == "validate_domain_range":
        if not isinstance(noul_valid, bool):
            errors.append("validate_domain_range requires boolean noul_valid")
        if score is None:
            errors.append("validate_domain_range requires numeric score")
    elif task == "detect_duplicate_concept":
        if not isinstance(noul_valid, bool):
            errors.append("detect_duplicate_concept requires boolean noul_valid")
        if score is None:
            errors.append("detect_duplicate_concept requires numeric score")
    elif task == "select_a2ui_widget":
        if choice not in UI_ACTIONS:
            errors.append(f"select_a2ui_widget choice must be in {UI_ACTIONS}, got '{choice}'")
        elif choice != ui_action:
            errors.append(f"select_a2ui_widget requires choice == ui_action ('{choice}' != '{ui_action}')")
    elif task == "validate_cq_hop_pattern":
        if not isinstance(noul_valid, bool):
            errors.append("validate_cq_hop_pattern requires boolean noul_valid")
    elif task == "align_standard_term":
        candidates = state.get("candidate_standards")
        if not isinstance(candidates, list):
            errors.append("align_standard_term requires state.candidate_standards list")
        else:
            allowed_curies: set[str] = set()
            for item in candidates:
                if isinstance(item, str) and item.strip():
                    allowed_curies.add(item.strip())
                elif isinstance(item, dict) and isinstance(item.get("curie"), str):
                    allowed_curies.add(item["curie"].strip())
            if not isinstance(choice, str):
                errors.append("align_standard_term requires string choice")
            elif choice != "NONE":
                base_curie = choice[len("subClassOf:") :] if choice.startswith("subClassOf:") else choice
                if base_curie not in allowed_curies:
                    errors.append(
                        f"align_standard_term choice '{choice}' must be 'NONE', '<curie>', or 'subClassOf:<curie>' from candidate_standards"
                    )

    return errors


def validate_training_record(record: Any) -> list[str]:
    """Validate a complete JSONL training/eval record {task, state, target_output}."""
    if not isinstance(record, dict):
        return ["Record must be a JSON object"]
    task = record.get("task")
    state = record.get("state")
    target_output = record.get("target_output")
    if not isinstance(task, str):
        return ["Record missing string 'task'"]
    if not isinstance(state, dict):
        return ["Record missing object 'state'"]
    if not isinstance(target_output, dict):
        return ["Record missing object 'target_output'"]
    return validate_decision_output(task, state, target_output)


def to_chatml_messages(record: dict[str, Any], include_assistant: bool = True) -> dict[str, Any]:
    """Format a validated record into ChatML messages compatible with Qwen3 SFT and inference."""
    user_payload = {
        "task": record["task"],
        "state": record["state"],
    }
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False, separators=(",", ":"))},
    ]
    if include_assistant:
        messages.append(
            {
                "role": "assistant",
                "content": json.dumps(record["target_output"], ensure_ascii=False, separators=(",", ":")),
            }
        )
    out: dict[str, Any] = {"messages": messages, "task": record["task"]}
    if "source" in record:
        out["source"] = record["source"]
    if "ontology" in record:
        out["ontology"] = record["ontology"]
    return out
