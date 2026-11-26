"""Unit tests for Jev schemas, repo extraction, zero-leakage perturbations, merge/filter, eval, and sandbox."""

from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from ml.jev.eval.evaluate import compute_brier_and_ece, extract_logprob_confidence, run_evaluation
from ml.jev.sandbox.server import build_a2ui_preview, decide_payload, save_feedback_record
from ml.jev.schemas import load_decision_json_schema, to_chatml_messages, validate_decision_output, validate_training_record
from ml.jev.scripts.extract_repo_ontologies import extract_all_ontologies
from ml.jev.scripts.generate_perturbations import generate_datasets
from ml.jev.scripts.merge_and_filter import merge_and_split


class TestJevPipeline(unittest.TestCase):
    def test_schema_and_contradiction_validation(self) -> None:
        schema = load_decision_json_schema()
        self.assertEqual(schema["title"], "JevDecision")

        valid_rec = {
            "task": "validate_domain_range",
            "state": {"slot": "hasOwner", "proposed_domain": "Document", "proposed_range": "Agent"},
            "target_output": {
                "rationale": "Document owned by Agent is semantically sound.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": True,
                "score": 0.92,
                "confidence": 0.90,
                "ui_action": "auto_stage",
            },
        }
        self.assertEqual(validate_training_record(valid_rec), [])

        bad_contradiction = {
            **valid_rec,
            "target_output": {**valid_rec["target_output"], "noul_valid": False, "ui_action": "auto_stage"},
        }
        errs = validate_training_record(bad_contradiction)
        self.assertTrue(any("Contradiction" in e for e in errs))

        bad_low_conf = {
            **valid_rec,
            "target_output": {**valid_rec["target_output"], "confidence": 0.55, "ui_action": "auto_stage"},
        }
        self.assertTrue(any("Contradiction" in e for e in validate_training_record(bad_low_conf)))

        bad_parent = {
            "task": "select_parent_class",
            "state": {"candidate_class": "Pump", "candidate_parents": ["Component", "System"]},
            "target_output": {
                "rationale": "Not in candidate list.",
                "decision_type": "choice",
                "choice": "UnknownClass",
                "noul_valid": None,
                "score": None,
                "confidence": 0.88,
                "ui_action": "auto_stage",
            },
        }
        self.assertTrue(any("candidate_parents" in e for e in validate_decision_output(bad_parent["task"], bad_parent["state"], bad_parent["target_output"])))

        chatml = to_chatml_messages(valid_rec)
        self.assertEqual(len(chatml["messages"]), 3)
        self.assertEqual(chatml["messages"][2]["role"], "assistant")

        valid_hop = {
            "task": "validate_cq_hop_pattern",
            "state": {
                "ontology": "Test",
                "question": "Which sensors measure heat?",
                "hops": [
                    {"subject": "Station", "predicate": "hosts", "object": "Sensor"},
                    {"subject": "Sensor", "predicate": "measures", "object": "Heat"},
                ],
            },
            "target_output": {
                "rationale": "Valid 2-hop chain.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": True,
                "score": 0.94,
                "confidence": 0.92,
                "ui_action": "auto_stage",
            },
        }
        self.assertEqual(validate_training_record(valid_hop), [])

        valid_std = {
            "task": "align_standard_term",
            "state": {
                "ontology": "Test",
                "candidate_concept": "ThermalReading",
                "candidate_standards": [{"curie": "sosa:Observation"}, {"curie": "erp:PurchaseOrder"}],
            },
            "target_output": {
                "rationale": "Specializes sosa:Observation.",
                "decision_type": "choice",
                "choice": "subClassOf:sosa:Observation",
                "noul_valid": None,
                "score": None,
                "confidence": 0.91,
                "ui_action": "auto_stage",
            },
        }
        self.assertEqual(validate_training_record(valid_std), [])

    def test_extract_perturb_merge_and_zero_leakage(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            onto_dir = tmp_path / "ontologies"
            train_out = tmp_path / "perturbations_train.jsonl"
            eval_out = tmp_path / "eval_holdout.jsonl"
            splits_dir = tmp_path / "splits"

            ontologies = extract_all_ontologies(out_dir=onto_dir)
            self.assertGreaterEqual(len(ontologies), 10)
            ids = {o["ontology_id"] for o in ontologies}
            self.assertIn("nuclear_decommissioning_test_ontology", ids)
            self.assertIn("sosa", ids)

            train_rows, eval_rows = generate_datasets(
                ontologies_dir=onto_dir,
                train_out=train_out,
                eval_out=eval_out,
                train_per_task=40,
                eval_per_task=15,
                seed=7,
            )
            self.assertEqual(len(train_rows), 200)
            self.assertEqual(len(eval_rows), 75)

            eval_ontos = {r["ontology"] for r in eval_rows}
            train_ontos = {r["ontology"] for r in train_rows}
            self.assertTrue(eval_ontos.isdisjoint(train_ontos))

            # Add one valid gold row and one invalid row into tmp data dir
            gold_file = tmp_path / "seed_gold.jsonl"
            gold_row = {
                "task": "classify_entity_kind",
                "state": {"candidate_symbol": "DoseRateLimit", "description": "Regulatory threshold value."},
                "target_output": {
                    "rationale": "DoseRateLimit could be scalar attribute or constraint class.",
                    "decision_type": "choice",
                    "choice": "attribute",
                    "noul_valid": None,
                    "score": None,
                    "confidence": 0.58,
                    "ui_action": "clarify_entity_kind",
                },
            }
            invalid_row = {
                "task": "validate_domain_range",
                "state": {"slot": "badSlot", "proposed_domain": "A", "proposed_range": "B"},
                "target_output": {
                    "rationale": "Contradictory row",
                    "decision_type": "noul",
                    "choice": None,
                    "noul_valid": False,
                    "score": 0.1,
                    "confidence": 0.9,
                    "ui_action": "auto_stage",
                },
            }
            gold_file.write_text(
                json.dumps(gold_row) + "\n" + json.dumps(invalid_row) + "\n",
                encoding="utf-8",
            )

            stats = merge_and_split(data_dir=tmp_path, splits_dir=splits_dir, gold_weight=3)
            self.assertEqual(stats["drops"].get("contradiction"), 1)
            self.assertGreater(stats["train_rows"], 0)
            self.assertGreater(stats["val_rows"], 0)

            # Verify no eval state hash appears in train or val
            eval_hashes = {
                hashlib.sha256(json.dumps({"task": r["task"], "state": r["state"]}, sort_keys=True).encode()).hexdigest()
                for r in eval_rows
            }
            for split_file in (splits_dir / "train.jsonl", splits_dir / "val.jsonl"):
                for line in split_file.read_text(encoding="utf-8").splitlines():
                    user_msg = json.loads(json.loads(line)["messages"][1]["content"])
                    h = hashlib.sha256(json.dumps(user_msg, sort_keys=True).encode()).hexdigest()
                    self.assertNotIn(h, eval_hashes)

    def test_eval_metrics_and_sandbox_roundtrip(self) -> None:
        brier, ece = compute_brier_and_ece([0.9, 0.2], [1, 0])
        self.assertLess(brier, 0.05)
        self.assertLess(ece, 0.2)

        lp_payload = {
            "content": [
                {"token": '{"choice":', "logprob": -0.01},
                {"token": '"class"', "logprob": -0.05},
            ]
        }
        lp_conf = extract_logprob_confidence(lp_payload, {"decision_type": "choice", "choice": "class"})
        self.assertIsNotNone(lp_conf)
        self.assertGreater(lp_conf or 0.0, 0.90)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            report = run_evaluation(
                mock=True,
                limit=25,
                json_out=tmp_path / "eval.json",
                md_out=tmp_path / "eval.md",
            )
            self.assertEqual(report["total_examples"], 25)
            self.assertEqual(report["schema_valid_rate"], 1.0)
            self.assertTrue((tmp_path / "eval.md").exists())

            dec = decide_payload(
                {
                    "task": "select_parent_class",
                    "state": {
                        "candidate_class": "GammaSensor",
                        "candidate_parents": ["Sensor", "Platform"],
                    },
                    "threshold": 0.85,
                },
                default_model_url="http://127.0.0.1:8089/v1",
                force_mock=True,
            )
            self.assertEqual(dec["output"]["choice"], "Sensor")
            self.assertEqual(dec["effective_ui_action"], "auto_stage")

            # Lowering confidence below threshold must escalate to fallback A2UI widget
            eff, surface = build_a2ui_preview(
                "select_parent_class",
                {"candidate_class": "GammaSensor", "candidate_parents": ["Sensor", "Platform"]},
                {**dec["output"], "confidence": 0.72},
                threshold=0.85,
            )
            self.assertEqual(eff, "disambiguate_parent")
            self.assertEqual(surface["surfaceId"], "a2ui_disambiguate_parent")

            fb = save_feedback_record(
                {
                    "task": "select_parent_class",
                    "state": {"candidate_class": "GammaSensor", "candidate_parents": ["Sensor", "Platform"]},
                    "target_output": dec["output"],
                },
                feedback_file=tmp_path / "feedback.jsonl",
            )
            self.assertTrue(fb["saved"])
            self.assertEqual(fb["feedback_count"], 1)


if __name__ == "__main__":
    unittest.main()
