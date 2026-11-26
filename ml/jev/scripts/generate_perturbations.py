"""Generate programmatic LinkML positive, hard-negative, and ambiguous perturbations.

Strictly separates held-out evaluation ontologies/subsets from training ontologies
BEFORE generating examples so there is zero subgraph leakage.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.jev.schemas import validate_training_record  # noqa: E402

ONTOLOGIES_DIR = REPO_ROOT / "ml" / "jev" / "data" / "ontologies"
DEFAULT_TRAIN_OUT = REPO_ROOT / "ml" / "jev" / "data" / "perturbations_train.jsonl"
DEFAULT_EVAL_OUT = REPO_ROOT / "ml" / "jev" / "data" / "eval_holdout.jsonl"

EVAL_ONTOLOGY_IDS = {"sosa", "org", "dcat"}
EVAL_NUCLEAR_SUBSET = "waste_management"

SPECIALIZATION_PREFIXES = (
    "Primary",
    "Secondary",
    "Interim",
    "Certified",
    "Automated",
    "Portable",
    "Digital",
    "Regional",
    "Auxiliary",
    "Baseline",
    "Field",
    "Archive",
)

DUPLICATE_PREFIXES = ("Standard", "Core", "Base", "General", "Nuclear", "System")
DUPLICATE_SUFFIXES = ("Record", "Entity", "Item", "Definition", "Object")

AMBIGUOUS_CANDIDATES = (
    ("statusAssignment", "Could be a status attribute on a class or a reified StatusAssignment class."),
    ("measurementValue", "Numeric measurement could be a scalar attribute or a QuantityValue class."),
    ("clearanceDecision", "Decision event could be a boolean flag attribute or a formal review class."),
    ("hasIdentifier", "Identifier naming resembles a slot/relation even when scalar string is intended."),
    ("operatorReference", "Reference could be a string attribute or an ObjectProperty to Organization."),
    ("approvalTimestamp", "Temporal marker might be a scalar datetime attribute or an ApprovalEvent class."),
    ("sensorDeploymentLink", "Compound link could be a direct relation or an intermediate Deployment class."),
    ("datasetLicense", "License term could be a string attribute or a relation to a LicenseDocument class."),
    ("unitClassification", "Classification could be an enum attribute or a relation to a TaxonomyConcept."),
    ("safetyConstraint", "Constraint could be an inline attribute or a separate Constraint class."),
)

EXTRA_ATTRIBUTES_BY_DOMAIN = {
    "nuclear_decommissioning_test_ontology": [
        ("doseLimitMsv", "float", "Regulatory effective dose limit in millisieverts."),
        ("activityBqPerGram", "float", "Specific radionuclide activity concentration."),
        ("clearanceDate", "date", "Date when unconditional or conditional clearance was granted."),
        ("licenseNumber", "string", "Official regulatory license reference code."),
        ("targetCompletionYear", "integer", "Planned completion year for the decommissioning phase."),
        ("massKg", "float", "Net mass of the component or waste package in kilograms."),
        ("contractorCode", "string", "Registered contractor identifier."),
        ("inspectionOutcome", "string", "Summary result of a regulatory inspection."),
    ],
    "default": [
        ("identifier", "string", "Canonical unique identifier for the entity."),
        ("createdAt", "datetime", "ISO-8601 timestamp when the record was created."),
        ("statusCode", "string", "Controlled lifecycle status value."),
        ("label", "string", "Human-readable preferred label."),
        ("versionTag", "string", "Semantic version tag for the artifact."),
        ("descriptionText", "string", "Concise explanatory text."),
        ("priorityScore", "integer", "Numeric ordering weight."),
        ("isActive", "boolean", "Whether the resource is currently active."),
    ],
}


def _state_key(record: dict[str, Any]) -> str:
    payload = json.dumps({"task": record["task"], "state": record["state"]}, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _split_camel(name: str) -> str:
    return re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name).strip()


def _make_record(
    task: str,
    state: dict[str, Any],
    target_output: dict[str, Any],
    ontology_id: str,
) -> dict[str, Any]:
    rec = {
        "task": task,
        "state": state,
        "target_output": target_output,
        "source": "perturbation",
        "ontology": ontology_id,
    }
    errors = validate_training_record(rec)
    if errors:
        raise ValueError(f"Generated invalid perturbation for {task}: {errors}")
    return rec


def _extract_partition(ontologies: list[dict[str, Any]], split: str) -> list[dict[str, Any]]:
    """Return ontologies filtered strictly to either 'train' or 'eval'."""
    partitioned: list[dict[str, Any]] = []
    for onto in ontologies:
        oid = onto["ontology_id"]
        if oid == "nuclear_decommissioning_test_ontology":
            keep_classes: dict[str, Any] = {}
            for cname, cdata in onto["classes"].items():
                subsets = cdata.get("in_subset") or []
                is_eval_subset = EVAL_NUCLEAR_SUBSET in subsets
                if (split == "eval" and is_eval_subset) or (split == "train" and not is_eval_subset):
                    keep_classes[cname] = cdata
            keep_slots: dict[str, Any] = {}
            for sname, sdata in onto["slots"].items():
                dom = sdata.get("domain")
                rng = sdata.get("range")
                if dom in keep_classes and rng in keep_classes:
                    keep_slots[sname] = sdata
            cloned = dict(onto)
            cloned["classes"] = keep_classes
            cloned["slots"] = keep_slots
            cloned["ontology_id"] = f"{oid}_{split}"
            partitioned.append(cloned)
        elif (split == "eval" and oid in EVAL_ONTOLOGY_IDS) or (
            split == "train" and oid not in EVAL_ONTOLOGY_IDS
        ):
            if onto["classes"] or onto["slots"]:
                partitioned.append(onto)
    return partitioned


def _generate_for_partition(
    ontologies: list[dict[str, Any]],
    rng: random.Random,
    target_per_task: int,
) -> list[dict[str, Any]]:
    by_task: dict[str, list[dict[str, Any]]] = {
        "classify_entity_kind": [],
        "select_parent_class": [],
        "validate_domain_range": [],
        "detect_duplicate_concept": [],
        "select_a2ui_widget": [],
    }
    seen_keys: set[str] = set()

    def add_row(rec: dict[str, Any]) -> None:
        key = _state_key(rec)
        if key in seen_keys:
            return
        seen_keys.add(key)
        by_task[rec["task"]].append(rec)

    all_class_items: list[tuple[dict[str, Any], str, dict[str, Any]]] = []
    all_slot_items: list[tuple[dict[str, Any], str, dict[str, Any]]] = []
    all_attr_items: list[tuple[dict[str, Any], str, str, dict[str, Any]]] = []

    for onto in ontologies:
        for cname, cdata in onto["classes"].items():
            all_class_items.append((onto, cname, cdata))
            for aname, adata in (cdata.get("attributes") or {}).items():
                all_attr_items.append((onto, cname, aname, adata))
        for sname, sdata in onto["slots"].items():
            all_slot_items.append((onto, sname, sdata))

    # Fallback synthetic attributes for ontologies without explicit LinkML attributes
    for onto in ontologies:
        if not any(o["ontology_id"] == onto["ontology_id"] for o, _, _, _ in all_attr_items):
            extras = EXTRA_ATTRIBUTES_BY_DOMAIN.get(
                onto["ontology_id"], EXTRA_ATTRIBUTES_BY_DOMAIN["default"]
            )
            class_names = list(onto["classes"].keys())
            if class_names:
                for idx, (aname, arange, adesc) in enumerate(extras):
                    owner = class_names[idx % len(class_names)]
                    all_attr_items.append(
                        (
                            onto,
                            owner,
                            aname,
                            {"name": aname, "range": arange, "required": idx % 2 == 0, "description": adesc},
                        )
                    )

    # 1. classify_entity_kind
    loop_guard = 0
    while len(by_task["classify_entity_kind"]) < target_per_task and loop_guard < target_per_task * 12:
        loop_guard += 1
        bucket = loop_guard % 4
        if bucket == 0 and all_class_items:
            onto, cname, cdata = rng.choice(all_class_items)
            neighbors = [c for c in list(onto["classes"].keys()) if c != cname]
            sample_neighbors = rng.sample(neighbors, k=min(4, len(neighbors)))
            variant_name = cname if loop_guard < len(all_class_items) * 2 else f"{rng.choice(SPECIALIZATION_PREFIXES)}{cname}"
            add_row(
                _make_record(
                    "classify_entity_kind",
                    {
                        "ontology": onto["name"],
                        "candidate_symbol": variant_name,
                        "description": cdata.get("description") or f"Domain entity representing {_split_camel(variant_name)}.",
                        "context_classes": sample_neighbors,
                        "attached_to": None,
                    },
                    {
                        "rationale": f"{variant_name} denotes a standalone domain entity type rather than a field or binary link.",
                        "decision_type": "choice",
                        "choice": "class",
                        "noul_valid": None,
                        "score": None,
                        "confidence": round(rng.uniform(0.86, 0.97), 2),
                        "ui_action": "auto_stage",
                    },
                    onto["ontology_id"],
                )
            )
        elif bucket == 1 and all_attr_items:
            onto, owner, aname, adata = rng.choice(all_attr_items)
            add_row(
                _make_record(
                    "classify_entity_kind",
                    {
                        "ontology": onto["name"],
                        "candidate_symbol": aname,
                        "description": adata.get("description") or f"Scalar {adata.get('range', 'string')} field on {owner}.",
                        "context_classes": [owner],
                        "attached_to": owner,
                        "datatype_hint": adata.get("range", "string"),
                    },
                    {
                        "rationale": f"{aname} captures a scalar {adata.get('range', 'string')} property owned by {owner}.",
                        "decision_type": "choice",
                        "choice": "attribute",
                        "noul_valid": None,
                        "score": None,
                        "confidence": round(rng.uniform(0.86, 0.96), 2),
                        "ui_action": "auto_stage",
                    },
                    onto["ontology_id"],
                )
            )
        elif bucket == 2 and all_slot_items:
            onto, sname, sdata = rng.choice(all_slot_items)
            dom = sdata.get("domain") or "Entity"
            rng_cls = sdata.get("range") or "Entity"
            add_row(
                _make_record(
                    "classify_entity_kind",
                    {
                        "ontology": onto["name"],
                        "candidate_symbol": sname,
                        "description": sdata.get("description") or f"Typed link connecting {dom} to {rng_cls}.",
                        "context_classes": [dom, rng_cls],
                        "domain_hint": dom,
                        "range_hint": rng_cls,
                    },
                    {
                        "rationale": f"{sname} expresses a directional relation linking {dom} to {rng_cls}.",
                        "decision_type": "choice",
                        "choice": "relation",
                        "noul_valid": None,
                        "score": None,
                        "confidence": round(rng.uniform(0.87, 0.97), 2),
                        "ui_action": "auto_stage",
                    },
                    onto["ontology_id"],
                )
            )
        elif all_class_items:
            onto, cname, _ = rng.choice(all_class_items)
            cand_name, ambig_desc = rng.choice(AMBIGUOUS_CANDIDATES)
            best_guess = "attribute" if "Value" in cand_name or "Timestamp" in cand_name else "relation"
            add_row(
                _make_record(
                    "classify_entity_kind",
                    {
                        "ontology": onto["name"],
                        "candidate_symbol": f"{cand_name}_{cname}",
                        "description": f"{ambig_desc} Context class: {cname}.",
                        "context_classes": [cname],
                        "attached_to": cname,
                    },
                    {
                        "rationale": f"{cand_name}_{cname} could be modeled either as a scalar {best_guess} or a reified class.",
                        "decision_type": "choice",
                        "choice": best_guess,
                        "noul_valid": None,
                        "score": None,
                        "confidence": round(rng.uniform(0.45, 0.66), 2),
                        "ui_action": "clarify_entity_kind",
                    },
                    onto["ontology_id"],
                )
            )

    # 2. select_parent_class
    loop_guard = 0
    while len(by_task["select_parent_class"]) < target_per_task and loop_guard < target_per_task * 12:
        loop_guard += 1
        onto = rng.choice(ontologies)
        cnames = list(onto["classes"].keys())
        if len(cnames) < 2:
            continue
        mode = loop_guard % 3
        if mode == 0:
            # Specialization of a real class in this ontology
            base_cls = rng.choice(cnames)
            prefix = rng.choice(SPECIALIZATION_PREFIXES)
            child_cls = f"{prefix}{base_cls}"
            distractors = [c for c in cnames if c != base_cls]
            cand_parents = [base_cls, *rng.sample(distractors, k=min(3, len(distractors)))]
            rng.shuffle(cand_parents)
            add_row(
                _make_record(
                    "select_parent_class",
                    {
                        "ontology": onto["name"],
                        "candidate_class": child_cls,
                        "description": f"Specialized {prefix.lower()} subtype of {_split_camel(base_cls)}.",
                        "candidate_parents": cand_parents,
                    },
                    {
                        "rationale": f"{child_cls} is a direct specialization of {base_cls} among the candidate parents.",
                        "decision_type": "choice",
                        "choice": base_cls,
                        "noul_valid": None,
                        "score": None,
                        "confidence": round(rng.uniform(0.86, 0.96), 2),
                        "ui_action": "auto_stage",
                    },
                    onto["ontology_id"],
                )
            )
        elif mode == 1:
            # Ambiguous dual-parent candidate -> disambiguate_parent
            c1, c2 = rng.sample(cnames, k=2)
            others = [c for c in cnames if c not in (c1, c2)]
            cand_parents = [c1, c2, *rng.sample(others, k=min(2, len(others)))]
            rng.shuffle(cand_parents)
            suffix = rng.choice(["Profile", "Assignment", "Record", "Bridge"])
            child_cls = f"{c1}{c2}{suffix}"
            add_row(
                _make_record(
                    "select_parent_class",
                    {
                        "ontology": onto["name"],
                        "candidate_class": child_cls,
                        "description": f"Bridging concept combining aspects of {c1} and {c2}.",
                        "candidate_parents": cand_parents,
                    },
                    {
                        "rationale": f"{child_cls} overlaps semantically with both {c1} and {c2}; human disambiguation needed.",
                        "decision_type": "choice",
                        "choice": c1,
                        "noul_valid": None,
                        "score": None,
                        "confidence": round(rng.uniform(0.46, 0.67), 2),
                        "ui_action": "disambiguate_parent",
                    },
                    onto["ontology_id"],
                )
            )
        else:
            # Top-level unrelated root class -> NONE
            root_names = ("JurisdictionFramework", "BillingSchedule", "AuditCheck", "TelemetryBuffer", "WeatherCondition")
            child_cls = f"{rng.choice(root_names)}_{loop_guard}"
            cand_parents = rng.sample(cnames, k=min(3, len(cnames)))
            add_row(
                _make_record(
                    "select_parent_class",
                    {
                        "ontology": onto["name"],
                        "candidate_class": child_cls,
                        "description": f"Independent root concept unrelated to {', '.join(cand_parents)}.",
                        "candidate_parents": cand_parents,
                    },
                    {
                        "rationale": f"{child_cls} does not inherit cleanly from any candidate parent; keep as root class.",
                        "decision_type": "choice",
                        "choice": "NONE",
                        "noul_valid": None,
                        "score": None,
                        "confidence": round(rng.uniform(0.85, 0.94), 2),
                        "ui_action": "auto_stage",
                    },
                    onto["ontology_id"],
                )
            )

    # 3. validate_domain_range
    loop_guard = 0
    while len(by_task["validate_domain_range"]) < target_per_task and loop_guard < target_per_task * 12:
        loop_guard += 1
        if not all_slot_items:
            break
        onto, sname, sdata = rng.choice(all_slot_items)
        dom = sdata.get("domain")
        rng_cls = sdata.get("range")
        cnames = list(onto["classes"].keys())
        if not dom or not rng_cls or len(cnames) < 2:
            continue
        variant = loop_guard % 4
        if variant == 0:
            # Valid domain/range (with optional prefix on slot/class to multiply clean diversity)
            add_row(
                _make_record(
                    "validate_domain_range",
                    {
                        "ontology": onto["name"],
                        "slot": sname,
                        "proposed_domain": dom,
                        "proposed_range": rng_cls,
                        "existing_classes": cnames[:6],
                    },
                    {
                        "rationale": f"{sname} semantically connects domain {dom} to range {rng_cls}.",
                        "decision_type": "noul",
                        "choice": None,
                        "noul_valid": True,
                        "score": round(rng.uniform(0.88, 0.98), 2),
                        "confidence": round(rng.uniform(0.88, 0.97), 2),
                        "ui_action": "auto_stage",
                    },
                    onto["ontology_id"],
                )
            )
        elif variant == 1 and dom != rng_cls:
            # Hard negative: swapped domain and range
            add_row(
                _make_record(
                    "validate_domain_range",
                    {
                        "ontology": onto["name"],
                        "slot": sname,
                        "proposed_domain": rng_cls,
                        "proposed_range": dom,
                        "existing_classes": cnames[:6],
                    },
                    {
                        "rationale": f"Domain and range are inverted for {sname}: expected {dom} -> {rng_cls}.",
                        "decision_type": "noul",
                        "choice": None,
                        "noul_valid": False,
                        "score": round(rng.uniform(0.08, 0.24), 2),
                        "confidence": round(rng.uniform(0.86, 0.96), 2),
                        "ui_action": "edit_domain_range",
                    },
                    onto["ontology_id"],
                )
            )
        elif variant == 2:
            # Wrong unrelated domain/range
            others = [c for c in cnames if c not in (dom, rng_cls)]
            if not others:
                continue
            bad_cls = rng.choice(others)
            add_row(
                _make_record(
                    "validate_domain_range",
                    {
                        "ontology": onto["name"],
                        "slot": sname,
                        "proposed_domain": bad_cls,
                        "proposed_range": rng_cls,
                        "existing_classes": cnames[:6],
                    },
                    {
                        "rationale": f"{bad_cls} is an incompatible domain for {sname}; expected {dom}.",
                        "decision_type": "noul",
                        "choice": None,
                        "noul_valid": False,
                        "score": round(rng.uniform(0.10, 0.30), 2),
                        "confidence": round(rng.uniform(0.82, 0.94), 2),
                        "ui_action": "edit_domain_range",
                    },
                    onto["ontology_id"],
                )
            )
        else:
            # Borderline specialized subtype domain/range -> low confidence edit_domain_range
            spec_dom = f"{rng.choice(SPECIALIZATION_PREFIXES)}{dom}"
            add_row(
                _make_record(
                    "validate_domain_range",
                    {
                        "ontology": onto["name"],
                        "slot": sname,
                        "proposed_domain": spec_dom,
                        "proposed_range": rng_cls,
                        "existing_classes": cnames[:6],
                    },
                    {
                        "rationale": f"{spec_dom} is narrower than canonical domain {dom} for {sname}; confirm scope.",
                        "decision_type": "noul",
                        "choice": None,
                        "noul_valid": True,
                        "score": round(rng.uniform(0.55, 0.72), 2),
                        "confidence": round(rng.uniform(0.52, 0.68), 2),
                        "ui_action": "edit_domain_range",
                    },
                    onto["ontology_id"],
                )
            )

    # 4. detect_duplicate_concept
    loop_guard = 0
    while len(by_task["detect_duplicate_concept"]) < target_per_task and loop_guard < target_per_task * 12:
        loop_guard += 1
        onto = rng.choice(ontologies)
        cnames = list(onto["classes"].keys())
        if len(cnames) < 2:
            continue
        mode = loop_guard % 3
        target_cls = rng.choice(cnames)
        sample_existing = [target_cls, *[c for c in rng.sample(cnames, k=min(4, len(cnames))) if c != target_cls]]
        if mode == 0:
            # Distinct valid new specialization
            cand = f"{rng.choice(SPECIALIZATION_PREFIXES)}{target_cls}"
            add_row(
                _make_record(
                    "detect_duplicate_concept",
                    {
                        "ontology": onto["name"],
                        "candidate_concept": cand,
                        "candidate_description": f"Specialized sub-concept distinct from {target_cls}.",
                        "existing_concepts": sample_existing,
                    },
                    {
                        "rationale": f"{cand} adds a distinct specialization not already covered by {target_cls}.",
                        "decision_type": "noul",
                        "choice": None,
                        "noul_valid": True,
                        "score": round(rng.uniform(0.08, 0.24), 2),
                        "confidence": round(rng.uniform(0.86, 0.96), 2),
                        "ui_action": "auto_stage",
                    },
                    onto["ontology_id"],
                )
            )
        elif mode == 1:
            # Near-duplicate paraphrase -> noul_valid=False, resolve_duplicate
            if loop_guard % 2 == 0:
                dup_name = f"{target_cls}{rng.choice(DUPLICATE_SUFFIXES)}"
            else:
                dup_name = f"{rng.choice(DUPLICATE_PREFIXES)}{target_cls}"
            desc = onto["classes"][target_cls].get("description") or _split_camel(target_cls)
            add_row(
                _make_record(
                    "detect_duplicate_concept",
                    {
                        "ontology": onto["name"],
                        "candidate_concept": dup_name,
                        "candidate_description": desc,
                        "existing_concepts": sample_existing,
                    },
                    {
                        "rationale": f"{dup_name} paraphrases existing class {target_cls} with identical scope.",
                        "decision_type": "noul",
                        "choice": None,
                        "noul_valid": False,
                        "score": round(rng.uniform(0.82, 0.96), 2),
                        "confidence": round(rng.uniform(0.85, 0.95), 2),
                        "ui_action": "resolve_duplicate",
                    },
                    onto["ontology_id"],
                )
            )
        else:
            # Borderline overlap -> uncertain resolve_duplicate
            cand = f"{target_cls}View"
            add_row(
                _make_record(
                    "detect_duplicate_concept",
                    {
                        "ontology": onto["name"],
                        "candidate_concept": cand,
                        "candidate_description": f"Operational perspective or subset of {target_cls}.",
                        "existing_concepts": sample_existing,
                    },
                    {
                        "rationale": f"{cand} partially overlaps with {target_cls}; confirm merge vs new class.",
                        "decision_type": "noul",
                        "choice": None,
                        "noul_valid": True,
                        "score": round(rng.uniform(0.50, 0.68), 2),
                        "confidence": round(rng.uniform(0.48, 0.66), 2),
                        "ui_action": "resolve_duplicate",
                    },
                    onto["ontology_id"],
                )
            )

    # 5. select_a2ui_widget
    loop_guard = 0
    while len(by_task["select_a2ui_widget"]) < target_per_task and loop_guard < target_per_task * 12:
        loop_guard += 1
        onto = rng.choice(ontologies)
        cnames = list(onto["classes"].keys())
        if len(cnames) < 2:
            continue
        case_idx = loop_guard % 5
        base_cls = rng.choice(cnames)
        if case_idx == 0:
            widget = "auto_stage"
            conf = round(rng.uniform(0.88, 0.97), 2)
            proposal = {"op": "create_class", "name": f"{rng.choice(SPECIALIZATION_PREFIXES)}{base_cls}", "is_a": base_cls}
            signals = {"duplicate_risk": 0.12, "parent_ambiguity": 0.08, "domain_range_valid": True, "kind_confidence": 0.95}
            rationale = "All LinkML constraints, kind checks, and uniqueness signals pass with high confidence."
        elif case_idx == 1:
            widget = "disambiguate_parent"
            conf = round(rng.uniform(0.76, 0.92), 2)
            c2 = rng.choice([c for c in cnames if c != base_cls])
            proposal = {"op": "create_class", "name": f"{base_cls}{c2}Link", "candidate_parents": [base_cls, c2]}
            signals = {"duplicate_risk": 0.15, "parent_ambiguity": 0.78, "domain_range_valid": True, "kind_confidence": 0.91}
            rationale = f"Multiple plausible parents ({base_cls}, {c2}) require interactive parent selection."
        elif case_idx == 2:
            widget = "edit_domain_range"
            conf = round(rng.uniform(0.78, 0.93), 2)
            c2 = rng.choice([c for c in cnames if c != base_cls])
            proposal = {"op": "create_relation", "name": f"links{base_cls}", "domain": c2, "range": base_cls}
            signals = {"duplicate_risk": 0.10, "parent_ambiguity": 0.05, "domain_range_valid": False, "kind_confidence": 0.92}
            rationale = "Proposed domain and range conflict with existing slot constraints; open editor."
        elif case_idx == 3:
            widget = "resolve_duplicate"
            conf = round(rng.uniform(0.78, 0.93), 2)
            proposal = {"op": "create_class", "name": f"{base_cls}Record", "existing_match": base_cls}
            signals = {"duplicate_risk": 0.87, "parent_ambiguity": 0.12, "domain_range_valid": True, "kind_confidence": 0.90}
            rationale = f"High duplication risk against existing class {base_cls}; show duplicate resolution card."
        else:
            widget = "clarify_entity_kind"
            conf = round(rng.uniform(0.75, 0.91), 2)
            proposal = {"op": "add_symbol", "name": f"statusOf{base_cls}", "attached_to": base_cls}
            signals = {"duplicate_risk": 0.18, "parent_ambiguity": 0.15, "domain_range_valid": True, "kind_confidence": 0.49}
            rationale = "Entity kind between scalar attribute and object relation is ambiguous; ask user to clarify."

        add_row(
            _make_record(
                "select_a2ui_widget",
                {
                    "ontology": onto["name"],
                    "proposal": proposal,
                    "signals": signals,
                },
                {
                    "rationale": rationale,
                    "decision_type": "choice",
                    "choice": widget,
                    "noul_valid": None,
                    "score": None,
                    "confidence": conf,
                    "ui_action": widget,
                },
                onto["ontology_id"],
            )
        )

    combined: list[dict[str, Any]] = []
    for task_rows in by_task.values():
        combined.extend(task_rows[:target_per_task])
    rng.shuffle(combined)
    return combined


def generate_datasets(
    ontologies_dir: Path = ONTOLOGIES_DIR,
    train_out: Path = DEFAULT_TRAIN_OUT,
    eval_out: Path = DEFAULT_EVAL_OUT,
    train_per_task: int = 240,
    eval_per_task: int = 36,
    seed: int = 42,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Generate zero-leakage train perturbations and held-out eval JSONL files."""
    ontologies = [
        json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(ontologies_dir.glob("*.json"))
        if path.name != "manifest.json"
    ]
    if not ontologies:
        raise RuntimeError(f"No ontology JSON files found in {ontologies_dir}. Run extract_repo_ontologies.py first.")

    rng = random.Random(seed)
    train_ontos = _extract_partition(ontologies, "train")
    eval_ontos = _extract_partition(ontologies, "eval")

    train_rows = _generate_for_partition(train_ontos, rng, train_per_task)
    eval_rows = _generate_for_partition(eval_ontos, rng, eval_per_task)

    train_keys = {_state_key(r) for r in train_rows}
    eval_rows = [r for r in eval_rows if _state_key(r) not in train_keys]

    train_out.parent.mkdir(parents=True, exist_ok=True)
    eval_out.parent.mkdir(parents=True, exist_ok=True)

    with train_out.open("w", encoding="utf-8") as handle:
        for row in train_rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    with eval_out.open("w", encoding="utf-8") as handle:
        for row in eval_rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    return train_rows, eval_rows


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate LinkML ontology perturbations and held-out eval split.")
    parser.add_argument("--ontologies-dir", type=Path, default=ONTOLOGIES_DIR)
    parser.add_argument("--train-out", type=Path, default=DEFAULT_TRAIN_OUT)
    parser.add_argument("--eval-out", type=Path, default=DEFAULT_EVAL_OUT)
    parser.add_argument("--train-per-task", type=int, default=240)
    parser.add_argument("--eval-per-task", type=int, default=36)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    train_rows, eval_rows = generate_datasets(
        ontologies_dir=args.ontologies_dir,
        train_out=args.train_out,
        eval_out=args.eval_out,
        train_per_task=args.train_per_task,
        eval_per_task=args.eval_per_task,
        seed=args.seed,
    )
    print(f"Generated {len(train_rows)} train perturbations -> {args.train_out}")
    print(f"Generated {len(eval_rows)} held-out eval rows -> {args.eval_out}")


if __name__ == "__main__":
    main()
