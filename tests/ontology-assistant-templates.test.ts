import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"

import {
  ASSISTANT_PROMPT_TEMPLATES,
  compileAssistantTemplate,
} from "../src/features/ontology/components/ontology-assistant/prompt-templates"

test("compileAssistantTemplate validates required fields, builds structured prompts, and supports placeholder drafts", () => {
  const addClass = ASSISTANT_PROMPT_TEMPLATES.find((t) => t.id === "add-class")
  assert.ok(addClass)

  const missing = compileAssistantTemplate(addClass, { className: "   " })
  assert.deepEqual(missing.missingRequiredFields, ["Class name"])

  const draft = compileAssistantTemplate(
    addClass,
    { parentClass: "Sensor" },
    { usePlaceholders: true }
  )
  assert.deepEqual(draft.missingRequiredFields, ["Class name"])
  assert.ok(draft.prompt.includes('"[Class name]"'))
  assert.ok(draft.prompt.includes('Preferred parent class: "Sensor".'))

  const valid = compileAssistantTemplate(addClass, {
    className: "TemperatureSensor",
    parentClass: "Sensor",
    description: "",
  })
  assert.deepEqual(valid.missingRequiredFields, [])
  assert.ok(valid.prompt.includes('"TemperatureSensor"'))
  assert.ok(valid.prompt.includes('Preferred parent class: "Sensor"'))
  assert.ok(!valid.prompt.includes("Definition:"))

  const adjustConcept = ASSISTANT_PROMPT_TEMPLATES.find(
    (t) => t.id === "adjust-concept"
  )
  assert.ok(adjustConcept)
  const adjustCompiled = compileAssistantTemplate(adjustConcept, {
    target: "located_in",
    adjustment: "change range to Facility",
  })
  assert.deepEqual(adjustCompiled.missingRequiredFields, [])
  assert.ok(adjustCompiled.prompt.includes("preview_blast_radius"))
  assert.ok(adjustCompiled.prompt.includes('"located_in"'))
  assert.ok(adjustCompiled.prompt.includes("change range to Facility"))

  const alignStd = ASSISTANT_PROMPT_TEMPLATES.find(
    (t) => t.id === "align-standard"
  )
  assert.ok(alignStd)
  const alignCompiled = compileAssistantTemplate(alignStd, {
    concept: "Observation",
    standard: "sosa",
  })
  assert.deepEqual(alignCompiled.missingRequiredFields, [])
  assert.ok(alignCompiled.prompt.includes("search_standard_terms"))
  assert.ok(alignCompiled.prompt.includes('"Observation"'))
  assert.ok(alignCompiled.prompt.includes('"sosa"'))
})

test("AssistantInputBar and OntologyAssistantPanel always render visible Add/Adjust prompt template bar", () => {
  const repoRoot = process.cwd()
  const inputBarUrl = pathToFileURL(
    path.join(
      repoRoot,
      "src/features/ontology/components/ontology-assistant/assistant-input-bar.tsx"
    )
  ).href
  const panelUrl = pathToFileURL(
    path.join(
      repoRoot,
      "src/features/ontology/components/ontology-assistant/ontology-assistant-panel.tsx"
    )
  ).href

  const script = `
    import assert from "node:assert/strict"
    import React from "react"
    import { renderToStaticMarkup } from "react-dom/server"
    import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
    import { AssistantInputBar } from ${JSON.stringify(inputBarUrl)}
    import { OntologyAssistantPanel } from ${JSON.stringify(panelUrl)}

    const barHtml = renderToStaticMarkup(
      React.createElement(AssistantInputBar, {
        isSending: false,
        onSend: () => {},
      })
    )
    assert.ok(barHtml.includes('data-assistant-template-bar="true"'))
    assert.ok(barHtml.includes('data-assistant-template-chip="add-class"'))
    assert.ok(barHtml.includes('data-assistant-template-chip="add-relation"'))
    assert.ok(barHtml.includes('data-assistant-template-chip="add-attribute"'))
    assert.ok(barHtml.includes('data-assistant-template-chip="adjust-concept"'))
    assert.ok(barHtml.includes('data-assistant-template-chip="add-map-cq"'))
    assert.ok(barHtml.includes('data-assistant-template-chip="align-standard"'))
    assert.ok(barHtml.includes("Add class"))
    assert.ok(barHtml.includes("Adjust / rename"))

    const qc = new QueryClient()
    const panelHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(OntologyAssistantPanel, {
          ontologyId: "onto-1",
          ontologyName: "Test Ontology",
        })
      )
    )
    assert.ok(panelHtml.includes('data-assistant-template-bar="true"'))
    assert.ok(panelHtml.includes('data-assistant-template-chip="add-class"'))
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
