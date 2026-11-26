"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { A2uiSurfacePayload } from "@/features/ontology/schemas/jev-decision"
import type { TriageResolutionSelection } from "./apply-triage-resolution"
import { UiSdkOptionPicker } from "./ui-sdk-option-picker"

export interface ParentDisambiguatorWidgetProps {
  surface: A2uiSurfacePayload
  onResolve: (selection: TriageResolutionSelection) => void
}

export function ParentDisambiguatorWidget({
  surface,
  onResolve,
}: ParentDisambiguatorWidgetProps) {
  const options = surface.options.length > 0 ? surface.options : ["NONE"]
  const initial =
    surface.recommendedChoice && options.includes(surface.recommendedChoice)
      ? surface.recommendedChoice
      : (options[0] ?? "NONE")
  const [selected, setSelected] = useState<string>(initial)

  return (
    <div
      data-a2ui-component="ParentDisambiguatorWidget"
      className="space-y-2 pt-1"
    >
      <UiSdkOptionPicker
        ariaLabel={`Select parent class for ${surface.candidateName}`}
        options={options}
        value={selected}
        onValueChange={setSelected}
        recommendedChoice={surface.recommendedChoice}
        formatOptionLabel={(opt) =>
          opt === "NONE" ? "NONE (root class)" : opt
        }
      />
      <div className="flex justify-end">
        <Button
          type="button"
          size="xs"
          onClick={() =>
            onResolve({
              kind: "select_parent",
              parentClassId: selected === "NONE" ? null : selected,
            })
          }
        >
          Confirm Parent
        </Button>
      </div>
    </div>
  )
}
