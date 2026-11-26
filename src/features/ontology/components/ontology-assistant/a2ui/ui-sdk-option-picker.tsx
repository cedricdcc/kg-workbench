"use client"

import {
  Listbox,
  ListboxItem,
  ListboxItemIndicator,
} from "@ui-sdk/react/listbox"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

export interface UiSdkOptionPickerProps {
  ariaLabel: string
  options: string[]
  value: string
  onValueChange: (value: string) => void
  recommendedChoice?: string | null
  formatOptionLabel?: (option: string) => string
  className?: string
}

/**
 * Accessible keyboard-navigable single-select picker powered by @ui-sdk/react/listbox.
 */
export function UiSdkOptionPicker({
  ariaLabel,
  options,
  value,
  onValueChange,
  recommendedChoice,
  formatOptionLabel,
  className,
}: UiSdkOptionPickerProps) {
  return (
    <Listbox
      aria-label={ariaLabel}
      data-ui-sdk-listbox="true"
      orientation="vertical"
      value={value}
      onValueChange={(nextValue) => {
        if (typeof nextValue === "string" && nextValue.length > 0) {
          onValueChange(nextValue)
        }
      }}
      className={cn(
        "flex flex-col gap-1 border border-border/70 bg-background/80 p-1",
        className
      )}
    >
      {options.map((option) => {
        const isSelected = value === option
        const isRecommended = recommendedChoice === option
        const label = formatOptionLabel ? formatOptionLabel(option) : option

        return (
          <ListboxItem
            key={option}
            value={option}
            className={cn(
              "flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-left text-xs transition-colors outline-none",
              "hover:bg-muted/70 focus-visible:ring-1 focus-visible:ring-ring",
              isSelected
                ? "bg-primary/10 font-medium text-foreground"
                : "text-muted-foreground"
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <span className="truncate font-mono">{label}</span>
              {isRecommended && (
                <span className="shrink-0 border border-amber-500/30 bg-amber-500/10 px-1 py-0.5 text-[10px] font-normal text-amber-700 dark:text-amber-300">
                  suggested
                </span>
              )}
            </span>
            <ListboxItemIndicator className="shrink-0 text-primary">
              <Check className="size-3.5" />
            </ListboxItemIndicator>
          </ListboxItem>
        )
      })}
    </Listbox>
  )
}
