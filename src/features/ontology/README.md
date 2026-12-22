---
feature: ontology
status: active
purpose: Create, inspect, document, import, JSON/OWL export, and visualize ontology documents, modules, classes, relations, and attributes.
scope:
  - ontology document import and selection
  - ontology document JSON, OWL, and W3C SHACL shapes export with dependency review
  - module create, import, export, rename, duplicate, and delete flows
  - module, class, relation, and attribute metadata authoring
  - class, relation, relation attribute, and attribute CRUD
  - browser/detail views, visual React Flow canvas state, and dedicated competency question workbench
  - persisted layout and class-position state for visual mode and JSON round-trips
  - competency question concept coverage evaluation (Subject, Predicate, Object triple mapping)
  - pre-flight blast radius impact analysis and safety confirmation modal before class or relation deletion
  - AI-assisted ontology draft generation and staged review from competency questions
  - reference vocabularies and standard ontology indexing (OLS4, BARTOC, OntoPortal Alliance, EU Vocabularies, LOV)
  - pluggable multi-registry provider subsystem with circuit breaker and resilient parallel aggregator
  - live endpoint tester workbench with latency diagnostics, response payload inspection, and snapshot persistence
  - zero-cost local vector similarity matching and semantic entity alignment
  - real-time in-memory ontology defect linter and OOPS! pitfall mapping engine
  - defect suppressions persistence and quick-fix actions (clearing parent cycles, pruning dangling relations, syncing drifted `ohi.lock.json` lockfiles)
  - contextual defect warning callouts in detail views and visual canvas node badges
  - AI generation guardrails and OWL export pre-flight linter diagnostics notes scaffolding
<<<<<<< HEAD
  - right-hand Ontology Assistant chat panel with staged change previews, blast-radius warnings, atomic apply, and live fingerprint sync
=======
  - LinkML Compiler Studio (`compiler-studio-dialog/`) for raw LinkML YAML editing, symbol cascade preview, and compiled artifact inspection (SHACL, RDFS, OWL, Pydantic, JSON Schema, ER Diagram)
  - `ohi.dev` Package & Dependency Browser (`standards-browser/`) for searching, previewing dependency trees, installing/removing packages, and verifying/syncing `ohi.lock.json`
  - LinkML compiler `lint_issues` and `ohi.lock.json` SHA-256 drift diagnostics integrated into `ontology-issues/`
>>>>>>> c7cbe48ad8ea5e015306790fb250815094a70aa9
entry_points:
  - path: src/app/ontology/page.tsx
    purpose: Server route that resolves the active ontology document and initial data.
  - path: src/features/ontology/components/ontology-shell/ontology-shell.tsx
    purpose: Client shell that coordinates schema browser, CQ workbench, visual canvas, and ontology dialog regions.
  - path: src/features/ontology/components/cq-workbench/cq-workbench.tsx
    purpose: Central competency question workbench coordinating coverage metrics bar, question list, and concept mapping inspector.
server_entry_points:
  - path: src/features/ontology/server/queries/
    purpose: Focused read layer and client-callable query functions for ontology documents, structure, metadata, reference ontologies, and saved layout state.
  - path: src/features/ontology/server/actions/
    purpose: Focused write actions for ontology CRUD, JSON import/export, module transfer, visual layout persistence, atomic class reconciliation, reference vocabularies sync, Compiler Studio (`compiler-studio.ts`), `ohi.dev` package management (`ohi-packages.ts`), and LinkML/`ohi` diagnostics (`ontology-diagnostics.ts`).
  - path: src/features/ontology/server/blast-radius/
    purpose: Pre-flight blast radius calculation engine, dependency graph traversal, and deterministic risk scoring matrix (0-100 severity).
  - path: src/features/ontology/server/shacl/
    purpose: W3C SHACL shapes compilation (NodeShapes, PropertyShapes, cardinalities, datatypes) and in-memory fact validation engine.
  - path: src/features/ontology/server/linkml/
    purpose: Canonical LinkML runtime loader, TypeScript types, AST mapper, compiler, and symbol cascade service.
  - path: src/features/ontology/server/ohi/
    purpose: ohi.yaml package manifest parser, serializer, ohi.lock.json v2 cryptographic types, lockfile verifier, and catalog package manager (`package-manager.ts`).
  - path: src/features/ontology/server/actions/generate-ontology.ts
    purpose: AI-assisted ontology draft generation from competency questions with local vector grounding, contextual expansion, and transactional persistence.
  - path: src/features/ontology/server/services/ai-relation-reconciliation.ts
    purpose: On-demand AI relation reconciliation and property remapping suggestion service using Gemini.
  - path: src/features/ontology/utils/linter/
<<<<<<< HEAD
    purpose: Pure TypeScript defect linter rule engine, OOPS! pitfall taxonomy, and in-memory health analysis.
  - path: src/app/api/mcp/route.ts
    purpose: Stateless Streamable HTTP MCP server exposing the 28 shared Ontology Tool Engine tools with Bearer token auth.
=======
    purpose: Pure TypeScript defect linter rule engine, OOPS! pitfall taxonomy, LinkML & `ohi` drift mappers (`linkml-and-ohi-defects.ts`), and in-memory health analysis.
>>>>>>> c7cbe48ad8ea5e015306790fb250815094a70aa9
update_this_readme_when:
  - route composition changes
  - shell or canvas flow changes
  - new subareas are added under this feature
---

# Ontology

## Domain Concepts

- `ontology document`: top-level ontology version loaded in the feature
- `group scope`: every ontology document belongs to one access group and is only visible within that group
- `shared workspace`: unprotected local mode and protected shared-password mode use `shared`; configured password groups remain separate
- `module`: group of related ontology classes inside a document, with its own overview metadata surface
- `class`: entity type definition used by documents and relations
- `attribute`: structured field attached to a class
- `relation`: typed edge between a domain class and a range class
- `relation attribute`: structured field attached to a relation/fact edge
- `localized text`: editor-only translation for ontology metadata fields
- `note`: timestamped, author-labelled annotation attached to ontology, module, class, relation, CQ, or attribute targets
- `example`: sample value or triple attached to class, relation, CQ, or attribute targets; class and relation examples can be marked as allowed candidates and CQs can pin subject, predicate, and object examples
- `class position`: saved node position for visual mode
- `module layout`: saved module bounds for the canvas
- `export dependency`: class or relation reference that crosses the current export selection and needs an explicit decision
- `reference ontology`: external vocabulary or standard ontology (e.g. SOSA/SSN, ENVO, Schema.org) cached locally from OLS4, BARTOC, OntoPortal, EU Vocabularies, or LOV
- `registry provider`: pluggable adapter implementing normalized vocabulary discovery, search, term extraction, and endpoint diagnostics
- `endpoint snapshot`: persisted diagnostic payload and response metadata stored in PostgreSQL for offline replay and schema analysis
- `vector alignment`: zero-cost local 384-d semantic embedding matching suggesting reuse, subClassOf, or equivalence for entities
- `contextual graph closure`: Option B automatic discovery of direct parents and linked relations for adopted standard terms
- `adopt class reconciliation`: in-place transformation of existing classes to standard terms without UUID churn or canvas layout disruption, with interactive remapping/deletion of connected relations and attribute retention controls
- `defect linter`: real-time in-memory TypeScript rule engine mapping structural pitfalls to standard OOPS! codes (P29 cycles, P10 dangling edges, P04 orphan nodes, P24 duplicates, P11 inverse mismatch, P08 missing docs, P28 competing patterns)
- `competency question (CQ)`: user requirement formulated as a natural language question and mapped to ontology triple concepts (`subject_class_id`, `predicate_relation_id`, `object_class_id`)
- `CQ concept coverage`: evaluation metric classifying CQs as `full` (all 3 mapped), `partial` (1 or 2 concepts mapped), or `unmapped` (0 concepts mapped), with percentage reporting
- `CQ workbench`: dedicated split-screen view (`?view=questions`) featuring coverage metrics bar, question list with search/filters/reordering, and concept mapping inspector
- `blast radius analysis`: pre-flight risk evaluation quantifying broken CQs, affected extracted facts, orphaned subclasses, and invalidated relations before class or relation deletion
- `semantic reasoning pipeline`: asynchronous background Oxigraph consistency checking, disjointness conflicts, and transitive entailment closure calculation via the Reasoner sidecar

## Flow

1. `src/app/ontology/page.tsx` resolves the active ontology document and its related data on the server.
2. `OntologyShell` manages a 3-way workspace mode switch synchronized to the URL (`?view=schema | questions | visual`):
   - `Schema`: standard split browser and entity inspector
   - `Questions`: full-workspace Competency Question Workbench with live coverage metrics and concept mapping inspector
   - `Visual`: React Flow graph canvas workspace
3. `module-tab-bar.tsx` handles module switching plus module-scoped overview, create/import, rename, duplicate, export, and delete actions.
4. `left-browser-panel.tsx` wraps class, relation, and reference standard vocabulary browsing through `EntityTypeTabs` when the shell is in schema mode.
5. `visual-region.tsx` renders `OntologyCanvas` for React Flow editing and selection when the shell is in visual mode, including class example previews on nodes, selected relation example previews on edges, and defect warning markers on class nodes.
   Manual node and module moves stay local in the canvas state immediately and persist in the background without re-fitting the viewport on each drag save.
6. `ontology-header.tsx` consolidates 4 landmarks (`DocumentSelector`, expanded `ontology-actions-menu.tsx`, `ontology-issues-pill.tsx`, and `ontology-view-toggle.tsx`), providing 3-way mode switching between Schema, Questions, and Visual Canvas.
7. `cq-workbench.tsx` hosts the Competency Question Workbench with real-time coverage progress bar, text search with keyword highlighting, module & coverage filters, and concept mapping inspector with `ClassPicker` and `RelationPicker`.
8. `selection.ts` resolves class/relation selections, while `OntologyShell` also tracks explicit module overview selection.
9. `detail-panel-shell.tsx` hosts tabbed class, relation, or module detail views (with metadata editors for translations, notes, examples, instance rules, relation attributes, and contextual defect callout banners) alongside a `Details | Assistant` mode toggle for `ontology-assistant-panel.tsx`. Both panels remain mounted so chat history and pending proposals survive mode switches and `router.refresh()` on external MCP edits (polled via `/api/ontology/[id]/fingerprint` on window focus and every 10s while visible).
10. Server actions persist ontology structure changes, CQ mappings and module associations, metadata rows, saved visual layout state, JSON round-trips, and OWL export generation.
11. `ontology-issues-pill.tsx` displays concrete typed issue counts (`Error`, `Warning`, `Suggestion`, `Clean`) with zero arbitrary health percentages. Clicking opens `ontology-issues-sheet.tsx` (slide-over drawer with tabs for Structural Defects & Quick-Fixes — including LinkML compiler `lint_issues` and `ohi.lock.json` SHA-256 drift with 1-click `ohi sync` — Semantic Redundancy Clusters, and Standard Vocabulary Recommendations with 1-click import).
12. `CompilerStudioDialog` (`compiler-studio-dialog/`) provides a raw LinkML YAML editor with live compilation, symbol cascade impact confirmation, and read-only inspection of compiled SHACL, RDFS, OWL, Pydantic, JSON Schema, ER Diagram, `ohi.yaml`, and `ohi.lock.json`.
13. `StandardsBrowser` (`standards-browser/`) provides `ohi.dev` package search, dependency tree preview, `ohi.lock.json` verification/sync, and imported reference term browsing.
14. Pre-flight Blast Radius dialog (`BlastRadiusModal`) intercepts class and relation deletion in `ClassDetail` and `RelationDetail`, rendering severity level, broken CQ list, orphaned subclasses, and requiring explicit acknowledgment for critical impact.
15. OWL export runs pre-flight validation and injects linter diagnostic notes into the exported ontology comments.

## Constraints

- when a component needs subcomponents, prefer a folder like `components/<name>/<name>.tsx` for new work and keep related parts in separate files
- all server reads and writes in this feature must stay scoped to the current access group via the root `ontology document`

## External MCP Server (`/api/mcp`)

The ontology feature's 28 shared tools (`src/features/ontology/server/assistant-tools/registry.ts`) are exposed over Streamable HTTP at `/api/mcp` (`POST`, `GET`, `DELETE`) via `@modelcontextprotocol/sdk`.

- **Authentication:** Requires `Authorization: Bearer <KG_MCP_TOKEN>` (fails closed with `401` if `KG_MCP_TOKEN` is unset).
- **Group scoping:** Reads `x-kg-group-key` header, falling back to `KG_MCP_GROUP_KEY` or `"shared"`.

Example Antigravity `mcp_config.json`:

```json
{
  "mcpServers": {
    "kg-workbench-ontology": {
      "serverUrl": "http://localhost:3010/api/mcp",
      "headers": {
        "Authorization": "Bearer ${KG_MCP_TOKEN}",
        "x-kg-group-key": "shared"
      }
    }
  }
}
```
