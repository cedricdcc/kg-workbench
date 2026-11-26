# Design: Persistent Ontology Assistant History, Resizable Panes & Reliable Scrolling

## 1. Intent & Why

Working in the Ontology Workbench currently breaks flow in three ways:

1. **Assistant history is ephemeral:** `OntologyAssistantPanel` keeps messages only in local React state, and switching to **View Questions** unmounts the right panel cleanly wiping the thread even without refreshing.
2. **Fixed pane widths:** Fixed pane sizes (`320px` left browser, `512px` visual right pane, `360–400px` CQ list) cramp dense renders such as `CqInspectorCard`, multi-hop graph patterns, A2UI triage widgets, and the 5-tab browser bar.
3. **Blocked scrolling:** Missing `overflow-hidden` / `min-h-0` constraints in `ScrollArea`, `CollapsibleSidePanel`, `CqWorkbench`, and `OntologyShell` prevent scrolling inside the assistant and tall panels.

## 2. Goals, Non-Goals & Anti-Goals

- **Goals:**
  - Persist Ontology Assistant threads and rich message payloads (messages, inspected tools, `CqInspectorCard` snapshots, staged proposals, Jev triage surfaces, resolved indices, and `pending` / `applied` / `discarded` states) in PostgreSQL scoped by `group_key` + `ontology_id`.
  - Provide hover-highlighted draggable pane dividers (`col-resize`) across **Schema**, **Visual**, and **View Questions**, persisting user-chosen pixel widths in `localStorage` with double-click reset and keyboard support.
  - Fix vertical and horizontal scrolling across `ScrollArea`, the assistant thread, detail panels, and browser panes while pinning headers and the chat input bar.
  - Make the left browser's 5-tab strip (`Classes`, `Relations`, `Standards`, `Reasoner`, `Datasets`) adapt cleanly to pane width without clipping, and allow opening the Assistant side-by-side in **View Questions**.
- **Non-Goals:**
  - Rewriting the separate Graph Analyst page layout or adding WebSocket multi-user live sync.
  - Replacing React Flow's own zoom/pan canvas controls.
- **Anti-Goals:**
  - Breaking existing `CollapsibleSidePanel` collapse/expand rails or React Flow sizing.
  - Importing `server-only` modules inside client components (which breaks Node SSR DOM tests).

## 3. Approaches Considered

- **Approach 1 (Selected):** Lightweight custom `<PaneResizeHandle>` + `ScrollArea`/flex height fixes + PostgreSQL `ontology_assistant_conversations` & `ontology_assistant_messages` tables + REST endpoints. Zero new dependencies, clean compatibility with React 19 / SSR DOM tests and existing collapse buttons.
- **Approach 2 (Rejected):** `react-resizable-panels` + same Postgres persistence. Adds a new dependency and requires rewriting fixed/collapsed pixel rails and React Flow containers into percentage panels.

## 4. Architecture Summary

- **Database & APIs:**
  - `ontology_assistant_conversations` (`id`, `ontology_id`, `group_key`, `title`, `created_at`, `updated_at`)
  - `ontology_assistant_messages` (`id`, `conversation_id`, `role`, `content`, `inspected_tools`, `proposal`, `cq_details`, `triage`, `resolved_triage_indices`, `proposal_status`, `applied_count`, `apply_error`, `created_at`)
  - Group-scoped endpoints under `/api/ontology/assistant/conversations` (`GET`, `POST`, `GET/[id]`, `DELETE/[id]`, `PATCH/[id]/messages/[messageId]`), plus automatic turn persistence in `POST /api/ontology/assistant`.
- **UI & Scrolling:**
  - Shared `<PaneResizeHandle>` + `useResizablePane` (`localStorage` key `kg-workbench:pane-widths:v1`) across Schema left/right, Visual canvas/right, View Questions list/detail, and View Questions CQ/Assistant side-by-side.
  - `ScrollArea` (`overflow-hidden` + `[&>div]:!block`), `OntologyShell` (`h-screen overflow-hidden`), `CollapsibleSidePanel` (`min-h-0`), and `OntologyAssistantPanel` native `overflow-y-auto` scroll container with smart near-bottom auto-scroll + conversation switcher (`New` / thread select / `Delete`).
