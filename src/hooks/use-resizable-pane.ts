"use client"

import { useCallback, useEffect, useState } from "react"
import { clampPaneWidth } from "@/components/shared/pane-resize-handle"

const STORAGE_KEY = "kg-workbench:pane-widths:v1"

function readStoredWidths(): Record<string, number> {
  if (typeof window === "undefined") return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {}
    }
    const result: Record<string, number> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        result[k] = v
      }
    }
    return result
  } catch {
    return {}
  }
}

function writeStoredWidth(key: string, width: number) {
  if (typeof window === "undefined") return
  try {
    const current = readStoredWidths()
    current[key] = width
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function useResizablePane(options: {
  storageKey: string
  defaultWidth: number
  minWidth: number
  maxWidth: number
}) {
  const { storageKey, defaultWidth, minWidth, maxWidth } = options
  const [width, setWidthState] = useState<number>(() =>
    clampPaneWidth(defaultWidth, minWidth, maxWidth)
  )

  useEffect(() => {
    const stored = readStoredWidths()[storageKey]
    if (typeof stored === "number") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWidthState(clampPaneWidth(stored, minWidth, maxWidth))
    }
  }, [storageKey, minWidth, maxWidth])

  const setWidth = useCallback(
    (nextWidth: number) => {
      const clamped = clampPaneWidth(nextWidth, minWidth, maxWidth)
      setWidthState(clamped)
      writeStoredWidth(storageKey, clamped)
    },
    [storageKey, minWidth, maxWidth]
  )

  const resetWidth = useCallback(() => {
    const clamped = clampPaneWidth(defaultWidth, minWidth, maxWidth)
    setWidthState(clamped)
    writeStoredWidth(storageKey, clamped)
  }, [storageKey, defaultWidth, minWidth, maxWidth])

  return { width, setWidth, resetWidth }
}
