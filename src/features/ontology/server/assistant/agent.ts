import "server-only"

import { z } from "zod"
import {
  assertOntologyDocumentAccess,
  runWithGroupKey,
} from "@/server/group-access"
import { getLlmClient, type LlmClient } from "@/server/llm/client"
import type { SupportedLlmProvider } from "@/server/llm/types"
import { previewProposedOperations } from "../assistant-tools/executor"
import { READ_TOOLS } from "../assistant-tools/read-tools"
import type {
  OntologyToolContext,
  OntologyToolDefinition,
  ProposedChangePlan,
  ProposedOperation,
} from "../assistant-tools/types"
import {
  WRITE_TOOLS,
  type WriteToolDefinition,
} from "../assistant-tools/write-tools"
import type { AssistantCqDetail } from "@/features/ontology/schemas/cq-assistant"
import type { ProposalTriageSummary } from "@/features/ontology/schemas/jev-decision"
import {
  formatAssistantToolLabel,
  type AssistantProgressEvent,
} from "@/features/ontology/schemas/assistant-stream"
import { buildOntologyContextSnapshot } from "../decision-model/subgraph-serializer"
import { triageProposal } from "../decision-model/triage-proposal"
import { loadAllAvailableStandardsAndTerms } from "../ohi/standard-terms"

const MAX_READ_ITERATIONS = 4
const MAX_OBSERVATION_CHARS = 12_000

export interface AssistantChatMessage {
  role: "user" | "assistant"
  content: string
}

export interface InspectedToolRecord {
  tool: string
  args: Record<string, unknown>
  summary: string
}

export interface AssistantTurnResponse {
  reply: string
  inspectedTools: InspectedToolRecord[]
  proposal: ProposedChangePlan | null
  cqDetails?: AssistantCqDetail[]
  triage?: ProposalTriageSummary | null
  executionTrace?: {
    provider: string
    model: string
  }
}

export interface RunOntologyAssistantTurnInput {
  ontologyId: string
  groupKey: string
  messages: AssistantChatMessage[]
  provider?: SupportedLlmProvider
  model?: string
  llmClient?: LlmClient
  onProgress?: (event: AssistantProgressEvent) => void
}

export interface OntologyAssistantAgentDeps {
  assertOntologyDocumentAccess?: (ontologyId: string) => Promise<string>
  readTools?: Record<string, OntologyToolDefinition>
  writeTools?: Record<string, WriteToolDefinition>
  previewProposedOperations?: (
    ctx: OntologyToolContext,
    ontologyId: string,
    operations: ProposedOperation[]
  ) => Promise<ProposedChangePlan>
  triageProposal?: typeof triageProposal
}

const assistantStepSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("call_read_tool"),
    tool: z.string().min(1),
    args: z.record(z.string(), z.unknown()).default({}),
  }),
  z.object({
    action: z.literal("final"),
    reply: z.string(),
    proposedOperations: z
      .array(
        z.object({
          tool: z.string().min(1),
          args: z.record(z.string(), z.unknown()).default({}),
        })
      )
      .default([]),
  }),
])

function safeSchemaSummary(schema: z.ZodTypeAny): string {
  try {
    const jsonSchema = {
      ...(z.toJSONSchema(schema) as Record<string, unknown>),
    }
    delete jsonSchema.$schema
    return JSON.stringify(jsonSchema)
  } catch {
    return "{}"
  }
}

function buildToolCatalogSection(
  readTools: Record<string, OntologyToolDefinition>,
  writeTools: Record<string, WriteToolDefinition>
): string {
  const readLines = Object.values(readTools).map(
    (tool) =>
      `- ${tool.name}: ${tool.description} | argsSchema=${safeSchemaSummary(tool.inputSchema)}`
  )
  const writeLines = Object.values(writeTools).map(
    (tool) =>
      `- ${tool.name} [${tool.kind}${tool.isDestructive ? ", destructive" : ""}]: ${tool.description} | argsSchema=${safeSchemaSummary(tool.inputSchema)}`
  )

  return [
    "### Available READ_TOOLS (can be invoked via action='call_read_tool')",
    ...readLines,
    "",
    "### Available WRITE_TOOLS (can ONLY be proposed via action='final' proposedOperations; never executed directly)",
    ...writeLines,
  ].join("\n")
}

function buildSystemPrompt(
  ontologyId: string,
  summaryJson: string,
  readTools: Record<string, OntologyToolDefinition>,
  writeTools: Record<string, WriteToolDefinition>
): string {
  return [
    "You are the in-app Ontology Assistant for kg-workbench.",
    "You help users inspect, analyze, and propose structured edits to the active LinkML ontology and its Competency Questions (CQs).",
    "CRITICAL RULES:",
    "1. You NEVER mutate the database directly. Any edits must be returned in `proposedOperations` under `action: 'final'` so the user can preview blast radius and click Apply.",
    "2. If you need to inspect classes, CQs, LinkML YAML, linter defects, reasoner results, or blast radius before answering or proposing edits, return `action: 'call_read_tool'` with a tool from READ_TOOLS.",
    "3. You have at most 4 read-tool calls per turn. Use them efficiently.",
    "4. For Competency Question (CQ) auditing, View-Questions coverage checks, or questions asking about a CQ: ALWAYS inspect `list_cqs` and/or `get_cq_details` (which mirror View Questions `full` / `partial` / `unmapped` coverage, multi-hop graph patterns, linked classes/attributes/relations/examples, and module associations) rather than guessing from summary counts alone.",
    "5. Multi-hop CQ graph patterns: when mapping or proposing edits for an unmapped or partially mapped CQ, decompose the question into ordered connected SPO hops (`triples: [{ subjectClassId, predicateRelationId, objectClassId, sortOrder }]` where hop N's `objectClassId` chains into hop N+1's `subjectClassId`), declare any missing classes (`create_class`) and relations (`create_relation`) first, and connect the CQ via `link_cq_triple`.",
    "6. Reference Standards: call `search_standard_terms` or `list_reference_standards` to inspect both built-in `ohi.dev` packages (`prov`, `dcat`, `skos`, `dcterms`, `ssn`, `sosa`, `org`, `foaf`, `schema`) and any user-added custom standards before proposing new terms or `add_ohi_dependency`.",
    "7. For pure questions or explanations, return `action: 'final'` with `proposedOperations: []`.",
    "8. Always include valid arguments matching each tool's argsSchema. `ontologyId` is `" +
      ontologyId +
      "`.",
    "",
    "### Response JSON Contract",
    'Option A (inspect): { "action": "call_read_tool", "tool": "<read_tool_name>", "args": { ... } }',
    'Option B (respond): { "action": "final", "reply": "<concise markdown response>", "proposedOperations": [ { "tool": "<write_tool_name>", "args": { ... } } ] }',
    "",
    "### Active Ontology Summary",
    summaryJson,
    "",
    buildToolCatalogSection(readTools, writeTools),
  ].join("\n")
}

interface ToolObservation {
  step: number
  tool: string
  args: Record<string, unknown>
  result?: unknown
  error?: string
}

function formatConversationPrompt(
  messages: AssistantChatMessage[],
  observations: ToolObservation[],
  mustFinalize: boolean
): string {
  const historyLines = messages.map(
    (msg) => `${msg.role === "user" ? "User" : "Assistant"}: ${msg.content}`
  )

  const sections: string[] = ["### Conversation", ...historyLines]

  if (observations.length > 0) {
    sections.push("", "### Read Tool Observations")
    for (const obs of observations) {
      const payload = obs.error
        ? `ERROR: ${obs.error}`
        : truncateJson(obs.result, MAX_OBSERVATION_CHARS)
      sections.push(
        `[Step ${obs.step}] ${obs.tool}(${JSON.stringify(obs.args)}) => ${payload}`
      )
    }
  }

  if (mustFinalize) {
    sections.push(
      "",
      "### Instruction",
      `Maximum read-tool iterations (${MAX_READ_ITERATIONS}) reached. You MUST now return action='final' with your reply and any proposedOperations.`
    )
  }

  return sections.join("\n")
}

function truncateJson(value: unknown, maxChars: number): string {
  const serialized = JSON.stringify(value) ?? "null"
  if (serialized.length <= maxChars) {
    return serialized
  }
  return `${serialized.slice(0, maxChars)}... [truncated ${serialized.length - maxChars} chars]`
}

function summarizeReadToolResult(toolName: string, result: unknown): string {
  if (result && typeof result === "object") {
    if ("error" in result && typeof result.error === "string") {
      return `${toolName} failed: ${result.error}`
    }
    if ("total" in result && typeof result.total === "number") {
      return `${toolName} returned ${result.total} item(s)`
    }
    if ("issues" in result && Array.isArray(result.issues)) {
      return `${toolName} found ${result.issues.length} issue(s)`
    }
    if ("classes" in result && Array.isArray(result.classes)) {
      return `${toolName} loaded ${result.classes.length} class(es)`
    }
  }
  return `${toolName} completed`
}

function extractCqDetailsFromObservations(
  observations: ToolObservation[]
): AssistantCqDetail[] {
  const byId = new Map<string, AssistantCqDetail>()

  for (const obs of observations) {
    if (!obs.result || typeof obs.result !== "object") continue
    const obj = obs.result as Record<string, unknown>

    if (obs.tool === "list_cqs" && Array.isArray(obj.competencyQuestions)) {
      for (const raw of obj.competencyQuestions) {
        if (!raw || typeof raw !== "object") continue
        const cq = raw as Record<string, unknown>
        const id = typeof cq.id === "string" ? cq.id : ""
        if (!id || byId.has(id)) continue
        const hops = Array.isArray(cq.hops)
          ? (cq.hops as AssistantCqDetail["hops"])
          : []
        const cov = cq.coverageStatus
        const coverageStatus =
          cov === "full" || cov === "partial" || cov === "unmapped"
            ? cov
            : cq.status === "covered"
              ? "full"
              : "unmapped"
        byId.set(id, {
          id,
          question: String(cq.question ?? ""),
          coverageStatus,
          mappedTriples:
            typeof cq.mappedTriples === "number" ? cq.mappedTriples : 0,
          totalTriples:
            typeof cq.totalTriples === "number" ? cq.totalTriples : hops.length,
          modules: Array.isArray(cq.modules)
            ? (cq.modules as Array<{ id: string; name: string }>)
            : [],
          hops,
        })
      }
    }

    if (obs.tool === "get_cq_details" && Array.isArray(obj.cqDetails)) {
      for (const raw of obj.cqDetails) {
        if (!raw || typeof raw !== "object") continue
        const detail = raw as AssistantCqDetail
        if (detail.id) {
          byId.set(detail.id, detail)
        }
      }
    }
  }

  return Array.from(byId.values()).slice(0, 12)
}

function normalizeReadArgs(
  ontologyId: string,
  args: Record<string, unknown>
): Record<string, unknown> {
  if ("ontologyId" in args) {
    return args
  }
  return { ontologyId, ...args }
}

/**
 * Runs a single in-app Ontology Assistant turn using LlmClient.generateStructured
 * with a bounded read-tool inspection loop (max 4 iterations) and validated
 * ProposedChangePlan previewing without ever mutating database state.
 */
export async function runOntologyAssistantTurn(
  input: RunOntologyAssistantTurnInput,
  deps?: OntologyAssistantAgentDeps
): Promise<AssistantTurnResponse> {
  return runWithGroupKey(input.groupKey, async () => {
    const checkAccess =
      deps?.assertOntologyDocumentAccess ?? assertOntologyDocumentAccess
    await checkAccess(input.ontologyId)

    const readTools = (deps?.readTools ?? READ_TOOLS) as unknown as Record<
      string,
      OntologyToolDefinition
    >
    const writeTools = (deps?.writeTools ?? WRITE_TOOLS) as unknown as Record<
      string,
      WriteToolDefinition
    >
    const previewPlan =
      deps?.previewProposedOperations ??
      ((ctx, ontologyId, ops) =>
        previewProposedOperations(ctx, ontologyId, ops, { writeTools }))

    const ctx: OntologyToolContext = { groupKey: input.groupKey }
    const emit = (event: AssistantProgressEvent) => {
      try {
        input.onProgress?.(event)
      } catch {
        // Never allow telemetry/stream callbacks to fail an assistant turn.
      }
    }

    let summaryPayload: unknown = { ontologyId: input.ontologyId }
    const summaryTool = readTools.get_ontology_summary
    if (summaryTool) {
      emit({
        type: "status",
        stage: "loading_summary",
        message: "Loading ontology summary...",
      })
      try {
        summaryPayload = await summaryTool.execute(ctx, {
          ontologyId: input.ontologyId,
        })
      } catch {
        summaryPayload = { ontologyId: input.ontologyId }
      }
    }

    const systemPrompt = buildSystemPrompt(
      input.ontologyId,
      truncateJson(summaryPayload, 8_000),
      readTools,
      writeTools
    )

    const llmClient = input.llmClient ?? getLlmClient()
    const inspectedTools: InspectedToolRecord[] = []
    const observations: ToolObservation[] = []
    let executionTrace: { provider: string; model: string } | undefined

    for (let iteration = 0; iteration <= MAX_READ_ITERATIONS; iteration++) {
      const mustFinalize = iteration === MAX_READ_ITERATIONS
      emit({
        type: "thinking",
        iteration: iteration + 1,
        maxIterations: MAX_READ_ITERATIONS + 1,
        message:
          iteration === 0
            ? "Analyzing request and planning inspection..."
            : mustFinalize
              ? "Synthesizing final response..."
              : `Reasoning over ${observations.length} inspection result${observations.length === 1 ? "" : "s"}...`,
        ...(executionTrace
          ? {
              provider: executionTrace.provider,
              model: executionTrace.model,
            }
          : {}),
      })

      const userPrompt = formatConversationPrompt(
        input.messages,
        observations,
        mustFinalize
      )

      const { data: step, trace } = await llmClient.generateStructured(
        {
          systemPrompt,
          userPrompt,
        },
        {
          provider: input.provider,
          model: input.model,
          schema: assistantStepSchema,
          schemaName: "OntologyAssistantStep",
          temperature: 0.1,
        }
      )

      executionTrace = {
        provider: trace.provider,
        model: trace.model,
      }

      if (step.action === "final") {
        if (step.proposedOperations.length > 0) {
          emit({
            type: "status",
            stage: "previewing_changes",
            message: `Validating ${step.proposedOperations.length} proposed change${step.proposedOperations.length === 1 ? "" : "s"} & blast radius...`,
          })
        }
        const proposal =
          step.proposedOperations.length > 0
            ? await previewPlan(ctx, input.ontologyId, step.proposedOperations)
            : null

        const cqDetails = extractCqDetailsFromObservations(observations)
        let triage: ProposalTriageSummary | null = null
        if (proposal && proposal.operations.length > 0) {
          emit({
            type: "status",
            stage: "loading_standards",
            message: "Loading built-in ohi.dev & custom reference standards...",
          })
          const runTriage = deps?.triageProposal ?? triageProposal
          const stdCatalog = await loadAllAvailableStandardsAndTerms().catch(
            () => null
          )
          const contextSnapshot = buildOntologyContextSnapshot({
            ...(typeof summaryPayload === "object" && summaryPayload !== null
              ? summaryPayload
              : {}),
            cqs: cqDetails.map((cq) => ({
              id: cq.id,
              question: cq.question,
              hops: cq.hops.map((h) => ({
                subject: h.subjectClassId,
                predicate: h.predicateRelationId,
                object: h.objectClassId,
              })),
            })),
            ...(stdCatalog
              ? {
                  standardTerms: stdCatalog.terms.map((t) => ({
                    curie: t.curie,
                    label: t.label,
                    type: t.type,
                    description: t.description,
                    standardPrefix: t.standardPrefix,
                    source: t.source,
                  })),
                }
              : {}),
          })
          emit({
            type: "status",
            stage: "jev_triage",
            message: `Running Jev confidence triage on ${proposal.operations.length} operation${proposal.operations.length === 1 ? "" : "s"}...`,
          })
          triage = await runTriage(proposal, contextSnapshot).catch(() => null)
        }

        return {
          reply: step.reply,
          inspectedTools,
          proposal,
          ...(cqDetails.length > 0 ? { cqDetails } : {}),
          ...(triage ? { triage } : {}),
          executionTrace,
        }
      }

      if (mustFinalize) {
        break
      }

      const stepNumber = iteration + 1
      const toolLabel = formatAssistantToolLabel(step.tool, step.args)
      emit({
        type: "tool_start",
        step: stepNumber,
        tool: step.tool,
        args: step.args,
        label: toolLabel,
      })
      const startedAt = Date.now()

      const readTool = readTools[step.tool]
      if (!readTool || readTool.mode !== "read") {
        const errorMessage = `Tool "${step.tool}" is not an available read tool.`
        inspectedTools.push({
          tool: step.tool,
          args: step.args,
          summary: errorMessage,
        })
        observations.push({
          step: stepNumber,
          tool: step.tool,
          args: step.args,
          error: errorMessage,
        })
        emit({
          type: "tool_done",
          step: stepNumber,
          tool: step.tool,
          summary: errorMessage,
          durationMs: Date.now() - startedAt,
          error: errorMessage,
        })
        continue
      }

      try {
        const normalizedArgs = normalizeReadArgs(input.ontologyId, step.args)
        const result = await readTool.execute(ctx, normalizedArgs)
        const summary = summarizeReadToolResult(step.tool, result)
        inspectedTools.push({
          tool: step.tool,
          args: step.args,
          summary,
        })
        observations.push({
          step: stepNumber,
          tool: step.tool,
          args: step.args,
          result,
        })
        emit({
          type: "tool_done",
          step: stepNumber,
          tool: step.tool,
          summary,
          durationMs: Date.now() - startedAt,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const summary = `${step.tool} failed: ${message}`
        inspectedTools.push({
          tool: step.tool,
          args: step.args,
          summary,
        })
        observations.push({
          step: stepNumber,
          tool: step.tool,
          args: step.args,
          error: message,
        })
        emit({
          type: "tool_done",
          step: stepNumber,
          tool: step.tool,
          summary,
          durationMs: Date.now() - startedAt,
          error: message,
        })
      }
    }

    return {
      reply:
        "I reached the maximum number of inspection steps without finalizing a response. Please refine your request and try again.",
      inspectedTools,
      proposal: null,
      executionTrace,
    }
  })
}
