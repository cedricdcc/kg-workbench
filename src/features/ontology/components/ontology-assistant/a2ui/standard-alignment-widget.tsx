"use client"

import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { A2uiSurfacePayload } from "@/features/ontology/schemas/jev-decision"
import type { TriageResolutionSelection } from "./apply-triage-resolution"
import { UiSdkOptionPicker } from "./ui-sdk-option-picker"

export interface StandardAlignmentWidgetProps {
  surface: A2uiSurfacePayload
  onResolve: (selection: TriageResolutionSelection) => void
}

export function StandardAlignmentWidget({
  surface,
  onResolve,
}: StandardAlignmentWidgetProps) {
  const options = surface.options.length > 0 ? surface.options : ["NONE"]
  const initial =
    surface.recommendedChoice && options.includes(surface.recommendedChoice)
      ? surface.recommendedChoice
      : (options[0] ?? "NONE")
  const [selected, setSelected] = useState<string>(initial)
  const standardCandidates = surface.standardCandidates ?? []

  return (
    <div
      data-a2ui-component="StandardAlignmentWidget"
      className="space-y-2 pt-1"
    >
      {standardCandidates.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {standardCandidates.map((cand) => (
            <Badge
              key={cand.curie}
              variant="outline"
              className="h-4 px-1.5 font-mono text-[10px]"
              title={cand.description}
            >
              {cand.curie} ({cand.source === "user_standard" ? "User" : "OHI"})
            </Badge>
          ))}
        </div>
      )}

      <UiSdkOptionPicker
        ariaLabel={`Select standard alignment for ${surface.candidateName}`}
        options={options}
        value={selected}
        onValueChange={setSelected}
        recommendedChoice={surface.recommendedChoice}
        formatOptionLabel={(opt) => {
          if (opt === "NONE") return "NONE (keep domain-specific concept)"
          if (opt.startsWith("subClassOf:")) {
            return `Subclass of ${opt.slice("subClassOf:".length)}`
          }
          return `Reuse standard ${opt}`
        }}
      />

      <div className="flex justify-end">
        <Button
          type="button"
          size="xs"
          onClick={() =>
            onResolve({
              kind: "align_standard",
              alignment: selected,
            })
          }
        >
          Apply Standard Alignment
        </Button>
      </div>
    </div>
  )
}
