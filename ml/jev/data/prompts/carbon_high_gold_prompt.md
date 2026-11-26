# Carbon High Gold-Standard Seed Generation Prompt (45 Rows)

Use **Gemini 4 Carbon (High)** to generate **45 gold-standard JSONL rows** and save the raw JSONL output to:
`ml/jev/data/seed_gold.jsonl`

## Goal

Produce subtle, realistic, high-signal LinkML ontology judgment examples grounded in `kg-workbench` schemas. These 45 examples act as the gold anchor for student calibration and A2UI escalation behavior.

## Distribution Requirements

Generate **9 examples for each of the 5 tasks** (45 rows total):

- ~55% clear high-confidence `auto_stage` decisions (`confidence` 0.85–0.98)
- ~45% realistic ambiguous, hard-negative, or boundary cases that MUST trigger one of the 4 A2UI review actions (`disambiguate_parent`, `edit_domain_range`, `resolve_duplicate`, `clarify_entity_kind`) with calibrated confidence (`0.42–0.69` for uncertain choices, or `0.80–0.95` when clearly detecting an invalid/duplicate proposal).

## Grounding Excerpts from `kg-workbench` (Train Split Only)

- **dcterms**: classes=['Agent', 'BibliographicResource', 'LicenseDocument']; slots=['title(None->string)', 'description(None->string)', 'creator(None->Agent)']
- **dcterms**: classes=['Agent']; slots=[]
- **foaf**: classes=['Person', 'Agent', 'Document', 'Organization']; slots=['knows(Person->Person)', 'name(Agent->string)', 'mbox(Agent->string)']
- **Nuclear_Decommissioning_Test_Ontology**: classes=['Facility', 'ReactorUnit', 'Building', 'System', 'Component', 'Authority', 'Permit', 'LegalRequirement', 'RegulatoryReport', 'Inspection']; slots=['projectTargetsFacility(DecommissioningProject->Facility)', 'facilityHasUnit(Facility->ReactorUnit)', 'componentLocatedInBuilding(Component->Building)', 'legalRequirementConstrainsPermit(LegalRequirement->Permit)', 'permitIssuedByAuthority(Permit->Authority)', 'permitAppliesToProject(Permit->DecommissioningProject)', 'permitApprovesStep(Permit->DecommissioningStep)', 'permitRequiresReport(Permit->RegulatoryReport)']
- **prov**: classes=['Entity', 'Activity', 'Agent']; slots=['wasGeneratedBy(Entity->Activity)', 'wasDerivedFrom(Entity->Entity)', 'wasAttributedTo(Entity->Agent)']
- **schema**: classes=['Thing', 'Action', 'CreativeWork', 'Event', 'Organization', 'Person', 'Place']; slots=['name(Thing->string)', 'description(Thing->string)', 'url(Thing->string)']
- **skos**: classes=['Concept', 'ConceptScheme', 'Collection']; slots=['broader(Concept->Concept)', 'narrower(Concept->Concept)', 'inScheme(Concept->ConceptScheme)']
- **ssn**: classes=['System', 'Deployment', 'Stimulus']; slots=['hasDeployment(System->Deployment)']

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

Output ONLY the 45 JSONL lines.
