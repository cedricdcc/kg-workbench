"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { History, Plus, Sparkles, Trash2 } from "lucide-react"
import { toast } from "sonner"

import {
  formatAssistantToolArgsPreview,
  parseNdjsonChunk,
} from "@/features/ontology/schemas/assistant-stream"
import { Button } from "@/components/ui/button"
import { routes } from "@/lib/routes"
import {
  applyTriageResolutionToOperation,
  type TriageResolutionSelection,
} from "./a2ui/apply-triage-resolution"
import { AssistantInputBar } from "./assistant-input-bar"
import { AssistantMessageItem } from "./assistant-message-item"
import {
  AssistantThinkingCard,
  type AssistantLiveStep,
} from "./assistant-thinking-card"
import type {
  ApplyProposalResult,
  AssistantConversationSummary,
  AssistantTurnResponse,
  OntologyAssistantMessage,
  ProposalTriageSummary,
  ProposedChangePlan,
} from "./types"

export interface OntologyAssistantPanelProps {
  ontologyId: string
  ontologyName: string
  onAppliedChanges?: () => void
}

const STARTER_PROMPTS = [
  "Audit competency question coverage and identify unmapped concepts",
  "Propose classes and relations to cover unmapped CQs",
  "Check for structural defects and suggest fixes",
  "Summarize the current ontology modules and key classes",
]

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function createMessageId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID()
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function OntologyAssistantPanel({
  ontologyId,
  ontologyName,
  onAppliedChanges,
}: OntologyAssistantPanelProps) {
  const queryClient = useQueryClient()
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null)
  const [isDraftNewChat, setIsDraftNewChat] = useState(false)
  const [messages, setMessages] = useState<OntologyAssistantMessage[]>([])
  const [applyingMessageId, setApplyingMessageId] = useState<string | null>(
    null
  )
  const [liveStatus, setLiveStatus] = useState("Analyzing ontology...")
  const [liveSteps, setLiveSteps] = useState<AssistantLiveStep[]>([])
  const [liveProviderModel, setLiveProviderModel] = useState<string | null>(
    null
  )
  const [streamingReply, setStreamingReply] = useState("")
  const [turnStartedAt, setTurnStartedAt] = useState<number | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const skipNextHydrateConvIdRef = useRef<string | null>(null)

  const conversationsQuery = useQuery({
    queryKey: ["ontology-assistant-conversations", ontologyId],
    queryFn: async (): Promise<AssistantConversationSummary[]> => {
      try {
        const res = await fetch(
          `${routes.api.ontology.assistantConversations}?ontologyId=${encodeURIComponent(ontologyId)}`,
          { cache: "no-store" }
        )
        if (!res.ok) return []
        const data = (await res.json()) as {
          conversations?: AssistantConversationSummary[]
        }
        return data.conversations ?? []
      } catch {
        return []
      }
    },
    enabled: Boolean(ontologyId),
  })

  const conversations = useMemo(
    () => conversationsQuery.data ?? [],
    [conversationsQuery.data]
  )

  // Auto-select latest persisted conversation when entering an ontology
  useEffect(() => {
    if (!isDraftNewChat && !activeConversationId && conversations.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveConversationId(conversations[0].id)
    }
  }, [activeConversationId, conversations, isDraftNewChat])

  const activeThreadQuery = useQuery({
    queryKey: ["ontology-assistant-thread", activeConversationId],
    queryFn: async (): Promise<OntologyAssistantMessage[]> => {
      if (!activeConversationId) return []
      try {
        const res = await fetch(
          routes.api.ontology.assistantConversation(activeConversationId),
          { cache: "no-store" }
        )
        if (!res.ok) return []
        const data = (await res.json()) as {
          messages?: OntologyAssistantMessage[]
        }
        return data.messages ?? []
      } catch {
        return []
      }
    },
    enabled: Boolean(activeConversationId),
  })

  useEffect(() => {
    if (!activeConversationId || !activeThreadQuery.data) return
    if (skipNextHydrateConvIdRef.current === activeConversationId) {
      skipNextHydrateConvIdRef.current = null
      return
    }
    setMessages(activeThreadQuery.data)
    isNearBottomRef.current = true
  }, [activeConversationId, activeThreadQuery.data])

  function handleScroll() {
    const el = scrollContainerRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    isNearBottomRef.current = distanceFromBottom < 96
  }

  async function patchPersistedMessageState(
    conversationId: string | null,
    messageId: string,
    patch: {
      proposal?: Record<string, unknown> | null
      resolvedTriageIndices?: number[]
      proposalStatus?: "pending" | "applied" | "discarded"
      appliedCount?: number | null
      applyError?: string | null
    }
  ): Promise<void> {
    if (
      !conversationId ||
      !UUID_REGEX.test(conversationId) ||
      !UUID_REGEX.test(messageId)
    ) {
      return
    }
    try {
      await fetch(
        routes.api.ontology.assistantConversationMessage(
          conversationId,
          messageId
        ),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }
      )
    } catch {
      // Non-blocking persistence update
    }
  }

  async function submitDecisionFeedback(
    entries: Array<{
      task: string
      state: Record<string, unknown>
      modelOutput: Record<string, unknown>
      humanOutput: Record<string, unknown> | null
      outcome: "accepted" | "modified" | "rejected"
      confidence: number
      uiAction: string
    }>
  ): Promise<void> {
    if (entries.length === 0) return
    try {
      await fetch(routes.api.ontology.decisionFeedback, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ontologyId, entries }),
      })
    } catch {
      // Non-blocking active-learning log; ignore telemetry failures in UI flow.
    }
  }

  const sendTurnMutation = useMutation({
    mutationFn: async (
      nextMessages: Array<{ role: "user" | "assistant"; content: string }>
    ): Promise<AssistantTurnResponse> => {
      setLiveStatus("Starting ontology assistant...")
      setLiveSteps([])
      setLiveProviderModel(null)
      setStreamingReply("")
      setTurnStartedAt(Date.now())

      const markRunningNonToolStepsDone = (steps: AssistantLiveStep[]) =>
        steps.map((step) =>
          step.kind !== "tool" && step.status === "running"
            ? { ...step, status: "done" as const }
            : step
        )

      const response = await fetch(routes.api.ontology.assistant, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/x-ndjson, application/json",
        },
        body: JSON.stringify({
          ontologyId,
          ...(activeConversationId
            ? { conversationId: activeConversationId }
            : {}),
          stream: true,
          messages: nextMessages,
        }),
      })

      const contentType = response.headers.get("content-type") ?? ""

      if (!response.ok) {
        const errPayload = (await response.json().catch(() => null)) as {
          error?: string
        } | null
        throw new Error(
          errPayload?.error || `Assistant request failed (${response.status})`
        )
      }

      if (!contentType.includes("application/x-ndjson") || !response.body) {
        const payload = (await response.json()) as
          AssistantTurnResponse | { error?: string }
        if ("error" in payload && payload.error) {
          throw new Error(payload.error)
        }
        return payload as AssistantTurnResponse
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      let finalPayload: AssistantTurnResponse | null = null

      const handleEvent = (
        event: ReturnType<
          typeof parseNdjsonChunk<AssistantTurnResponse>
        >["events"][number]
      ) => {
        switch (event.type) {
          case "status": {
            setLiveStatus(event.message)
            const stepId = `status-${event.stage}`
            setLiveSteps((prev) => {
              const updated = markRunningNonToolStepsDone(prev)
              const existingIdx = updated.findIndex((s) => s.id === stepId)
              const nextStep: AssistantLiveStep = {
                id: stepId,
                kind: "status",
                label: event.message,
                status: "running",
              }
              if (existingIdx >= 0) {
                return updated.map((s, idx) =>
                  idx === existingIdx ? nextStep : s
                )
              }
              return [...updated, nextStep]
            })
            break
          }
          case "thinking": {
            setLiveStatus(event.message)
            if (event.provider || event.model) {
              setLiveProviderModel(
                [event.provider, event.model].filter(Boolean).join(" / ")
              )
            }
            const stepId = `thinking-${event.iteration}`
            setLiveSteps((prev) => {
              const updated = markRunningNonToolStepsDone(prev)
              const existingIdx = updated.findIndex((s) => s.id === stepId)
              const label = `${event.message} (${event.iteration}/${event.maxIterations})`
              const nextStep: AssistantLiveStep = {
                id: stepId,
                kind: "thinking",
                label,
                status: "running",
              }
              if (existingIdx >= 0) {
                return updated.map((s, idx) =>
                  idx === existingIdx ? nextStep : s
                )
              }
              return [...updated, nextStep]
            })
            break
          }
          case "tool_start": {
            setLiveStatus(event.label)
            const stepId = `tool-${event.step}`
            const argsPreview = formatAssistantToolArgsPreview(event.args)
            setLiveSteps((prev) => [
              ...markRunningNonToolStepsDone(prev),
              {
                id: stepId,
                kind: "tool",
                label: event.label,
                tool: event.tool,
                argsPreview,
                status: "running",
              },
            ])
            break
          }
          case "tool_done": {
            const stepId = `tool-${event.step}`
            setLiveSteps((prev) => {
              const hasMatch = prev.some((s) => s.id === stepId)
              if (!hasMatch) {
                return [
                  ...prev,
                  {
                    id: stepId,
                    kind: "tool",
                    label: event.tool,
                    tool: event.tool,
                    status: event.error ? "error" : "done",
                    summary: event.summary,
                    durationMs: event.durationMs,
                  },
                ]
              }
              return prev.map((s) =>
                s.id === stepId
                  ? {
                      ...s,
                      status: event.error ? "error" : "done",
                      summary: event.summary,
                      durationMs: event.durationMs,
                    }
                  : s
              )
            })
            break
          }
          case "reply_delta": {
            setLiveStatus("Writing response...")
            setLiveSteps((prev) => markRunningNonToolStepsDone(prev))
            setStreamingReply((prev) => prev + event.delta)
            break
          }
          case "final": {
            finalPayload = event.payload
            break
          }
          case "error": {
            throw new Error(event.error)
          }
        }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          if (buffer.trim()) {
            const flushed = parseNdjsonChunk<AssistantTurnResponse>(
              buffer,
              "\n"
            )
            for (const event of flushed.events) {
              handleEvent(event)
            }
          }
          break
        }
        const chunkText = decoder.decode(value, { stream: true })
        const parsedChunk = parseNdjsonChunk<AssistantTurnResponse>(
          buffer,
          chunkText
        )
        buffer = parsedChunk.remainder
        for (const event of parsedChunk.events) {
          handleEvent(event)
        }
      }

      if (!finalPayload) {
        throw new Error(
          "Ontology assistant stream ended before delivering a final response."
        )
      }
      return finalPayload
    },
    onSuccess: (data) => {
      const assistantMessage: OntologyAssistantMessage = {
        id: data.assistantMessageId || createMessageId(),
        role: "assistant",
        content: data.reply,
        inspectedTools: data.inspectedTools,
        proposal: data.proposal,
        cqDetails: data.cqDetails,
        triage: data.triage ?? null,
        resolvedTriageIndices: [],
        proposalStatus: data.proposal ? "pending" : undefined,
        createdAt: new Date().toISOString(),
      }
      isNearBottomRef.current = true
      setStreamingReply("")
      setLiveSteps([])
      setMessages((prev) => [...prev, assistantMessage])

      if (data.conversationId) {
        skipNextHydrateConvIdRef.current = data.conversationId
        setIsDraftNewChat(false)
        setActiveConversationId(data.conversationId)
        void queryClient.invalidateQueries({
          queryKey: ["ontology-assistant-conversations", ontologyId],
        })
      }
    },
    onError: (err) => {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to reach ontology assistant"
      toast.error(message)
      setStreamingReply("")
      setLiveSteps([])
      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId(),
          role: "assistant",
          content: `Error: ${message}`,
          createdAt: new Date().toISOString(),
        },
      ])
    },
    onSettled: () => {
      setLiveStatus("Analyzing ontology...")
      setLiveProviderModel(null)
      setTurnStartedAt(null)
    },
  })

  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el || !isNearBottomRef.current) return
    el.scrollTop = el.scrollHeight
  }, [
    messages.length,
    activeConversationId,
    liveSteps.length,
    streamingReply.length,
    sendTurnMutation.isPending,
  ])

  const applyProposalMutation = useMutation({
    mutationFn: async ({
      messageId,
      conversationId,
      proposal,
      triage,
      resolvedTriageIndices,
    }: {
      messageId: string
      conversationId: string | null
      proposal: ProposedChangePlan
      triage?: ProposalTriageSummary | null
      resolvedTriageIndices?: number[]
    }): Promise<{
      messageId: string
      conversationId: string | null
      result: ApplyProposalResult
      triage?: ProposalTriageSummary | null
      resolvedTriageIndices?: number[]
    }> => {
      setApplyingMessageId(messageId)
      const response = await fetch(routes.api.ontology.assistantApply, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ontologyId,
          operations: proposal.operations.map((op) => ({
            tool: op.tool,
            args: op.args,
          })),
        }),
      })

      const payload = (await response.json()) as
        ApplyProposalResult | { error?: string }

      if (!response.ok) {
        if ("ok" in payload && payload.ok === false) {
          throw new Error(payload.error)
        }
        throw new Error(
          "error" in payload && payload.error
            ? payload.error
            : `Apply failed (${response.status})`
        )
      }

      const result = payload as ApplyProposalResult
      if (!result.ok) {
        throw new Error(result.error)
      }

      return {
        messageId,
        conversationId,
        result,
        triage,
        resolvedTriageIndices,
      }
    },
    onSuccess: ({
      messageId,
      conversationId,
      result,
      triage,
      resolvedTriageIndices = [],
    }) => {
      const count = result.ok ? result.appliedCount : 0
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === messageId
            ? {
                ...msg,
                proposalStatus: "applied",
                appliedCount: count,
                applyError: null,
              }
            : msg
        )
      )
      void patchPersistedMessageState(conversationId, messageId, {
        proposalStatus: "applied",
        appliedCount: count,
        applyError: null,
      })

      const resolvedSet = new Set(resolvedTriageIndices)
      const acceptedEntries = (triage?.results ?? [])
        .filter((item) => !resolvedSet.has(item.operationIndex))
        .map((item) => ({
          task: item.task,
          state: item.state,
          modelOutput: item.output,
          humanOutput: null,
          outcome: "accepted" as const,
          confidence: item.effectiveConfidence,
          uiAction: item.effectiveUiAction,
        }))
      void submitDecisionFeedback(acceptedEntries)
      toast.success(
        `Applied ${count} ontology ${count === 1 ? "change" : "changes"}`
      )
      onAppliedChanges?.()
    },
    onError: (err, variables) => {
      const message =
        err instanceof Error ? err.message : "Failed to apply proposed changes"
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === variables.messageId ? { ...msg, applyError: message } : msg
        )
      )
      void patchPersistedMessageState(
        variables.conversationId,
        variables.messageId,
        { applyError: message }
      )
      toast.error(message)
    },
    onSettled: () => {
      setApplyingMessageId(null)
    },
  })

  const deleteConversationMutation = useMutation({
    mutationFn: async (conversationId: string) => {
      const res = await fetch(
        routes.api.ontology.assistantConversation(conversationId),
        { method: "DELETE" }
      )
      if (!res.ok) {
        throw new Error(`Failed to delete conversation (${res.status})`)
      }
      return conversationId
    },
    onSuccess: (deletedId) => {
      toast.success("Deleted assistant conversation")
      setActiveConversationId(null)
      setMessages([])
      setIsDraftNewChat(false)
      void queryClient.invalidateQueries({
        queryKey: ["ontology-assistant-conversations", ontologyId],
      })
      queryClient.removeQueries({
        queryKey: ["ontology-assistant-thread", deletedId],
      })
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to delete conversation"
      )
    },
  })

  function handleNewChat() {
    setIsDraftNewChat(true)
    setActiveConversationId(null)
    setMessages([])
    isNearBottomRef.current = true
  }

  function handleSelectConversation(nextId: string) {
    if (!nextId) {
      handleNewChat()
      return
    }
    setIsDraftNewChat(false)
    setActiveConversationId(nextId)
  }

  function handleSend(text: string) {
    isNearBottomRef.current = true
    const userMsg: OntologyAssistantMessage = {
      id: createMessageId(),
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    }
    const updated = [...messages, userMsg]
    setMessages(updated)
    sendTurnMutation.mutate(
      updated.map((m) => ({ role: m.role, content: m.content }))
    )
  }

  function handleApplyProposal(messageId: string) {
    const target = messages.find((m) => m.id === messageId)
    if (!target?.proposal || applyProposalMutation.isPending) return
    applyProposalMutation.mutate({
      messageId,
      conversationId: activeConversationId,
      proposal: target.proposal,
      triage: target.triage,
      resolvedTriageIndices: target.resolvedTriageIndices,
    })
  }

  function handleDiscardProposal(messageId: string) {
    const target = messages.find((m) => m.id === messageId)
    if (target?.triage) {
      const resolvedSet = new Set(target.resolvedTriageIndices ?? [])
      const rejectedEntries = target.triage.results
        .filter((item) => !resolvedSet.has(item.operationIndex))
        .map((item) => ({
          task: item.task,
          state: item.state,
          modelOutput: item.output,
          humanOutput: null,
          outcome: "rejected" as const,
          confidence: item.effectiveConfidence,
          uiAction: item.effectiveUiAction,
        }))
      void submitDecisionFeedback(rejectedEntries)
    }

    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId
          ? { ...msg, proposalStatus: "discarded", applyError: null }
          : msg
      )
    )
    void patchPersistedMessageState(activeConversationId, messageId, {
      proposalStatus: "discarded",
      applyError: null,
    })
  }

  function handleResolveTriageOperation(
    messageId: string,
    operationIndex: number,
    selection: TriageResolutionSelection
  ) {
    const target = messages.find((m) => m.id === messageId)
    const triageResult = target?.triage?.results.find(
      (item) => item.operationIndex === operationIndex
    )
    const existingOp = target?.proposal?.operations.find(
      (op) => op.index === operationIndex
    )
    if (!target?.proposal || !triageResult || !existingOp) return

    const { operation: nextOp, humanOutput } = applyTriageResolutionToOperation(
      existingOp,
      triageResult,
      selection
    )

    const nextProposal: ProposedChangePlan = {
      ...target.proposal,
      operations: target.proposal.operations.map((op) =>
        op.index === operationIndex ? nextOp : op
      ),
    }
    const nextResolvedIndices = Array.from(
      new Set([...(target.resolvedTriageIndices ?? []), operationIndex])
    )

    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId
          ? {
              ...msg,
              proposal: nextProposal,
              resolvedTriageIndices: nextResolvedIndices,
            }
          : msg
      )
    )

    void patchPersistedMessageState(activeConversationId, messageId, {
      proposal: nextProposal as unknown as Record<string, unknown>,
      resolvedTriageIndices: nextResolvedIndices,
    })

    void submitDecisionFeedback([
      {
        task: triageResult.task,
        state: triageResult.state,
        modelOutput: triageResult.output,
        humanOutput,
        outcome: "modified",
        confidence: triageResult.effectiveConfidence,
        uiAction: triageResult.effectiveUiAction,
      },
    ])
  }

  const isBusy =
    sendTurnMutation.isPending ||
    applyProposalMutation.isPending ||
    deleteConversationMutation.isPending

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        data-assistant-history-bar="true"
        className="flex shrink-0 items-center gap-1.5 border-b bg-muted/20 px-3 py-1.5"
      >
        <History className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <select
          aria-label="Conversation history"
          value={activeConversationId ?? ""}
          disabled={isBusy}
          onChange={(e) => handleSelectConversation(e.target.value)}
          className="h-6 min-w-0 flex-1 truncate rounded border border-border/60 bg-background px-1.5 text-[11px] text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {(!activeConversationId || isDraftNewChat) && (
            <option value="">New conversation ({ontologyName})</option>
          )}
          {conversations.map((conv) => (
            <option key={conv.id} value={conv.id}>
              {conv.title} ({conv.messageCount})
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 shrink-0 px-2 text-[11px]"
          onClick={handleNewChat}
          disabled={isBusy}
          title="Start a new assistant conversation"
        >
          <Plus className="mr-1 h-3 w-3" />
          New
        </Button>
        {activeConversationId && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
            onClick={() =>
              deleteConversationMutation.mutate(activeConversationId)
            }
            disabled={isBusy}
            title="Delete conversation"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        )}
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        data-assistant-scroll-region="true"
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
      >
        <div className="space-y-3 p-3">
          {messages.length === 0 ? (
            <div className="space-y-3 py-4">
              <div className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/20 p-3">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div className="space-y-1 text-xs">
                  <p className="font-medium text-foreground">
                    Ontology Assistant for {ontologyName}
                  </p>
                  <p className="leading-relaxed text-muted-foreground">
                    Inspect competency questions, detect structural gaps, or
                    propose edits. Conversations are saved per ontology.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Starter prompts
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sendTurnMutation.isPending}
                      onClick={() => handleSend(prompt)}
                      className="rounded-md border border-border bg-background px-2.5 py-1.5 text-left text-[11px] text-foreground transition-colors hover:bg-muted/60 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((message) => (
              <AssistantMessageItem
                key={message.id}
                message={message}
                isApplyingProposal={applyingMessageId === message.id}
                onApplyProposal={handleApplyProposal}
                onDiscardProposal={handleDiscardProposal}
                onResolveTriageOperation={handleResolveTriageOperation}
              />
            ))
          )}

          {sendTurnMutation.isPending && (
            <AssistantThinkingCard
              currentStatus={liveStatus}
              steps={liveSteps}
              streamingReply={streamingReply}
              providerModel={liveProviderModel}
              startedAt={turnStartedAt}
            />
          )}
        </div>
      </div>

      <AssistantInputBar
        isSending={sendTurnMutation.isPending}
        onSend={handleSend}
      />
    </div>
  )
}
