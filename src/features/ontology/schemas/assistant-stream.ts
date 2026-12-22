export type AssistantStatusStage =
  | "loading_summary"
  | "previewing_changes"
  | "loading_standards"
  | "jev_triage"
  | "saving_history"

export type AssistantProgressEvent =
  | {
      type: "status"
      stage: AssistantStatusStage
      message: string
    }
  | {
      type: "thinking"
      iteration: number
      maxIterations: number
      message: string
      provider?: string
      model?: string
    }
  | {
      type: "tool_start"
      step: number
      tool: string
      args: Record<string, unknown>
      label: string
    }
  | {
      type: "tool_done"
      step: number
      tool: string
      summary: string
      durationMs: number
      error?: string
    }

export type AssistantStreamEvent<TPayload = unknown> =
  | AssistantProgressEvent
  | {
      type: "reply_delta"
      delta: string
    }
  | {
      type: "final"
      payload: TPayload
    }
  | {
      type: "error"
      error: string
    }

function formatArgValue(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim()
    return JSON.stringify(
      trimmed.length > 32 ? `${trimmed.slice(0, 29)}...` : trimmed
    )
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return String(value)
  }
  if (Array.isArray(value)) {
    return `[${value.length} item${value.length === 1 ? "" : "s"}]`
  }
  return "{...}"
}

export function formatAssistantToolArgsPreview(
  args: Record<string, unknown>
): string {
  const entries = Object.entries(args).filter(
    ([key, value]) => key !== "ontologyId" && value !== undefined
  )
  if (entries.length === 0) return ""
  const joined = entries
    .slice(0, 3)
    .map(([key, value]) => `${key}=${formatArgValue(value)}`)
    .join(", ")
  const suffix = entries.length > 3 ? ", ..." : ""
  const full = `${joined}${suffix}`
  return full.length > 80 ? `${full.slice(0, 77)}...` : full
}

function pickStringArg(
  args: Record<string, unknown>,
  keys: string[]
): string | null {
  for (const key of keys) {
    const val = args[key]
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim()
    }
  }
  return null
}

export function formatAssistantToolLabel(
  tool: string,
  args: Record<string, unknown>
): string {
  switch (tool) {
    case "get_ontology_summary":
      return "Loading ontology summary"
    case "list_cqs": {
      const status = pickStringArg(args, ["coverageStatus", "status"])
      return status
        ? `Inspecting ${status} competency questions`
        : "Inspecting competency questions"
    }
    case "get_cq_details": {
      const cqId = pickStringArg(args, ["cqId", "id"])
      return cqId ? `Inspecting CQ details (${cqId})` : "Inspecting CQ details"
    }
    case "list_classes": {
      const q = pickStringArg(args, ["query", "search"])
      return q ? `Listing classes matching "${q}"` : "Listing ontology classes"
    }
    case "get_class_details": {
      const classId = pickStringArg(args, ["classId", "name", "id"])
      return classId
        ? `Inspecting class ${classId}`
        : "Inspecting class details"
    }
    case "list_relations":
      return "Listing ontology relations"
    case "get_linkml_yaml":
      return "Reading generated LinkML YAML"
    case "lint_ontology":
      return "Running ontology linter"
    case "run_reasoner":
      return "Running ontology reasoner"
    case "preview_blast_radius":
      return "Previewing change blast radius"
    case "list_reference_standards":
      return "Listing reference standards (ohi.dev & custom)"
    case "search_standard_terms": {
      const query = pickStringArg(args, ["query", "search", "term"])
      return query
        ? `Searching reference standards for "${query}"`
        : "Searching reference standard terms"
    }
    default: {
      const preview = formatAssistantToolArgsPreview(args)
      return preview ? `Running ${tool} (${preview})` : `Running ${tool}`
    }
  }
}

export function parseNdjsonChunk<TPayload = unknown>(
  buffer: string,
  chunk: string
): {
  events: AssistantStreamEvent<TPayload>[]
  remainder: string
} {
  const combined = buffer + chunk
  const lines = combined.split("\n")
  const remainder = lines.pop() ?? ""
  const events: AssistantStreamEvent<TPayload>[] = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    try {
      const parsed = JSON.parse(line) as AssistantStreamEvent<TPayload>
      if (parsed && typeof parsed === "object" && "type" in parsed) {
        events.push(parsed)
      }
    } catch {
      // Ignore partial or malformed lines
    }
  }

  return { events, remainder }
}
