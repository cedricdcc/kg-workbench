"use client"

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react"

import { cn } from "@/lib/utils"

export function clampPaneWidth(
  width: number,
  minWidth: number,
  maxWidth: number
): number {
  if (!Number.isFinite(width)) return minWidth
  return Math.max(minWidth, Math.min(maxWidth, Math.round(width)))
}

export interface PaneResizeHandleProps {
  width: number
  minWidth: number
  maxWidth: number
  defaultWidth: number
  direction: "left-to-right" | "right-to-left"
  onWidthChange: (nextWidth: number) => void
  ariaLabel: string
  className?: string
}

/**
 * Draggable border handle that highlights on hover and lets users resize adjacent
 * panes smoothly across canvases via pointer capture (double-click resets).
 */
export function PaneResizeHandle({
  width,
  minWidth,
  maxWidth,
  defaultWidth,
  direction,
  onWidthChange,
  ariaLabel,
  className,
}: PaneResizeHandleProps) {
  const [isDragging, setIsDragging] = useState(false)
  const dragStateRef = useRef<{
    startX: number
    startWidth: number
  } | null>(null)

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStateRef.current = {
      startX: e.clientX,
      startWidth: width,
    }
    setIsDragging(true)
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current
    if (!drag) return
    const delta = e.clientX - drag.startX
    const signedDelta = direction === "left-to-right" ? delta : -delta
    onWidthChange(
      clampPaneWidth(drag.startWidth + signedDelta, minWidth, maxWidth)
    )
  }

  function finishDrag(e: PointerEvent<HTMLDivElement>) {
    if (!dragStateRef.current) return
    dragStateRef.current = null
    setIsDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 40 : 16
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      const delta = direction === "left-to-right" ? -step : step
      onWidthChange(clampPaneWidth(width + delta, minWidth, maxWidth))
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      const delta = direction === "left-to-right" ? step : -step
      onWidthChange(clampPaneWidth(width + delta, minWidth, maxWidth))
    } else if (e.key === "Home") {
      e.preventDefault()
      onWidthChange(clampPaneWidth(defaultWidth, minWidth, maxWidth))
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      data-pane-resize-handle="true"
      title="Drag edge to resize pane (double-click to reset)"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={() =>
        onWidthChange(clampPaneWidth(defaultWidth, minWidth, maxWidth))
      }
      onKeyDown={handleKeyDown}
      className={cn(
        "group relative z-20 -mx-[3px] flex w-1.5 shrink-0 cursor-col-resize touch-none items-center justify-center select-none focus-visible:outline-none",
        className
      )}
    >
      <div
        className={cn(
          "h-full w-px transition-all duration-150",
          isDragging
            ? "w-0.5 bg-primary shadow-[0_0_6px_hsl(var(--primary))]"
            : "bg-transparent group-hover:w-0.5 group-hover:bg-primary/60 group-focus-visible:w-0.5 group-focus-visible:bg-primary"
        )}
      />
    </div>
  )
}
