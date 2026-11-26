import { z } from "zod"
import { runWithGroupKey } from "@/server/group-access"
import { runOntologyLinter } from "@/features/ontology/utils/linter"
import { getLatestReasonerRunQuery } from "@/features/tabular/server/queries/get-latest-reasoner-run"
import {
  exportOntologyArtifactsAction,
  type OntologyArtifactFormat,
} from "../actions/export-ontology-artifacts"
import { searchOhiRegistryAction } from "../actions/reference-vocabularies"
import { requestOntologyReasoningAction } from "../actions/run-ontology-reasoning"
import {
  getClassBlastRadius,
  getRelationBlastRadius,
} from "../blast-radius/queries"
import { loadCanonicalOntology } from "../linkml/document-store"
import {
  loadAllAvailableStandardsAndTerms,
  searchAllStandardTerms,
} from "../ohi/standard-terms"
import { getOntologyClasses } from "../queries/classes"
import { getOntologyCQs } from "../queries/competency-questions"
import { getOntologyDocument, getOntologyDocuments } from "../queries/documents"
import { getOntologyModules } from "../queries/modules"
import { getOntologyRelations } from "../queries/relations"
import type {
  AssistantCqDetail,
  AssistantCqHopDetail,
} from "@/features/ontology/schemas/cq-assistant"
import {
  calculateCqCoverageSummary,
  evaluateCqCoverage,
} from "@/features/ontology/utils/cq-coverage"
import type { OntologyToolContext, OntologyToolDefinition } from "./types"

const EXPORT_FORMAT_MAP = {
  "linkml-yaml": "linkml-yaml",
  shacl: "shacl-ttl",
  owl: "owl-ttl",
  rdfs: "rdfs-ttl",
  "json-schema": "json-schema",
  pydantic: "pydantic-py",
} as const satisfies Record<string, OntologyArtifactFormat>

export type ExportOntologyFormat = keyof typeof EXPORT_FORMAT_MAP

export interface ReadToolsDeps {
  getOntologyDocuments: typeof getOntologyDocuments
  getOntologyDocument: typeof getOntologyDocument
  getOntologyClasses: typeof getOntologyClasses
  getOntologyRelations: typeof getOntologyRelations
  getOntologyModules: typeof getOntologyModules
  getOntologyCQs: typeof getOntologyCQs
  loadCanonicalOntology: typeof loadCanonicalOntology
  getClassBlastRadius: typeof getClassBlastRadius
  getRelationBlastRadius: typeof getRelationBlastRadius
  runOntologyLinter: typeof runOntologyLinter
  requestOntologyReasoningAction: typeof requestOntologyReasoningAction
  getLatestReasonerRunQuery: typeof getLatestReasonerRunQuery
  searchOhiRegistryAction: typeof searchOhiRegistryAction
  exportOntologyArtifactsAction: typeof exportOntologyArtifactsAction
  loadAllAvailableStandardsAndTerms: typeof loadAllAvailableStandardsAndTerms
  searchAllStandardTerms: typeof searchAllStandardTerms
}

const DEFAULT_READ_TOOLS_DEPS: ReadToolsDeps = {
  getOntologyDocuments,
  getOntologyDocument,
  getOntologyClasses,
  getOntologyRelations,
  getOntologyModules,
  getOntologyCQs,
  loadCanonicalOntology,
  getClassBlastRadius,
  getRelationBlastRadius,
  runOntologyLinter,
  requestOntologyReasoningAction,
  getLatestReasonerRunQuery,
  searchOhiRegistryAction,
  exportOntologyArtifactsAction,
  loadAllAvailableStandardsAndTerms,
  searchAllStandardTerms,
}

function getDbFromContext(ctx: OntologyToolContext) {
  return ctx.tx ?? ctx.db
}

function defineReadTool<TInput extends z.ZodTypeAny, TOutput>(
  definition: Omit<OntologyToolDefinition<TInput, TOutput>, "mode">
): OntologyToolDefinition<TInput, TOutput> {
  return {
    ...definition,
    mode: "read",
    execute: (ctx, rawInput) => {
      const parsed = definition.inputSchema.parse(rawInput)
      return runWithGroupKey(ctx.groupKey, () =>
        definition.execute(ctx, parsed)
      )
    },
  }
}

/**
 * Builds the 12 read and validation tools for the shared Ontology Tool Engine.
 * Accepts optional dependency overrides for isolated unit testing.
 */
export function createReadTools(overrides?: Partial<ReadToolsDeps>) {
  const deps: ReadToolsDeps = {
    ...DEFAULT_READ_TOOLS_DEPS,
    ...overrides,
  }

  const resolveCqHops = (
    cq: Awaited<ReturnType<typeof deps.getOntologyCQs>>[number],
    classes: Awaited<ReturnType<typeof deps.getOntologyClasses>>,
    relations: Awaited<ReturnType<typeof deps.getOntologyRelations>>
  ): AssistantCqHopDetail[] => {
    const classById = new Map(classes.map((c) => [c.id, c]))
    const relById = new Map(relations.map((r) => [r.id, r]))

    const rawHops =
      cq.triples && cq.triples.length > 0
        ? cq.triples.map((t, idx) => ({
            sortOrder: t.sort_order ?? idx,
            subjectClassId: t.subject_class_id ?? null,
            predicateRelationId: t.predicate_relation_id ?? null,
            objectClassId: t.object_class_id ?? null,
          }))
        : cq.subject_class_id || cq.predicate_relation_id || cq.object_class_id
          ? [
              {
                sortOrder: 0,
                subjectClassId: cq.subject_class_id ?? null,
                predicateRelationId: cq.predicate_relation_id ?? null,
                objectClassId: cq.object_class_id ?? null,
              },
            ]
          : []

    return rawHops.map((h, idx) => {
      const sub = h.subjectClassId ? classById.get(h.subjectClassId) : undefined
      const pred = h.predicateRelationId
        ? relById.get(h.predicateRelationId)
        : undefined
      const obj = h.objectClassId ? classById.get(h.objectClassId) : undefined
      const prevHop = idx > 0 ? rawHops[idx - 1] : undefined
      const isConnectedToPrev =
        idx === 0
          ? true
          : Boolean(
              prevHop?.objectClassId &&
              h.subjectClassId &&
              prevHop.objectClassId === h.subjectClassId
            )

      return {
        sortOrder: h.sortOrder,
        subjectClassId: h.subjectClassId,
        subjectClassName: sub?.name ?? null,
        predicateRelationId: h.predicateRelationId,
        predicateRelationName: pred?.name ?? null,
        objectClassId: h.objectClassId,
        objectClassName: obj?.name ?? null,
        isComplete: Boolean(sub && pred && obj),
        isConnectedToPrev,
      }
    })
  }

  const list_ontologies = defineReadTool({
    name: "list_ontologies",
    description:
      "List all ontology documents accessible to the current access group.",
    inputSchema: z.object({}),
    execute: async () => {
      const docs = await deps.getOntologyDocuments()
      return {
        ontologies: docs.map((doc) => ({
          id: doc.id,
          name: doc.name,
          version: doc.version,
          defaultLanguage: doc.default_language,
          usecase: doc.usecase,
          createdAt: doc.created_at,
        })),
      }
    },
  })

  const get_ontology_summary = defineReadTool({
    name: "get_ontology_summary",
    description:
      "Return modules, classes, relations, competency question count, and linter defect counts for an ontology.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
    }),
    execute: async (ctx, input) => {
      const db = getDbFromContext(ctx)
      const [doc, classes, relations, cqs] = await Promise.all([
        deps.getOntologyDocument(input.ontologyId),
        deps.getOntologyClasses(input.ontologyId, db),
        deps.getOntologyRelations(input.ontologyId, db),
        deps.getOntologyCQs(input.ontologyId),
      ])
      const lintReport = deps.runOntologyLinter({ classes, relations })
      const cqCoverage = calculateCqCoverageSummary(cqs, classes, relations)
      let referenceStandards:
        | {
            installedCount: number
            builtinOhiCount: number
            installedPrefixes: string[]
          }
        | undefined
      try {
        const stdCatalog = await deps.loadAllAvailableStandardsAndTerms()
        referenceStandards = {
          installedCount: stdCatalog.installedStandards.length,
          builtinOhiCount: stdCatalog.builtinOhiPackages.length,
          installedPrefixes: stdCatalog.installedStandards.map((s) => s.prefix),
        }
      } catch {
        referenceStandards = undefined
      }

      return {
        ontology: {
          id: doc.id,
          name: doc.name,
          version: doc.version,
          defaultLanguage: doc.default_language,
          usecase: doc.usecase,
        },
        modules: doc.modules.map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
        })),
        classes: classes.map((c) => ({
          id: c.id,
          name: c.name,
          description: c.description,
          moduleId: c.module_id,
          parentClassId: c.parent_class_id,
          attributeCount: c.attributes.length,
        })),
        relations: relations.map((r) => ({
          id: r.id,
          name: r.name,
          domainClassId: r.domain_class_id,
          rangeClassId: r.range_class_id,
        })),
        cqCount: cqs.length,
        cqCoverage,
        ...(referenceStandards ? { referenceStandards } : {}),
        linterDefectCount: lintReport.total,
        linterCounts: lintReport.counts,
      }
    },
  })

  const get_class_details = defineReadTool({
    name: "get_class_details",
    description:
      "Return full class metadata, attributes, incoming/outgoing relations, notes, examples, and linked competency questions.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
      classId: z.string().min(1),
    }),
    execute: async (ctx, input) => {
      const db = getDbFromContext(ctx)
      const [snapshot, classes, relations, cqs] = await Promise.all([
        deps.loadCanonicalOntology(input.ontologyId, db),
        deps.getOntologyClasses(input.ontologyId, db),
        deps.getOntologyRelations(input.ontologyId, db),
        deps.getOntologyCQs(input.ontologyId),
      ])

      const targetClass =
        classes.find((c) => c.id === input.classId) ??
        classes.find(
          (c) => c.name.toLowerCase() === input.classId.toLowerCase()
        )

      if (!targetClass) {
        throw new Error(`Class ${input.classId} not found.`)
      }

      const outgoingRelations = relations.filter(
        (r) => r.domain_class_id === targetClass.id
      )
      const incomingRelations = relations.filter(
        (r) => r.range_class_id === targetClass.id
      )
      const notes = (snapshot.notes ?? []).filter(
        (n) => n.target_type === "class" && n.target_id === targetClass.id
      )
      const examples = (snapshot.examples ?? []).filter(
        (e) => e.target_type === "class" && e.target_id === targetClass.id
      )
      const linkedCqs = cqs.filter((cq) =>
        cq.triples.some(
          (t) =>
            t.subject_class_id === targetClass.id ||
            t.object_class_id === targetClass.id
        )
      )

      return {
        class: targetClass,
        outgoingRelations,
        incomingRelations,
        notes,
        examples,
        linkedCqs,
      }
    },
  })

  const search_symbols = defineReadTool({
    name: "search_symbols",
    description:
      "Search across ontology classes, attributes, relations, and modules by substring.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
      query: z.string().min(1),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    execute: async (ctx, input) => {
      const db = getDbFromContext(ctx)
      const [classes, relations, modules] = await Promise.all([
        deps.getOntologyClasses(input.ontologyId, db),
        deps.getOntologyRelations(input.ontologyId, db),
        deps.getOntologyModules(input.ontologyId, db),
      ])

      const needle = input.query.trim().toLowerCase()
      const matches: Array<{
        kind: "module" | "class" | "attribute" | "relation"
        id: string
        name: string
        description: string
        parentId?: string
        parentName?: string
      }> = []

      const includesNeedle = (...values: Array<string | null | undefined>) =>
        values.some((v) => v?.toLowerCase().includes(needle))

      for (const mod of modules) {
        if (includesNeedle(mod.id, mod.name, mod.description)) {
          matches.push({
            kind: "module",
            id: mod.id,
            name: mod.name,
            description: mod.description ?? "",
          })
        }
      }

      for (const cls of classes) {
        if (includesNeedle(cls.id, cls.name, cls.description)) {
          matches.push({
            kind: "class",
            id: cls.id,
            name: cls.name,
            description: cls.description ?? "",
          })
        }
        for (const attr of cls.attributes) {
          if (includesNeedle(attr.id, attr.name, attr.description)) {
            matches.push({
              kind: "attribute",
              id: attr.id,
              name: attr.name,
              description: attr.description ?? "",
              parentId: cls.id,
              parentName: cls.name,
            })
          }
        }
      }

      for (const rel of relations) {
        if (includesNeedle(rel.id, rel.name, rel.description)) {
          matches.push({
            kind: "relation",
            id: rel.id,
            name: rel.name,
            description: rel.description ?? "",
          })
        }
      }

      const limit = input.limit ?? 25
      return {
        query: input.query,
        totalMatches: matches.length,
        matches: matches.slice(0, limit),
      }
    },
  })

  const get_linkml_yaml = defineReadTool({
    name: "get_linkml_yaml",
    description:
      "Return the canonical LinkML YAML document (and optionally ohi.yaml) for an ontology.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
      includeOhiYaml: z.boolean().optional(),
    }),
    execute: async (_ctx, input) => {
      const doc = await deps.getOntologyDocument(input.ontologyId)
      return {
        ontologyId: doc.id,
        name: doc.name,
        linkmlYaml: doc.linkml_yaml ?? "",
        ...(input.includeOhiYaml ? { ohiYaml: doc.ohi_yaml ?? null } : {}),
      }
    },
  })

  const list_cqs = defineReadTool({
    name: "list_cqs",
    description:
      "List competency questions with View-Questions coverage status (full/partial/unmapped), modules, and ordered multi-hop SPO graph patterns.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
      moduleId: z.string().min(1).optional(),
      status: z
        .enum(["covered", "uncovered", "full", "partial", "unmapped"])
        .optional(),
    }),
    execute: async (ctx, input) => {
      const db = getDbFromContext(ctx)
      const [cqs, classes, relations] = await Promise.all([
        deps.getOntologyCQs(input.ontologyId),
        deps.getOntologyClasses(input.ontologyId, db).catch(() => []),
        deps.getOntologyRelations(input.ontologyId, db).catch(() => []),
      ])

      const enriched = cqs.map((cq) => {
        const evalRes = evaluateCqCoverage(cq, classes, relations)
        const hops = resolveCqHops(cq, classes, relations)
        const hasChainDiscontinuity = hops.some((h) => !h.isConnectedToPrev)
        const compatStatus: "covered" | "uncovered" =
          evalRes.status === "full" ? "covered" : "uncovered"

        return {
          ...cq,
          status: compatStatus,
          coverageStatus: evalRes.status,
          mappedTriples: evalRes.mappedTriples,
          totalTriples: evalRes.totalTriples,
          hasChainDiscontinuity,
          hops,
        }
      })

      const filtered = enriched.filter((cq) => {
        if (
          input.moduleId &&
          !cq.modules.some((m) => m.id === input.moduleId)
        ) {
          return false
        }
        if (input.status === "covered" && cq.status !== "covered") {
          return false
        }
        if (input.status === "uncovered" && cq.status !== "uncovered") {
          return false
        }
        if (
          (input.status === "full" ||
            input.status === "partial" ||
            input.status === "unmapped") &&
          cq.coverageStatus !== input.status
        ) {
          return false
        }
        return true
      })

      const fullCount = filtered.filter(
        (c) => c.coverageStatus === "full"
      ).length
      const partialCount = filtered.filter(
        (c) => c.coverageStatus === "partial"
      ).length
      const unmappedCount = filtered.filter(
        (c) => c.coverageStatus === "unmapped"
      ).length
      const coveredCount = fullCount
      const uncoveredCount = filtered.length - fullCount

      return {
        ontologyId: input.ontologyId,
        total: filtered.length,
        coveredCount,
        uncoveredCount,
        fullCount,
        partialCount,
        unmappedCount,
        coveragePercentage:
          filtered.length > 0
            ? Math.round((fullCount / filtered.length) * 100)
            : 0,
        competencyQuestions: filtered,
      }
    },
  })

  const get_cq_details = defineReadTool({
    name: "get_cq_details",
    description:
      "Inspect full View-Questions details for one or more competency questions: coverage status, modules, multi-hop graph patterns, linked classes/attributes/relations/notes/examples, and candidate OHI/user standard alignments.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
      cqId: z.string().min(1).optional(),
      query: z.string().min(1).optional(),
    }),
    execute: async (ctx, input) => {
      const db = getDbFromContext(ctx)
      const [snapshot, classes, relations, cqs] = await Promise.all([
        deps.loadCanonicalOntology(input.ontologyId, db).catch(() => null),
        deps.getOntologyClasses(input.ontologyId, db).catch(() => []),
        deps.getOntologyRelations(input.ontologyId, db).catch(() => []),
        deps.getOntologyCQs(input.ontologyId),
      ])

      const needle = input.query?.trim().toLowerCase()
      const matched = input.cqId
        ? cqs.filter((c) => c.id === input.cqId)
        : needle
          ? cqs.filter(
              (c) =>
                c.question.toLowerCase().includes(needle) ||
                c.id.toLowerCase().includes(needle)
            )
          : cqs.slice(0, 6)

      const classById = new Map(classes.map((c) => [c.id, c]))
      const relById = new Map(relations.map((r) => [r.id, r]))

      const details: AssistantCqDetail[] = await Promise.all(
        matched.map(async (cq) => {
          const evalRes = evaluateCqCoverage(cq, classes, relations)
          const hops = resolveCqHops(cq, classes, relations)

          const linkedClassIds = Array.from(
            new Set(
              hops
                .flatMap((h) => [h.subjectClassId, h.objectClassId])
                .filter((id): id is string => Boolean(id && classById.has(id)))
            )
          )
          const linkedRelIds = Array.from(
            new Set(
              hops
                .map((h) => h.predicateRelationId)
                .filter((id): id is string => Boolean(id && relById.has(id)))
            )
          )

          const linkedClasses = linkedClassIds.map((id) => {
            const cls = classById.get(id)!
            const notes = (snapshot?.notes ?? [])
              .filter((n) => n.target_type === "class" && n.target_id === id)
              .map((n) => n.body)
            const examples = (snapshot?.examples ?? [])
              .filter((e) => e.target_type === "class" && e.target_id === id)
              .map((e) => e.value)
            return {
              id: cls.id,
              name: cls.name,
              description: cls.description ?? "",
              parentClassId: cls.parent_class_id ?? null,
              attributeNames: cls.attributes.map(
                (a) => `${a.name} (${a.data_type})`
              ),
              notes,
              examples,
            }
          })

          const linkedRelations = linkedRelIds.map((id) => {
            const rel = relById.get(id)!
            return {
              id: rel.id,
              name: rel.name,
              domainClassId: rel.domain_class_id,
              rangeClassId: rel.range_class_id,
              description: rel.description ?? "",
              cardinality: rel.cardinality ?? null,
              inverseName: rel.inverse_name ?? null,
            }
          })

          const candidateStandardTerms = await deps
            .searchAllStandardTerms(cq.question, { limit: 6 })
            .then((terms) =>
              terms.map((t) => ({
                curie: t.curie,
                label: t.label,
                type: t.type,
                source: t.source,
                standardPrefix: t.standardPrefix,
                description: t.description,
              }))
            )
            .catch(() => [])

          return {
            id: cq.id,
            question: cq.question,
            coverageStatus: evalRes.status,
            mappedTriples: evalRes.mappedTriples,
            totalTriples: evalRes.totalTriples,
            modules: cq.modules.map((m) => ({ id: m.id, name: m.name })),
            hops,
            linkedClasses,
            linkedRelations,
            candidateStandardTerms,
          }
        })
      )

      return {
        ontologyId: input.ontologyId,
        totalMatched: details.length,
        cqDetails: details,
      }
    },
  })

  const get_reasoner_report = defineReadTool({
    name: "get_reasoner_report",
    description:
      "Fetch the latest SHACL/OWL reasoner run status, violations, and entailments for an ontology.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
    }),
    execute: async (ctx, input) => {
      await deps.getOntologyModules(input.ontologyId, getDbFromContext(ctx))
      const latest = await deps.getLatestReasonerRunQuery(input.ontologyId)
      if (!latest) {
        return {
          status: "none" as const,
          jobId: null,
          createdAt: null,
          result: null,
        }
      }
      return {
        status: latest.status,
        jobId: latest.jobId,
        createdAt: latest.createdAt,
        result: latest.result,
      }
    },
  })

  const check_blast_radius = defineReadTool({
    name: "check_blast_radius",
    description:
      "Inspect downstream impact on facts, entities, and competency questions before renaming or deleting a class or relation.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
      symbolKind: z.enum(["class", "relation"]),
      symbolId: z.string().min(1),
    }),
    execute: async (ctx, input) => {
      const db = getDbFromContext(ctx)
      if (input.symbolKind === "class") {
        return deps.getClassBlastRadius(input.ontologyId, input.symbolId, db)
      }
      return deps.getRelationBlastRadius(input.ontologyId, input.symbolId, db)
    },
  })

  const lint_ontology = defineReadTool({
    name: "lint_ontology",
    description:
      "Run the workbench ontology linter and return structured defects.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
    }),
    execute: async (ctx, input) => {
      const db = getDbFromContext(ctx)
      const [classes, relations] = await Promise.all([
        deps.getOntologyClasses(input.ontologyId, db),
        deps.getOntologyRelations(input.ontologyId, db),
      ])
      return deps.runOntologyLinter({ classes, relations })
    },
  })

  const run_reasoner = defineReadTool({
    name: "run_reasoner",
    description:
      "Trigger a SHACL/OWL reasoning run and return completed, pending, failed, or offline status.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
    }),
    execute: async (_ctx, input) => {
      return deps.requestOntologyReasoningAction(input.ontologyId)
    },
  })

  const list_reference_standards = defineReadTool({
    name: "list_reference_standards",
    description:
      "List all installed user-added reference vocabularies and built-in ohi.dev standard packages available for ontology alignment.",
    inputSchema: z.object({
      includeBuiltinOhi: z.boolean().optional(),
    }),
    execute: async (_ctx, input) => {
      const catalog = await deps.loadAllAvailableStandardsAndTerms({
        includeBuiltinOhi: input.includeBuiltinOhi ?? true,
      })
      return {
        installedStandards: catalog.installedStandards,
        builtinOhiPackages: catalog.builtinOhiPackages,
        totalIndexedTerms: catalog.terms.length,
      }
    },
  })

  const search_standard_terms = defineReadTool({
    name: "search_standard_terms",
    description:
      "Search classes and slots across both user-added reference standards and built-in ohi.dev packages (prov, dcat, skos, dcterms, ssn, sosa, org, foaf, schema).",
    inputSchema: z.object({
      query: z.string().min(1),
      limit: z.number().int().min(1).max(30).optional(),
      includeBuiltinOhi: z.boolean().optional(),
    }),
    execute: async (_ctx, input) => {
      const terms = await deps.searchAllStandardTerms(input.query, {
        limit: input.limit ?? 10,
        includeBuiltinOhi: input.includeBuiltinOhi ?? true,
      })
      return {
        query: input.query,
        total: terms.length,
        terms,
      }
    },
  })

  const search_ohi_packages = defineReadTool({
    name: "search_ohi_packages",
    description:
      "Search the ohi.dev vocabulary registry (with built-in publication fallback when offline).",
    inputSchema: z.object({
      query: z.string().min(1),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    execute: async (_ctx, input) => {
      const results = await deps.searchOhiRegistryAction(input.query, {
        limit: input.limit,
      })
      return {
        query: input.query,
        results,
      }
    },
  })

  const export_ontology = defineReadTool({
    name: "export_ontology",
    description:
      "Compile and export an ontology to linkml-yaml, shacl, owl, rdfs, json-schema, or pydantic.",
    inputSchema: z.object({
      ontologyId: z.string().min(1),
      format: z.enum([
        "linkml-yaml",
        "shacl",
        "owl",
        "rdfs",
        "json-schema",
        "pydantic",
      ]),
      baseIri: z.string().url().optional(),
      exportLanguage: z.string().min(1).optional(),
    }),
    execute: async (_ctx, input) => {
      const artifactFormat = EXPORT_FORMAT_MAP[input.format]
      const exported = await deps.exportOntologyArtifactsAction(
        input.ontologyId,
        artifactFormat,
        {
          baseIri: input.baseIri,
          exportLanguage: input.exportLanguage,
        }
      )
      return {
        format: input.format,
        fileName: exported.fileName,
        mimeType: exported.mimeType,
        content: exported.content,
        sourceSha256: exported.sourceSha256,
        lintIssues: exported.lintIssues ?? [],
      }
    },
  })

  return {
    list_ontologies,
    get_ontology_summary,
    get_class_details,
    search_symbols,
    get_linkml_yaml,
    list_cqs,
    get_cq_details,
    list_reference_standards,
    search_standard_terms,
    get_reasoner_report,
    check_blast_radius,
    lint_ontology,
    run_reasoner,
    search_ohi_packages,
    export_ontology,
  }
}

export const READ_TOOLS = createReadTools()

export type ReadToolName = keyof typeof READ_TOOLS
