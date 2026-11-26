"use client"

import { HelpCircle, Link2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { AssistantCqDetail } from "@/features/ontology/schemas/cq-assistant"
import { cn } from "@/lib/utils"

export interface CqInspectorCardProps {
  cqDetails: AssistantCqDetail[]
}

const COVERAGE_STYLE: Record<AssistantCqDetail["coverageStatus"], string> = {
  full: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  partial:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  unmapped: "border-border bg-muted text-muted-foreground",
}

const COVERAGE_LABEL: Record<AssistantCqDetail["coverageStatus"], string> = {
  full: "Full Coverage",
  partial: "Partial Coverage",
  unmapped: "Unmapped",
}

/**
 * Displays View-Questions-aligned Competency Question details (coverage badge,
 * modules, multi-hop SPO graph patterns, linked classes/relations, and standards).
 */
export function CqInspectorCard({ cqDetails }: CqInspectorCardProps) {
  if (!cqDetails || cqDetails.length === 0) return null

  return (
    <div
      data-cq-inspector="true"
      className="mt-2 space-y-2 rounded-lg border border-border/70 bg-background/70 p-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-foreground">
        <span className="flex items-center gap-1.5">
          <HelpCircle className="h-3.5 w-3.5 text-primary" />
          Competency Questions &amp; Multi-Hop Patterns ({cqDetails.length})
        </span>
      </div>

      <div className="space-y-2">
        {cqDetails.map((cq) => (
          <div
            key={cq.id}
            data-cq-id={cq.id}
            data-cq-status={cq.coverageStatus}
            className="space-y-1.5 rounded border border-border/60 bg-card/60 p-2"
          >
            <div className="flex flex-wrap items-start justify-between gap-1.5">
              <p className="min-w-0 flex-1 leading-snug font-medium text-foreground">
                {cq.question}
              </p>
              <Badge
                variant="outline"
                className={cn(
                  "h-4 shrink-0 px-1.5 text-[10px]",
                  COVERAGE_STYLE[cq.coverageStatus]
                )}
              >
                {COVERAGE_LABEL[cq.coverageStatus]}
                {cq.totalTriples > 0
                  ? ` (${cq.mappedTriples}/${cq.totalTriples} hops)`
                  : ""}
              </Badge>
            </div>

            {cq.modules.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {cq.modules.map((mod) => (
                  <Badge
                    key={mod.id}
                    variant="secondary"
                    className="h-4 px-1.5 text-[10px]"
                  >
                    {mod.name}
                  </Badge>
                ))}
              </div>
            )}

            {cq.hops.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded bg-muted/40 p-1.5 text-[11px]">
                <Link2 className="h-3 w-3 shrink-0 text-muted-foreground" />
                {cq.hops.map((hop, idx) => (
                  <div
                    key={`${cq.id}-hop-${idx}`}
                    className="flex flex-wrap items-center gap-1"
                  >
                    {idx > 0 && (
                      <span
                        className={cn(
                          "font-bold",
                          hop.isConnectedToPrev
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-600 dark:text-amber-400"
                        )}
                        title={
                          hop.isConnectedToPrev
                            ? "Connected hop chain"
                            : "Disconnected hop"
                        }
                      >
                        →
                      </span>
                    )}
                    <span
                      className={cn(
                        "rounded border px-1.5 py-0.5 font-mono text-[10px]",
                        hop.subjectClassName
                          ? "border-emerald-500/35 bg-emerald-500/10 text-foreground"
                          : "border-dashed border-amber-500/50 text-muted-foreground"
                      )}
                    >
                      {hop.subjectClassName ?? hop.subjectClassId ?? "?Subject"}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      -[
                      {hop.predicateRelationName ??
                        hop.predicateRelationId ??
                        "?predicate"}
                      ]-&gt;
                    </span>
                    <span
                      className={cn(
                        "rounded border px-1.5 py-0.5 font-mono text-[10px]",
                        hop.objectClassName
                          ? "border-emerald-500/35 bg-emerald-500/10 text-foreground"
                          : "border-dashed border-amber-500/50 text-muted-foreground"
                      )}
                    >
                      {hop.objectClassName ?? hop.objectClassId ?? "?Object"}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-muted-foreground italic">
                No graph hops linked yet.
              </div>
            )}

            {cq.linkedClasses && cq.linkedClasses.length > 0 && (
              <div className="space-y-1 border-t border-border/40 pt-1 text-[11px]">
                <div className="font-medium text-muted-foreground">
                  Linked Concepts:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cq.linkedClasses.map((cls) => (
                    <div
                      key={cls.id}
                      className="rounded border border-border/50 bg-background/70 px-1.5 py-0.5"
                    >
                      <span className="font-mono font-semibold text-foreground">
                        {cls.name}
                      </span>
                      {cls.parentClassId && (
                        <span className="text-muted-foreground">
                          {" "}
                          (is_a {cls.parentClassId})
                        </span>
                      )}
                      {cls.attributeNames.length > 0 && (
                        <span className="text-muted-foreground">
                          {" "}
                          · attrs: {cls.attributeNames.join(", ")}
                        </span>
                      )}
                      {cls.examples.length > 0 && (
                        <span className="text-muted-foreground">
                          {" "}
                          · e.g. {cls.examples.slice(0, 3).join(", ")}
                        </span>
                      )}
                      {cls.notes.length > 0 && (
                        <span className="text-muted-foreground">
                          {" "}
                          · note: {cls.notes[0]}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {cq.linkedRelations && cq.linkedRelations.length > 0 && (
              <div className="space-y-1 border-t border-border/40 pt-1 text-[11px]">
                <div className="font-medium text-muted-foreground">
                  Linked Relations:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cq.linkedRelations.map((rel) => (
                    <div
                      key={rel.id}
                      className="rounded border border-border/50 bg-background/70 px-1.5 py-0.5 font-mono text-[10px]"
                      title={rel.description}
                    >
                      {rel.domainClassId} -[{rel.name}]-&gt; {rel.rangeClassId}
                      {rel.cardinality ? ` (${rel.cardinality})` : ""}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {cq.candidateStandardTerms &&
              cq.candidateStandardTerms.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 border-t border-border/40 pt-1 text-[10px]">
                  <span className="text-muted-foreground">Standards:</span>
                  {cq.candidateStandardTerms.slice(0, 4).map((std) => (
                    <Badge
                      key={std.curie}
                      variant="outline"
                      className="h-4 px-1.5 font-mono text-[10px]"
                      title={std.description}
                    >
                      {std.curie} (
                      {std.source === "user_standard" ? "User" : "OHI"})
                    </Badge>
                  ))}
                </div>
              )}
          </div>
        ))}
      </div>
    </div>
  )
}
