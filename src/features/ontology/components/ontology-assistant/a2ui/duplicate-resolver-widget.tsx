"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { A2uiSurfacePayload } from "@/features/ontology/schemas/jev-decision"
import type { TriageResolutionSelection } from "./apply-triage-resolution"
import { UiSdkOptionPicker } from "./ui-sdk-option-picker"

export interface DuplicateResolverWidgetProps {
  surface: A2uiSurfacePayload
  onResolve: (selection: TriageResolutionSelection) => void
}

const STRATEGIES = [
  "Reuse Existing Class",
  "Keep as Subclass (is_a)",
  "Keep Both Distinct",
] as const

type DuplicateStrategy = (typeof STRATEGIES)[number]

function isDuplicateStrategy(value: string): value is DuplicateStrategy {
  return (STRATEGIES as readonly string[]).includes(value)
}

export function DuplicateResolverWidget({
  surface,
  onResolve,
}: DuplicateResolverWidgetProps) {
  const strategyOptions =
    surface.options.filter(isDuplicateStrategy).length > 0
      ? surface.options.filter(isDuplicateStrategy)
      : [...STRATEGIES]
  const existingConcepts = surface.existingConcepts ?? []

  const initialStrategy =
    surface.recommendedChoice && isDuplicateStrategy(surface.recommendedChoice)
      ? surface.recommendedChoice
      : (strategyOptions[0] ?? "Keep Both Distinct")

  const [strategy, setStrategy] = useState<DuplicateStrategy>(initialStrategy)
  const [targetClassId, setTargetClassId] = useState<string>(
    existingConcepts[0] ?? ""
  )

  const needsTargetConcept =
    existingConcepts.length > 0 && strategy !== "Keep Both Distinct"

  return (
    <div
      data-a2ui-component="DuplicateResolverWidget"
      className="space-y-2 pt-1"
    >
      <UiSdkOptionPicker
        ariaLabel={`Resolve duplicate concept for ${surface.candidateName}`}
        options={[...strategyOptions]}
        value={strategy}
        onValueChange={(val) => {
          if (isDuplicateStrategy(val)) {
            setStrategy(val)
          }
        }}
        recommendedChoice={surface.recommendedChoice}
      />

      {needsTargetConcept && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-muted-foreground">
            Existing Target Class
          </div>
          <UiSdkOptionPicker
            ariaLabel={`Select existing class matching ${surface.candidateName}`}
            options={existingConcepts}
            value={targetClassId}
            onValueChange={setTargetClassId}
          />
        </div>
      )}

      <div className="flex justify-end">
        <Button
          type="button"
          size="xs"
          onClick={() =>
            onResolve({
              kind: "resolve_duplicate",
              strategy,
              targetClassId: needsTargetConcept ? targetClassId : undefined,
            })
          }
        >
          Apply Resolution
        </Button>
      </div>
    </div>
  )
}
