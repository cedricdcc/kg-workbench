# Adding & Editing Jev-LinkML Training Data

This guide explains how to add, edit, validate, and retrain on new cases for the **Jev-LinkML** decision model without breaking schema consistency or leaking into the held-out evaluation set.

---

## 1. Record Contract & Consistency Rules

Every training file (`seed_gold.jsonl`, `synthetic_batches/*.jsonl`, `sandbox_feedback.jsonl`) uses **one JSON object per line (JSONL)** with three top-level keys:

```json
{
  "task": "classify_entity_kind | select_parent_class | validate_domain_range | detect_duplicate_concept | select_a2ui_widget",
  "state": { "...compact LinkML neighborhood (<250 tokens)..." },
  "target_output": {
    "rationale": "One concise sentence (1..240 chars).",
    "decision_type": "choice | noul",
    "choice": "string or null",
    "noul_valid": true,
    "score": 0.91,
    "confidence": 0.90,
    "ui_action": "auto_stage | disambiguate_parent | edit_domain_range | resolve_duplicate | clarify_entity_kind"
  }
}
```

[decision_schema.py](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/schemas/decision_schema.py) (`validate_training_record`) enforces **7 strict rules** during `merge_and_filter.py`:

1. **`classify_entity_kind`:** `decision_type = "choice"`, `choice` in `["class", "attribute", "relation"]`, `noul_valid = null`, `score = null`.
2. **`select_parent_class`:** `state.candidate_parents` MUST be a `list[str]`; `decision_type = "choice"`, `choice` MUST be in `state.candidate_parents` or `"NONE"`, `noul_valid = null`, `score = null`.
3. **`validate_domain_range`:** `decision_type = "noul"`, `noul_valid` is `true`/`false`, `score` is a float `0.0..1.0`, `choice = null`.
4. **`detect_duplicate_concept`:** `decision_type = "noul"`, `noul_valid` is `true` (distinct/safe) or `false` (duplicate), `score` is duplication risk `0.0..1.0`, `choice = null`.
5. **`select_a2ui_widget`:** `decision_type = "choice"`, `choice` MUST equal `ui_action` (one of the 5 `ui_action` values), `noul_valid = null`, `score = null`.
6. **No unsafe `auto_stage`:** `ui_action = "auto_stage"` is **rejected** if `noul_valid === false` OR `confidence < 0.70`.
7. **Compactness:** `rationale` must be non-empty and `<= 240` characters; keep `state` focused on the candidate symbol and its 1-hop neighbors so sequences stay well within `max_seq_len = 2048`.

---

## 2. Copy-Pasteable Templates (All 5 Tasks)

<details>
<summary>Template 1 — classify_entity_kind</summary>

```json
{
  "task": "classify_entity_kind",
  "state": {
    "ontology": "MyOntology",
    "candidate_symbol": "CalibrationEvent",
    "description": "Scheduled event adjusting sensor zero-offset.",
    "context_classes": ["Sensor", "Procedure"]
  },
  "target_output": {
    "rationale": "CalibrationEvent represents a scheduled domain activity rather than a scalar attribute or binary link.",
    "decision_type": "choice",
    "choice": "class",
    "noul_valid": null,
    "score": null,
    "confidence": 0.93,
    "ui_action": "auto_stage"
  }
}
```

</details>

<details>
<summary>Template 2 — select_parent_class</summary>

```json
{
  "task": "select_parent_class",
  "state": {
    "ontology": "MyOntology",
    "candidate_class": "ThermalCamera",
    "description": "Infrared imaging sensor measuring surface temperature.",
    "candidate_parents": ["Sensor", "Actuator", "Platform"]
  },
  "target_output": {
    "rationale": "ThermalCamera is a sensing device subtype of Sensor.",
    "decision_type": "choice",
    "choice": "Sensor",
    "noul_valid": null,
    "score": null,
    "confidence": 0.92,
    "ui_action": "auto_stage"
  }
}
```

</details>

<details>
<summary>Template 3 — validate_domain_range (Valid vs. Invalid)</summary>

```json
{
  "task": "validate_domain_range",
  "state": {
    "ontology": "MyOntology",
    "slot": "issuedBy",
    "proposed_domain": "Organization",
    "proposed_range": "Invoice",
    "existing_classes": ["Invoice", "Organization", "Person"]
  },
  "target_output": {
    "rationale": "Domain and range are inverted: an Invoice is issuedBy an Organization, not vice versa.",
    "decision_type": "noul",
    "choice": null,
    "noul_valid": false,
    "score": 0.14,
    "confidence": 0.91,
    "ui_action": "edit_domain_range"
  }
}
```

</details>

<details>
<summary>Template 4 — detect_duplicate_concept</summary>

```json
{
  "task": "detect_duplicate_concept",
  "state": {
    "ontology": "MyOntology",
    "candidate_concept": "VendorOrganization",
    "candidate_description": "External company supplying goods or services.",
    "existing_concepts": ["Supplier", "Invoice", "Contract"]
  },
  "target_output": {
    "rationale": "VendorOrganization duplicates the existing Supplier class in scope and meaning.",
    "decision_type": "noul",
    "choice": null,
    "noul_valid": false,
    "score": 0.89,
    "confidence": 0.88,
    "ui_action": "resolve_duplicate"
  }
}
```

</details>

<details>
<summary>Template 5 — select_a2ui_widget</summary>

```json
{
  "task": "select_a2ui_widget",
  "state": {
    "ontology": "MyOntology",
    "proposal": {
      "op": "create_class",
      "name": "InvoiceLine",
      "candidate_parents": ["DocumentItem", "FinancialEntry"]
    },
    "signals": {
      "duplicate_risk": 0.12,
      "parent_ambiguity": 0.79,
      "domain_range_valid": true,
      "kind_confidence": 0.94
    }
  },
  "target_output": {
    "rationale": "High parent ambiguity between DocumentItem and FinancialEntry requires parent disambiguation.",
    "decision_type": "choice",
    "choice": "disambiguate_parent",
    "noul_valid": null,
    "score": null,
    "confidence": 0.87,
    "ui_action": "disambiguate_parent"
  }
}
```

</details>

---

## 3. Four Ways to Add or Edit Training Cases

### Workflow 1: Interactive Sandbox Feedback (`2x` weight)

Best for fixing mistakes you spot while testing live predictions (especially `validate_domain_range` edge cases).

1. Open the sandbox (`http://127.0.0.1:8765`).
2. Select a preset or paste custom JSON into **State JSON**, pick the **Decision Task**, and click **Run Decision**.
3. Click **Accept & Log Gold Row** or pick the right choice / toggle override and click **Save Selected Override**.
4. Rows append directly to `ml/jev/data/sandbox_feedback.jsonl` and are automatically weighted `2x` during `merge_and_filter.py`.

### Workflow 2: Edit or Append Gold Anchor Cases (`3x` weight)

Best for high-priority schema conventions specific to your ontologies.

1. Open [seed_gold.jsonl](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/data/seed_gold.jsonl).
2. Edit existing lines or append new JSONL lines following the templates above.
3. `merge_and_filter.py` weights every valid row in `seed_gold.jsonl` at `3x` in the training split (never duplicated into `val.jsonl`).

### Workflow 3: Add Custom Domain LinkML Ontologies (`ml/jev/data/raw/`)

Best when onboarding a whole new domain ontology.

1. Drop any `.yaml` or `.yml` LinkML ontology file into `ml/jev/data/raw/`.
2. Re-extract and regenerate perturbations:
   ```powershell
   python ml/jev/scripts/extract_repo_ontologies.py
   python ml/jev/scripts/generate_perturbations.py
   ```
   _(New `.yaml` files placed in `ml/jev/data/raw/` are automatically routed to the training partition by `generate_perturbations.py` unless added to `EVAL_ONTOLOGY_IDS`.)_

### Workflow 4: Add Targeted Synthetic Batches (`ml/jev/data/synthetic_batches/`)

Best for boosting a specific weak task (for example, adding 200 more `validate_domain_range` hard negatives).

1. Write a new `.jsonl` file inside `ml/jev/data/synthetic_batches/` (e.g., `batch_11_domain_range_hard.jsonl`) manually or via [distill_api.py](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/scripts/distill_api.py).
2. Also see the Workbench Track B export route (`/api/ontology/decision-feedback/export`) to export real user overrides from PostgreSQL straight into `ml/jev/data/synthetic_batches/workbench_feedback.jsonl`.

---

## 4. Validate, Merge, Retrain & Re-Evaluate Checklist

1. **Validate all rows & rebuild splits** (invalid/contradictory rows and any `eval_holdout.jsonl` overlap are automatically dropped and reported in `drops`):

   ```powershell
   python ml/jev/scripts/merge_and_filter.py
   python -m unittest discover -s ml/jev/tests -v
   ```

   Check `ml/jev/data/splits/dataset_stats.json` to confirm `drops` has zero unexpected schema errors.

2. **Retrain LoRA on AMD RX 7900 XTX in WSL2 Ubuntu:**

   ```powershell
   wsl -d Ubuntu -u root -- env HSA_ENABLE_DXG_DETECTION=1 ROCPROFILER_REGISTER_ENABLED=0 LD_LIBRARY_PATH=/usr/lib/wsl/lib:/opt/rocm/lib bash -lc "cd /mnt/c/Users/cedri/Documents/github/kg-workbench && /root/venvs/jev-rocm/bin/python -u ml/jev/training/train_lora.py --base-model Qwen/Qwen3-1.7B --epochs 3"
   ```

3. **Re-merge HF weights & re-quantize `Q4_K_M` GGUF:**

   ```powershell
   wsl -d Ubuntu -u root -- bash -lc "cd /mnt/c/Users/cedri/Documents/github/kg-workbench && /root/venvs/jev-rocm/bin/python ml/jev/training/merge_lora.py"
   wsl -d Ubuntu -u root -- /root/venvs/jev-rocm/bin/python /opt/llama.cpp/convert_hf_to_gguf.py /mnt/c/Users/cedri/Documents/github/kg-workbench/ml/jev/artifacts/merged_hf --outfile /tmp/jev-ontology-f16.gguf --outtype f16
   wsl -d Ubuntu -u root -- /opt/llama.cpp/build/bin/llama-quantize /tmp/jev-ontology-f16.gguf /mnt/c/Users/cedri/Documents/github/kg-workbench/ml/jev/models/jev-ontology-q4_k_m.gguf Q4_K_M
   wsl -d Ubuntu -u root -- rm -f /tmp/jev-ontology-f16.gguf
   ```

4. **Restart `llama-server` & verify on `eval_holdout.jsonl`:**
   ```powershell
   python ml/jev/eval/evaluate.py --endpoint http://127.0.0.1:8089/v1 --model jev-ontology-q4_k_m.gguf
   ```
