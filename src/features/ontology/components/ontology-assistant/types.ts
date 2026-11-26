import type { AssistantCqDetail } from "@/features/ontology/schemas/cq-assistant"
import type { ProposalTriageSummary } from "@/features/ontology/schemas/jev-decision"
import type {
  ApplyProposalResult,
  ProposedChangePlan,
  StagedOperationPreview,
} from "@/features/ontology/server/assistant-tools/types"

export type {
  ApplyProposalResult,
  ProposalTriageSummary,
  ProposedChangePlan,
  StagedOperationPreview,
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
  conversationId?: string
  conversationTitle?: string
  userMessageId?: string
  assistantMessageId?: string
  executionTrace?: {
    provider: string
    model: string
  }
}

export interface AssistantConversationSummary {
  id: string
  ontologyId: string
  title: string
  createdAt: string
  updatedAt: string
  messageCount: number
}

export type ProposalStatus = "pending" | "applied" | "discarded"

export interface OntologyAssistantMessage {
  id: string
  role: "user" | "assistant"
  content: string
  inspectedTools?: InspectedToolRecord[]
  proposal?: ProposedChangePlan | null
  cqDetails?: AssistantCqDetail[]
  triage?: ProposalTriageSummary | null
  resolvedTriageIndices?: number[]
  proposalStatus?: ProposalStatus
  appliedCount?: number
  applyError?: string | null
  createdAt: string
}
