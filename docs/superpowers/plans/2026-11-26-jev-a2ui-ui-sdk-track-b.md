# Track B Implementation Plan: Jev Decision Engine + A2UI + UI SDK in `kg-workbench`

> **Status:** Reference Plan (execute after Track A model training & sandbox validation succeed)  
> **Scope:** Integrate the local quantized Jev-LinkML decision model (`ml/jev/models/jev-ontology-q4_k_m.gguf`), `@a2ui/react` + `@a2ui/web_core`, `@ui-sdk/core`, and human-override feedback logging into `kg-workbench`.

---

## Architecture & Invariants

1. **No Silent Postgres Writes:** Even when Jev outputs `ui_action: "auto_stage"` with high calibrated confidence, mutations still stage into [proposed-changes-card.tsx](file:///c:/Users/cedri/Documents/github/kg-workbench/src/features/ontology/components/ontology-assistant/proposed-changes-card.tsx) (or a batch queue with 1-click **Apply / Undo**) rather than bypassing transactional preview & blast-radius checks.
2. **Calibrated Threshold Gating:** Use token-logprob confidence from `llama.cpp` (`logprobs: true`) alongside the `recommended_auto_stage_threshold` discovered by `ml/jev/eval/evaluate.py` (default `0.85`).
3. **Compact Subgraph Serialization:** Never send full `linkml_yaml` to the 2,048-token Jev context window; serialize only the candidate node/slot and its 1-hop neighborhood.
4. **Feature & Repo Conventions (`AGENT_CONTRACT.md`):**
   - Server-only LLM/Jev calls in `src/server/llm/` and `src/features/ontology/server/`.
   - Client UI components strictly under `"use client"`, reusing `src/components/ui/*` primitives.
   - Update `src/features/ontology/README.md` and `src/features/settings/README.md` when adding services/subareas.

---

## Phase B1: `llama.cpp` Sidecar, `json_schema` + `logprobs` Support, and Settings Visibility

### Files to Modify

- [deploy/compose.yaml](file:///c:/Users/cedri/Documents/github/kg-workbench/deploy/compose.yaml)
- [src/server/llm/types.ts](file:///c:/Users/cedri/Documents/github/kg-workbench/src/server/llm/types.ts)
- [src/server/llm/providers/openai-compatible.ts](file:///c:/Users/cedri/Documents/github/kg-workbench/src/server/llm/providers/openai-compatible.ts)
- [src/server/llm/client.ts](file:///c:/Users/cedri/Documents/github/kg-workbench/src/server/llm/client.ts)
- [src/features/settings/server/queries/get-system-services.ts](file:///c:/Users/cedri/Documents/github/kg-workbench/src/features/settings/server/queries/get-system-services.ts)

### Concrete Steps

1. Add a `jev` service profile (`profiles: ["jev", "full"]`) to `deploy/compose.yaml` using `ghcr.io/ggml-org/llama.cpp:server` mounting `../ml/jev/models:/models:ro` with `-m /models/jev-ontology-q4_k_m.gguf -c 2048 --threads 4 --port 8000`, exposed on `127.0.0.1:${JEV_PORT:-8089}:8000`, and wire `JEV_BASE_URL=${JEV_BASE_URL:-http://jev:8000/v1}` into the `app` service environment.
2. Extend `ProviderCallArgs` / `LlmGenerateOptions` in `src/server/llm/types.ts` with optional `logprobs?: boolean` and `topLogprobs?: number`.
3. Update `callOpenAiCompatibleApi` in `src/server/llm/providers/openai-compatible.ts`:
   - When `options.jsonSchema` is provided with `responseFormat === "json"`, emit `response_format: { type: "json_schema", json_schema: { name: "StructuredOutput", strict: true, schema: options.jsonSchema } }`.
   - When `options.logprobs` is true, pass `logprobs: true` and `top_logprobs` and return extracted `logprobs` metadata on `ProviderRawResponse`.
4. Register `"jev"` in `DEFAULT_SUPPORTED_SERVICES` inside `src/features/settings/server/queries/get-system-services.ts` with capabilities `["entity_triage", "parent_selection", "domain_range_gate", "duplicate_detection"]` and profile `"jev"`.

---

## Phase B2: Server-Side LinkML Decision Gate & Hybrid System 1 + System 2 Loop

### Files to Create

- `src/features/ontology/server/decision-model/types.ts`
- `src/features/ontology/server/decision-model/subgraph-serializer.ts`
- `src/features/ontology/server/decision-model/jev-client.ts`
- `src/features/ontology/server/decision-model/triage-proposal.ts`

### Files to Modify

- [src/features/ontology/server/assistant/agent.ts](file:///c:/Users/cedri/Documents/github/kg-workbench/src/features/ontology/server/assistant/agent.ts)
- [src/features/ontology/components/ontology-assistant/types.ts](file:///c:/Users/cedri/Documents/github/kg-workbench/src/features/ontology/components/ontology-assistant/types.ts)

### Concrete Steps

1. Implement `subgraph-serializer.ts` to extract a `< 250`-token JSON state from a `ProposedOperation` + parsed LinkML AST (candidate symbol, neighboring classes/slots, candidate `is_a` parents, existing similar symbols).
2. Implement `jev-client.ts` with Zod validation matching `ml/jev/schemas/decision_schema.json`, token-logprob confidence extraction, and graceful fallback when `JEV_BASE_URL` is offline.
3. Implement `triage-proposal.ts` to evaluate each operation in `ProposedChangePlan` via Jev (`classify_entity_kind`, `select_parent_class`, `validate_domain_range`, `detect_duplicate_concept`, `select_a2ui_widget`):
   - If `confidence >= threshold` and `noul_valid !== false`: tag operation `triageStatus: "auto_stage"`.
   - Otherwise: attach an `a2uiSurface` descriptor (`disambiguate_parent`, `edit_domain_range`, `resolve_duplicate`, `clarify_entity_kind`) and candidate alternatives to `AssistantTurnResponse`.
4. Keep `agent.ts` System-2 LLM responsible for explanation, multi-step read-tool lookup, and proposing operations, while Jev gates and shapes the review UI per operation.

---

## Phase B3: `@a2ui/react` + `@ui-sdk/core` Interactive Surfaces in `/ontology`

### Packages to Install (when starting Track B)

```powershell
npm exec pnpm -- add @a2ui/react @a2ui/web_core @ui-sdk/core
```

### Files to Create

- `src/features/ontology/components/ontology-assistant/a2ui/catalog.tsx`
- `src/features/ontology/components/ontology-assistant/a2ui/parent-disambiguator-widget.tsx`
- `src/features/ontology/components/ontology-assistant/a2ui/domain-range-editor-widget.tsx`
- `src/features/ontology/components/ontology-assistant/a2ui/duplicate-resolver-widget.tsx`
- `src/features/ontology/components/ontology-assistant/a2ui/entity-kind-clarifier-widget.tsx`
- `src/features/ontology/components/ontology-assistant/a2ui/jev-surface-renderer.tsx`

### Files to Modify

- [src/features/ontology/components/ontology-assistant/assistant-message-item.tsx](file:///c:/Users/cedri/Documents/github/kg-workbench/src/features/ontology/components/ontology-assistant/assistant-message-item.tsx)
- [src/features/ontology/components/ontology-assistant/ontology-assistant-panel.tsx](file:///c:/Users/cedri/Documents/github/kg-workbench/src/features/ontology/components/ontology-assistant/ontology-assistant-panel.tsx)
- [src/features/ontology/components/ontology-assistant/proposed-changes-card.tsx](file:///c:/Users/cedri/Documents/github/kg-workbench/src/features/ontology/components/ontology-assistant/proposed-changes-card.tsx)

### Concrete Steps

1. Build accessible headless interactions with `@ui-sdk/core` (`createSelection`, `createRovingFocus`, `createTypeahead`) styled strictly with existing `src/components/ui/*` tokens/components and `globals.css`.
2. Register the 4 ontology disambiguation widgets in an A2UI component catalog (`@a2ui/react` + `@a2ui/web_core`).
3. Render `JevSurfaceRenderer` inside `AssistantMessageItem` whenever `triageStatus !== "auto_stage"`; resolving a widget updates the staged `ProposedOperation` in place and enables **Apply Changes**.
4. Add optional WebMCP `registerTools` bridge behind a feature flag so browser-native agents can inspect/operate the review surface deterministically.

---

## Phase B4: Active Learning Feedback Loop in PostgreSQL

### Files to Modify / Create

- [src/server/db/schema.ts](file:///c:/Users/cedri/Documents/github/kg-workbench/src/server/db/schema.ts) + reviewed Drizzle SQL migration (`npm exec pnpm -- db:generate`)
- `src/features/ontology/server/actions/log-decision-feedback.ts`
- `src/app/api/ontology/decision-feedback/export/route.ts` (exports `{task, state, target_output, source: "workbench_feedback"}` JSONL compatible with `ml/jev/scripts/merge_and_filter.py`)

### Concrete Steps

1. Add `ontologyDecisionFeedback` table to `src/server/db/schema.ts` storing `id`, `ontologyId`, `groupKey`, `task`, `stateJson`, `predictedJson`, `resolvedJson`, `outcome` (`"accepted" | "overridden" | "discarded"`), `modelId`, `logprobConfidence`, and `createdAt`.
2. Trigger `logDecisionFeedbackAction` automatically when the user resolves an A2UI widget, clicks **Apply Changes**, or discards/undoes an `auto_stage` operation.
3. Periodically export feedback JSONL into `ml/jev/data/sandbox_feedback.jsonl` (or `workbench_feedback.jsonl`) and re-run `merge_and_filter.py` + `train_lora.py` to recalibrate Jev on real `kg-workbench` usage.

---

## Verification Checklist (for when Track B is executed)

- `npm exec pnpm -- check` (lint, typecheck, `tests/*.test.ts`, production build)
- Dedicated Vitest/Node `tsx` tests for `subgraph-serializer.ts`, `jev-client.ts` schema validation + offline fallback, and `triage-proposal.ts` threshold gating
- Manual end-to-end check on `/ontology` with `docker compose --profile jev up` verifying low-confidence proposals render A2UI widgets and overrides persist to `ontology_decision_feedback`
