"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { A2uiSurfacePayload } from "@/features/ontology/schemas/jev-decision"
import type { TriageResolutionSelection } from "./apply-triage-resolution"
import { UiSdkOptionPicker } from "./ui-sdk-option-picker"

export interface EntityKindClarifierWidgetProps {
  surface: A2uiSurfacePayload
  onResolve: (selection: TriageResolutionSelection) => void
}

const ENTITY_KINDS = ["class", "attribute", "relation"] as const
type EntityKindOption = (typeof ENTITY_KINDS)[number]

function isEntityKindOption(value: string): value is EntityKindOption {
  return (ENTITY_KINDS as readonly string[]).includes(value)
}

export function EntityKindClarifierWidget({
  surface,
  onResolve,
}: EntityKindClarifierWidgetProps) {
  const initial: EntityKindOption =
    surface.recommendedChoice && isEntityKindOption(surface.recommendedChoice)
      ? surface.recommendedChoice
      : "attribute"
  const [entityKind, setEntityKind] = useState<EntityKindOption>(initial)

  return (
    <div
      data-a2ui-component="EntityKindClarifierWidget"
      className="space-y-2 pt-1"
    >
      <UiSdkOptionPicker
        ariaLabel={`Clarify LinkML kind for ${surface.candidateName}`}
        options={[...ENTITY_KINDS]}
        value={entityKind}
        onValueChange={(val) => {
          if (isEntityKindOption(val)) {
            setEntityKind(val)
          }
        }}
        recommendedChoice={surface.recommendedChoice}
        formatOptionLabel={(kind) => {
          if (kind === "class") return "class (LinkML ClassDefinition)"
          if (kind === "relation")
            return "relation (Object Slot between classes)"
          return "attribute (Scalar Slot / Property)"
        }}
      />
      <div className="flex justify-end">
        <Button
          type="button"
          size="xs"
          onClick={() =>
            onResolve({
              kind: "clarify_entity_kind",
              entityKind,
            })
          }
        >
          Confirm LinkML Kind
        </Button>
      </div>
    </div>
  )
}
