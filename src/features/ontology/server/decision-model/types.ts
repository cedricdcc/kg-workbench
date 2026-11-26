import type {
  JevDecisionOutput,
  JevTask,
  JevUiAction,
} from "@/features/ontology/schemas/jev-decision"

export interface OntologyContextSnapshot {
  ontologyName: string
  classes: Array<{
    id: string
    name: string
    description?: string
    moduleId?: string | null
    parentClassId?: string | null
  }>
  relations: Array<{
    id: string
    name: string
    domainClassId: string
    rangeClassId: string
  }>
  cqs?: Array<{
    id: string
    question: string
    hops: Array<{
      subject: string | null
      predicate: string | null
      object: string | null
    }>
  }>
  standardTerms?: Array<{
    curie: string
    label: string
    type: "class" | "slot"
    description: string
    standardPrefix: string
    source: "builtin_ohi" | "installed_ohi" | "user_standard"
  }>
}

export interface SerializedJevQuery {
  operationIndex: number
  tool: string
  task: JevTask
  candidateName: string
  state: Record<string, unknown>
}

export interface JevEvaluationResponse {
  ok: true
  modelId: string
  output: JevDecisionOutput
  verbalizedConfidence: number
  logprobConfidence: number | null
  effectiveConfidence: number
  effectiveUiAction: JevUiAction
  latencyMs: number
}

export interface JevOfflineResponse {
  ok: false
  offline: true
  reason: string
}

export type JevCallResult = JevEvaluationResponse | JevOfflineResponse
