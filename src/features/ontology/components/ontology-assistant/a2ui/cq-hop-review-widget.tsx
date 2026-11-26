"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { A2uiSurfacePayload } from "@/features/ontology/schemas/jev-decision"
import type { TriageResolutionSelection } from "./apply-triage-resolution"
import { UiSdkOptionPicker } from "./ui-sdk-option-picker"

export interface CqHopReviewWidgetProps {
  surface: A2uiSurfacePayload
  onResolve: (selection: TriageResolutionSelection) => void
}

const HOP_ACTIONS = [
  "Keep Proposed Hops",
  "Auto-Chain Disconnected Hops",
  "Drop Incomplete Hops",
] as const

type CqHopAction = (typeof HOP_ACTIONS)[number]

function isCqHopAction(val: string): val is CqHopAction {
  return (HOP_ACTIONS as readonly string[]).includes(val)
}

export function CqHopReviewWidget({
  surface,
  onResolve,
}: CqHopReviewWidgetProps) {
  const hops = surface.hops ?? []
  const options =
    surface.options.filter(isCqHopAction).length > 0
      ? surface.options.filter(isCqHopAction)
      : [...HOP_ACTIONS]

  const initial: CqHopAction =
    surface.recommendedChoice && isCqHopAction(surface.recommendedChoice)
      ? surface.recommendedChoice
      : "Keep Proposed Hops"
  const [selected, setSelected] = useState<CqHopAction>(initial)

  return (
    <div data-a2ui-component="CqHopReviewWidget" className="space-y-2 pt-1">
      {hops.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 rounded border border-border/60 bg-background/70 p-1.5 font-mono text-[11px]">
          {hops.map((hop, idx) => (
            <span key={idx} className="inline-flex items-center gap-1">
              {idx > 0 && <span className="text-amber-600">→</span>}
              <span>
                {hop.subject ?? "?"} -[{hop.predicate ?? "?"}]-&gt;{" "}
                {hop.object ?? "?"}
              </span>
            </span>
          ))}
        </div>
      )}

      <UiSdkOptionPicker
        ariaLabel={`Review multi-hop graph pattern for ${surface.candidateName}`}
        options={[...options]}
        value={selected}
        onValueChange={(val) => {
          if (isCqHopAction(val)) setSelected(val)
        }}
        recommendedChoice={surface.recommendedChoice}
      />

      <div className="flex justify-end">
        <Button
          type="button"
          size="xs"
          onClick={() =>
            onResolve({
              kind: "review_cq_hops",
              action: selected,
            })
          }
        >
          Confirm CQ Hops
        </Button>
      </div>
    </div>
  )
}
