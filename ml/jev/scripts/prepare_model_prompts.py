"""Generate structured prompt packs for Carbon High (gold seed) and Hydrogen (synthetic batches)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.jev.schemas import DECISION_TASKS, TASK_SPECS, UI_ACTIONS  # noqa: E402

ONTOLOGIES_DIR = REPO_ROOT / "ml" / "jev" / "data" / "ontologies"
PROMPTS_DIR = REPO_ROOT / "ml" / "jev" / "data" / "prompts"

HYDROGEN_DOMAINS: list[tuple[str, str]] = [
    ("01_nuclear_industrial", "Nuclear decommissioning, industrial plant maintenance, assets, safety barriers, and waste tracking"),
    ("02_sensors_iot", "Industrial IoT sensors, telemetry streams, calibration procedures, actuators, and anomaly events"),
    ("03_healthcare_clinical", "Clinical trials, patient encounters, diagnoses, lab observations, medications, and HIPAA provenance"),
    ("04_finance_invoicing", "Procurement, invoices, purchase orders, ledger accounts, tax jurisdictions, and payment settlements"),
    ("05_supply_chain", "Shipments, warehouses, customs clearance, cold-chain monitoring, suppliers, and bills of lading"),
    ("06_research_provenance", "Scientific datasets, experimental runs, software artifacts, citations, and W3C PROV-O workflows"),
    ("07_regulatory_legal", "Compliance obligations, audits, permits, policy clauses, exceptions, and enforcement actions"),
    ("08_org_hr_roles", "Organizations, departments, reporting lines, role assignments, permissions, and project teams"),
    ("09_geospatial_env", "Facilities, geographic regions, environmental monitoring zones, sampling stations, and soil/water assays"),
    ("10_software_data_catalog", "Data catalogs, API endpoints, schema versions, microservice dependencies, and ownership registries"),
]


def _load_ontology_excerpts(ontologies_dir: Path) -> str:
    lines: list[str] = []
    for path in sorted(ontologies_dir.glob("*.json")):
        if path.name == "manifest.json":
            continue
        onto = json.loads(path.read_text(encoding="utf-8"))
        # Skip held-out eval ontologies from training prompt excerpts to prevent leakage
        if onto["ontology_id"] in {"sosa", "org", "dcat"}:
            continue
        cls_names = list(onto.get("classes", {}).keys())[:10]
        slot_summaries = [
            f"{s['name']}({s.get('domain')}->{s.get('range')})"
            for s in list(onto.get("slots", {}).values())[:8]
        ]
        lines.append(f"- **{onto['name']}**: classes={cls_names}; slots={slot_summaries}")
    return "\n".join(lines)


def _common_contract_section() -> str:
    schema_lines = [
        "Each line MUST be a single valid JSON object (no markdown fences, no commentary) with shape:",
        "```json",
        '{',
        '  "task": "<one of: ' + ", ".join(DECISION_TASKS) + '>",',
        '  "state": { "...compact LinkML subgraph & candidate context..." },',
        '  "target_output": {',
        '    "rationale": "<1 concise sentence <= 200 chars>",',
        '    "decision_type": "<choice | noul>",',
        '    "choice": "<string or null>",',
        '    "noul_valid": "<true | false | null>",',
        '    "score": "<float 0.0..1.0 or null>",',
        '    "confidence": "<float 0.0..1.0>",',
        '    "ui_action": "<one of: ' + ", ".join(UI_ACTIONS) + '>"',
        '  }',
        '}',
        "```",
        "",
        "### Strict Consistency Rules (Rows violating these are rejected automatically)",
        "1. `classify_entity_kind`: `decision_type=\"choice\"`, `choice` in `[\"class\",\"attribute\",\"relation\"]`, `noul_valid=null`, `score=null`.",
        "2. `select_parent_class`: `state.candidate_parents` MUST be a list of strings; `decision_type=\"choice\"`, `choice` MUST be in `state.candidate_parents` or `\"NONE\"`, `noul_valid=null`, `score=null`.",
        "3. `validate_domain_range`: `decision_type=\"noul\"`, `noul_valid` is boolean, `score` is float `0.0..1.0`, `choice=null`.",
        "4. `detect_duplicate_concept`: `decision_type=\"noul\"`, `noul_valid=true` when SAFE/DISTINCT (`score` low duplication risk) and `false` when DUPLICATE (`score` high duplication risk), `choice=null`.",
        "5. `select_a2ui_widget`: `decision_type=\"choice\"`, `choice` MUST equal `ui_action`, `noul_valid=null`, `score=null`.",
        "6. NEVER output `ui_action=\"auto_stage\"` if `noul_valid=false` OR `confidence < 0.70`.",
        "7. Keep `state` compact (< 250 tokens) with local neighborhood only.",
    ]
    return "\n".join(schema_lines)


def write_prompts(
    ontologies_dir: Path = ONTOLOGIES_DIR,
    prompts_dir: Path = PROMPTS_DIR,
) -> dict[str, Any]:
    prompts_dir.mkdir(parents=True, exist_ok=True)
    batches_dir = prompts_dir / "hydrogen_synthetic_batches"
    batches_dir.mkdir(parents=True, exist_ok=True)

    excerpts = _load_ontology_excerpts(ontologies_dir)
    contract = _common_contract_section()

    carbon_prompt = f"""# Carbon High Gold-Standard Seed Generation Prompt (45 Rows)

Use **Gemini 4 Carbon (High)** to generate **45 gold-standard JSONL rows** and save the raw JSONL output to:
`ml/jev/data/seed_gold.jsonl`

## Goal
Produce subtle, realistic, high-signal LinkML ontology judgment examples grounded in `kg-workbench` schemas. These 45 examples act as the gold anchor for student calibration and A2UI escalation behavior.

## Distribution Requirements
Generate **9 examples for each of the 5 tasks** (45 rows total):
- ~55% clear high-confidence `auto_stage` decisions (`confidence` 0.85–0.98)
- ~45% realistic ambiguous, hard-negative, or boundary cases that MUST trigger one of the 4 A2UI review actions (`disambiguate_parent`, `edit_domain_range`, `resolve_duplicate`, `clarify_entity_kind`) with calibrated confidence (`0.42–0.69` for uncertain choices, or `0.80–0.95` when clearly detecting an invalid/duplicate proposal).

## Grounding Excerpts from `kg-workbench` (Train Split Only)
{excerpts}

## Output Contract
{contract}

Output ONLY the 45 JSONL lines.
"""
    carbon_path = prompts_dir / "carbon_high_gold_prompt.md"
    carbon_path.write_text(carbon_prompt, encoding="utf-8")

    batch_paths: list[Path] = []
    for idx, (slug, domain_desc) in enumerate(HYDROGEN_DOMAINS, start=1):
        batch_file = batches_dir / f"batch_{idx:02d}_{slug}.md"
        out_jsonl = f"ml/jev/data/synthetic_batches/batch_{idx:02d}_{slug}.jsonl"
        prompt_text = f"""# Hydrogen Synthetic Batch {idx:02d}/10 — {slug}

Use **Gemini 4 Hydrogen** to generate **200 diverse JSONL training rows** and save them to:
`{out_jsonl}`

## Target Domain
{domain_desc}

## Quota (200 rows total)
- `classify_entity_kind`: 40 rows (mix of classes, scalar attributes, object relations, and ~12 ambiguous nominalizations triggering `clarify_entity_kind`)
- `select_parent_class`: 40 rows (mix of valid `is_a`, `NONE` root classes, and ~12 dual-parent ambiguities triggering `disambiguate_parent`)
- `validate_domain_range`: 40 rows (valid slots, inverted domain/range hard negatives, incompatible types, and borderline subtype scopes triggering `edit_domain_range`)
- `detect_duplicate_concept`: 40 rows (distinct specializations with `noul_valid=true`, synonym/prefix/suffix duplicates with `noul_valid=false`, and partial overlaps triggering `resolve_duplicate`)
- `select_a2ui_widget`: 40 rows (balanced across all 5 `ui_action` targets)

## Output Contract
{contract}

Ensure every row has unique concepts/states within this batch. Output ONLY 200 valid JSONL lines.
"""
        batch_file.write_text(prompt_text, encoding="utf-8")
        batch_paths.append(batch_file)

    return {"carbon_prompt": carbon_path, "hydrogen_batches": batch_paths}


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare Carbon High & Hydrogen prompt packs.")
    parser.add_argument("--ontologies-dir", type=Path, default=ONTOLOGIES_DIR)
    parser.add_argument("--prompts-dir", type=Path, default=PROMPTS_DIR)
    args = parser.parse_args()

    result = write_prompts(args.ontologies_dir, args.prompts_dir)
    print(f"Carbon High prompt: {result['carbon_prompt']}")
    print(f"Hydrogen batch prompts: {len(result['hydrogen_batches'])} files in {args.prompts_dir / 'hydrogen_synthetic_batches'}")


if __name__ == "__main__":
    main()
