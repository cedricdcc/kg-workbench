"use client"

import { useEffect, useState } from "react"
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Sparkles,
  Wrench,
} from "lucide-react"

import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export interface AssistantLiveStep {
  id: string
  kind: "status" | "thinking" | "tool"
  label: string
  tool?: string
  argsPreview?: string
  status: "running" | "done" | "error"
  summary?: string
  durationMs?: number
}

export interface AssistantThinkingCardProps {
  currentStatus: string
  steps: AssistantLiveStep[]
  streamingReply: string
  providerModel?: string | null
  startedAt?: number | null
}

function formatElapsedSeconds(ms: number): string {
  if (ms < 1000) return "<1s"
  return `${(ms / 1000).toFixed(1)}s`
}

export function AssistantThinkingCard({
  currentStatus,
  steps,
  streamingReply,
  providerModel,
  startedAt,
}: AssistantThinkingCardProps) {
  const [elapsedMs, setElapsedMs] = useState(0)

  useEffect(() => {
    if (!startedAt) return
    const timer = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startedAt))
    }, 250)
    return () => window.clearInterval(timer)
  }, [startedAt])

  const hasStreamingReply = streamingReply.trim().length > 0

  return (
    <div
      data-role="assistant"
      data-assistant-thinking-card="true"
      className="flex flex-col items-start gap-1"
    >
      <div className="w-[92%] max-w-[92%] space-y-2.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5 text-xs text-foreground">
        <div className="flex items-center justify-between gap-2 border-b border-border/40 pb-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
            <span className="truncate font-medium text-foreground">
              {currentStatus || "Analyzing ontology..."}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-muted-foreground">
            {providerModel && (
              <span className="max-w-28 truncate rounded bg-background/80 px-1.5 py-0.5 font-mono">
                {providerModel}
              </span>
            )}
            {startedAt && elapsedMs > 0 && (
              <span className="tabular-nums">
                {formatElapsedSeconds(elapsedMs)}
              </span>
            )}
          </div>
        </div>

        {steps.length > 0 && (
          <ul
            data-assistant-activity-feed="true"
            className="space-y-1 rounded border border-border/50 bg-background/60 p-2 text-[11px]"
          >
            {steps.map((step) => (
              <li
                key={step.id}
                data-step-status={step.status}
                className="flex items-start gap-1.5 leading-snug"
              >
                {step.status === "running" ? (
                  <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin text-primary" />
                ) : step.status === "error" ? (
                  <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-destructive" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                )}

                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                    <span
                      className={cn(
                        step.status === "running"
                          ? "font-medium text-foreground"
                          : step.status === "error"
                            ? "text-destructive"
                            : "text-muted-foreground"
                      )}
                    >
                      {step.label}
                    </span>
                    {step.tool && (
                      <span className="py-0.2 inline-flex items-center gap-1 rounded bg-muted px-1 font-mono text-[10px] text-foreground">
                        <Wrench className="h-2.5 w-2.5 text-muted-foreground" />
                        {step.tool}
                        {step.argsPreview ? `(${step.argsPreview})` : ""}
                      </span>
                    )}
                    {typeof step.durationMs === "number" && (
                      <span className="text-[10px] text-muted-foreground tabular-nums">
                        {step.durationMs}ms
                      </span>
                    )}
                  </div>
                  {step.summary && (
                    <p className="truncate text-[10px] text-muted-foreground">
                      {step.summary}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {hasStreamingReply ? (
          <p
            data-assistant-streaming-reply="true"
            className="leading-relaxed break-words whitespace-pre-wrap text-foreground"
          >
            {streamingReply}
            <span
              aria-hidden="true"
              className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-primary/70 align-middle"
            />
          </p>
        ) : (
          <div
            data-assistant-response-skeleton="true"
            aria-label="Generating assistant response"
            className="space-y-2 pt-0.5"
          >
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Sparkles className="h-3 w-3 animate-pulse text-primary" />
              <span>Preparing response...</span>
            </div>
            <div className="space-y-1.5">
              <Skeleton className="h-3 w-[92%] rounded-sm" />
              <Skeleton className="h-3 w-[82%] rounded-sm" />
              <Skeleton className="h-3 w-[64%] rounded-sm" />
            </div>
            <Skeleton className="h-7 w-full rounded-md opacity-60" />
          </div>
        )}
      </div>
    </div>
  )
}
