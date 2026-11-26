"""Local interactive test sandbox server for the Jev LinkML decision model.

Pure stdlib HTTP server serving sandbox/index.html plus:
  - GET  /api/health   -> probes local llama.cpp server or reports mock mode
  - GET  /api/presets  -> loads sample test cases from eval_holdout.jsonl & seed_gold.jsonl
  - POST /api/decide   -> runs decision inference (live or mock) + A2UI card preview payload
  - POST /api/feedback -> appends human Accept / Override rows to sandbox_feedback.jsonl
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from functools import partial
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.jev.eval.evaluate import _mock_predict, call_local_jev  # noqa: E402
from ml.jev.schemas import (  # noqa: E402
    TASK_SPECS,
    load_decision_json_schema,
    validate_decision_output,
    validate_training_record,
)

SANDBOX_DIR = Path(__file__).resolve().parent
DATA_DIR = REPO_ROOT / "ml" / "jev" / "data"
FEEDBACK_FILE = DATA_DIR / "sandbox_feedback.jsonl"


def build_a2ui_preview(
    task: str,
    state: dict[str, Any],
    output: dict[str, Any],
    threshold: float = 0.85,
) -> tuple[str, dict[str, Any]]:
    """Compute threshold-gated ui_action and a declarative A2UI preview surface."""
    conf = float(output.get("confidence", 0.0))
    noul_valid = output.get("noul_valid")
    effective_action = str(output.get("ui_action", "clarify_entity_kind"))
    if effective_action == "auto_stage" and (conf < threshold or noul_valid is False):
        effective_action = TASK_SPECS[task]["fallback_ui_action"]

    if effective_action == "auto_stage":
        surface = {
            "surfaceId": "jev_auto_stage",
            "title": "Auto-Staged Proposal (Undoable)",
            "badge": f"Confidence {conf:.0%} >= {threshold:.0%}",
            "summary": output.get("rationale", ""),
            "proposedChoice": output.get("choice"),
            "actions": ["Apply to Graph", "Undo"],
        }
    elif effective_action == "disambiguate_parent":
        candidates = state.get("candidate_parents") or (state.get("proposal") or {}).get("candidate_parents") or []
        surface = {
            "surfaceId": "a2ui_disambiguate_parent",
            "title": "Disambiguate Parent Class (is_a)",
            "badge": f"Confidence {conf:.0%}",
            "candidateClass": state.get("candidate_class") or (state.get("proposal") or {}).get("name") or "CandidateClass",
            "options": [*candidates, "NONE"],
            "recommended": output.get("choice"),
            "summary": output.get("rationale", ""),
        }
    elif effective_action == "edit_domain_range":
        proposal = state.get("proposal") or {}
        surface = {
            "surfaceId": "a2ui_edit_domain_range",
            "title": "Resolve Slot Domain / Range",
            "badge": f"Validity={noul_valid} ({conf:.0%})",
            "slot": state.get("slot") or proposal.get("name") or "slot",
            "proposedDomain": state.get("proposed_domain") or proposal.get("domain") or "",
            "proposedRange": state.get("proposed_range") or proposal.get("range") or "",
            "existingClasses": state.get("existing_classes") or [],
            "summary": output.get("rationale", ""),
        }
    elif effective_action == "resolve_duplicate":
        proposal = state.get("proposal") or {}
        surface = {
            "surfaceId": "a2ui_resolve_duplicate",
            "title": "Resolve Potential Duplicate Concept",
            "badge": f"Dup Risk={(output.get('score') or 0.0):.0%}",
            "candidateConcept": state.get("candidate_concept") or proposal.get("name") or "",
            "existingConcepts": state.get("existing_concepts") or (
                [proposal["existing_match"]] if proposal.get("existing_match") else []
            ),
            "options": ["Reuse Existing Class", "Add as Subclass (is_a)", "Keep Both Distinct"],
            "summary": output.get("rationale", ""),
        }
    elif effective_action == "review_cq_hops":
        hops = state.get("hops") or []
        surface = {
            "surfaceId": "a2ui_review_cq_hops",
            "title": "Review Multi-Hop CQ Graph Pattern",
            "badge": f"Validity={noul_valid} ({conf:.0%})",
            "question": state.get("question") or "",
            "hops": hops,
            "options": ["Keep Proposed Hops", "Auto-Chain Disconnected Hops", "Drop Incomplete Hops"],
            "summary": output.get("rationale", ""),
        }
    elif effective_action == "align_standard":
        raw_cands = state.get("candidate_standards") or []
        opts = [
            (c["curie"] if isinstance(c, dict) else str(c))
            for c in raw_cands
        ]
        surface = {
            "surfaceId": "a2ui_align_standard",
            "title": "Align to OHI / Reference Standard",
            "badge": f"Confidence {conf:.0%}",
            "candidateConcept": state.get("candidate_concept") or "",
            "options": [*opts, "NONE"],
            "recommended": output.get("choice"),
            "summary": output.get("rationale", ""),
        }
    else:
        surface = {
            "surfaceId": "a2ui_clarify_entity_kind",
            "title": "Clarify LinkML Entity Kind",
            "badge": f"Confidence {conf:.0%}",
            "candidateSymbol": state.get("candidate_symbol") or (state.get("proposal") or {}).get("name") or "",
            "options": ["class", "attribute", "relation"],
            "recommended": output.get("choice"),
            "summary": output.get("rationale", ""),
        }
    return effective_action, surface


def decide_payload(
    payload: dict[str, Any],
    default_model_url: str,
    force_mock: bool = False,
) -> dict[str, Any]:
    """Run one decision request (used by HTTP handler and unit tests)."""
    task = str(payload.get("task", ""))
    state = payload.get("state")
    if task not in TASK_SPECS or not isinstance(state, dict):
        raise ValueError("Payload must include valid 'task' and object 'state'")

    threshold = float(payload.get("threshold", 0.85))
    use_mock = force_mock or bool(payload.get("use_mock", False))
    endpoint = str(payload.get("endpoint") or default_model_url)
    model = str(payload.get("model") or "jev-ontology")

    if use_mock:
        t0 = time.perf_counter()
        output, lp_conf = _mock_predict({"task": task, "state": state, "target_output": {}})
        latency_ms = round((time.perf_counter() - t0) * 1000.0 + 1.2, 2)
        mode = "mock"
    elif effective_action == "review_cq_hops":
        hops = state.get("hops") or []
        surface = {
            "surfaceId": "a2ui_review_cq_hops",
            "title": "Review Multi-Hop CQ Graph Pattern",
            "badge": f"Validity={noul_valid} ({conf:.0%})",
            "question": state.get("question") or "",
            "hops": hops,
            "options": ["Keep Proposed Hops", "Auto-Chain Disconnected Hops", "Drop Incomplete Hops"],
            "summary": output.get("rationale", ""),
        }
    elif effective_action == "align_standard":
        raw_cands = state.get("candidate_standards") or []
        opts = [
            (c["curie"] if isinstance(c, dict) else str(c))
            for c in raw_cands
        ]
        surface = {
            "surfaceId": "a2ui_align_standard",
            "title": "Align to OHI / Reference Standard",
            "badge": f"Confidence {conf:.0%}",
            "candidateConcept": state.get("candidate_concept") or "",
            "options": [*opts, "NONE"],
            "recommended": output.get("choice"),
            "summary": output.get("rationale", ""),
        }
    else:
        schema = load_decision_json_schema()
        output, lp_conf, latency_ms, err = call_local_jev(endpoint, model, task, state, schema)
        latency_ms = round(latency_ms, 2)
        mode = "live"
        if output is None or err is not None:
            raise RuntimeError(err or "Model returned invalid JSON")

    validation_errors = validate_decision_output(task, state, output)
    effective_action, a2ui_surface = build_a2ui_preview(task, state, output, threshold)

    return {
        "mode": mode,
        "latency_ms": latency_ms,
        "output": output,
        "logprob_confidence": lp_conf,
        "validation_errors": validation_errors,
        "effective_ui_action": effective_action,
        "a2ui_surface": a2ui_surface,
    }


def save_feedback_record(
    payload: dict[str, Any],
    feedback_file: Path = FEEDBACK_FILE,
) -> dict[str, Any]:
    """Validate and append an Accept/Override record into sandbox_feedback.jsonl."""
    record = {
        "task": payload.get("task"),
        "state": payload.get("state"),
        "target_output": payload.get("target_output"),
        "source": "sandbox_feedback",
    }
    errors = validate_training_record(record)
    if errors:
        raise ValueError("; ".join(errors))

    feedback_file.parent.mkdir(parents=True, exist_ok=True)
    with feedback_file.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")
    total_lines = sum(1 for line in feedback_file.read_text(encoding="utf-8").splitlines() if line.strip())
    return {"saved": True, "feedback_count": total_lines, "file": str(feedback_file)}


def load_presets(data_dir: Path = DATA_DIR, max_per_task: int = 4) -> list[dict[str, Any]]:
    """Load representative presets from seed_gold.jsonl and eval_holdout.jsonl."""
    presets: list[dict[str, Any]] = []
    counts: dict[str, int] = {t: 0 for t in TASK_SPECS}
    for fname, origin in (("seed_gold.jsonl", "gold"), ("eval_holdout.jsonl", "eval")):
        path = data_dir / fname
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            task = row.get("task")
            if task not in counts or counts[task] >= max_per_task:
                continue
            counts[task] += 1
            presets.append(
                {
                    "id": f"{origin}_{task}_{counts[task]}",
                    "origin": origin,
                    "task": task,
                    "state": row["state"],
                    "expected": row.get("target_output"),
                }
            )
    return presets


class SandboxHandler(BaseHTTPRequestHandler):
    def __init__(self, *args: Any, model_url: str, force_mock: bool, data_dir: Path, feedback_file: Path, **kwargs: Any) -> None:
        self.model_url = model_url
        self.force_mock = force_mock
        self.data_dir = data_dir
        self.feedback_file = feedback_file
        super().__init__(*args, **kwargs)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, status: int, body: Any) -> None:
        encoded = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise ValueError("Request body must be a JSON object")
        return parsed

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/" or self.path == "/index.html":
            html = (SANDBOX_DIR / "index.html").read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)
            return

        if self.path == "/api/health":
            live_ok = False
            models: list[str] = []
            if not self.force_mock:
                try:
                    with urllib.request.urlopen(f"{self.model_url.rstrip('/')}/models", timeout=2) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                        models = [m.get("id", "") for m in data.get("data", []) if isinstance(m, dict)]
                        live_ok = True
                except Exception:
                    live_ok = False
            feedback_count = (
                sum(1 for l in self.feedback_file.read_text(encoding="utf-8").splitlines() if l.strip())
                if self.feedback_file.exists()
                else 0
            )
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "force_mock": self.force_mock,
                    "live_server_reachable": live_ok,
                    "model_url": self.model_url,
                    "models": models,
                    "feedback_count": feedback_count,
                },
            )
            return

        if self.path == "/api/presets":
            self._send_json(HTTPStatus.OK, {"presets": load_presets(self.data_dir)})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        try:
            body = self._read_json()
        except Exception as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if self.path == "/api/decide":
            try:
                result = decide_payload(body, self.model_url, force_mock=self.force_mock)
                self._send_json(HTTPStatus.OK, result)
            except urllib.error.URLError as exc:
                self._send_json(
                    HTTPStatus.BAD_GATEWAY,
                    {"error": f"Cannot reach llama.cpp at {body.get('endpoint') or self.model_url}: {exc}"},
                )
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        if self.path == "/api/feedback":
            try:
                result = save_feedback_record(body, self.feedback_file)
                self._send_json(HTTPStatus.OK, result)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})


def main() -> None:
    parser = argparse.ArgumentParser(description="Run local Jev-LinkML interactive test sandbox.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--model-url", default="http://127.0.0.1:8089/v1")
    parser.add_argument("--mock", action="store_true", help="Force deterministic offline mock mode.")
    args = parser.parse_args()

    handler_cls = partial(
        SandboxHandler,
        model_url=args.model_url,
        force_mock=args.mock,
        data_dir=DATA_DIR,
        feedback_file=FEEDBACK_FILE,
    )
    server = ThreadingHTTPServer((args.host, args.port), handler_cls)
    print(f"Jev Sandbox running at http://{args.host}:{args.port} (model={args.model_url}, mock={args.mock})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Jev Sandbox.")
        server.server_close()


if __name__ == "__main__":
    main()
