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

function tokenizeWords(value: string): string[] {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)
}

function findMatchingStandardTerms(
  query: string,
  terms: OntologyContextSnapshot["standardTerms"]
): NonNullable<OntologyContextSnapshot["standardTerms"]> {
  if (!terms || terms.length === 0) return []
  const needleTokens = new Set(tokenizeWords(query))
  const normQuery = normalizeToken(query)
  const scored: Array<{
    term: NonNullable<OntologyContextSnapshot["standardTerms"]>[number]
    score: number
  }> = []

  for (const term of terms) {
    let score = 0
    if (normalizeToken(term.label) === normQuery) score += 100
    else if (
      normalizeToken(term.label).includes(normQuery) ||
      normQuery.includes(normalizeToken(term.label))
    ) {
      score += 45
    }
    const termTokens = new Set([
      ...tokenizeWords(term.label),
      ...tokenizeWords(term.description),
    ])
    for (const tok of needleTokens) {
      if (termTokens.has(tok)) score += 16
    }
    if (score > 0) {
      if (term.source === "user_standard") score += 4
      scored.push({ term, score })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, 4).map((s) => s.term)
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

    if (!explicitParent && context.standardTerms?.length) {
      const matchedStandards = findMatchingStandardTerms(
        `${name} ${description}`,
        context.standardTerms
      )
      if (matchedStandards.length > 0) {
        return {
          operationIndex: op.index,
          tool: op.tool,
          task: "align_standard_term",
          candidateName: name,
          state: {
            ontology: context.ontologyName,
            candidate_concept: name,
            description,
            candidate_standards: matchedStandards.map((s) => ({
              curie: s.curie,
              label: s.label,
              source: s.source === "user_standard" ? "user_standard" : "ohi",
              description: s.description.slice(0, 100),
            })),
          },
        }
      }
    }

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

  if (op.tool === "link_cq_triple" || op.tool === "add_cq") {
    const cqId = readStringArg(op.args, "cqId") ?? "new_cq"
    const rawTriples = Array.isArray(op.args.triples)
      ? op.args.triples
      : op.args.subjectClassId ||
          op.args.predicateRelationId ||
          op.args.objectClassId
        ? [
            {
              subjectClassId: op.args.subjectClassId ?? null,
              predicateRelationId: op.args.predicateRelationId ?? null,
              objectClassId: op.args.objectClassId ?? null,
            },
          ]
        : []

    if (rawTriples.length === 0) {
      return null
    }

    const hops = rawTriples
      .filter((item): item is Record<string, unknown> =>
        Boolean(item && typeof item === "object")
      )
      .map((item) => ({
        subject:
          typeof item.subjectClassId === "string" ? item.subjectClassId : null,
        predicate:
          typeof item.predicateRelationId === "string"
            ? item.predicateRelationId
            : null,
        object:
          typeof item.objectClassId === "string" ? item.objectClassId : null,
      }))

    const matchedCq = context.cqs?.find((c) => c.id === cqId)
    const question =
      readStringArg(op.args, "question") ??
      matchedCq?.question ??
      `Competency Question ${cqId}`

    return {
      operationIndex: op.index,
      tool: op.tool,
      task: "validate_cq_hop_pattern",
      candidateName: question,
      state: {
        ontology: context.ontologyName,
        question,
        hops,
        existing_classes: existingClassIds,
        existing_relations: context.relations.map((r) => r.id).slice(0, 8),
      },
    }
  }

  if (op.tool === "add_ohi_dependency" && context.standardTerms?.length) {
    const prefix = readStringArg(op.args, "prefix") ?? ""
    const depName = readStringArg(op.args, "name") ?? prefix
    const matched = findMatchingStandardTerms(
      `${prefix} ${depName}`,
      context.standardTerms
    )
    if (matched.length > 0) {
      return {
        operationIndex: op.index,
        tool: op.tool,
        task: "align_standard_term",
        candidateName: depName,
        state: {
          ontology: context.ontologyName,
          candidate_concept: depName,
          description: `External vocabulary dependency ${prefix}`,
          candidate_standards: matched.map((s) => ({
            curie: s.curie,
            label: s.label,
            source: s.source === "user_standard" ? "user_standard" : "ohi",
            description: s.description.slice(0, 100),
          })),
        },
      }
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
  const cqsRaw = Array.isArray(obj.cqs) ? obj.cqs : undefined
  const standardsRaw = Array.isArray(obj.standardTerms)
    ? obj.standardTerms
    : undefined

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
        description:
          typeof c.description === "string" ? c.description : undefined,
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
    ...(cqsRaw ? { cqs: cqsRaw as OntologyContextSnapshot["cqs"] } : {}),
    ...(standardsRaw
      ? {
          standardTerms:
            standardsRaw as OntologyContextSnapshot["standardTerms"],
        }
      : {}),
  }
}
