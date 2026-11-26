import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"
import { z } from "zod"

import {
  formatAssistantToolArgsPreview,
  formatAssistantToolLabel,
  parseNdjsonChunk,
  type AssistantProgressEvent,
} from "../src/features/ontology/schemas/assistant-stream"
import { runOntologyAssistantTurn } from "../src/features/ontology/server/assistant/agent"
import type { LlmClient } from "../src/server/llm/client"

test("formatAssistantToolArgsPreview, formatAssistantToolLabel, and parseNdjsonChunk handle streaming frames", () => {
  assert.equal(
    formatAssistantToolArgsPreview({
      ontologyId: "onto-1",
      query: "sensor",
      limit: 10,
    }),
    'query="sensor", limit=10'
  )
  assert.equal(formatAssistantToolArgsPreview({ ontologyId: "onto-1" }), "")

  assert.equal(
    formatAssistantToolLabel("search_standard_terms", {
      ontologyId: "onto-1",
      query: "sensor",
    }),
    'Searching reference standards for "sensor"'
  )
  assert.equal(
    formatAssistantToolLabel("list_cqs", { coverageStatus: "unmapped" }),
    "Inspecting unmapped competency questions"
  )

  const chunk1 = parseNdjsonChunk(
    "",
    '{"type":"status","stage":"loading_summary","message":"Loading..."}\n{"type":"reply_'
  )
  assert.equal(chunk1.events.length, 1)
  assert.equal(chunk1.events[0].type, "status")
  assert.equal(chunk1.remainder, '{"type":"reply_')

  const chunk2 = parseNdjsonChunk(
    chunk1.remainder,
    'delta","delta":"Hello world"}\n'
  )
  assert.equal(chunk2.events.length, 1)
  assert.deepEqual(chunk2.events[0], {
    type: "reply_delta",
    delta: "Hello world",
  })
  assert.equal(chunk2.remainder, "")
})

test("runOntologyAssistantTurn emits live progress events across summary, read tools, preview, and triage", async () => {
  const events: AssistantProgressEvent[] = []
  let callCount = 0

  const fakeLlmClient = {
    async generateStructured() {
      callCount += 1
      if (callCount === 1) {
        return {
          data: {
            action: "call_read_tool",
            tool: "list_cqs",
            args: { coverageStatus: "unmapped" },
          },
          trace: { provider: "vllm", model: "test-model", latencyMs: 5 },
        }
      }
      return {
        data: {
          action: "final",
          reply: "Found 1 unmapped CQ and staged Sensor.",
          proposedOperations: [
            {
              tool: "create_class",
              args: { name: "Sensor" },
            },
          ],
        },
        trace: { provider: "vllm", model: "test-model", latencyMs: 7 },
      }
    },
  } as unknown as LlmClient

  const result = await runOntologyAssistantTurn(
    {
      ontologyId: "onto-1",
      groupKey: "group-1",
      messages: [{ role: "user", content: "Audit unmapped CQs" }],
      llmClient: fakeLlmClient,
      onProgress: (ev) => events.push(ev),
    },
    {
      assertOntologyDocumentAccess: async () => "onto-1",
      readTools: {
        get_ontology_summary: {
          name: "get_ontology_summary",
          mode: "read",
          description: "summary",
          inputSchema: z.object({ ontologyId: z.string() }),
          execute: async () => ({ classes: [{ id: "c1", name: "Device" }] }),
        },
        list_cqs: {
          name: "list_cqs",
          mode: "read",
          description: "list cqs",
          inputSchema: z.object({
            ontologyId: z.string(),
            coverageStatus: z.string().optional(),
          }),
          execute: async () => ({
            total: 1,
            competencyQuestions: [
              {
                id: "cq-1",
                question: "Which sensor measures temp?",
                coverageStatus: "unmapped",
                mappedTriples: 0,
                totalTriples: 1,
                modules: [],
                hops: [],
              },
            ],
          }),
        },
      },
      writeTools: {},
      previewProposedOperations: async () => ({
        id: "plan-1",
        ontologyId: "onto-1",
        hasDestructiveChanges: false,
        validationErrors: [],
        operations: [
          {
            index: 0,
            tool: "create_class",
            kind: "create",
            isDestructive: false,
            summary: "Create class Sensor",
            args: { name: "Sensor" },
          },
        ],
      }),
      triageProposal: async () => ({
        status: "ready",
        threshold: 0.7,
        modelId: "jev-ontology-q4_k_m",
        results: [],
      }),
    }
  )

  assert.equal(result.reply, "Found 1 unmapped CQ and staged Sensor.")
  assert.deepEqual(
    events.map((e) => e.type),
    [
      "status",
      "thinking",
      "tool_start",
      "tool_done",
      "thinking",
      "status",
      "status",
      "status",
    ]
  )
  const toolStart = events.find((e) => e.type === "tool_start")
  assert.ok(toolStart && toolStart.type === "tool_start")
  assert.equal(toolStart.label, "Inspecting unmapped competency questions")

  const toolDone = events.find((e) => e.type === "tool_done")
  assert.ok(toolDone && toolDone.type === "tool_done")
  assert.equal(toolDone.summary, "list_cqs returned 1 item(s)")
  assert.ok(typeof toolDone.durationMs === "number")

  const stages = events
    .filter((e) => e.type === "status")
    .map((e) => (e.type === "status" ? e.stage : ""))
  assert.deepEqual(stages, [
    "loading_summary",
    "previewing_changes",
    "loading_standards",
    "jev_triage",
  ])
})

test("AssistantThinkingCard renders live activity steps, Skeleton placeholders, and streaming reply cleanly", () => {
  const repoRoot = process.cwd()
  const cardUrl = pathToFileURL(
    path.join(
      repoRoot,
      "src/features/ontology/components/ontology-assistant/assistant-thinking-card.tsx"
    )
  ).href

  const script = `
    import assert from "node:assert/strict"
    import React from "react"
    import { renderToStaticMarkup } from "react-dom/server"
    import { AssistantThinkingCard } from ${JSON.stringify(cardUrl)}

    const loadingHtml = renderToStaticMarkup(
      React.createElement(AssistantThinkingCard, {
        currentStatus: "Inspecting competency questions",
        steps: [
          {
            id: "status-loading_summary",
            kind: "status",
            label: "Loading ontology summary...",
            status: "done",
          },
          {
            id: "tool-1",
            kind: "tool",
            label: "Inspecting competency questions",
            tool: "list_cqs",
            argsPreview: 'coverageStatus="unmapped"',
            status: "done",
            summary: "list_cqs returned 2 item(s)",
            durationMs: 42,
          },
          {
            id: "thinking-2",
            kind: "thinking",
            label: "Reasoning over 1 inspection result... (2/5)",
            status: "running",
          },
        ],
        streamingReply: "",
        providerModel: "gemini / gemini-2.5-flash",
      })
    )
    assert.ok(loadingHtml.includes('data-assistant-thinking-card="true"'))
    assert.ok(loadingHtml.includes('data-assistant-activity-feed="true"'))
    assert.ok(loadingHtml.includes('data-assistant-response-skeleton="true"'))
    assert.ok(loadingHtml.includes("animate-pulse"))
    assert.ok(loadingHtml.includes("list_cqs"))
    assert.ok(loadingHtml.includes("42ms"))
    assert.ok(loadingHtml.includes("Preparing response..."))

    const streamingHtml = renderToStaticMarkup(
      React.createElement(AssistantThinkingCard, {
        currentStatus: "Writing response...",
        steps: [
          {
            id: "tool-1",
            kind: "tool",
            label: "Running ontology linter",
            tool: "lint_ontology",
            status: "done",
            durationMs: 18,
          },
        ],
        streamingReply: "Found two unmapped concepts.",
      })
    )
    assert.ok(streamingHtml.includes('data-assistant-streaming-reply="true"'))
    assert.ok(streamingHtml.includes("Found two unmapped concepts."))
    assert.ok(!streamingHtml.includes('data-assistant-response-skeleton="true"'))
  `

  const tsxBin = path.join(repoRoot, "node_modules/.bin/tsx.cmd")
  if (process.platform === "win32") {
    execFileSync(
      "cmd.exe",
      ["/c", tsxBin, "--input-type=module", "-e", script],
      { cwd: repoRoot, stdio: "pipe" }
    )
  } else {
    execFileSync(
      path.join(repoRoot, "node_modules/.bin/tsx"),
      ["--input-type=module", "-e", script],
      { cwd: repoRoot, stdio: "pipe" }
    )
  }
})
