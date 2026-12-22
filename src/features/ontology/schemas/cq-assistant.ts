export type CqCoverageStatus = "full" | "partial" | "unmapped"

export interface AssistantCqHopDetail {
  sortOrder: number
  subjectClassId: string | null
  subjectClassName: string | null
  predicateRelationId: string | null
  predicateRelationName: string | null
  objectClassId: string | null
  objectClassName: string | null
  isComplete: boolean
  isConnectedToPrev: boolean
}

export interface AssistantCqLinkedClass {
  id: string
  name: string
  description: string
  parentClassId: string | null
  attributeNames: string[]
  notes: string[]
  examples: string[]
}

export interface AssistantCqLinkedRelation {
  id: string
  name: string
  domainClassId: string
  rangeClassId: string
  description: string
  cardinality: string | null
  inverseName: string | null
}

export interface AssistantCqStandardCandidate {
  curie: string
  label: string
  type: "class" | "slot"
  source: "builtin_ohi" | "installed_ohi" | "user_standard"
  standardPrefix: string
  description: string
}

export interface AssistantCqDetail {
  id: string
  question: string
  coverageStatus: CqCoverageStatus
  mappedTriples: number
  totalTriples: number
  modules: Array<{ id: string; name: string }>
  hops: AssistantCqHopDetail[]
  linkedClasses?: AssistantCqLinkedClass[]
  linkedRelations?: AssistantCqLinkedRelation[]
  candidateStandardTerms?: AssistantCqStandardCandidate[]
}
