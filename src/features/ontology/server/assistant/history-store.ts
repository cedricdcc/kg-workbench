import "server-only"

import { and, asc, desc, eq, inArray } from "drizzle-orm"

import type {
  InspectedToolRecord,
  OntologyAssistantMessage,
  ProposalStatus,
  ProposalTriageSummary,
  ProposedChangePlan,
} from "@/features/ontology/components/ontology-assistant/types"
import type { AssistantCqDetail } from "@/features/ontology/schemas/cq-assistant"
import type { AssistantTurnResponse } from "@/features/ontology/server/assistant/agent"
import { getDb } from "@/server/database"
import {
  ontologyAssistantConversations,
  ontologyAssistantMessages,
} from "@/server/db/schema"
import { assertOntologyDocumentAccess } from "@/server/group-access"

export interface AssistantConversationSummary {
  id: string
  ontologyId: string
  title: string
  createdAt: string
  updatedAt: string
  messageCount: number
}

function deriveConversationTitle(userMessage: string): string {
  const normalized = userMessage.trim().replace(/\s+/g, " ")
  if (!normalized) return "New Chat"
  if (normalized.length <= 60) return normalized
  return `${normalized.slice(0, 57).trimEnd()}...`
}

function mapMessageRow(
  row: typeof ontologyAssistantMessages.$inferSelect
): OntologyAssistantMessage {
  const status = row.proposal_status
  const proposalStatus: ProposalStatus | undefined =
    status === "pending" || status === "applied" || status === "discarded"
      ? status
      : undefined

  return {
    id: row.id,
    role: row.role === "user" ? "user" : "assistant",
    content: row.content,
    inspectedTools:
      (row.inspected_tools as InspectedToolRecord[] | null) ?? undefined,
    proposal: (row.proposal as ProposedChangePlan | null) ?? undefined,
    cqDetails: (row.cq_details as AssistantCqDetail[] | null) ?? undefined,
    triage: (row.triage as ProposalTriageSummary | null) ?? undefined,
    resolvedTriageIndices: row.resolved_triage_indices ?? undefined,
    proposalStatus,
    appliedCount: row.applied_count ?? undefined,
    applyError: row.apply_error ?? undefined,
    createdAt: row.created_at ?? new Date().toISOString(),
  }
}

export async function listAssistantConversations(
  ontologyId: string,
  groupKey: string
): Promise<AssistantConversationSummary[]> {
  const db = getDb()
  await assertOntologyDocumentAccess(ontologyId, db)

  const conversations = await db
    .select()
    .from(ontologyAssistantConversations)
    .where(
      and(
        eq(ontologyAssistantConversations.ontology_id, ontologyId),
        eq(ontologyAssistantConversations.group_key, groupKey)
      )
    )
    .orderBy(desc(ontologyAssistantConversations.updated_at))

  if (conversations.length === 0) return []

  const convIds = conversations.map((c) => c.id)
  const msgRows = await db
    .select({
      conversation_id: ontologyAssistantMessages.conversation_id,
    })
    .from(ontologyAssistantMessages)
    .where(inArray(ontologyAssistantMessages.conversation_id, convIds))

  const countByConv = new Map<string, number>()
  for (const row of msgRows) {
    countByConv.set(
      row.conversation_id,
      (countByConv.get(row.conversation_id) ?? 0) + 1
    )
  }

  return conversations.map((conv) => ({
    id: conv.id,
    ontologyId: conv.ontology_id,
    title: conv.title,
    createdAt: conv.created_at ?? new Date().toISOString(),
    updatedAt: conv.updated_at ?? conv.created_at ?? new Date().toISOString(),
    messageCount: countByConv.get(conv.id) ?? 0,
  }))
}

export async function createAssistantConversation(
  ontologyId: string,
  groupKey: string,
  title = "New Chat"
): Promise<AssistantConversationSummary> {
  const db = getDb()
  await assertOntologyDocumentAccess(ontologyId, db)

  const [created] = await db
    .insert(ontologyAssistantConversations)
    .values({
      ontology_id: ontologyId,
      group_key: groupKey,
      title: deriveConversationTitle(title),
    })
    .returning()

  if (!created) {
    throw new Error("Failed to create assistant conversation.")
  }

  return {
    id: created.id,
    ontologyId: created.ontology_id,
    title: created.title,
    createdAt: created.created_at ?? new Date().toISOString(),
    updatedAt:
      created.updated_at ?? created.created_at ?? new Date().toISOString(),
    messageCount: 0,
  }
}

export async function getAssistantConversationWithMessages(
  conversationId: string,
  groupKey: string
): Promise<{
  conversation: AssistantConversationSummary
  messages: OntologyAssistantMessage[]
} | null> {
  const db = getDb()
  const [conv] = await db
    .select()
    .from(ontologyAssistantConversations)
    .where(
      and(
        eq(ontologyAssistantConversations.id, conversationId),
        eq(ontologyAssistantConversations.group_key, groupKey)
      )
    )
    .limit(1)

  if (!conv) return null
  await assertOntologyDocumentAccess(conv.ontology_id, db)

  const rows = await db
    .select()
    .from(ontologyAssistantMessages)
    .where(eq(ontologyAssistantMessages.conversation_id, conv.id))
    .orderBy(asc(ontologyAssistantMessages.created_at))

  return {
    conversation: {
      id: conv.id,
      ontologyId: conv.ontology_id,
      title: conv.title,
      createdAt: conv.created_at ?? new Date().toISOString(),
      updatedAt: conv.updated_at ?? conv.created_at ?? new Date().toISOString(),
      messageCount: rows.length,
    },
    messages: rows.map(mapMessageRow),
  }
}

export async function deleteAssistantConversation(
  conversationId: string,
  groupKey: string
): Promise<boolean> {
  const db = getDb()
  const deleted = await db
    .delete(ontologyAssistantConversations)
    .where(
      and(
        eq(ontologyAssistantConversations.id, conversationId),
        eq(ontologyAssistantConversations.group_key, groupKey)
      )
    )
    .returning({ id: ontologyAssistantConversations.id })

  return deleted.length > 0
}

export async function persistAssistantTurn(params: {
  ontologyId: string
  groupKey: string
  conversationId?: string
  userContent: string
  response: AssistantTurnResponse
}): Promise<{
  conversationId: string
  conversationTitle: string
  userMessageId: string
  assistantMessageId: string
}> {
  const db = getDb()
  await assertOntologyDocumentAccess(params.ontologyId, db)

  let activeConvId = params.conversationId?.trim() || undefined
  let activeTitle = deriveConversationTitle(params.userContent)

  if (activeConvId) {
    const [existing] = await db
      .select()
      .from(ontologyAssistantConversations)
      .where(
        and(
          eq(ontologyAssistantConversations.id, activeConvId),
          eq(ontologyAssistantConversations.ontology_id, params.ontologyId),
          eq(ontologyAssistantConversations.group_key, params.groupKey)
        )
      )
      .limit(1)
    if (!existing) {
      activeConvId = undefined
    } else if (existing.title !== "New Chat") {
      activeTitle = existing.title
    }
  }

  if (!activeConvId) {
    const [created] = await db
      .insert(ontologyAssistantConversations)
      .values({
        ontology_id: params.ontologyId,
        group_key: params.groupKey,
        title: activeTitle,
      })
      .returning()
    if (!created) {
      throw new Error("Failed to create conversation row.")
    }
    activeConvId = created.id
    activeTitle = created.title
  } else {
    await db
      .update(ontologyAssistantConversations)
      .set({
        title: activeTitle,
        updated_at: new Date().toISOString(),
      })
      .where(eq(ontologyAssistantConversations.id, activeConvId))
  }

  const [insertedUser] = await db
    .insert(ontologyAssistantMessages)
    .values({
      conversation_id: activeConvId,
      role: "user",
      content: params.userContent,
    })
    .returning({ id: ontologyAssistantMessages.id })

  const [insertedAssistant] = await db
    .insert(ontologyAssistantMessages)
    .values({
      conversation_id: activeConvId,
      role: "assistant",
      content: params.response.reply,
      inspected_tools: params.response.inspectedTools ?? null,
      proposal:
        (params.response.proposal as unknown as Record<
          string,
          unknown
        > | null) ?? null,
      cq_details:
        (params.response.cqDetails as unknown as
          Array<Record<string, unknown>> | undefined) ?? null,
      triage:
        (params.response.triage as unknown as Record<string, unknown> | null) ??
        null,
      resolved_triage_indices: params.response.proposal ? [] : null,
      proposal_status: params.response.proposal ? "pending" : null,
    })
    .returning({ id: ontologyAssistantMessages.id })

  return {
    conversationId: activeConvId,
    conversationTitle: activeTitle,
    userMessageId: insertedUser?.id ?? "",
    assistantMessageId: insertedAssistant?.id ?? "",
  }
}

export async function patchAssistantMessageState(params: {
  conversationId: string
  messageId: string
  groupKey: string
  patch: {
    proposal?: Record<string, unknown> | null
    resolvedTriageIndices?: number[]
    proposalStatus?: ProposalStatus
    appliedCount?: number | null
    applyError?: string | null
  }
}): Promise<boolean> {
  const db = getDb()
  const [conv] = await db
    .select({ id: ontologyAssistantConversations.id })
    .from(ontologyAssistantConversations)
    .where(
      and(
        eq(ontologyAssistantConversations.id, params.conversationId),
        eq(ontologyAssistantConversations.group_key, params.groupKey)
      )
    )
    .limit(1)

  if (!conv) return false

  const updated = await db
    .update(ontologyAssistantMessages)
    .set({
      ...(params.patch.proposal !== undefined && {
        proposal: params.patch.proposal,
      }),
      ...(params.patch.resolvedTriageIndices !== undefined && {
        resolved_triage_indices: params.patch.resolvedTriageIndices,
      }),
      ...(params.patch.proposalStatus !== undefined && {
        proposal_status: params.patch.proposalStatus,
      }),
      ...(params.patch.appliedCount !== undefined && {
        applied_count: params.patch.appliedCount,
      }),
      ...(params.patch.applyError !== undefined && {
        apply_error: params.patch.applyError,
      }),
    })
    .where(
      and(
        eq(ontologyAssistantMessages.id, params.messageId),
        eq(ontologyAssistantMessages.conversation_id, params.conversationId)
      )
    )
    .returning({ id: ontologyAssistantMessages.id })

  if (updated.length > 0) {
    await db
      .update(ontologyAssistantConversations)
      .set({ updated_at: new Date().toISOString() })
      .where(eq(ontologyAssistantConversations.id, params.conversationId))
    return true
  }

  return false
}
