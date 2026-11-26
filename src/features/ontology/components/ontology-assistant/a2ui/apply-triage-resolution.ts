import type {
  JevDecisionOutput,
  OperationTriageResult,
} from "@/features/ontology/schemas/jev-decision"
import type { StagedOperationPreview } from "@/features/ontology/server/assistant-tools/types"

export type TriageResolutionSelection =
  | {
      kind: "select_parent"
      parentClassId: string | null
    }
  | {
      kind: "edit_domain_range"
      domainClassId: string
      rangeClassId: string
    }
  | {
      kind: "resolve_duplicate"
      strategy:
        | "Reuse Existing Class"
        | "Keep as Subclass (is_a)"
        | "Keep Both Distinct"
      targetClassId?: string
    }
  | {
      kind: "clarify_entity_kind"
      entityKind: "class" | "attribute" | "relation"
      rangeClassId?: string
    }
  | {
      kind: "review_cq_hops"
      action:
        | "Keep Proposed Hops"
        | "Auto-Chain Disconnected Hops"
        | "Drop Incomplete Hops"
    }
  | {
      kind: "align_standard"
      alignment: string
    }

function cloneArgs(args: Record<string, unknown>): Record<string, unknown> {
  return { ...args }
}

function asNonEmptyString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : fallback
}

/**
 * Applies a human A2UI disambiguation choice to a staged ontology operation
 * and builds the corresponding corrected Jev target output for active learning.
 */
export function applyTriageResolutionToOperation(
  operation: StagedOperationPreview,
  triageResult: OperationTriageResult,
  selection: TriageResolutionSelection
): {
  operation: StagedOperationPreview
  humanOutput: JevDecisionOutput
} {
  const nextArgs = cloneArgs(operation.args)

  if (selection.kind === "select_parent") {
    if (selection.parentClassId) {
      nextArgs.parentClassId = selection.parentClassId
    } else {
      delete nextArgs.parentClassId
    }

    const name = asNonEmptyString(
      nextArgs.name ?? nextArgs.classId,
      triageResult.surface.candidateName
    )
    const nextSummary = selection.parentClassId
      ? `${operation.tool === "update_class" ? "Update" : "Create"} class ${name} (is_a ${selection.parentClassId})`
      : `${operation.tool === "update_class" ? "Update" : "Create"} root class ${name}`

    return {
      operation: {
        ...operation,
        args: nextArgs,
        summary: nextSummary,
      },
      humanOutput: {
        rationale: `User confirmed parent class '${selection.parentClassId ?? "NONE"}' for '${name}'.`,
        decision_type: "choice",
        choice: selection.parentClassId ?? "NONE",
        noul_valid: true,
        score: null,
        confidence: 1,
        ui_action: "auto_stage",
      },
    }
  }

  if (selection.kind === "edit_domain_range") {
    nextArgs.domainClassId = selection.domainClassId
    nextArgs.rangeClassId = selection.rangeClassId
    const slotName = asNonEmptyString(
      nextArgs.name ?? nextArgs.relationId,
      triageResult.surface.candidateName
    )
    return {
      operation: {
        ...operation,
        args: nextArgs,
        summary: `Relation ${slotName}: ${selection.domainClassId} -> ${selection.rangeClassId}`,
      },
      humanOutput: {
        rationale: `User verified domain '${selection.domainClassId}' and range '${selection.rangeClassId}' for slot '${slotName}'.`,
        decision_type: "noul",
        choice: null,
        noul_valid: true,
        score: 1,
        confidence: 1,
        ui_action: "auto_stage",
      },
    }
  }

  if (selection.kind === "resolve_duplicate") {
    const candidateName = asNonEmptyString(
      nextArgs.name,
      triageResult.surface.candidateName
    )
    const target = selection.targetClassId

    if (selection.strategy === "Reuse Existing Class" && target) {
      const ontologyId = asNonEmptyString(nextArgs.ontologyId, "")
      const description = nextArgs.description
      return {
        operation: {
          ...operation,
          tool: "update_class",
          kind: "update",
          args: {
            ontologyId,
            classId: target,
            ...(typeof description === "string" && description.trim()
              ? { description }
              : {}),
          },
          summary: `Reuse existing class ${target} instead of creating duplicate ${candidateName}`,
        },
        humanOutput: {
          rationale: `User merged duplicate candidate '${candidateName}' into existing class '${target}'.`,
          decision_type: "score",
          choice: target,
          noul_valid: false,
          score: 0.95,
          confidence: 1,
          ui_action: "resolve_duplicate",
        },
      }
    }

    if (selection.strategy === "Keep as Subclass (is_a)" && target) {
      nextArgs.parentClassId = target
      return {
        operation: {
          ...operation,
          args: nextArgs,
          summary: `Create class ${candidateName} as subclass of ${target}`,
        },
        humanOutput: {
          rationale: `User kept '${candidateName}' as a distinct subclass (is_a ${target}).`,
          decision_type: "score",
          choice: target,
          noul_valid: true,
          score: 0.25,
          confidence: 1,
          ui_action: "auto_stage",
        },
      }
    }

    return {
      operation: {
        ...operation,
        args: nextArgs,
        summary: `Create distinct class ${candidateName}`,
      },
      humanOutput: {
        rationale: `User confirmed '${candidateName}' is semantically distinct from existing classes.`,
        decision_type: "score",
        choice: "NONE",
        noul_valid: true,
        score: 0.1,
        confidence: 1,
        ui_action: "auto_stage",
      },
    }
  }

  if (selection.kind === "review_cq_hops") {
    const rawHops = Array.isArray(nextArgs.triples)
      ? (nextArgs.triples as Array<Record<string, unknown>>)
      : []

    let adjusted = rawHops.map((h) => ({ ...h }))
    if (
      selection.action === "Auto-Chain Disconnected Hops" &&
      adjusted.length > 1
    ) {
      for (let i = 1; i < adjusted.length; i++) {
        const prevObj = adjusted[i - 1]?.objectClassId
        if (typeof prevObj === "string" && prevObj.trim()) {
          adjusted[i].subjectClassId = prevObj
        }
      }
    } else if (selection.action === "Drop Incomplete Hops") {
      adjusted = adjusted.filter(
        (h) =>
          Boolean(h.subjectClassId) &&
          Boolean(h.predicateRelationId) &&
          Boolean(h.objectClassId)
      )
    }

    if (adjusted.length > 0) {
      nextArgs.triples = adjusted
    }
    const chainText = adjusted
      .map(
        (h) =>
          `${String(h.subjectClassId ?? "?")} -[${String(h.predicateRelationId ?? "?")}]-> ${String(h.objectClassId ?? "?")}`
      )
      .join(" -> ")

    return {
      operation: {
        ...operation,
        args: nextArgs,
        summary: `~ Link ${adjusted.length} hop(s): ${chainText}`,
      },
      humanOutput: {
        rationale: `User resolved CQ hop pattern via '${selection.action}'.`,
        decision_type: "noul",
        choice: null,
        noul_valid: true,
        score: 1,
        confidence: 1,
        ui_action: "auto_stage",
      },
    }
  }

  if (selection.kind === "align_standard") {
    const conceptName = asNonEmptyString(
      nextArgs.name,
      triageResult.surface.candidateName
    )
    const alignment = selection.alignment.trim()
    let nextSummary = operation.summary

    if (alignment && alignment !== "NONE") {
      const isSubclass = alignment.startsWith("subClassOf:")
      const curie = isSubclass
        ? alignment.slice("subClassOf:".length)
        : alignment
      const prevDesc =
        typeof nextArgs.description === "string"
          ? nextArgs.description.trim()
          : ""
      const tag = isSubclass
        ? `[Aligned subClassOf ${curie}]`
        : `[Aligned standard ${curie}]`
      nextArgs.description = prevDesc ? `${prevDesc} ${tag}` : tag
      if (!isSubclass && curie.includes(":")) {
        const localName = curie.split(":").pop()
        if (localName && operation.tool === "create_class") {
          nextArgs.name = localName
        }
      }
      nextSummary = `${operation.summary} (${tag})`
    }

    return {
      operation: {
        ...operation,
        args: nextArgs,
        summary: nextSummary,
      },
      humanOutput: {
        rationale: `User aligned '${conceptName}' to '${alignment || "NONE"}'.`,
        decision_type: "choice",
        choice: alignment || "NONE",
        noul_valid: null,
        score: null,
        confidence: 1,
        ui_action: "auto_stage",
      },
    }
  }

  // clarify_entity_kind
  const ontologyId = asNonEmptyString(nextArgs.ontologyId, "")
  const symbolName = asNonEmptyString(
    nextArgs.name,
    triageResult.surface.candidateName
  )
  const description = nextArgs.description

  if (selection.entityKind === "class") {
    return {
      operation: {
        ...operation,
        tool: "create_class",
        kind: "create",
        args: {
          ontologyId,
          name: symbolName,
          ...(typeof description === "string" && description.trim()
            ? { description }
            : {}),
        },
        summary: `Create class ${symbolName}`,
      },
      humanOutput: {
        rationale: `User classified '${symbolName}' as a LinkML class.`,
        decision_type: "choice",
        choice: "class",
        noul_valid: true,
        score: null,
        confidence: 1,
        ui_action: "auto_stage",
      },
    }
  }

  if (selection.entityKind === "relation") {
    const domainClassId = asNonEmptyString(nextArgs.classId, "Entity")
    const rangeClassId = asNonEmptyString(selection.rangeClassId, domainClassId)
    return {
      operation: {
        ...operation,
        tool: "create_relation",
        kind: "create",
        args: {
          ontologyId,
          name: symbolName,
          domainClassId,
          rangeClassId,
          ...(typeof description === "string" && description.trim()
            ? { description }
            : {}),
        },
        summary: `Create relation ${symbolName} (${domainClassId} -> ${rangeClassId})`,
      },
      humanOutput: {
        rationale: `User classified '${symbolName}' as a LinkML object relation (${domainClassId} -> ${rangeClassId}).`,
        decision_type: "choice",
        choice: "relation",
        noul_valid: true,
        score: null,
        confidence: 1,
        ui_action: "auto_stage",
      },
    }
  }

  return {
    operation: {
      ...operation,
      args: nextArgs,
    },
    humanOutput: {
      rationale: `User confirmed '${symbolName}' is a scalar LinkML attribute.`,
      decision_type: "choice",
      choice: "attribute",
      noul_valid: true,
      score: null,
      confidence: 1,
      ui_action: "auto_stage",
    },
  }
}
