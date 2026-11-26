import "server-only"

import type {
  A2uiSurfacePayload,
  OperationTriageResult,
  ProposalTriageSummary,
} from "@/features/ontology/schemas/jev-decision"
import type { ProposedChangePlan } from "../assistant-tools/types"
import { evaluateJevDecision, getJevAutoStageThreshold } from "./jev-client"
import { serializeOperationForJev } from "./subgraph-serializer"
import type {
  JevCallResult,
  JevEvaluationResponse,
  OntologyContextSnapshot,
  SerializedJevQuery,
} from "./types"

function buildSurfacePayload(
  query: SerializedJevQuery,
  evalRes: JevEvaluationResponse,
  threshold: number
): A2uiSurfacePayload {
  const { output, effectiveConfidence, effectiveUiAction } = evalRes
  const pct = Math.round(effectiveConfidence * 100)
  const thresholdPct = Math.round(threshold * 100)

  if (effectiveUiAction === "auto_stage") {
    return {
      surfaceId: "jev_auto_stage",
      version: "v0.9",
      title: "High-Confidence Match",
      badge: `${pct}% >= ${thresholdPct}%`,
      summary: output.rationale,
      candidateName: query.candidateName,
      options: [],
      recommendedChoice: output.choice,
      components: [
        {
          id: `jev-auto-${query.operationIndex}`,
          component: "JevAutoStageBadge",
          props: {
            candidateName: query.candidateName,
            confidence: effectiveConfidence,
            rationale: output.rationale,
          },
        },
      ],
    }
  }

  if (effectiveUiAction === "disambiguate_parent") {
    const rawParents = Array.isArray(query.state.candidate_parents)
      ? query.state.candidate_parents.filter(
          (p): p is string => typeof p === "string"
        )
      : []
    const options = Array.from(new Set([...rawParents, "NONE"]))
    return {
      surfaceId: "a2ui_disambiguate_parent",
      version: "v0.9",
      title: "Disambiguate Parent Class (is_a)",
      badge: `${pct}% conf`,
      summary: output.rationale,
      candidateName: query.candidateName,
      options,
      recommendedChoice: output.choice,
      components: [
        {
          id: `a2ui-parent-${query.operationIndex}`,
          component: "ParentDisambiguatorWidget",
          props: {
            candidateClass: query.candidateName,
            options,
            recommended: output.choice,
          },
        },
      ],
    }
  }

  if (effectiveUiAction === "edit_domain_range") {
    const proposedDomain = String(query.state.proposed_domain ?? "")
    const proposedRange = String(query.state.proposed_range ?? "")
    const existingClasses = Array.isArray(query.state.existing_classes)
      ? query.state.existing_classes.filter(
          (c): c is string => typeof c === "string"
        )
      : []
    const options = Array.from(
      new Set(
        [proposedDomain, proposedRange, ...existingClasses].filter(Boolean)
      )
    )
    return {
      surfaceId: "a2ui_edit_domain_range",
      version: "v0.9",
      title: "Review Slot Domain / Range",
      badge:
        output.noul_valid === false ? `Invalid (${pct}%)` : `Check (${pct}%)`,
      summary: output.rationale,
      candidateName: query.candidateName,
      slotName: query.candidateName,
      proposedDomain,
      proposedRange,
      options,
      recommendedChoice: null,
      components: [
        {
          id: `a2ui-dr-${query.operationIndex}`,
          component: "DomainRangeEditorWidget",
          props: {
            slotName: query.candidateName,
            proposedDomain,
            proposedRange,
            options,
          },
        },
      ],
    }
  }

  if (effectiveUiAction === "resolve_duplicate") {
    const existingConcepts = Array.isArray(query.state.existing_concepts)
      ? query.state.existing_concepts.filter(
          (c): c is string => typeof c === "string"
        )
      : []
    const options = [
      "Reuse Existing Class",
      "Keep as Subclass (is_a)",
      "Keep Both Distinct",
    ]
    const scorePct =
      typeof output.score === "number" ? Math.round(output.score * 100) : pct
    return {
      surfaceId: "a2ui_resolve_duplicate",
      version: "v0.9",
      title: "Resolve Potential Duplicate Concept",
      badge: `Dup risk ${scorePct}%`,
      summary: output.rationale,
      candidateName: query.candidateName,
      existingConcepts,
      options,
      recommendedChoice:
        output.noul_valid === false
          ? "Reuse Existing Class"
          : "Keep Both Distinct",
      components: [
        {
          id: `a2ui-dup-${query.operationIndex}`,
          component: "DuplicateResolverWidget",
          props: {
            candidateConcept: query.candidateName,
            existingConcepts,
            options,
          },
        },
      ],
    }
  }

  if (effectiveUiAction === "review_cq_hops") {
    const rawHops = Array.isArray(query.state.hops) ? query.state.hops : []
    const hops = rawHops
      .filter((h): h is Record<string, unknown> =>
        Boolean(h && typeof h === "object")
      )
      .map((h) => ({
        subject: typeof h.subject === "string" ? h.subject : null,
        predicate: typeof h.predicate === "string" ? h.predicate : null,
        object: typeof h.object === "string" ? h.object : null,
      }))
    const options = [
      "Keep Proposed Hops",
      "Auto-Chain Disconnected Hops",
      "Drop Incomplete Hops",
    ]
    return {
      surfaceId: "a2ui_review_cq_hops",
      version: "v0.9",
      title: "Review Multi-Hop CQ Graph Pattern",
      badge:
        output.noul_valid === false
          ? `Incomplete (${pct}%)`
          : `Check (${pct}%)`,
      summary: output.rationale,
      candidateName: query.candidateName,
      hops,
      options,
      recommendedChoice:
        output.noul_valid === false
          ? "Auto-Chain Disconnected Hops"
          : "Keep Proposed Hops",
      components: [
        {
          id: `a2ui-cqhops-${query.operationIndex}`,
          component: "CqHopReviewWidget",
          props: {
            question: query.candidateName,
            hops,
            options,
          },
        },
      ],
    }
  }

  if (effectiveUiAction === "align_standard") {
    const rawCands = Array.isArray(query.state.candidate_standards)
      ? query.state.candidate_standards
      : []
    const standardCandidates = rawCands
      .filter((c): c is Record<string, unknown> =>
        Boolean(c && typeof c === "object")
      )
      .map((c) => ({
        curie: String(c.curie ?? ""),
        label: String(c.label ?? c.curie ?? ""),
        source: String(c.source ?? "ohi"),
        description:
          typeof c.description === "string" ? c.description : undefined,
      }))
      .filter((c) => c.curie.length > 0)

    const optionSet = new Set<string>()
    if (output.choice && output.choice !== "NONE") {
      optionSet.add(output.choice)
    }
    for (const c of standardCandidates) {
      optionSet.add(c.curie)
      optionSet.add(`subClassOf:${c.curie}`)
    }
    optionSet.add("NONE")
    const options = Array.from(optionSet)

    return {
      surfaceId: "a2ui_align_standard",
      version: "v0.9",
      title: "Align Concept to OHI / User Standard",
      badge: `${pct}% conf`,
      summary: output.rationale,
      candidateName: query.candidateName,
      standardCandidates,
      options,
      recommendedChoice: output.choice ?? "NONE",
      components: [
        {
          id: `a2ui-std-${query.operationIndex}`,
          component: "StandardAlignmentWidget",
          props: {
            candidateConcept: query.candidateName,
            standardCandidates,
            options,
            recommended: output.choice ?? "NONE",
          },
        },
      ],
    }
  }

  return {
    surfaceId: "a2ui_clarify_entity_kind",
    version: "v0.9",
    title: "Clarify LinkML Entity Kind",
    badge: `${pct}% conf`,
    summary: output.rationale,
    candidateName: query.candidateName,
    options: ["class", "attribute", "relation"],
    recommendedChoice: output.choice,
    components: [
      {
        id: `a2ui-kind-${query.operationIndex}`,
        component: "EntityKindClarifierWidget",
        props: {
          candidateSymbol: query.candidateName,
          options: ["class", "attribute", "relation"],
          recommended: output.choice,
        },
      },
    ],
  }
}

export interface TriageProposalDeps {
  evaluateDecision?: (
    task: SerializedJevQuery["task"],
    state: Record<string, unknown>
  ) => Promise<JevCallResult>
  threshold?: number
}

/**
 * Evaluates staged operations in a ProposedChangePlan through the Jev decision
 * model and produces confidence-gated A2UI surface metadata.
 */
export async function triageProposal(
  plan: ProposedChangePlan,
  context: OntologyContextSnapshot,
  deps?: TriageProposalDeps
): Promise<ProposalTriageSummary> {
  const threshold = deps?.threshold ?? getJevAutoStageThreshold()
  const evaluator = deps?.evaluateDecision ?? evaluateJevDecision

  const queries = plan.operations
    .map((op) => serializeOperationForJev(op, context))
    .filter((q): q is SerializedJevQuery => q !== null)

  if (queries.length === 0) {
    return {
      status: "ready",
      threshold,
      modelId: null,
      results: [],
    }
  }

  const evaluated = await Promise.all(
    queries.map(async (query) => ({
      query,
      result: await evaluator(query.task, query.state),
    }))
  )

  const results: OperationTriageResult[] = []
  let modelId: string | null = null

  for (const { query, result } of evaluated) {
    if (!result.ok) continue
    modelId = modelId ?? result.modelId
    results.push({
      operationIndex: query.operationIndex,
      tool: query.tool,
      task: query.task,
      state: query.state,
      output: result.output,
      verbalizedConfidence: result.verbalizedConfidence,
      logprobConfidence: result.logprobConfidence,
      effectiveConfidence: result.effectiveConfidence,
      effectiveUiAction: result.effectiveUiAction,
      latencyMs: result.latencyMs,
      surface: buildSurfacePayload(query, result, threshold),
    })
  }

  return {
    status: results.length > 0 ? "ready" : "offline",
    threshold,
    modelId,
    results,
  }
}
