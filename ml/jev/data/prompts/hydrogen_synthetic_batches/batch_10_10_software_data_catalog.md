# Hydrogen Synthetic Batch 10/10 — 10_software_data_catalog

Use **Gemini 4 Hydrogen** to generate **200 diverse JSONL training rows** and save them to:
`ml/jev/data/synthetic_batches/batch_10_10_software_data_catalog.jsonl`

## Target Domain

Data catalogs, API endpoints, schema versions, microservice dependencies, and ownership registries

## Quota (200 rows total)

- `classify_entity_kind`: 40 rows (mix of classes, scalar attributes, object relations, and ~12 ambiguous nominalizations triggering `clarify_entity_kind`)
- `select_parent_class`: 40 rows (mix of valid `is_a`, `NONE` root classes, and ~12 dual-parent ambiguities triggering `disambiguate_parent`)
- `validate_domain_range`: 40 rows (valid slots, inverted domain/range hard negatives, incompatible types, and borderline subtype scopes triggering `edit_domain_range`)
- `detect_duplicate_concept`: 40 rows (distinct specializations with `noul_valid=true`, synonym/prefix/suffix duplicates with `noul_valid=false`, and partial overlaps triggering `resolve_duplicate`)
- `select_a2ui_widget`: 40 rows (balanced across all 5 `ui_action` targets)

## Output Contract

Each line MUST be a single valid JSON object (no markdown fences, no commentary) with shape:

```json
{
  "task": "<one of: classify_entity_kind, select_parent_class, validate_domain_range, detect_duplicate_concept, select_a2ui_widget>",
  "state": { "...compact LinkML subgraph & candidate context..." },
  "target_output": {
    "rationale": "<1 concise sentence <= 200 chars>",
    "decision_type": "<choice | noul>",
    "choice": "<string or null>",
    "noul_valid": "<true | false | null>",
    "score": "<float 0.0..1.0 or null>",
    "confidence": "<float 0.0..1.0>",
    "ui_action": "<one of: auto_stage, disambiguate_parent, edit_domain_range, resolve_duplicate, clarify_entity_kind>"
  }
}
```

### Strict Consistency Rules (Rows violating these are rejected automatically)

1. `classify_entity_kind`: `decision_type="choice"`, `choice` in `["class","attribute","relation"]`, `noul_valid=null`, `score=null`.
2. `select_parent_class`: `state.candidate_parents` MUST be a list of strings; `decision_type="choice"`, `choice` MUST be in `state.candidate_parents` or `"NONE"`, `noul_valid=null`, `score=null`.
3. `validate_domain_range`: `decision_type="noul"`, `noul_valid` is boolean, `score` is float `0.0..1.0`, `choice=null`.
4. `detect_duplicate_concept`: `decision_type="noul"`, `noul_valid=true` when SAFE/DISTINCT (`score` low duplication risk) and `false` when DUPLICATE (`score` high duplication risk), `choice=null`.
5. `select_a2ui_widget`: `decision_type="choice"`, `choice` MUST equal `ui_action`, `noul_valid=null`, `score=null`.
6. NEVER output `ui_action="auto_stage"` if `noul_valid=false` OR `confidence < 0.70`.
7. Keep `state` compact (< 250 tokens) with local neighborhood only.

Ensure every row has unique concepts/states within this batch. Output ONLY 200 valid JSONL lines.
