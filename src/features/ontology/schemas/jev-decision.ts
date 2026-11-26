import { z } from "zod"

export const JEV_TASKS = [
  "classify_entity_kind",
  "select_parent_class",
  "validate_domain_range",
  "detect_duplicate_concept",
  "select_a2ui_widget",
  "validate_cq_hop_pattern",
  "align_standard_term",
] as const

export type JevTask = (typeof JEV_TASKS)[number]

export const JEV_DECISION_TYPES = ["choice", "noul", "score"] as const
export type JevDecisionType = (typeof JEV_DECISION_TYPES)[number]

export const JEV_UI_ACTIONS = [
  "auto_stage",
  "disambiguate_parent",
  "edit_domain_range",
  "resolve_duplicate",
  "clarify_entity_kind",
  "review_cq_hops",
  "align_standard",
] as const

export type JevUiAction = (typeof JEV_UI_ACTIONS)[number]

export const jevDecisionOutputSchema = z.object({
  rationale: z.string().min(1).max(240),
  decision_type: z.enum(JEV_DECISION_TYPES),
  choice: z.string().nullable(),
  noul_valid: z.boolean().nullable(),
  score: z.number().min(0).max(1).nullable(),
  confidence: z.number().min(0).max(1),
  ui_action: z.enum(JEV_UI_ACTIONS),
})

export type JevDecisionOutput = z.infer<typeof jevDecisionOutputSchema>

/**
 * Raw JSON Schema passed to llama.cpp grammar enforcement (json_schema strict mode).
 * Mirrors ml/jev/schemas/decision_schema.json.
 */
export const JEV_DECISION_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: [
    "rationale",
    "decision_type",
    "choice",
    "noul_valid",
    "score",
    "confidence",
    "ui_action",
  ],
  properties: {
    rationale: {
      type: "string",
      minLength: 1,
      maxLength: 240,
    },
    decision_type: {
      type: "string",
      enum: ["choice", "noul", "score"],
    },
    choice: {
      type: ["string", "null"],
    },
    noul_valid: {
      type: ["boolean", "null"],
    },
    score: {
      type: ["number", "null"],
      minimum: 0.0,
      maximum: 1.0,
    },
    confidence: {
      type: "number",
      minimum: 0.0,
      maximum: 1.0,
    },
    ui_action: {
      type: "string",
      enum: [
        "auto_stage",
        "disambiguate_parent",
        "edit_domain_range",
        "resolve_duplicate",
        "clarify_entity_kind",
        "review_cq_hops",
        "align_standard",
      ],
    },
  },
}

export type A2uiSurfaceKind =
  | "jev_auto_stage"
  | "a2ui_disambiguate_parent"
  | "a2ui_edit_domain_range"
  | "a2ui_resolve_duplicate"
  | "a2ui_clarify_entity_kind"
  | "a2ui_review_cq_hops"
  | "a2ui_align_standard"

export interface A2uiSurfacePayload {
  surfaceId: A2uiSurfaceKind
  version: "v0.9"
  title: string
  badge: string
  summary: string
  candidateName: string
  options: string[]
  recommendedChoice: string | null
  proposedDomain?: string
  proposedRange?: string
  slotName?: string
  existingConcepts?: string[]
  hops?: Array<{
    subject: string | null
    predicate: string | null
    object: string | null
  }>
  standardCandidates?: Array<{
    curie: string
    label: string
    source: string
    description?: string
  }>
  /** Declarative A2UI v0.9 component descriptors for surface rendering. */
  components: Array<{
    id: string
    component: string
    props: Record<string, unknown>
  }>
}

export interface OperationTriageResult {
  operationIndex: number
  tool: string
  task: JevTask
  state: Record<string, unknown>
  output: JevDecisionOutput
  verbalizedConfidence: number
  logprobConfidence: number | null
  effectiveConfidence: number
  effectiveUiAction: JevUiAction
  latencyMs: number
  surface: A2uiSurfacePayload
}

export interface ProposalTriageSummary {
  status: "ready" | "offline"
  threshold: number
  modelId: string | null
  results: OperationTriageResult[]
}

export function getFallbackUiActionForTask(task: JevTask): JevUiAction {
  switch (task) {
    case "select_parent_class":
      return "disambiguate_parent"
    case "validate_domain_range":
      return "edit_domain_range"
    case "detect_duplicate_concept":
      return "resolve_duplicate"
    case "validate_cq_hop_pattern":
      return "review_cq_hops"
    case "align_standard_term":
      return "align_standard"
    case "classify_entity_kind":
    case "select_a2ui_widget":
      return "clarify_entity_kind"
  }
}

/**
 * Validates cross-field consistency rules matching ml/jev/schemas/decision_schema.py.
 */
export function validateJevDecisionConsistency(
  task: JevTask,
  state: Record<string, unknown>,
  output: JevDecisionOutput
): string[] {
  const errors: string[] = []
  if (output.noul_valid === false && output.ui_action === "auto_stage") {
    errors.push(
      "Contradiction: noul_valid=false cannot pair with ui_action='auto_stage'"
    )
  }
  if (output.confidence < 0.7 && output.ui_action === "auto_stage") {
    errors.push(
      `Contradiction: confidence ${output.confidence.toFixed(2)} < 0.70 cannot pair with auto_stage`
    )
  }

  if (task === "classify_entity_kind") {
    if (
      output.choice !== "class" &&
      output.choice !== "attribute" &&
      output.choice !== "relation"
    ) {
      errors.push(
        `classify_entity_kind requires choice in [class, attribute, relation], got '${String(output.choice)}'`
      )
    }
  } else if (task === "select_parent_class") {
    const candidates = Array.isArray(state.candidate_parents)
      ? state.candidate_parents.filter(
          (c): c is string => typeof c === "string"
        )
      : []
    if (
      output.choice !== "NONE" &&
      (!output.choice || !candidates.includes(output.choice))
    ) {
      errors.push(
        `select_parent_class choice '${String(output.choice)}' must be in candidate_parents or 'NONE'`
      )
    }
  } else if (
    task === "validate_domain_range" ||
    task === "detect_duplicate_concept"
  ) {
    if (typeof output.noul_valid !== "boolean") {
      errors.push(`${task} requires boolean noul_valid`)
    }
    if (typeof output.score !== "number") {
      errors.push(`${task} requires numeric score`)
    }
  } else if (task === "validate_cq_hop_pattern") {
    if (typeof output.noul_valid !== "boolean") {
      errors.push("validate_cq_hop_pattern requires boolean noul_valid")
    }
  } else if (task === "align_standard_term") {
    const rawCandidates = Array.isArray(state.candidate_standards)
      ? state.candidate_standards
      : []
    const allowedCuries = new Set<string>()
    for (const item of rawCandidates) {
      if (typeof item === "string" && item.trim()) {
        allowedCuries.add(item.trim())
      } else if (
        item &&
        typeof item === "object" &&
        typeof (item as Record<string, unknown>).curie === "string"
      ) {
        allowedCuries.add(
          String((item as Record<string, unknown>).curie).trim()
        )
      }
    }
    if (typeof output.choice !== "string") {
      errors.push("align_standard_term requires string choice")
    } else if (output.choice !== "NONE") {
      const curie = output.choice.startsWith("subClassOf:")
        ? output.choice.slice("subClassOf:".length)
        : output.choice
      if (!allowedCuries.has(curie)) {
        errors.push(
          `align_standard_term choice '${output.choice}' must be 'NONE', '<curie>', or 'subClassOf:<curie>' in candidate_standards`
        )
      }
    }
  }

  return errors
}
