import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"

import { JEV_DECISION_JSON_SCHEMA } from "@/features/ontology/schemas/jev-decision"
import { createReadTools } from "@/features/ontology/server/assistant-tools/read-tools"
import {
  evaluateJevDecision,
  extractLogprobConfidence,
} from "@/features/ontology/server/decision-model/jev-client"
import {
  buildOntologyContextSnapshot,
  serializeOperationForJev,
} from "@/features/ontology/server/decision-model/subgraph-serializer"
import { triageProposal } from "@/features/ontology/server/decision-model/triage-proposal"
import {
  getBuiltinOhiStandardTerms,
  searchAllStandardTerms,
} from "@/features/ontology/server/ohi/standard-terms"
import { applyTriageResolutionToOperation } from "@/features/ontology/components/ontology-assistant/a2ui/apply-triage-resolution"
import { callOpenAiCompatibleApi } from "@/server/llm/providers/openai-compatible"
import type { ProposedChangePlan } from "@/features/ontology/server/assistant-tools/types"

const SAMPLE_CONTEXT = buildOntologyContextSnapshot({
  ontology: { id: "onto-1", name: "Procurement Ontology" },
  classes: [
    { id: "Document", name: "Document", moduleId: "core", parentClassId: null },
    { id: "Agent", name: "Agent", moduleId: "core", parentClassId: null },
    { id: "Person", name: "Person", moduleId: "core", parentClassId: "Agent" },
    {
      id: "Organization",
      name: "Organization",
      moduleId: "core",
      parentClassId: "Agent",
    },
  ],
  relations: [
    {
      id: "hasAuthor",
      name: "hasAuthor",
      domainClassId: "Document",
      rangeClassId: "Person",
    },
  ],
})

test("serializeOperationForJev maps ontology write ops into compact LinkML tasks", () => {
  const duplicateQuery = serializeOperationForJev(
    {
      index: 0,
      tool: "create_class",
      kind: "create",
      summary: "Create Document",
      isDestructive: false,
      args: { ontologyId: "onto-1", name: "Document" },
    },
    SAMPLE_CONTEXT
  )
  assert.equal(duplicateQuery?.task, "detect_duplicate_concept")

  const parentQuery = serializeOperationForJev(
    {
      index: 1,
      tool: "create_class",
      kind: "create",
      summary: "Create Invoice",
      isDestructive: false,
      args: {
        ontologyId: "onto-1",
        name: "Invoice",
        description: "Commercial billing record",
        parentClassId: "Document",
      },
    },
    SAMPLE_CONTEXT
  )
  assert.equal(parentQuery?.task, "select_parent_class")
  assert.ok(
    Array.isArray(parentQuery?.state.candidate_parents) &&
      parentQuery.state.candidate_parents.includes("Document")
  )

  const domainRangeQuery = serializeOperationForJev(
    {
      index: 2,
      tool: "create_relation",
      kind: "create",
      summary: "Create issuedBy",
      isDestructive: false,
      args: {
        ontologyId: "onto-1",
        name: "issuedBy",
        domainClassId: "Invoice",
        rangeClassId: "Organization",
      },
    },
    SAMPLE_CONTEXT
  )
  assert.equal(domainRangeQuery?.task, "validate_domain_range")

  const kindQuery = serializeOperationForJev(
    {
      index: 3,
      tool: "upsert_attribute",
      kind: "create",
      summary: "Add totalAmount",
      isDestructive: false,
      args: {
        ontologyId: "onto-1",
        classId: "Invoice",
        name: "totalAmount",
        dataType: "xsd:decimal",
      },
    },
    SAMPLE_CONTEXT
  )
  assert.equal(kindQuery?.task, "classify_entity_kind")
})

test("extractLogprobConfidence computes token probability over target field", () => {
  const conf = extractLogprobConfidence(
    [
      { token: '{"rationale":"ok",', logprob: -0.05 },
      { token: '"decision_type":"noul",', logprob: -0.01 },
      { token: '"choice":null,', logprob: -0.01 },
      { token: '"noul_valid":', logprob: -0.01 },
      { token: "true", logprob: -0.10536 },
      {
        token: ',"score":0.95,"confidence":0.92,"ui_action":"auto_stage"}',
        logprob: -0.01,
      },
    ],
    {
      rationale: "ok",
      decision_type: "noul",
      choice: null,
      noul_valid: true,
      score: 0.95,
      confidence: 0.92,
      ui_action: "auto_stage",
    }
  )
  assert.ok(conf !== null)
  assert.ok(Math.abs(conf - 0.9) < 0.01, `expected ~0.90, got ${conf}`)
})

test("evaluateJevDecision gates confidence, catches contradictions, and fails open offline", async () => {
  const state = {
    ontology: "Procurement Ontology",
    candidate_class: "Invoice",
    candidate_parents: ["Document", "Agent"],
  }

  const confidentRes = await evaluateJevDecision("select_parent_class", state, {
    threshold: 0.85,
    callApi: async () => ({
      text: JSON.stringify({
        rationale: "Invoice specializes Document.",
        decision_type: "choice",
        choice: "Document",
        noul_valid: true,
        score: null,
        confidence: 0.94,
        ui_action: "auto_stage",
      }),
      logprobs: [{ token: "Document", logprob: -0.05 }],
      finishReason: "stop",
      usage: {},
      durationMs: 12,
    }),
  })
  assert.equal(confidentRes.ok, true)
  if (confidentRes.ok) {
    assert.equal(confidentRes.effectiveUiAction, "auto_stage")
    assert.ok(confidentRes.effectiveConfidence > 0.9)
  }

  const contradictionRes = await evaluateJevDecision(
    "validate_domain_range",
    {
      slot: "issuedBy",
      proposed_domain: "Organization",
      proposed_range: "Invoice",
      existing_classes: ["Invoice", "Organization"],
    },
    {
      threshold: 0.85,
      callApi: async () => ({
        text: JSON.stringify({
          rationale: "Domain and range appear reversed.",
          decision_type: "noul",
          choice: null,
          noul_valid: false,
          score: 0.2,
          confidence: 0.95,
          ui_action: "auto_stage",
        }),
        finishReason: "stop",
        usage: {},
        durationMs: 15,
      }),
    }
  )
  assert.equal(contradictionRes.ok, true)
  if (contradictionRes.ok) {
    assert.equal(contradictionRes.effectiveUiAction, "edit_domain_range")
  }

  const offlineRes = await evaluateJevDecision("select_parent_class", state, {
    callApi: async () => {
      throw new Error("ECONNREFUSED")
    },
  })
  assert.equal(offlineRes.ok, false)
  if (!offlineRes.ok) {
    assert.equal(offlineRes.offline, true)
  }
})

test("triageProposal attaches A2UI surfaces for uncertain ops and degrades offline", async () => {
  const plan: ProposedChangePlan = {
    id: "plan-1",
    ontologyId: "onto-1",
    hasDestructiveChanges: false,
    validationErrors: [],
    operations: [
      {
        index: 0,
        tool: "create_class",
        kind: "create",
        summary: "Create Invoice",
        isDestructive: false,
        args: {
          ontologyId: "onto-1",
          name: "Invoice",
          parentClassId: "Document",
        },
      },
      {
        index: 1,
        tool: "create_relation",
        kind: "create",
        summary: "Create issuedBy",
        isDestructive: false,
        args: {
          ontologyId: "onto-1",
          name: "issuedBy",
          domainClassId: "Organization",
          rangeClassId: "Invoice",
        },
      },
    ],
  }

  const summary = await triageProposal(plan, SAMPLE_CONTEXT, {
    threshold: 0.85,
    evaluateDecision: async (task) => {
      if (task === "select_parent_class") {
        return {
          ok: true,
          modelId: "jev-test",
          output: {
            rationale: "Invoice is a Document.",
            decision_type: "choice",
            choice: "Document",
            noul_valid: true,
            score: null,
            confidence: 0.96,
            ui_action: "auto_stage",
          },
          verbalizedConfidence: 0.96,
          logprobConfidence: 0.95,
          effectiveConfidence: 0.95,
          effectiveUiAction: "auto_stage",
          latencyMs: 12,
        }
      }
      return {
        ok: true,
        modelId: "jev-test",
        output: {
          rationale: "issuedBy expects Document -> Organization.",
          decision_type: "noul",
          choice: null,
          noul_valid: false,
          score: 0.35,
          confidence: 0.62,
          ui_action: "edit_domain_range",
        },
        verbalizedConfidence: 0.62,
        logprobConfidence: 0.61,
        effectiveConfidence: 0.61,
        effectiveUiAction: "edit_domain_range",
        latencyMs: 18,
      }
    },
  })

  assert.equal(summary.status, "ready")
  assert.equal(summary.results.length, 2)
  assert.equal(summary.results[0]?.surface.surfaceId, "jev_auto_stage")
  assert.equal(summary.results[1]?.surface.surfaceId, "a2ui_edit_domain_range")

  const offlineSummary = await triageProposal(plan, SAMPLE_CONTEXT, {
    evaluateDecision: async () => ({
      ok: false,
      offline: true,
      reason: "Offline",
    }),
  })
  assert.equal(offlineSummary.status, "offline")
  assert.equal(offlineSummary.results.length, 0)
})

test("callOpenAiCompatibleApi sends json_schema and logprobs and parses token logprobs", async () => {
  let capturedBody: Record<string, unknown> | null = null
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
      string,
      unknown
    >
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: { content: '{"ok":true}' },
            finish_reason: "stop",
            logprobs: {
              content: [{ token: "true", logprob: -0.02 }],
            },
          },
        ],
        usage: { total_tokens: 10 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  }) as typeof fetch

  try {
    const res = await callOpenAiCompatibleApi({
      model: "jev-test",
      baseUrl: "http://127.0.0.1:8089/v1",
      prompt: { systemPrompt: "sys", userPrompt: "usr" },
      temperature: 0,
      maxTokens: 64,
      timeoutMs: 2000,
      responseFormat: "json",
      jsonSchema: JEV_DECISION_JSON_SCHEMA,
      logprobs: true,
      topLogprobs: 3,
    })

    const responseFormat = capturedBody?.["response_format"] as
      Record<string, unknown> | undefined
    assert.equal(responseFormat?.type, "json_schema")
    assert.equal(capturedBody?.["logprobs"], true)
    assert.equal(capturedBody?.["top_logprobs"], 3)
    assert.deepEqual(res.logprobs, [{ token: "true", logprob: -0.02 }])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("applyTriageResolutionToOperation mutates staged args and emits human feedback", () => {
  const op = {
    index: 0,
    tool: "create_class",
    kind: "create" as const,
    summary: "Create Invoice",
    isDestructive: false,
    args: { ontologyId: "onto-1", name: "Invoice", parentClassId: "Agent" },
  }
  const triageItem = {
    operationIndex: 0,
    tool: "create_class",
    task: "select_parent_class" as const,
    state: {
      candidate_class: "Invoice",
      candidate_parents: ["Document", "Agent"],
    },
    output: {
      rationale: "Uncertain between Document and Agent.",
      decision_type: "choice" as const,
      choice: "Document",
      noul_valid: true,
      score: null,
      confidence: 0.68,
      ui_action: "disambiguate_parent" as const,
    },
    verbalizedConfidence: 0.68,
    logprobConfidence: 0.65,
    effectiveConfidence: 0.65,
    effectiveUiAction: "disambiguate_parent" as const,
    latencyMs: 14,
    surface: {
      surfaceId: "a2ui_disambiguate_parent" as const,
      version: "v0.9" as const,
      title: "Disambiguate Parent Class (is_a)",
      badge: "65% conf",
      summary: "Uncertain between Document and Agent.",
      candidateName: "Invoice",
      options: ["Document", "Agent", "NONE"],
      recommendedChoice: "Document",
      components: [],
    },
  }

  const resolved = applyTriageResolutionToOperation(op, triageItem, {
    kind: "select_parent",
    parentClassId: "Document",
  })
  assert.equal(resolved.operation.args.parentClassId, "Document")
  assert.equal(resolved.humanOutput.choice, "Document")
  assert.equal(resolved.humanOutput.confidence, 1)
})

test("A2UI and UI SDK triage widgets render cleanly in SSR DOM", () => {
  const repoRoot = process.cwd()
  const cardUrl = pathToFileURL(
    path.join(
      repoRoot,
      "src/features/ontology/components/ontology-assistant/proposed-changes-card.tsx"
    )
  ).href

  const script = `
    import assert from "node:assert/strict"
    import React from "react"
    import { renderToStaticMarkup } from "react-dom/server"
    import { ProposedChangesCard } from ${JSON.stringify(cardUrl)}

    const html = renderToStaticMarkup(
      React.createElement(ProposedChangesCard, {
        status: "pending",
        isApplying: false,
        onApply: () => {},
        onDiscard: () => {},
        onResolveTriageOperation: () => {},
        proposal: {
          id: "p1",
          ontologyId: "onto-1",
          hasDestructiveChanges: false,
          validationErrors: [],
          operations: [
            {
              index: 0,
              tool: "create_class",
              kind: "create",
              summary: "Create Invoice",
              isDestructive: false,
              args: { ontologyId: "onto-1", name: "Invoice" },
            },
          ],
        },
        triage: {
          status: "ready",
          threshold: 0.85,
          modelId: "jev-ontology-q4_k_m.gguf",
          results: [
            {
              operationIndex: 0,
              tool: "create_class",
              task: "select_parent_class",
              state: { candidate_class: "Invoice", candidate_parents: ["Document", "Agent"] },
              output: {
                rationale: "Pick parent class for Invoice.",
                decision_type: "choice",
                choice: "Document",
                noul_valid: true,
                score: null,
                confidence: 0.64,
                ui_action: "disambiguate_parent",
              },
              verbalizedConfidence: 0.64,
              logprobConfidence: 0.64,
              effectiveConfidence: 0.64,
              effectiveUiAction: "disambiguate_parent",
              latencyMs: 20,
              surface: {
                surfaceId: "a2ui_disambiguate_parent",
                version: "v0.9",
                title: "Disambiguate Parent Class (is_a)",
                badge: "64% conf",
                summary: "Pick parent class for Invoice.",
                candidateName: "Invoice",
                options: ["Document", "Agent", "NONE"],
                recommendedChoice: "Document",
                components: [],
              },
            },
          ],
        },
      })
    )

    assert.ok(html.includes('data-a2ui-surface="a2ui_disambiguate_parent"'))
    assert.ok(html.includes('data-a2ui-version="v0.9"'))
    assert.ok(html.includes('data-ui-sdk-listbox="true"'))
    assert.ok(html.includes("Confirm Parent"))
  `

  const tsxBin = path.join(repoRoot, "node_modules/.bin/tsx.cmd")
  if (process.platform === "win32") {
    execFileSync(
      "cmd.exe",
      ["/c", tsxBin, "--input-type=module", "-e", script],
      {
        cwd: repoRoot,
        stdio: "pipe",
      }
    )
  } else {
    execFileSync(
      path.join(repoRoot, "node_modules/.bin/tsx"),
      ["--input-type=module", "-e", script],
      { cwd: repoRoot, stdio: "pipe" }
    )
  }
})

test("searchAllStandardTerms searches built-in ohi.dev packages and user-added standards", async () => {
  const builtin = getBuiltinOhiStandardTerms()
  assert.ok(builtin.some((t) => t.curie === "sosa:Observation"))
  assert.ok(builtin.some((t) => t.curie === "prov:Activity"))

  const mergedMatches = await searchAllStandardTerms("PurchaseOrder", {
    preloadedTerms: [
      {
        curie: "erp:PurchaseOrder",
        iri: "https://example.org/erp/PurchaseOrder",
        label: "PurchaseOrder",
        type: "class",
        description: "User-added ERP buyer purchase order",
        synonyms: ["PO"],
        standardPrefix: "erp",
        standardName: "Enterprise ERP Standard",
        source: "user_standard",
      },
      ...builtin,
    ],
  })

  assert.equal(mergedMatches[0]?.curie, "erp:PurchaseOrder")
  assert.equal(mergedMatches[0]?.source, "user_standard")
})

test("list_cqs and get_cq_details match View-Questions partial/full coverage and multi-hop details", async () => {
  const mockClasses = [
    {
      id: "Station",
      ontology_id: "onto-1",
      module_id: "iot",
      name: "Station",
      description: "Monitoring station",
      parent_class_id: null,
      attributes: [
        {
          id: "Station.code",
          class_id: "Station",
          name: "code",
          data_type: "xsd:string",
          required: true,
          description: "Station code",
        },
      ],
    },
    {
      id: "Sensor",
      ontology_id: "onto-1",
      module_id: "iot",
      name: "Sensor",
      description: "Physical sensor",
      parent_class_id: null,
      attributes: [],
    },
  ]
  const mockRelations = [
    {
      id: "hostsSensor",
      ontology_id: "onto-1",
      name: "hostsSensor",
      domain_class_id: "Station",
      range_class_id: "Sensor",
      description: "Station hosts sensor",
      inverse_name: null,
      cardinality: null,
      instance_policy: "open",
    },
  ]
  const mockCqs = [
    {
      id: "cq-1",
      ontology_id: "onto-1",
      question: "Which stations host sensors measuring temperature?",
      subject_class_id: "Station",
      predicate_relation_id: "hostsSensor",
      object_class_id: "Sensor",
      subject_example_id: null,
      predicate_example_id: null,
      object_example_id: null,
      sort_order: 0,
      modules: [{ id: "iot", name: "IoT Monitoring" }],
      triples: [
        {
          id: "t1",
          cq_id: "cq-1",
          sort_order: 0,
          subject_class_id: "Station",
          predicate_relation_id: "hostsSensor",
          object_class_id: "Sensor",
          subject_example_id: null,
          predicate_example_id: null,
          object_example_id: null,
        },
        {
          id: "t2",
          cq_id: "cq-1",
          sort_order: 1,
          subject_class_id: "Sensor",
          predicate_relation_id: "measures",
          object_class_id: "Temperature",
          subject_example_id: null,
          predicate_example_id: null,
          object_example_id: null,
        },
      ],
    },
  ]

  const tools = createReadTools({
    getOntologyCQs: async () => mockCqs as never,
    getOntologyClasses: async () => mockClasses as never,
    getOntologyRelations: async () => mockRelations as never,
    loadCanonicalOntology: async () => ({ notes: [], examples: [] }) as never,
    searchAllStandardTerms: async () => [
      {
        curie: "sosa:Sensor",
        iri: "http://www.w3.org/ns/sosa/Sensor",
        label: "Sensor",
        type: "class",
        description: "Device producing observations",
        synonyms: [],
        standardPrefix: "sosa",
        standardName: "W3C SOSA",
        source: "builtin_ohi",
      },
    ],
  })

  const listResult = (await tools.list_cqs.execute(
    { groupKey: "shared" },
    { ontologyId: "onto-1" }
  )) as {
    partialCount: number
    fullCount: number
    competencyQuestions: Array<{
      coverageStatus: string
      status: string
      mappedTriples: number
      totalTriples: number
    }>
  }

  assert.equal(listResult.partialCount, 1)
  assert.equal(listResult.fullCount, 0)
  assert.equal(listResult.competencyQuestions[0]?.coverageStatus, "partial")
  assert.equal(listResult.competencyQuestions[0]?.status, "uncovered")
  assert.equal(listResult.competencyQuestions[0]?.mappedTriples, 1)
  assert.equal(listResult.competencyQuestions[0]?.totalTriples, 2)

  const detailResult = (await tools.get_cq_details.execute(
    { groupKey: "shared" },
    { ontologyId: "onto-1", cqId: "cq-1" }
  )) as {
    cqDetails: Array<{
      linkedClasses?: Array<{ id: string }>
      linkedRelations?: Array<{ id: string }>
      candidateStandardTerms?: Array<{ curie: string }>
    }>
  }

  assert.equal(detailResult.cqDetails[0]?.linkedClasses?.length, 2)
  assert.equal(
    detailResult.cqDetails[0]?.linkedRelations?.[0]?.id,
    "hostsSensor"
  )
  assert.equal(
    detailResult.cqDetails[0]?.candidateStandardTerms?.[0]?.curie,
    "sosa:Sensor"
  )
})

test("validate_cq_hop_pattern and align_standard_term serialize and resolve cleanly", () => {
  const ctxWithStd = buildOntologyContextSnapshot({
    ontology: { id: "onto-1", name: "Sensor Net" },
    classes: [
      { id: "Station", name: "Station", moduleId: "iot", parentClassId: null },
    ],
    relations: [],
    cqs: [
      {
        id: "cq-1",
        question: "Which stations host temperature sensors?",
        hops: [],
      },
    ],
    standardTerms: [
      {
        curie: "sosa:Sensor",
        label: "Sensor",
        type: "class",
        description: "Physical device sensing an observable property.",
        standardPrefix: "sosa",
        source: "builtin_ohi",
      },
    ],
  })

  const cqQuery = serializeOperationForJev(
    {
      index: 0,
      tool: "link_cq_triple",
      kind: "cq",
      summary: "Link hops",
      isDestructive: false,
      args: {
        ontologyId: "onto-1",
        cqId: "cq-1",
        triples: [
          {
            subjectClassId: "Station",
            predicateRelationId: "hostsSensor",
            objectClassId: "Sensor",
          },
          {
            subjectClassId: "BrokenNode",
            predicateRelationId: "measures",
            objectClassId: "Temperature",
          },
        ],
      },
    },
    ctxWithStd
  )
  assert.equal(cqQuery?.task, "validate_cq_hop_pattern")

  const stdQuery = serializeOperationForJev(
    {
      index: 1,
      tool: "create_class",
      kind: "create",
      summary: "Create Sensor",
      isDestructive: false,
      args: {
        ontologyId: "onto-1",
        name: "Sensor",
        description: "Physical sensing device",
      },
    },
    ctxWithStd
  )
  assert.equal(stdQuery?.task, "align_standard_term")

  const fixedHops = applyTriageResolutionToOperation(
    {
      index: 0,
      tool: "link_cq_triple",
      kind: "cq",
      summary: "Link hops",
      isDestructive: false,
      args: {
        ontologyId: "onto-1",
        cqId: "cq-1",
        triples: [
          {
            subjectClassId: "Station",
            predicateRelationId: "hostsSensor",
            objectClassId: "Sensor",
          },
          {
            subjectClassId: "BrokenNode",
            predicateRelationId: "measures",
            objectClassId: "Temperature",
          },
        ],
      },
    },
    {
      operationIndex: 0,
      tool: "link_cq_triple",
      task: "validate_cq_hop_pattern",
      state: {},
      output: {
        rationale: "Chain disconnected",
        decision_type: "noul",
        choice: null,
        noul_valid: false,
        score: 0.2,
        confidence: 0.9,
        ui_action: "review_cq_hops",
      },
      verbalizedConfidence: 0.9,
      logprobConfidence: 0.9,
      effectiveConfidence: 0.9,
      effectiveUiAction: "review_cq_hops",
      latencyMs: 10,
      surface: {
        surfaceId: "a2ui_review_cq_hops",
        version: "v0.9",
        title: "Review",
        badge: "Incomplete",
        summary: "Chain broken",
        candidateName: "CQ",
        options: [],
        recommendedChoice: null,
        components: [],
      },
    },
    { kind: "review_cq_hops", action: "Auto-Chain Disconnected Hops" }
  )

  const resolvedTriples = fixedHops.operation.args.triples as Array<
    Record<string, unknown>
  >
  assert.equal(resolvedTriples[1]?.subjectClassId, "Sensor")
})

test("CqInspectorCard and new A2UI CQ/Standard widgets render cleanly in SSR DOM", () => {
  const repoRoot = process.cwd()
  const cqCardUrl = pathToFileURL(
    path.join(
      repoRoot,
      "src/features/ontology/components/ontology-assistant/cq-inspector-card.tsx"
    )
  ).href
  const triageSurfaceUrl = pathToFileURL(
    path.join(
      repoRoot,
      "src/features/ontology/components/ontology-assistant/a2ui/jev-triage-surface.tsx"
    )
  ).href

  const script = `
    import assert from "node:assert/strict"
    import React from "react"
    import { renderToStaticMarkup } from "react-dom/server"
    import { CqInspectorCard } from ${JSON.stringify(cqCardUrl)}
    import { JevTriageSurface } from ${JSON.stringify(triageSurfaceUrl)}

    const cqHtml = renderToStaticMarkup(
      React.createElement(CqInspectorCard, {
        cqDetails: [
          {
            id: "cq-1",
            question: "Which sensors observe ambient temperature?",
            coverageStatus: "partial",
            mappedTriples: 1,
            totalTriples: 2,
            modules: [{ id: "iot", name: "IoT" }],
            hops: [
              {
                sortOrder: 0,
                subjectClassId: "Station",
                subjectClassName: "Station",
                predicateRelationId: "hostsSensor",
                predicateRelationName: "hostsSensor",
                objectClassId: "Sensor",
                objectClassName: "Sensor",
                isComplete: true,
                isConnectedToPrev: true,
              },
              {
                sortOrder: 1,
                subjectClassId: "Sensor",
                subjectClassName: "Sensor",
                predicateRelationId: null,
                predicateRelationName: null,
                objectClassId: null,
                objectClassName: null,
                isComplete: false,
                isConnectedToPrev: true,
              },
            ],
            linkedClasses: [
              {
                id: "Sensor",
                name: "Sensor",
                description: "Device",
                parentClassId: "Device",
                attributeNames: ["serial (xsd:string)"],
                notes: [],
                examples: [],
              },
            ],
            candidateStandardTerms: [
              {
                curie: "sosa:Sensor",
                label: "Sensor",
                type: "class",
                source: "builtin_ohi",
                standardPrefix: "sosa",
                description: "SOSA Sensor",
              },
            ],
          },
        ],
      })
    )

    assert.ok(cqHtml.includes('data-cq-inspector="true"'))
    assert.ok(cqHtml.includes("Partial Coverage (1/2 hops)"))
    assert.ok(cqHtml.includes("sosa:Sensor"))

    const stdHtml = renderToStaticMarkup(
      React.createElement(JevTriageSurface, {
        onResolve: () => {},
        result: {
          operationIndex: 0,
          tool: "create_class",
          task: "align_standard_term",
          state: {},
          output: {
            rationale: "Matches sosa:Sensor",
            decision_type: "choice",
            choice: "subClassOf:sosa:Sensor",
            noul_valid: null,
            score: null,
            confidence: 0.68,
            ui_action: "align_standard",
          },
          verbalizedConfidence: 0.68,
          logprobConfidence: 0.68,
          effectiveConfidence: 0.68,
          effectiveUiAction: "align_standard",
          latencyMs: 12,
          surface: {
            surfaceId: "a2ui_align_standard",
            version: "v0.9",
            title: "Align Concept to OHI / User Standard",
            badge: "68% conf",
            summary: "Matches sosa:Sensor",
            candidateName: "ThermalSensor",
            standardCandidates: [
              {
                curie: "sosa:Sensor",
                label: "Sensor",
                source: "builtin_ohi",
                description: "SOSA Sensor",
              },
            ],
            options: ["subClassOf:sosa:Sensor", "sosa:Sensor", "NONE"],
            recommendedChoice: "subClassOf:sosa:Sensor",
            components: [],
          },
        },
      })
    )
    assert.ok(stdHtml.includes('data-a2ui-surface="a2ui_align_standard"'))
    assert.ok(stdHtml.includes('data-ui-sdk-listbox="true"'))
    assert.ok(stdHtml.includes("Apply Standard Alignment"))
  `

  const tsxBin = path.join(repoRoot, "node_modules/.bin/tsx.cmd")
  if (process.platform === "win32") {
    execFileSync(
      "cmd.exe",
      ["/c", tsxBin, "--input-type=module", "-e", script],
      {
        cwd: repoRoot,
        stdio: "pipe",
      }
    )
  } else {
    execFileSync(
      path.join(repoRoot, "node_modules/.bin/tsx"),
      ["--input-type=module", "-e", script],
      { cwd: repoRoot, stdio: "pipe" }
    )
  }
})
