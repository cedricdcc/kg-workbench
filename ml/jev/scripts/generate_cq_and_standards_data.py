"""Generate LinkML multi-hop CQ pattern & OHI/user-added standards datasets for Jev.

Produces:
  1. Appends 18 gold examples (9 validate_cq_hop_pattern, 9 align_standard_term)
     idempotently to ml/jev/data/seed_gold.jsonl.
  2. Writes ~900 balanced training examples to ml/jev/data/cq_standards_train.jsonl
     spanning all 9 built-in ohi.dev standards AND simulated user-added standards.
  3. Appends 72 unseen held-out eval examples (36 per new task) idempotently to
     ml/jev/data/eval_holdout.jsonl from disjoint domains/ontos.
"""

from __future__ import annotations

import argparse
import json
import random
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.jev.schemas import validate_training_record  # noqa: E402

DATA_DIR = REPO_ROOT / "ml" / "jev" / "data"
BUILTIN_PUBS_PATH = (
    REPO_ROOT / "src" / "features" / "ontology" / "server" / "ohi" / "builtin-publications.ts"
)


def extract_builtin_ohi_terms(ts_path: Path = BUILTIN_PUBS_PATH) -> list[dict[str, Any]]:
    """Parse built-in ohi.dev LinkML YAML blocks from builtin-publications.ts (stdlib only)."""
    if not ts_path.exists():
        return []
    text = ts_path.read_text(encoding="utf-8")
    blocks = re.findall(r"const\s+[A-Z0-9_]+_LINKML\s*=\s*`([^`]+)`", text, flags=re.DOTALL)
    terms: list[dict[str, Any]] = []

    for block in blocks:
        lines = block.splitlines()
        prefix = "ohi"
        section = ""
        current_name = ""
        current_desc = ""
        current_domain = ""
        current_range = ""

        def flush_item() -> None:
            if current_name and section in ("classes", "slots"):
                terms.append(
                    {
                        "curie": f"{prefix}:{current_name}",
                        "label": current_name,
                        "type": "class" if section == "classes" else "slot",
                        "description": current_desc or f"{prefix} {current_name}",
                        "domain": current_domain,
                        "range": current_range,
                        "source": "ohi",
                        "standard": prefix,
                    }
                )

        for raw in lines:
            if not raw.strip() or raw.strip().startswith("#"):
                continue
            indent = len(raw) - len(raw.lstrip(" "))
            stripped = raw.strip()

            if indent == 0:
                if stripped.startswith("name:"):
                    flush_item()
                    current_name = ""
                    prefix = stripped.split(":", 1)[1].strip().strip('"\'')
                elif stripped == "classes:":
                    flush_item()
                    current_name = ""
                    section = "classes"
                elif stripped == "slots:":
                    flush_item()
                    current_name = ""
                    section = "slots"
                elif stripped.endswith(":"):
                    flush_item()
                    current_name = ""
                    section = ""
            elif section in ("classes", "slots") and indent == 2 and stripped.endswith(":"):
                flush_item()
                current_name = stripped[:-1].strip().strip('"\'')
                current_desc = ""
                current_domain = ""
                current_range = ""
            elif current_name and indent >= 4:
                if stripped.startswith("description:"):
                    current_desc = stripped.split(":", 1)[1].strip().strip('"\'')
                elif stripped.startswith("domain:"):
                    current_domain = stripped.split(":", 1)[1].strip().strip('"\'')
                elif stripped.startswith("range:"):
                    current_range = stripped.split(":", 1)[1].strip().strip('"\'')
        flush_item()

    # Deduplicate by curie
    dedup: dict[str, dict[str, Any]] = {}
    for item in terms:
        dedup.setdefault(item["curie"], item)
    return list(dedup.values())


# Representative user-added external standards across industries so Jev generalizes
# to custom vocabularies uploaded/synced by end users at runtime.
USER_STANDARD_CATALOG: list[dict[str, Any]] = [
    {"curie": "erp:PurchaseOrder", "label": "PurchaseOrder", "type": "class", "description": "Commercial buyer order committing payment for goods or services.", "source": "user_standard"},
    {"curie": "erp:VendorAccount", "label": "VendorAccount", "type": "class", "description": "Supplier ledger profile in an enterprise ERP.", "source": "user_standard"},
    {"curie": "erp:CostCenter", "label": "CostCenter", "type": "class", "description": "Organizational accounting unit tracking operational expenses.", "source": "user_standard"},
    {"curie": "erp:approvedBy", "label": "approvedBy", "type": "slot", "description": "Links a financial document to an approving manager.", "source": "user_standard"},
    {"curie": "bim:BuildingStorey", "label": "BuildingStorey", "type": "class", "description": "Horizontal level or floor inside a physical building.", "source": "user_standard"},
    {"curie": "bim:HVACZone", "label": "HVACZone", "type": "class", "description": "Thermal control space served by air handling equipment.", "source": "user_standard"},
    {"curie": "bim:locatedInZone", "label": "locatedInZone", "type": "slot", "description": "Relates a building asset or sensor to its BIM zone.", "source": "user_standard"},
    {"curie": "fhir:ClinicalEncounter", "label": "ClinicalEncounter", "type": "class", "description": "Interaction between a patient and healthcare provider.", "source": "user_standard"},
    {"curie": "fhir:DiagnosticReport", "label": "DiagnosticReport", "type": "class", "description": "Findings and interpretation of diagnostic tests.", "source": "user_standard"},
    {"curie": "fhir:MedicationRequest", "label": "MedicationRequest", "type": "class", "description": "Order or prescription for medication supplied to a patient.", "source": "user_standard"},
    {"curie": "isa95:WorkCenter", "label": "WorkCenter", "type": "class", "description": "Production equipment grouping executing manufacturing orders.", "source": "user_standard"},
    {"curie": "isa95:ProductionLot", "label": "ProductionLot", "type": "class", "description": "Traceable batch of material produced in a manufacturing run.", "source": "user_standard"},
    {"curie": "isa95:MaintenanceOrder", "label": "MaintenanceOrder", "type": "class", "description": "Scheduled inspection or repair work order for plant assets.", "source": "user_standard"},
    {"curie": "fibo:LegalEntity", "label": "LegalEntity", "type": "class", "description": "Juridical person or corporation capable of entering contracts.", "source": "user_standard"},
    {"curie": "fibo:FinancialInstrument", "label": "FinancialInstrument", "type": "class", "description": "Tradable monetary contract representing an asset or liability.", "source": "user_standard"},
    {"curie": "cim:Substation", "label": "Substation", "type": "class", "description": "Electrical transmission station transforming voltage levels.", "source": "user_standard"},
    {"curie": "cim:FeederCircuit", "label": "FeederCircuit", "type": "class", "description": "Power distribution line delivering electricity from a substation.", "source": "user_standard"},
    {"curie": "omop:ConditionOccurrence", "label": "ConditionOccurrence", "type": "class", "description": "Recorded clinical diagnosis or pathological state of a person.", "source": "user_standard"},
]

TRAIN_CHAIN_TEMPLATES: list[dict[str, Any]] = [
    {
        "ontology": "IoT_Telemetry",
        "q": "Which sensors installed on {domain} Station measure {prop}?",
        "hops": [
            {"subject": "WeatherStation", "predicate": "hostsSensor", "object": "SensorNode"},
            {"subject": "SensorNode", "predicate": "measuresProperty", "object": "ObservableProperty"},
        ],
        "extra_classes": ["Platform", "Observation"],
        "extra_rels": ["madeObservation", "hasFeatureOfInterest"],
        "alt_prop": "TelemetryMetric",
    },
    {
        "ontology": "Procurement_Ops",
        "q": "Which suppliers fulfilled purchase orders approved under {dept} budgets?",
        "hops": [
            {"subject": "Supplier", "predicate": "fulfillsOrder", "object": "PurchaseOrder"},
            {"subject": "PurchaseOrder", "predicate": "chargedTo", "object": "BudgetAccount"},
        ],
        "extra_classes": ["Invoice", "Contract", "Buyer"],
        "extra_rels": ["issuedBy", "signedBy"],
        "alt_prop": "CostCenter",
    },
    {
        "ontology": "Manufacturing_MES",
        "q": "Which operators calibrated machines that produced {lot} batches?",
        "hops": [
            {"subject": "Operator", "predicate": "calibrates", "object": "MachineTool"},
            {"subject": "MachineTool", "predicate": "producesLot", "object": "ProductionLot"},
        ],
        "extra_classes": ["WorkOrder", "Shift", "QualityCheck"],
        "extra_rels": ["assignedTo", "inspectedBy"],
        "alt_prop": "AssemblyUnit",
    },
    {
        "ontology": "Clinical_Care",
        "q": "Which physicians ordered lab tests during inpatient {visit} encounters?",
        "hops": [
            {"subject": "Physician", "predicate": "attendsEncounter", "object": "ClinicalEncounter"},
            {"subject": "ClinicalEncounter", "predicate": "requestsTest", "object": "LabOrder"},
            {"subject": "LabOrder", "predicate": "yieldsResult", "object": "DiagnosticReport"},
        ],
        "extra_classes": ["Patient", "Ward"],
        "extra_rels": ["admittedTo", "diagnosedWith"],
        "alt_prop": "OutpatientVisit",
    },
    {
        "ontology": "Provenance_Catalog",
        "q": "Which agents authored datasets derived from {src} publications?",
        "hops": [
            {"subject": "Agent", "predicate": "authoredDataset", "object": "Dataset"},
            {"subject": "Dataset", "predicate": "wasDerivedFrom", "object": "SourcePublication"},
        ],
        "extra_classes": ["Distribution", "Catalog", "Activity"],
        "extra_rels": ["hasDistribution", "generatedBy"],
        "alt_prop": "DataRecord",
    },
    {
        "ontology": "Smart_Building",
        "q": "Which chillers serve thermal zones experiencing {alert} alarms?",
        "hops": [
            {"subject": "ChillerUnit", "predicate": "servesZone", "object": "HVACZone"},
            {"subject": "HVACZone", "predicate": "triggersAlarm", "object": "FaultAlarm"},
        ],
        "extra_classes": ["Floor", "Thermostat", "Technician"],
        "extra_rels": ["locatedOn", "acknowledgedBy"],
        "alt_prop": "ZoneController",
    },
    {
        "ontology": "Logistics_Freight",
        "q": "Which vessels carried containers cleared by customs at {port} terminals?",
        "hops": [
            {"subject": "CargoVessel", "predicate": "transportsContainer", "object": "ShippingContainer"},
            {"subject": "ShippingContainer", "predicate": "clearedAt", "object": "CustomsTerminal"},
        ],
        "extra_classes": ["Manifest", "PortAuthority", "Broker"],
        "extra_rels": ["dockedAt", "filedBy"],
        "alt_prop": "FreightUnit",
    },
    {
        "ontology": "Finance_Compliance",
        "q": "Which subsidiaries hold instruments audited by {firm} auditors?",
        "hops": [
            {"subject": "SubsidiaryEntity", "predicate": "holdsInstrument", "object": "FinancialInstrument"},
            {"subject": "FinancialInstrument", "predicate": "auditedBy", "object": "AuditFirm"},
        ],
        "extra_classes": ["HoldingCompany", "LedgerEntry"],
        "extra_rels": ["ownedBy", "reportedIn"],
        "alt_prop": "Portfolio",
    },
    {
        "ontology": "Grid_Operations",
        "q": "Which substations feed distribution circuits affected by {event} outages?",
        "hops": [
            {"subject": "Substation", "predicate": "energizesCircuit", "object": "FeederCircuit"},
            {"subject": "FeederCircuit", "predicate": "affectedByOutage", "object": "OutageEvent"},
        ],
        "extra_classes": ["Transformer", "SmartMeter"],
        "extra_rels": ["monitoredBy", "locatedIn"],
        "alt_prop": "GridZone",
    },
]

EVAL_CHAIN_TEMPLATES: list[dict[str, Any]] = [
    {
        "ontology": "Aerospace_Propulsion",
        "q": "Which propulsion engineers signed off telemetry tests for {stage} thrusters?",
        "hops": [
            {"subject": "PropulsionEngineer", "predicate": "approvesTest", "object": "StaticFireTest"},
            {"subject": "StaticFireTest", "predicate": "evaluatesThruster", "object": "ThrusterAssembly"},
        ],
        "extra_classes": ["LaunchVehicle", "FuelValve", "FlightLog"],
        "extra_rels": ["mountedOn", "recordedIn"],
    },
    {
        "ontology": "Genomics_Biobank",
        "q": "Which biospecimens sequenced on Illumina platforms carry {variant} mutations?",
        "hops": [
            {"subject": "Biospecimen", "predicate": "sequencedInRun", "object": "SequencingRun"},
            {"subject": "SequencingRun", "predicate": "detectsVariant", "object": "GenomicVariant"},
        ],
        "extra_classes": ["Donor", "GenePanel", "Cohort"],
        "extra_rels": ["collectedFrom", "annotatedBy"],
    },
    {
        "ontology": "Maritime_Fleet",
        "q": "Which port pilots guided tankers entering {channel} berths?",
        "hops": [
            {"subject": "PortPilot", "predicate": "guidesVessel", "object": "OilTanker"},
            {"subject": "OilTanker", "predicate": "moorsAtBerth", "object": "DeepwaterBerth"},
        ],
        "extra_classes": ["Harbor", "Tugboat", "TideGauge"],
        "extra_rels": ["assistedBy", "locatedIn"],
    },
    {
        "ontology": "Agronomy_Soil",
        "q": "Which irrigation valves supply crop parcels showing low {moisture} levels?",
        "hops": [
            {"subject": "IrrigationValve", "predicate": "watersParcel", "object": "CropParcel"},
            {"subject": "CropParcel", "predicate": "hasSoilReading", "object": "MoistureReading"},
        ],
        "extra_classes": ["FarmBlock", "Agronomist", "FertilizerPlan"],
        "extra_rels": ["managedBy", "receivesPlan"],
    },
]

STANDARD_MATCH_SCENARIOS: list[dict[str, Any]] = [
    # Built-in ohi.dev scenarios
    {"ontology": "IoT_Telemetry", "concept": "TelemetryReading", "desc": "Timestamped measurement made by a physical sensor on a feature.", "candidates": ["sosa:Observation", "prov:Activity", "dcat:Distribution", "schema:Event"], "choice": "subClassOf:sosa:Observation", "conf": 0.91, "ui": "auto_stage"},
    {"ontology": "IoT_Telemetry", "concept": "Platform", "desc": "Physical structure or station hosting one or more mounted sensors.", "candidates": ["sosa:Platform", "org:Site", "ssn:System", "dcat:Catalog"], "choice": "sosa:Platform", "conf": 0.94, "ui": "auto_stage"},
    {"ontology": "OpenData_Portal", "concept": "Dataset", "desc": "Curated collection of data published for discovery and download.", "candidates": ["dcat:Dataset", "dcat:Distribution", "prov:Entity", "dcterms:BibliographicResource"], "choice": "dcat:Dataset", "conf": 0.95, "ui": "auto_stage"},
    {"ontology": "OpenData_Portal", "concept": "wasGeneratedBy", "desc": "Links a derived artifact to the workflow activity that produced it.", "candidates": ["prov:wasGeneratedBy", "dcterms:creator", "prov:wasDerivedFrom", "sosa:madeBySensor"], "choice": "prov:wasGeneratedBy", "conf": 0.93, "ui": "auto_stage"},
    {"ontology": "Taxonomy_KM", "concept": "DomainTaxonomyTerm", "desc": "Controlled concept node arranged in broader/narrower hierarchy.", "candidates": ["skos:Concept", "skos:ConceptScheme", "schema:Thing", "foaf:Document"], "choice": "subClassOf:skos:Concept", "conf": 0.90, "ui": "auto_stage"},
    {"ontology": "Enterprise_Org", "concept": "OrganizationalUnit", "desc": "Operational department within a larger corporate organization.", "candidates": ["org:OrganizationalUnit", "org:Organization", "foaf:Group", "prov:Agent"], "choice": "org:OrganizationalUnit", "conf": 0.93, "ui": "auto_stage"},
    {"ontology": "Social_Directory", "concept": "Person", "desc": "Individual human profile with name, contact address, and memberships.", "candidates": ["foaf:Person", "prov:Agent", "schema:Person", "org:Role"], "choice": "foaf:Person", "conf": 0.62, "ui": "align_standard"},
    {"ontology": "Research_Archive", "concept": "BibliographicCitation", "desc": "Published reference record with title, creator, and issued date.", "candidates": ["dcterms:BibliographicResource", "dcat:Dataset", "schema:CreativeWork", "skos:Concept"], "choice": "dcterms:BibliographicResource", "conf": 0.60, "ui": "align_standard"},
    {"ontology": "Sensor_Network", "concept": "TelemetryProbe", "desc": "Hardware sensing device or integrated system deployment.", "candidates": ["sosa:Sensor", "ssn:System", "ssn:Deployment", "prov:Entity"], "choice": "sosa:Sensor", "conf": 0.59, "ui": "align_standard"},
    # User-added custom standards
    {"ontology": "Procurement_ERP", "concept": "PurchaseOrder", "desc": "Buyer order document authorizing supplier fulfillment and billing.", "candidates": ["erp:PurchaseOrder", "schema:Invoice", "dcterms:BibliographicResource", "fibo:FinancialInstrument"], "choice": "erp:PurchaseOrder", "conf": 0.94, "ui": "auto_stage"},
    {"ontology": "Procurement_ERP", "concept": "SupplierAccount", "desc": "Registered vendor account with remittance and ledger settings.", "candidates": ["erp:VendorAccount", "org:Organization", "foaf:Agent", "fibo:LegalEntity"], "choice": "erp:VendorAccount", "conf": 0.91, "ui": "auto_stage"},
    {"ontology": "Smart_Building", "concept": "MechanicalRoomFloor", "desc": "Floor level inside a commercial facility housing HVAC equipment.", "candidates": ["bim:BuildingStorey", "bim:HVACZone", "sosa:Platform", "org:Site"], "choice": "subClassOf:bim:BuildingStorey", "conf": 0.89, "ui": "auto_stage"},
    {"ontology": "Clinical_Care", "concept": "InpatientVisit", "desc": "Hospital admission encounter between patient and clinical staff.", "candidates": ["fhir:ClinicalEncounter", "prov:Activity", "schema:Event", "omop:ConditionOccurrence"], "choice": "subClassOf:fhir:ClinicalEncounter", "conf": 0.92, "ui": "auto_stage"},
    {"ontology": "Clinical_Care", "concept": "LabResultSummary", "desc": "Structured laboratory test findings or clinical assessment report.", "candidates": ["fhir:DiagnosticReport", "omop:ConditionOccurrence", "dcat:Dataset", "prov:Entity"], "choice": "fhir:DiagnosticReport", "conf": 0.61, "ui": "align_standard"},
    {"ontology": "Manufacturing_MES", "concept": "BatchLot", "desc": "Identified quantity of product manufactured under unified conditions.", "candidates": ["isa95:ProductionLot", "isa95:WorkCenter", "prov:Entity", "erp:CostCenter"], "choice": "isa95:ProductionLot", "conf": 0.94, "ui": "auto_stage"},
    {"ontology": "Finance_Compliance", "concept": "CorporateIssuer", "desc": "Legally incorporated organization issuing financial securities.", "candidates": ["fibo:LegalEntity", "org:Organization", "fibo:FinancialInstrument", "foaf:Organization"], "choice": "fibo:LegalEntity", "conf": 0.64, "ui": "align_standard"},
    {"ontology": "Grid_Operations", "concept": "DistributionFeeder", "desc": "Medium-voltage power feeder circuit extending from a substation.", "candidates": ["cim:FeederCircuit", "cim:Substation", "sosa:Platform", "ssn:System"], "choice": "cim:FeederCircuit", "conf": 0.93, "ui": "auto_stage"},
    # Domain-specific concepts with no good standard match -> NONE
    {"ontology": "Manufacturing_MES", "concept": "SpindleThermalDriftOffset", "desc": "Proprietary CNC spindle thermal compensation offset curve table.", "candidates": ["sosa:Observation", "isa95:WorkCenter", "prov:Entity", "skos:Concept"], "choice": "NONE", "conf": 0.90, "ui": "auto_stage"},
    {"ontology": "Procurement_ERP", "concept": "ThreeWayMatchToleranceRule", "desc": "Internal accounting rule controlling invoice-to-receipt variance threshold.", "candidates": ["erp:CostCenter", "fibo:FinancialInstrument", "dcterms:Policy", "skos:Concept"], "choice": "NONE", "conf": 0.89, "ui": "auto_stage"},
]

EVAL_STANDARD_SCENARIOS: list[dict[str, Any]] = [
    {"ontology": "Aerospace_Propulsion", "concept": "CryoTestStand", "desc": "Physical test platform mounting rocket engines and instrumentation.", "candidates": ["sosa:Platform", "cim:Substation", "prov:Entity", "org:Site"], "choice": "subClassOf:sosa:Platform", "conf": 0.90, "ui": "auto_stage"},
    {"ontology": "Aerospace_Propulsion", "concept": "PressureTransducer", "desc": "Sensor device measuring chamber pressure during hot-fire runs.", "candidates": ["sosa:Sensor", "ssn:System", "prov:Agent", "dcat:Dataset"], "choice": "subClassOf:sosa:Sensor", "conf": 0.91, "ui": "auto_stage"},
    {"ontology": "Aerospace_Propulsion", "concept": "FlightTelemetryBundle", "desc": "Published downloadable dataset of post-flight sensor streams.", "candidates": ["dcat:Dataset", "dcat:Distribution", "prov:Entity", "schema:Dataset"], "choice": "dcat:Dataset", "conf": 0.61, "ui": "align_standard"},
    {"ontology": "Genomics_Biobank", "concept": "PathologyReport", "desc": "Clinical diagnostic findings interpreting genomic assay results.", "candidates": ["fhir:DiagnosticReport", "omop:ConditionOccurrence", "dcterms:BibliographicResource", "prov:Entity"], "choice": "fhir:DiagnosticReport", "conf": 0.93, "ui": "auto_stage"},
    {"ontology": "Genomics_Biobank", "concept": "OntologyPhenotypeTerm", "desc": "Controlled vocabulary concept in a disease classification scheme.", "candidates": ["skos:Concept", "skos:ConceptScheme", "foaf:Document", "org:Role"], "choice": "subClassOf:skos:Concept", "conf": 0.90, "ui": "auto_stage"},
    {"ontology": "Genomics_Biobank", "concept": "ConsortiumPartner", "desc": "Research institution collaborating in a federated biobank group.", "candidates": ["org:Organization", "fibo:LegalEntity", "foaf:Organization", "prov:Agent"], "choice": "org:Organization", "conf": 0.63, "ui": "align_standard"},
    {"ontology": "Maritime_Fleet", "concept": "BunkerFuelPurchaseOrder", "desc": "Commercial procurement order for marine fuel delivery.", "candidates": ["erp:PurchaseOrder", "fibo:FinancialInstrument", "schema:Order", "dcat:Distribution"], "choice": "erp:PurchaseOrder", "conf": 0.92, "ui": "auto_stage"},
    {"ontology": "Agronomy_Soil", "concept": "SubsurfaceMoistureSensor", "desc": "In-field probe observing soil moisture volumetric water content.", "candidates": ["sosa:Sensor", "sosa:Observation", "ssn:System", "bim:HVACZone"], "choice": "subClassOf:sosa:Sensor", "conf": 0.91, "ui": "auto_stage"},
    {"ontology": "Agronomy_Soil", "concept": "EvapotranspirationCorrectionFactor", "desc": "Custom agronomic micro-climate crop coefficient calibration constant.", "candidates": ["sosa:ObservableProperty", "skos:Concept", "erp:CostCenter", "prov:Entity"], "choice": "NONE", "conf": 0.89, "ui": "auto_stage"},
]


def _build_hop_records_from_template(
    tpl: dict[str, Any],
    variants: int,
    rng: random.Random,
    is_eval: bool = False,
) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    onto = tpl["ontology"]
    base_hops: list[dict[str, str]] = tpl["hops"]
    classes = list({c for h in base_hops for c in (h["subject"], h["object"])} | set(tpl.get("extra_classes", [])))
    rels = list({h["predicate"] for h in base_hops} | set(tpl.get("extra_rels", [])))
    fillers = ["Primary", "Regional", "Critical", "Core", "Secondary", "Active", "Tier1", "Facility"]

    for idx in range(variants):
        filler = fillers[idx % len(fillers)]
        question = tpl["q"].format(
            domain=filler, prop=filler, dept=filler, lot=filler, visit=filler,
            src=filler, alert=filler, port=filler, firm=filler, event=filler,
            stage=filler, variant=filler, channel=filler, moisture=filler,
        )
        mode = idx % 5

        if mode in (0, 1):
            # Valid connected chain -> auto_stage
            hops = [dict(h) for h in base_hops]
            conf = round(rng.uniform(0.88, 0.96), 2)
            score = round(rng.uniform(0.89, 0.96), 2)
            out = {
                "rationale": f"All {len(hops)} hop(s) connect cleanly across shared intermediate classes.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": True,
                "score": score,
                "confidence": conf,
                "ui_action": "auto_stage",
            }
        elif mode == 2 and len(base_hops) >= 2:
            # Disconnected hop chain (broken bridge) -> noul_valid=false, review_cq_hops
            hops = [
                dict(base_hops[0]),
                {
                    "subject": tpl.get("extra_classes", ["UnrelatedNode"])[0],
                    "predicate": base_hops[1]["predicate"],
                    "object": base_hops[1]["object"],
                },
            ]
            conf = round(rng.uniform(0.86, 0.94), 2)
            score = round(rng.uniform(0.12, 0.28), 2)
            out = {
                "rationale": f"Hop 1 ends at '{base_hops[0]['object']}' while hop 2 starts at '{hops[1]['subject']}', breaking chain continuity.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": False,
                "score": score,
                "confidence": conf,
                "ui_action": "review_cq_hops",
            }
        elif mode == 3:
            # Missing / unmapped concept in hop -> noul_valid=false, review_cq_hops
            hops = [
                dict(base_hops[0]),
                {
                    "subject": base_hops[-1]["subject"],
                    "predicate": None,
                    "object": None,
                },
            ]
            conf = round(rng.uniform(0.88, 0.95), 2)
            score = round(rng.uniform(0.08, 0.22), 2)
            out = {
                "rationale": "Hop pattern contains unmapped predicate or object class slots requiring CQ graph completion.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": False,
                "score": score,
                "confidence": conf,
                "ui_action": "review_cq_hops",
            }
        else:
            # Borderline / single-hop shortcut over multi-hop question -> review_cq_hops
            hops = [
                {
                    "subject": base_hops[0]["subject"],
                    "predicate": rels[-1] if rels else base_hops[0]["predicate"],
                    "object": base_hops[-1]["object"],
                }
            ]
            conf = round(rng.uniform(0.55, 0.66), 2)
            score = round(rng.uniform(0.52, 0.65), 2)
            out = {
                "rationale": "Single shortcut hop omits intermediate bridge concept and should be reviewed for multi-hop decomposition.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": True,
                "score": score,
                "confidence": conf,
                "ui_action": "review_cq_hops",
            }

        records.append(
            {
                "task": "validate_cq_hop_pattern",
                "ontology": onto,
                "source": "eval_holdout" if is_eval else "cq_and_standards",
                "state": {
                    "ontology": onto,
                    "question": question,
                    "hops": hops,
                    "existing_classes": sorted(classes)[:8],
                    "existing_relations": sorted(rels)[:8],
                },
                "target_output": out,
            }
        )
    return records


def _build_standard_records(
    scenarios: list[dict[str, Any]],
    all_standard_terms: list[dict[str, Any]],
    target_count: int,
    rng: random.Random,
    is_eval: bool = False,
) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    terms_by_curie = {t["curie"]: t for t in all_standard_terms}
    prefixes = ["Core", "Local", "Enterprise", "Site", "Regional", "Smart", "Unified", "Field"]

    idx = 0
    while len(records) < target_count:
        sc = scenarios[idx % len(scenarios)]
        suffix = prefixes[idx % len(prefixes)] if idx >= len(scenarios) else ""
        concept_name = f"{suffix}{sc['concept']}" if suffix and sc["choice"].startswith("subClassOf:") else sc["concept"]
        # Vary candidate description phrasings across repetitions
        desc_variant = sc["desc"] if idx < len(scenarios) else f"{sc['desc']} (variant {idx // len(scenarios)})"

        cand_objs = []
        for curie in sc["candidates"]:
            meta = terms_by_curie.get(curie)
            cand_objs.append(
                {
                    "curie": curie,
                    "label": meta["label"] if meta else curie.split(":")[-1],
                    "source": meta["source"] if meta else ("ohi" if curie.split(":")[0] in ("sosa", "ssn", "prov", "dcat", "skos", "dcterms", "org", "foaf", "schema") else "user_standard"),
                    "description": (meta["description"] if meta else curie)[:100],
                }
            )

        out = {
            "rationale": f"Evaluated '{concept_name}' against candidate OHI and user standard CURIEs -> {sc['choice']}.",
            "decision_type": "choice",
            "choice": sc["choice"],
            "noul_valid": None,
            "score": None,
            "confidence": round(min(0.97, max(0.52, sc["conf"] + rng.uniform(-0.02, 0.02))), 2),
            "ui_action": sc["ui"],
        }
        rec = {
            "task": "align_standard_term",
            "ontology": sc["ontology"],
            "source": "eval_holdout" if is_eval else "cq_and_standards",
            "state": {
                "ontology": sc["ontology"],
                "candidate_concept": concept_name,
                "description": desc_variant,
                "candidate_standards": cand_objs,
            },
            "target_output": out,
        }
        if not validate_training_record(rec):
            records.append(rec)
        idx += 1
    return records


def build_gold_examples() -> list[dict[str, Any]]:
    gold_hop = [
        {
            "task": "validate_cq_hop_pattern",
            "ontology": "Gold_IoT",
            "source": "carbon_high_gold",
            "state": {
                "ontology": "Gold_IoT",
                "question": "Which weather stations host sensors that observe ambient air temperature?",
                "hops": [
                    {"subject": "WeatherStation", "predicate": "hosts", "object": "Sensor"},
                    {"subject": "Sensor", "predicate": "observesProperty", "object": "AirTemperature"},
                ],
                "existing_classes": ["WeatherStation", "Sensor", "AirTemperature", "Platform"],
                "existing_relations": ["hosts", "observesProperty", "hasLocation"],
            },
            "target_output": {
                "rationale": "Connected 2-hop chain WeatherStation -> Sensor -> AirTemperature answers the station-sensor-property question.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": True,
                "score": 0.95,
                "confidence": 0.94,
                "ui_action": "auto_stage",
            },
        },
        {
            "task": "validate_cq_hop_pattern",
            "ontology": "Gold_Procurement",
            "source": "carbon_high_gold",
            "state": {
                "ontology": "Gold_Procurement",
                "question": "Which vendors issued invoices settled under approved cost centers?",
                "hops": [
                    {"subject": "Vendor", "predicate": "issuesInvoice", "object": "Invoice"},
                    {"subject": "Payment", "predicate": "chargedTo", "object": "CostCenter"},
                ],
                "existing_classes": ["Vendor", "Invoice", "Payment", "CostCenter"],
                "existing_relations": ["issuesInvoice", "settledBy", "chargedTo"],
            },
            "target_output": {
                "rationale": "Hop 1 targets Invoice while Hop 2 starts at Payment, missing the Invoice -[settledBy]-> Payment bridge.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": False,
                "score": 0.16,
                "confidence": 0.93,
                "ui_action": "review_cq_hops",
            },
        },
        {
            "task": "validate_cq_hop_pattern",
            "ontology": "Gold_Clinical",
            "source": "carbon_high_gold",
            "state": {
                "ontology": "Gold_Clinical",
                "question": "Which medications were prescribed during ICU encounters with sepsis diagnoses?",
                "hops": [
                    {"subject": "ICUEncounter", "predicate": "hasDiagnosis", "object": "SepsisDiagnosis"},
                    {"subject": "ICUEncounter", "predicate": "prescribes", "object": None},
                ],
                "existing_classes": ["ICUEncounter", "SepsisDiagnosis", "MedicationOrder"],
                "existing_relations": ["hasDiagnosis", "prescribes"],
            },
            "target_output": {
                "rationale": "Second hop object class is null; MedicationOrder must be linked before coverage is complete.",
                "decision_type": "noul",
                "choice": None,
                "noul_valid": False,
                "score": 0.14,
                "confidence": 0.95,
                "ui_action": "review_cq_hops",
            },
        },
    ]
    # Expand gold_hop cleanly to 9 varied rows and gold_std to 9 rows
    rng = random.Random(101)
    extra_hops = _build_hop_records_from_template(TRAIN_CHAIN_TEMPLATES[2], 6, rng, is_eval=False)
    for rec in extra_hops:
        rec["source"] = "carbon_high_gold"
    gold_std = _build_standard_records(STANDARD_MATCH_SCENARIOS[:9], extract_builtin_ohi_terms() + USER_STANDARD_CATALOG, 9, rng, is_eval=False)
    for rec in gold_std:
        rec["source"] = "carbon_high_gold"
    return [*gold_hop, *extra_hops, *gold_std]


def _rewrite_without_new_tasks(path: Path, extra_rows: list[dict[str, Any]]) -> None:
    kept: list[dict[str, Any]] = []
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            cleaned = line.strip()
            if not cleaned:
                continue
            row = json.loads(cleaned)
            if row.get("task") not in ("validate_cq_hop_pattern", "align_standard_term"):
                kept.append(row)
    combined = [*kept, *extra_rows]
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        for row in combined:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def generate_all(data_dir: Path = DATA_DIR, seed: int = 42) -> dict[str, Any]:
    rng = random.Random(seed)
    ohi_terms = extract_builtin_ohi_terms()
    all_terms = [*ohi_terms, *USER_STANDARD_CATALOG]

    # 1. Gold
    gold_rows = build_gold_examples()
    _rewrite_without_new_tasks(data_dir / "seed_gold.jsonl", gold_rows)

    # 2. Train (~900 rows: 450 per new task)
    train_hops: list[dict[str, Any]] = []
    for tpl in TRAIN_CHAIN_TEMPLATES:
        train_hops.extend(_build_hop_records_from_template(tpl, variants=50, rng=rng, is_eval=False))
    train_stds = _build_standard_records(
        STANDARD_MATCH_SCENARIOS, all_terms, target_count=450, rng=rng, is_eval=False
    )
    train_combined = [*train_hops, *train_stds]
    for row in train_combined:
        errs = validate_training_record(row)
        if errs:
            raise ValueError(f"Invalid generated train row: {errs} -> {row}")

    train_path = data_dir / "cq_standards_train.jsonl"
    with train_path.open("w", encoding="utf-8") as handle:
        for row in train_combined:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    # 3. Eval holdout (36 per new task = 72 new rows from unseen domains)
    eval_hops: list[dict[str, Any]] = []
    for tpl in EVAL_CHAIN_TEMPLATES:
        eval_hops.extend(_build_hop_records_from_template(tpl, variants=9, rng=rng, is_eval=True))
    eval_stds = _build_standard_records(
        EVAL_STANDARD_SCENARIOS, all_terms, target_count=36, rng=rng, is_eval=True
    )
    eval_new = [*eval_hops, *eval_stds]
    for row in eval_new:
        errs = validate_training_record(row)
        if errs:
            raise ValueError(f"Invalid generated eval row: {errs} -> {row}")
    _rewrite_without_new_tasks(data_dir / "eval_holdout.jsonl", eval_new)

    return {
        "ohi_terms_extracted": len(ohi_terms),
        "user_standard_terms": len(USER_STANDARD_CATALOG),
        "gold_added": len(gold_rows),
        "train_written": len(train_combined),
        "eval_added": len(eval_new),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Jev multi-hop CQ & standards datasets.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    summary = generate_all(data_dir=args.data_dir, seed=args.seed)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
