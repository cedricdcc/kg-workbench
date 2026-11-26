"use client"

import { CheckCircle2, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { OperationTriageResult } from "@/features/ontology/schemas/jev-decision"
import type { TriageResolutionSelection } from "./apply-triage-resolution"
import { CqHopReviewWidget } from "./cq-hop-review-widget"
import { DomainRangeEditorWidget } from "./domain-range-editor-widget"
import { DuplicateResolverWidget } from "./duplicate-resolver-widget"
import { EntityKindClarifierWidget } from "./entity-kind-clarifier-widget"
import { ParentDisambiguatorWidget } from "./parent-disambiguator-widget"
import { StandardAlignmentWidget } from "./standard-alignment-widget"

export interface JevTriageSurfaceProps {
  result: OperationTriageResult
  isResolved?: boolean
  onResolve: (
    operationIndex: number,
    selection: TriageResolutionSelection
  ) => void
}

/**
 * Renders Jev confidence status or an interactive A2UI v0.9 disambiguation
 * surface powered by UI SDK accessible controls.
 */
export function JevTriageSurface({
  result,
  isResolved = false,
  onResolve,
}: JevTriageSurfaceProps) {
  const { surface, effectiveUiAction, operationIndex, latencyMs } = result

  if (isResolved) {
    return (
      <div
        data-a2ui-surface={surface.surfaceId}
        data-a2ui-version={surface.version}
        className="mt-1.5 flex items-center justify-between gap-2 border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-700 dark:text-emerald-300"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <CheckCircle2 className="size-3.5" />
          Resolved via A2UI ({surface.title})
        </span>
        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
          {surface.badge}
        </Badge>
      </div>
    )
  }

  if (effectiveUiAction === "auto_stage") {
    return (
      <div
        data-a2ui-surface={surface.surfaceId}
        data-a2ui-version={surface.version}
        className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 border border-emerald-500/25 bg-emerald-500/5 px-2 py-1 text-[11px]"
      >
        <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
          <Sparkles className="size-3 shrink-0" />
          <span className="font-medium">Jev Auto-Staged</span>
          <span className="text-muted-foreground">· {surface.summary}</span>
        </span>
        <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
          {surface.badge}
          {latencyMs > 0 ? ` · ${Math.round(latencyMs)}ms` : ""}
        </Badge>
      </div>
    )
  }

  const handleWidgetResolve = (selection: TriageResolutionSelection) => {
    onResolve(operationIndex, selection)
  }

  return (
    <div
      data-a2ui-surface={surface.surfaceId}
      data-a2ui-version={surface.version}
      className="mt-2 space-y-1.5 border border-amber-500/40 bg-amber-500/5 p-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-amber-800 dark:text-amber-200">
          {surface.title}
        </span>
        <Badge
          variant="outline"
          className="h-4 border-amber-500/40 px-1.5 text-[10px] text-amber-800 dark:text-amber-200"
        >
          Jev {surface.badge}
        </Badge>
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground">
        {surface.summary}
      </p>

      {surface.surfaceId === "a2ui_disambiguate_parent" && (
        <ParentDisambiguatorWidget
          surface={surface}
          onResolve={handleWidgetResolve}
        />
      )}
      {surface.surfaceId === "a2ui_edit_domain_range" && (
        <DomainRangeEditorWidget
          surface={surface}
          onResolve={handleWidgetResolve}
        />
      )}
      {surface.surfaceId === "a2ui_resolve_duplicate" && (
        <DuplicateResolverWidget
          surface={surface}
          onResolve={handleWidgetResolve}
        />
      )}
      {surface.surfaceId === "a2ui_clarify_entity_kind" && (
        <EntityKindClarifierWidget
          surface={surface}
          onResolve={handleWidgetResolve}
        />
      )}
      {surface.surfaceId === "a2ui_review_cq_hops" && (
        <CqHopReviewWidget surface={surface} onResolve={handleWidgetResolve} />
      )}
      {surface.surfaceId === "a2ui_align_standard" && (
        <StandardAlignmentWidget
          surface={surface}
          onResolve={handleWidgetResolve}
        />
      )}
    </div>
  )
}
