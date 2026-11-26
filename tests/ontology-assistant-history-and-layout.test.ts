import { execFileSync } from "node:child_process"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"

test("PaneResizeHandle, clampPaneWidth, ScrollArea, EntityTypeTabs, and OntologyAssistantPanel work cleanly", () => {
  const repoRoot = process.cwd()
  const handleUrl = pathToFileURL(
    path.join(repoRoot, "src/components/shared/pane-resize-handle.tsx")
  ).href
  const scrollAreaUrl = pathToFileURL(
    path.join(repoRoot, "src/components/ui/scroll-area.tsx")
  ).href
  const tabsUrl = pathToFileURL(
    path.join(repoRoot, "src/features/ontology/components/entity-type-tabs.tsx")
  ).href
  const assistantUrl = pathToFileURL(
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
    import { clampPaneWidth, PaneResizeHandle } from ${JSON.stringify(handleUrl)}
    import { ScrollArea } from ${JSON.stringify(scrollAreaUrl)}
    import { EntityTypeTabs } from ${JSON.stringify(tabsUrl)}
    import { OntologyAssistantPanel } from ${JSON.stringify(assistantUrl)}

    assert.equal(clampPaneWidth(120, 240, 580), 240)
    assert.equal(clampPaneWidth(900, 240, 580), 580)
    assert.equal(clampPaneWidth(412.6, 240, 580), 413)
    assert.equal(clampPaneWidth(Number.NaN, 240, 580), 240)

    const handleHtml = renderToStaticMarkup(
      React.createElement(PaneResizeHandle, {
        width: 340,
        minWidth: 240,
        maxWidth: 580,
        defaultWidth: 340,
        direction: "left-to-right",
        onWidthChange: () => {},
        ariaLabel: "Resize pane",
      })
    )
    assert.ok(handleHtml.includes('data-pane-resize-handle="true"'))
    assert.ok(handleHtml.includes("cursor-col-resize"))
    assert.ok(handleHtml.includes('aria-orientation="vertical"'))

    const scrollHtml = renderToStaticMarkup(
      React.createElement(ScrollArea, { className: "flex-1" }, "Child content")
    )
    assert.ok(scrollHtml.includes("overflow-hidden"))

    const tabsHtml = renderToStaticMarkup(
      React.createElement(EntityTypeTabs, {
        activeType: "classes",
        onTypeChange: () => {},
        classCount: 2,
        relationCount: 1,
        referenceCount: 3,
        datasetCount: 4,
        classBrowser: React.createElement("div", null, "Classes list"),
        relationBrowser: React.createElement("div", null, "Relations list"),
      })
    )
    assert.ok(tabsHtml.includes("overflow-x-auto"))
    assert.ok(tabsHtml.includes("Classes (2)"))
    assert.ok(tabsHtml.includes("Relations (1)"))
    assert.ok(tabsHtml.includes("Standards (3)"))
    assert.ok(tabsHtml.includes("Datasets (4)"))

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
    assert.ok(panelHtml.includes('data-assistant-history-bar="true"'))
    assert.ok(panelHtml.includes('aria-label="Conversation history"'))
    assert.ok(panelHtml.includes('data-assistant-scroll-region="true"'))
    assert.ok(panelHtml.includes("overflow-y-auto"))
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
