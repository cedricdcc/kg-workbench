# Jev-LinkML Decision Model (Track A)

Local distillation, AMD RX 7900 XTX (`gfx1100`) bf16 LoRA training, calibration evaluation, and interactive sandbox for `kg-workbench`.

## 5 Locked LinkML Decision Tasks

1. `classify_entity_kind` — `choice`: `class` | `attribute` | `relation`
2. `select_parent_class` — `choice`: one of `state.candidate_parents` or `"NONE"`
3. `validate_domain_range` — `noul` (`bool`) + `score` (`0..1`)
4. `detect_duplicate_concept` — `noul` (`true` = distinct/safe, `false` = duplicate) + `score` (duplication risk)
5. `select_a2ui_widget` — `choice`: `auto_stage` | `disambiguate_parent` | `edit_domain_range` | `resolve_duplicate` | `clarify_entity_kind`

## Step-by-Step Workflow

### 1. Generate Gold Examples with Gemini 4 Carbon (High)

Prompt file: [carbon_high_gold_prompt.md](data/prompts/carbon_high_gold_prompt.md)

1. Run that prompt in **Gemini 4 Carbon (High)**.
2. Save the 45 JSONL output lines to `ml/jev/data/seed_gold.jsonl`.

### 2. Generate Synthetic Data with Gemini 4 Hydrogen

Prompt batches: `ml/jev/data/prompts/hydrogen_synthetic_batches/batch_01_*.md` through `batch_10_*.md` (200 rows each = 2,000 rows).

1. Run each batch prompt in **Gemini 4 Hydrogen** and save the JSONL output to `ml/jev/data/synthetic_batches/batch_01_*.jsonl` (or combine into `ml/jev/data/synthetic_hydrogen.jsonl`).
2. _(Optional headless API runner)_:
   ```powershell
   python ml/jev/scripts/distill_api.py --prompt-file ml/jev/data/prompts/hydrogen_synthetic_batches/batch_01_nuclear_industrial.md --out-file ml/jev/data/synthetic_batches/batch_01_nuclear_industrial.jsonl --provider gemini --model <model-id>
   ```

### 3. Extract, Perturb, Filter & Merge

_(Optional)_ Drop extra `.yaml`/`.yml` LinkML files into `ml/jev/data/raw/` first.

```powershell
python ml/jev/scripts/extract_repo_ontologies.py
python ml/jev/scripts/generate_perturbations.py
python ml/jev/scripts/prepare_model_prompts.py
python ml/jev/scripts/merge_and_filter.py
```

Outputs:

- `ml/jev/data/splits/train.jsonl` (with `seed_gold.jsonl` weighted `3x` and `sandbox_feedback.jsonl` weighted `2x`)
- `ml/jev/data/splits/val.jsonl`
- `ml/jev/data/eval_holdout.jsonl` (strictly disjoint ontologies/subsets: `sosa`, `org`, `dcat`, `waste_management`)

### 4. Train LoRA on AMD RX 7900 XTX (WSL2 Ubuntu + ROCm bf16)

In WSL2 Ubuntu from the repo root (`/mnt/c/Users/cedri/Documents/github/kg-workbench`):

```bash
bash ml/jev/training/setup_wsl_rocm.sh
source ml/jev/.venv-rocm/bin/activate
export HSA_OVERRIDE_GFX_VERSION=11.0.0

python ml/jev/training/train_lora.py --base-model Qwen/Qwen3-1.7B --epochs 3
bash ml/jev/training/merge_and_export_gguf.sh
```

Resulting quantized model: `ml/jev/models/jev-ontology-q4_k_m.gguf`.

### 5. Serve Locally (<4 GB CPU) & Test in Sandbox

Start `llama.cpp` server (PowerShell):

```powershell
.\ml\jev\training\serve_local_gguf.ps1
```

Run quantitative calibration & accuracy eval:

```powershell
python ml/jev/eval/evaluate.py --endpoint http://127.0.0.1:8089/v1
```

Launch interactive test sandbox (supports both live `llama.cpp` and `--mock`):

```powershell
python ml/jev/sandbox/server.py
# Open http://127.0.0.1:8765
```

Every Accept/Override logged in the sandbox appends to `ml/jev/data/sandbox_feedback.jsonl`, ready for the next `merge_and_filter.py` round.

## Detailed Guides

- [Sandbox & Dataset Cases Reference](docs/SANDBOX_AND_CASES.md) — sandbox architecture, API endpoints, all 11 extracted ontologies, 45 gold cases, 10 synthetic batches, 1,200 perturbations, 180 eval cases, and live benchmark results.
- [Adding & Editing Training Data](docs/ADDING_AND_EDITING_DATA.md) — JSONL schema rules, copy-pasteable templates for all 5 tasks, 4 curation workflows, and the validation/retrain checklist.
