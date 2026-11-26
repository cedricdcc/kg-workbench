"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { A2uiSurfacePayload } from "@/features/ontology/schemas/jev-decision"
import type { TriageResolutionSelection } from "./apply-triage-resolution"
import { UiSdkOptionPicker } from "./ui-sdk-option-picker"

export interface DomainRangeEditorWidgetProps {
  surface: A2uiSurfacePayload
  onResolve: (selection: TriageResolutionSelection) => void
}

export function DomainRangeEditorWidget({
  surface,
  onResolve,
}: DomainRangeEditorWidgetProps) {
  const classOptions = Array.from(
    new Set(
      [
        surface.proposedDomain,
        surface.proposedRange,
        ...surface.options,
      ].filter((v): v is string => Boolean(v && v.trim().length > 0))
    )
  )

  const [domainClassId, setDomainClassId] = useState<string>(
    surface.proposedDomain || classOptions[0] || "Entity"
  )
  const [rangeClassId, setRangeClassId] = useState<string>(
    surface.proposedRange || classOptions[1] || classOptions[0] || "Entity"
  )

  return (
    <div
      data-a2ui-component="DomainRangeEditorWidget"
      className="space-y-2 pt-1"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-muted-foreground">
            Domain Class
          </div>
          {classOptions.length > 0 ? (
            <UiSdkOptionPicker
              ariaLabel={`Select domain class for ${surface.candidateName}`}
              options={classOptions}
              value={domainClassId}
              onValueChange={setDomainClassId}
              recommendedChoice={surface.proposedDomain}
            />
          ) : (
            <div className="border px-2 py-1 font-mono text-xs">
              {domainClassId}
            </div>
          )}
        </div>
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-muted-foreground">
            Range Class
          </div>
          {classOptions.length > 0 ? (
            <UiSdkOptionPicker
              ariaLabel={`Select range class for ${surface.candidateName}`}
              options={classOptions}
              value={rangeClassId}
              onValueChange={setRangeClassId}
              recommendedChoice={surface.proposedRange}
            />
          ) : (
            <div className="border px-2 py-1 font-mono text-xs">
              {rangeClassId}
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            setDomainClassId(rangeClassId)
            setRangeClassId(domainClassId)
          }}
        >
          Swap Domain / Range
        </Button>
        <Button
          type="button"
          size="xs"
          onClick={() =>
            onResolve({
              kind: "edit_domain_range",
              domainClassId,
              rangeClassId,
            })
          }
        >
          Confirm Relation Endpoints
        </Button>
      </div>
    </div>
  )
}
