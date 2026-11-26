import type { StagedOperationPreview } from "../assistant-tools/types"
import type { OntologyContextSnapshot, SerializedJevQuery } from "./types"

function readStringArg(
  args: Record<string, unknown>,
  key: string
): string | undefined {
  const value = args[key]
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "")
}

function findLikelyDuplicates(
  candidate: string,
  classes: OntologyContextSnapshot["classes"]
): string[] {
  const norm = normalizeToken(candidate)
  if (!norm) return []
  return classes
    .filter((cls) => {
      const clsNorm = normalizeToken(cls.name)
      const idNorm = normalizeToken(cls.id)
      return (
        clsNorm === norm ||
        idNorm === norm ||
        (norm.length >= 5 && (clsNorm.includes(norm) || norm.includes(clsNorm)))
      )
    })
    .map((c) => c.id)
    .slice(0, 5)
}

function pickCandidateParents(
  candidateId: string,
  moduleId: string | undefined,
  explicitParent: string | undefined,
  classes: OntologyContextSnapshot["classes"]
): string[] {
  const sameModule = moduleId
    ? classes.filter((c) => c.moduleId === moduleId && c.id !== candidateId)
    : []
  const others = classes.filter(
    (c) => c.id !== candidateId && !sameModule.some((m) => m.id === c.id)
  )
  const ordered = [
    ...(explicitParent ? [explicitParent] : []),
    ...sameModule.map((c) => c.id),
    ...others.map((c) => c.id),
  ]
  return Array.from(new Set(ordered)).slice(0, 5)
}

/**
 * Extracts a compact (<250 token) LinkML neighborhood payload from a staged write
 * operation and ontology summary for fast Jev System-1 evaluation.
 */
export function serializeOperationForJev(
  op: StagedOperationPreview,
  context: OntologyContextSnapshot
): SerializedJevQuery | null {
  const existingClassIds = context.classes.map((c) => c.id).slice(0, 8)

  if (op.tool === "create_class") {
    const name = readStringArg(op.args, "name") ?? "CandidateClass"
    const description =
      readStringArg(op.args, "description") ?? `Candidate class ${name}.`
    const moduleId = readStringArg(op.args, "moduleId")
    const explicitParent = readStringArg(op.args, "parentClassId")

    const nearDuplicates = findLikelyDuplicates(name, context.classes)
    if (nearDuplicates.length > 0) {
      return {
        operationIndex: op.index,
        tool: op.tool,
        task: "detect_duplicate_concept",
        candidateName: name,
        state: {
          ontology: context.ontologyName,
          candidate_concept: name,
          candidate_description: description,
          existing_concepts: Array.from(
            new Set([...nearDuplicates, ...existingClassIds])
          ).slice(0, 6),
        },
      }
    }

    const candidateParents = pickCandidateParents(
      name,
      moduleId,
      explicitParent,
      context.classes
    )
    if (candidateParents.length === 0) {
      return null
    }

    return {
      operationIndex: op.index,
      tool: op.tool,
      task: "select_parent_class",
      candidateName: name,
      state: {
        ontology: context.ontologyName,
        candidate_class: name,
        description,
        candidate_parents: candidateParents,
      },
    }
  }

  if (op.tool === "update_class") {
    const classId = readStringArg(op.args, "classId")
    const explicitParent = readStringArg(op.args, "parentClassId")
    if (!classId || !explicitParent) {
      return null
    }
    const cls = context.classes.find((c) => c.id === classId)
    const candidateParents = pickCandidateParents(
      classId,
      readStringArg(op.args, "moduleId") ?? cls?.moduleId ?? undefined,
      explicitParent,
      context.classes
    )
    if (candidateParents.length === 0) return null

    return {
      operationIndex: op.index,
      tool: op.tool,
      task: "select_parent_class",
      candidateName: classId,
      state: {
        ontology: context.ontologyName,
        candidate_class: classId,
        description:
          readStringArg(op.args, "description") ??
          cls?.description ??
          `Class ${classId}`,
        candidate_parents: candidateParents,
      },
    }
  }

  if (op.tool === "create_relation" || op.tool === "update_relation") {
    const slotName =
      readStringArg(op.args, "name") ??
      readStringArg(op.args, "relationId") ??
      "candidateRelation"
    const existingRel = context.relations.find((r) => r.id === slotName)
    const proposedDomain =
      readStringArg(op.args, "domainClassId") ?? existingRel?.domainClassId
    const proposedRange =
      readStringArg(op.args, "rangeClassId") ?? existingRel?.rangeClassId
    if (!proposedDomain || !proposedRange) {
      return null
    }

    return {
      operationIndex: op.index,
      tool: op.tool,
      task: "validate_domain_range",
      candidateName: slotName,
      state: {
        ontology: context.ontologyName,
        slot: slotName,
        proposed_domain: proposedDomain,
        proposed_range: proposedRange,
        existing_classes: existingClassIds,
      },
    }
  }

  if (op.tool === "upsert_attribute") {
    const attrName = readStringArg(op.args, "name")
    const classId = readStringArg(op.args, "classId")
    if (!attrName || !classId) {
      return null
    }
    const dataType = readStringArg(op.args, "dataType") ?? "xsd:string"
    return {
      operationIndex: op.index,
      tool: op.tool,
      task: "classify_entity_kind",
      candidateName: `${classId}.${attrName}`,
      state: {
        ontology: context.ontologyName,
        candidate_symbol: attrName,
        description:
          readStringArg(op.args, "description") ??
          `Scalar ${dataType} property on ${classId}.`,
        context_classes: [classId, ...existingClassIds].slice(0, 5),
        attached_to: classId,
        datatype_hint: dataType,
      },
    }
  }

  return null
}

/**
 * Normalizes a get_ontology_summary payload into an OntologyContextSnapshot.
 */
export function buildOntologyContextSnapshot(
  summaryPayload: unknown
): OntologyContextSnapshot {
  const empty: OntologyContextSnapshot = {
    ontologyName: "Ontology",
    classes: [],
    relations: [],
  }
  if (!summaryPayload || typeof summaryPayload !== "object") {
    return empty
  }
  const obj = summaryPayload as Record<string, unknown>
  const onto =
    obj.ontology && typeof obj.ontology === "object"
      ? (obj.ontology as Record<string, unknown>)
      : {}
  const classesRaw = Array.isArray(obj.classes) ? obj.classes : []
  const relationsRaw = Array.isArray(obj.relations) ? obj.relations : []

  return {
    ontologyName:
      typeof onto.name === "string" && onto.name.trim()
        ? onto.name.trim()
        : "Ontology",
    classes: classesRaw
      .filter((c): c is Record<string, unknown> =>
        Boolean(c && typeof c === "object")
      )
      .map((c) => ({
        id: String(c.id ?? c.name ?? ""),
        name: String(c.name ?? c.id ?? ""),
        moduleId: typeof c.moduleId === "string" ? c.moduleId : null,
        parentClassId:
          typeof c.parentClassId === "string" ? c.parentClassId : null,
      }))
      .filter((c) => c.id.length > 0),
    relations: relationsRaw
      .filter((r): r is Record<string, unknown> =>
        Boolean(r && typeof r === "object")
      )
      .map((r) => ({
        id: String(r.id ?? r.name ?? ""),
        name: String(r.name ?? r.id ?? ""),
        domainClassId: String(r.domainClassId ?? ""),
        rangeClassId: String(r.rangeClassId ?? ""),
      }))
      .filter((r) => r.id.length > 0),
  }
}
