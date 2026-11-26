# Jev-LinkML Sandbox & Dataset Cases Reference

Comprehensive guide to the local **Jev-LinkML** interactive test sandbox, all training and held-out cases built in Track A, and the baseline evaluation metrics of `jev-ontology-q4_k_m.gguf`.

---

## 1. Sandbox Architecture & Startup

The sandbox provides a zero-dependency web UI and HTTP API for testing calibrated System-1 LinkML decisions, adjusting confidence gating thresholds, previewing declarative **A2UI** review cards, and collecting human accept/override feedback.

### Runtime Topology

- **Local Inference Server (`llama-server`):** Serves [jev-ontology-q4_k_m.gguf](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/models/jev-ontology-q4_k_m.gguf) (`1,050.43 MiB`, `Q4_K_M`, context `-c 2048`) on `http://127.0.0.1:8089/v1` with `--reasoning off --reasoning-budget 0` so Qwen3 emits compact JSON directly without `<think>` tokens.
- **Sandbox HTTP Server & UI ([server.py](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/sandbox/server.py), [index.html](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/sandbox/index.html)):** Runs on `http://127.0.0.1:8765`, enforcing [decision_schema.json](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/schemas/decision_schema.json) grammar (`json_schema` strict mode) and requesting `logprobs: true, top_logprobs: 5`.

### Startup Commands

**Option A — WSL2 Native `llama-server` + Sandbox (No Docker required):**

```powershell
# Terminal 1: Start llama-server on CPU (8 threads, -c 2048)
wsl -d Ubuntu -u root -- /opt/llama.cpp/build/bin/llama-server `
  -m /mnt/c/Users/cedri/Documents/github/kg-workbench/ml/jev/models/jev-ontology-q4_k_m.gguf `
  -c 2048 --threads 8 --host 0.0.0.0 --port 8089 --reasoning off --reasoning-budget 0

# Terminal 2: Start Sandbox UI
python ml/jev/sandbox/server.py --port 8765 --model-url http://127.0.0.1:8089/v1
```

**Option B — Docker `llama.cpp:server` + Sandbox:**

```powershell
.\ml\jev\training\serve_local_gguf.ps1
python ml/jev/sandbox/server.py --port 8765 --model-url http://127.0.0.1:8089/v1
```

**Option C — Offline Deterministic Heuristic Mock Mode:**

```powershell
python ml/jev/sandbox/server.py --mock
```

Open `http://127.0.0.1:8765` in your browser.

---

## 2. Sandbox HTTP API & Confidence Gating

| Endpoint        | Method | Purpose                                                                                                                                                |
| --------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`             | `GET`  | Serves the offline-capable dark-mode UI (`index.html`).                                                                                                |
| `/api/health`   | `GET`  | Pings `<model-url>/models`, returns `live_server_reachable`, loaded model IDs, and `feedback_count`.                                                   |
| `/api/presets`  | `GET`  | Loads up to 4 representative cases per task from `seed_gold.jsonl` and `eval_holdout.jsonl`.                                                           |
| `/api/decide`   | `POST` | Evaluates `{ task, state, endpoint, threshold, use_mock }`, runs `validate_decision_output`, computes `logprob_confidence`, and builds `a2ui_surface`. |
| `/api/feedback` | `POST` | Validates `{ task, state, target_output }` and appends to `ml/jev/data/sandbox_feedback.jsonl`.                                                        |

### Threshold Gating & Simulated A2UI Surfaces

The sandbox compares the model's `ui_action`, `noul_valid`, and `confidence` against the UI **Auto-Stage Threshold** slider (default `0.85`). If `ui_action == "auto_stage"` but `confidence < threshold` or `noul_valid === false`, `build_a2ui_preview` automatically escalates to the task's fallback review surface:

| `effective_ui_action` | Surface ID                 | Interactive Behavior in Sandbox                                                                                                                              |
| --------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auto_stage`          | `jev_auto_stage`           | Green border, confidence badge (`Confidence >= threshold`), **Apply to Graph** / **Undo** preview.                                                           |
| `disambiguate_parent` | `a2ui_disambiguate_parent` | Selectable parent chips (`candidate_parents` + `NONE`) with recommended option highlighted.                                                                  |
| `edit_domain_range`   | `a2ui_edit_domain_range`   | Displays conflicting `slot`, `proposedDomain -> proposedRange`, and validity score.                                                                          |
| `resolve_duplicate`   | `a2ui_resolve_duplicate`   | Displays duplication risk score alongside existing concepts and resolution choices (`Reuse Existing Class`, `Add as Subclass (is_a)`, `Keep Both Distinct`). |
| `clarify_entity_kind` | `a2ui_clarify_entity_kind` | Selectable `class` / `attribute` / `relation` chips with recommended choice pre-selected.                                                                    |
| `review_cq_hops`      | `a2ui_review_cq_hops`      | Displays multi-hop CQ graph pattern chain with actions (`Keep Proposed Hops`, `Auto-Chain Disconnected Hops`, `Drop Incomplete Hops`).                       |
| `align_standard`      | `a2ui_align_standard`      | Lists candidate `ohi.dev` & user-added standard CURIEs (`<curie>`, `subClassOf:<curie>`, `NONE`).                                                            |

---

## 3. Complete Inventory of All Cases Built

### 3.1 Source LinkML Ontologies Extracted (11 Total)

Extracted by [extract_repo_ontologies.py](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/scripts/extract_repo_ontologies.py) into `ml/jev/data/ontologies/`:

| Ontology ID                             | Origin                    | Classes | Slots | Attributes | Partition                                                              |
| --------------------------------------- | ------------------------- | ------: | ----: | ---------: | ---------------------------------------------------------------------- |
| `nuclear_decommissioning_test_ontology` | `supabase/seed.sql`       |      26 |    24 |         37 | Split (`waste_management` held out for Eval; other 4 subsets in Train) |
| `prov_o`                                | `builtin-publications.ts` |       3 |     3 |          0 | Train                                                                  |
| `skos`                                  | `builtin-publications.ts` |       3 |     3 |          0 | Train                                                                  |
| `dcterms`                               | `builtin-publications.ts` |       3 |     3 |          0 | Train                                                                  |
| `dcterms_2012`                          | `builtin-publications.ts` |       1 |     0 |          0 | Train                                                                  |
| `ssn`                                   | `builtin-publications.ts` |       3 |     1 |          0 | Train                                                                  |
| `foaf`                                  | `builtin-publications.ts` |       4 |     3 |          0 | Train                                                                  |
| `schema`                                | `builtin-publications.ts` |       7 |     3 |          0 | Train                                                                  |
| `sosa`                                  | `builtin-publications.ts` |       9 |     5 |          0 | **Held-Out Eval**                                                      |
| `org`                                   | `builtin-publications.ts` |       4 |     2 |          0 | **Held-Out Eval**                                                      |
| `dcat`                                  | `builtin-publications.ts` |       4 |     2 |          0 | **Held-Out Eval**                                                      |

### 3.2 Dataset Totals by Source & `ui_action`

| Dataset File                           |             Rows | Task Split | `auto_stage` | `edit_domain_range` | `resolve_duplicate` | `disambiguate_parent` | `clarify_entity_kind` |           Weight in Train |
| -------------------------------------- | ---------------: | ---------- | -----------: | ------------------: | ------------------: | --------------------: | --------------------: | ------------------------: |
| `seed_gold.jsonl`                      |           **45** | 9 / task   |           24 |                   7 |                   5 |                     6 |                     3 |                      `3x` |
| `synthetic_batches/*.jsonl` (10 files) |        **1,500** | 300 / task |          627 |                 261 |                 258 |                   180 |                   174 |                      `1x` |
| `perturbations_train.jsonl`            |        **1,200** | 240 / task |          519 |                 258 |                 186 |                   136 |                   101 |                      `1x` |
| **Combined Train + Val (`splits/`)**   | **2,745 unique** | 549 / task |    **1,170** |             **526** |             **449** |               **322** |               **278** | **2,546 train / 275 val** |
| `eval_holdout.jsonl`                   |          **180** | 36 / task  |           78 |                  36 |                  31 |                    19 |                    16 |     Held-out (0% overlap) |

### 3.3 The 10 Synthetic Domain Batches (`ml/jev/data/synthetic_batches/`)

Each batch contains **150 validated rows** (30 per task across Part A core cases and Part B subtle/low-confidence cases):

1. `batch_01_01_nuclear_industrial.jsonl` — Reactor assets, safety barriers, maintenance, permits (`65 auto_stage`, `85 A2UI`)
2. `batch_02_02_sensors_iot.jsonl` — Telemetry streams, calibration, actuators, anomalies (`66 auto_stage`, `84 A2UI`)
3. `batch_03_03_healthcare_clinical.jsonl` — Clinical trials, encounters, diagnoses, lab observations (`59 auto_stage`, `91 A2UI`)
4. `batch_04_04_finance_invoicing.jsonl` — Invoices, purchase orders, ledger accounts, settlements (`64 auto_stage`, `86 A2UI`)
5. `batch_05_05_supply_chain.jsonl` — Shipments, warehouses, customs, cold-chain, bills of lading (`55 auto_stage`, `95 A2UI`)
6. `batch_06_06_research_provenance.jsonl` — Datasets, experimental runs, software artifacts, PROV-O (`58 auto_stage`, `92 A2UI`)
7. `batch_07_07_regulatory_legal.jsonl` — Compliance obligations, audits, permits, enforcement (`65 auto_stage`, `85 A2UI`)
8. `batch_08_08_org_hr_roles.jsonl` — Organizations, departments, reporting lines, role delegation (`63 auto_stage`, `87 A2UI`)
9. `batch_09_09_geospatial_env.jsonl` — Facilities, monitoring zones, sampling stations, assays (`65 auto_stage`, `85 A2UI`)
10. `batch_10_10_software_data_catalog.jsonl` — Data assets, APIs, schema versions, SLAs, ownership (`67 auto_stage`, `83 A2UI`)

### 3.4 Sample Cases Across All 5 Tasks (From `seed_gold.jsonl`)

<details>
<summary>1. classify_entity_kind — RadiologicalSurvey</summary>

```json
{
  "task": "classify_entity_kind",
  "state": {
    "ontology": "Nuclear_Decommissioning_Test_Ontology",
    "term": "RadiologicalSurvey",
    "definition": "Planned measurement process characterizing contamination in a Building prior to dismantling.",
    "neighbors": ["Inspection", "Building", "prov:Activity"]
  },
  "target_output": {
    "rationale": "RadiologicalSurvey denotes an event-like characterization process aligning with Inspection and prov:Activity, so it is a class.",
    "decision_type": "choice",
    "choice": "class",
    "noul_valid": null,
    "score": null,
    "confidence": 0.95,
    "ui_action": "auto_stage"
  }
}
```

</details>

<details>
<summary>2. select_parent_class — DecommissioningStep</summary>

```json
{
  "task": "select_parent_class",
  "state": {
    "ontology": "Nuclear_Decommissioning_Test_Ontology",
    "class": "DecommissioningStep",
    "definition": "Authorized operational phase executed to dismantle or decontaminate nuclear structures.",
    "candidate_parents": [
      "prov:Activity",
      "prov:Entity",
      "prov:Agent",
      "Facility"
    ],
    "slots": ["permitApprovesStep(Permit->DecommissioningStep)"]
  },
  "target_output": {
    "rationale": "DecommissioningStep is an authorized operational process executed on a site, fitting prov:Activity rather than Entity, Agent, or Facility.",
    "decision_type": "choice",
    "choice": "prov:Activity",
    "noul_valid": null,
    "score": null,
    "confidence": 0.94,
    "ui_action": "auto_stage"
  }
}
```

</details>

<details>
<summary>3. validate_domain_range — reportGeneratedByInspection</summary>

```json
{
  "task": "validate_domain_range",
  "state": {
    "ontology": "Nuclear_Decommissioning_Test_Ontology",
    "slot": "reportGeneratedByInspection",
    "domain": "RegulatoryReport",
    "range": "Inspection",
    "super_slot": "prov:wasGeneratedBy(Entity->Activity)",
    "notes": "RegulatoryReport is a prov:Entity; Inspection is a prov:Activity."
  },
  "target_output": {
    "rationale": "RegulatoryReport (Entity) generated by Inspection (Activity) directly satisfies prov:wasGeneratedBy domain and range constraints.",
    "decision_type": "noul",
    "choice": null,
    "noul_valid": true,
    "score": 0.96,
    "confidence": 0.95,
    "ui_action": "auto_stage"
  }
}
```

</details>

<details>
<summary>4. detect_duplicate_concept — skos:Collection vs skos:ConceptScheme</summary>

```json
{
  "task": "detect_duplicate_concept",
  "state": {
    "ontology": "skos",
    "proposed": {
      "name": "skos:Collection",
      "def": "Labeled group of related concepts forming a subset of a scheme."
    },
    "existing": {
      "name": "skos:ConceptScheme",
      "slots": ["inScheme(Concept->ConceptScheme)"]
    }
  },
  "target_output": {
    "rationale": "skos:Collection groups selected concepts via membership, whereas skos:ConceptScheme defines a full vocabulary namespace.",
    "decision_type": "noul",
    "choice": null,
    "noul_valid": true,
    "score": 0.16,
    "confidence": 0.92,
    "ui_action": "auto_stage"
  }
}
```

</details>

<details>
<summary>5. select_a2ui_widget — reportDerivedFromPreviousReport</summary>

```json
{
  "task": "select_a2ui_widget",
  "state": {
    "ontology": "Nuclear_Decommissioning_Test_Ontology",
    "candidate": "reportDerivedFromPreviousReport(RegulatoryReport->RegulatoryReport)",
    "super_slot": "prov:wasDerivedFrom(Entity->Entity)",
    "upstream_task": "validate_domain_range",
    "upstream_noul_valid": true,
    "upstream_score": 0.95,
    "upstream_confidence": 0.94
  },
  "target_output": {
    "rationale": "Upstream prov:wasDerivedFrom domain/range check passed with high confidence and validity, so the change can auto-stage cleanly.",
    "decision_type": "choice",
    "choice": "auto_stage",
    "noul_valid": null,
    "score": null,
    "confidence": 0.95,
    "ui_action": "auto_stage"
  }
}
```

</details>

<details>
<summary>6. validate_cq_hop_pattern — Disconnected Multi-Hop Procurement Chain</summary>

```json
{
  "task": "validate_cq_hop_pattern",
  "state": {
    "ontology": "Gold_Procurement",
    "question": "Which vendors issued invoices settled under approved cost centers?",
    "hops": [
      {
        "subject": "Vendor",
        "predicate": "issuesInvoice",
        "object": "Invoice"
      },
      { "subject": "Payment", "predicate": "chargedTo", "object": "CostCenter" }
    ],
    "existing_classes": ["Vendor", "Invoice", "Payment", "CostCenter"],
    "existing_relations": ["issuesInvoice", "settledBy", "chargedTo"]
  },
  "target_output": {
    "rationale": "Hop 1 targets Invoice while Hop 2 starts at Payment, missing the Invoice -[settledBy]-> Payment bridge.",
    "decision_type": "noul",
    "choice": null,
    "noul_valid": false,
    "score": 0.16,
    "confidence": 0.93,
    "ui_action": "review_cq_hops"
  }
}
```

</details>

<details>
<summary>7. align_standard_term — Built-in OHI + User-Added Custom Standards</summary>

```json
{
  "task": "align_standard_term",
  "state": {
    "ontology": "Procurement_ERP",
    "candidate_concept": "PurchaseOrder",
    "description": "Buyer order document authorizing supplier fulfillment and billing.",
    "candidate_standards": [
      {
        "curie": "erp:PurchaseOrder",
        "label": "PurchaseOrder",
        "source": "user_standard"
      },
      { "curie": "schema:Invoice", "label": "Invoice", "source": "ohi" }
    ]
  },
  "target_output": {
    "rationale": "Evaluated 'PurchaseOrder' against candidate OHI and user standard CURIEs -> erp:PurchaseOrder.",
    "decision_type": "choice",
    "choice": "erp:PurchaseOrder",
    "noul_valid": null,
    "score": null,
    "confidence": 0.94,
    "ui_action": "auto_stage"
  }
}
```

</details>

---

## 4. Live Held-Out Benchmark (`jev-ontology-q4_k_m.gguf`)

Measured by [evaluate.py](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/eval/evaluate.py) on the **252 unseen `eval_holdout.jsonl` examples** (`36` per task across all **7** tasks, logged in [eval_report.md](file:///c:/Users/cedri/Documents/github/kg-workbench/ml/jev/artifacts/eval_report.md)):

| Metric                            | Value                       | Notes                                                  |
| --------------------------------- | --------------------------- | ------------------------------------------------------ |
| JSON Valid Rate                   | **100.0%**                  | Enforced via `json_schema` grammar                     |
| Schema Valid Rate                 | **94.05%**                  | Cross-field rules across all 7 tasks                   |
| Overall Decision Accuracy         | **89.7%**                   | `226 / 252` exact matches                              |
| A2UI Routing Accuracy             | **93.3%**                   | `235 / 252`                                            |
| Unsafe `auto_stage` Rate          | **0.0%**                    | Zero unsafe auto-stage escalations across all 252 rows |
| Logprob Calibration (ECE / Brier) | **0.1015 / 0.1012**         | Beats verbalized (`0.1032 / 0.1058`)                   |
| CPU Latency (p50 / p95)           | **1,592.9 ms / 2,528.2 ms** | Docker `llama.cpp` server, 4 threads, `-c 2048`        |

**Per-task accuracy (36 unseen examples each):**

- `classify_entity_kind`: **100.0%**
- `select_parent_class`: **100.0%**
- `select_a2ui_widget`: **100.0%**
- `validate_cq_hop_pattern`: **100.0%**
- `align_standard_term`: **83.3%** (`91.7%` schema valid)
- `validate_domain_range`: **77.8%** (`100.0%` schema valid)
- `detect_duplicate_concept`: **66.7%**

Adding targeted edge cases for `detect_duplicate_concept` and `align_standard_term` via `sandbox_feedback.jsonl` or `/api/ontology/decision-feedback/export` is the highest-leverage improvement for the next training round.
