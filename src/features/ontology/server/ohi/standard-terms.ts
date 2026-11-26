import YAML from "yaml"

import {
  getActiveReferenceTerms,
  getReferenceOntologies,
  type ReferenceOntologySummary,
} from "../queries/reference-vocabularies"
import {
  getBuiltinPackageSummaries,
  getBuiltinPublication,
  type OhiPackageSummary,
} from "./builtin-publications"

export type StandardTermSource =
  "builtin_ohi" | "installed_ohi" | "user_standard"

export interface StandardTermEntry {
  curie: string
  iri: string
  label: string
  type: "class" | "slot"
  description: string
  synonyms: string[]
  domain?: string
  range?: string
  standardPrefix: string
  standardName: string
  source: StandardTermSource
}

let cachedBuiltinTerms: StandardTermEntry[] | null = null

function normalizeTokens(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2)
}

/**
 * Extracts and caches all classes and slots across the built-in ohi.dev LinkML publications.
 */
export function getBuiltinOhiStandardTerms(): StandardTermEntry[] {
  if (cachedBuiltinTerms) {
    return cachedBuiltinTerms
  }

  const summaries = getBuiltinPackageSummaries()
  const termsByCurie = new Map<string, StandardTermEntry>()

  for (const pkg of summaries) {
    const pub = getBuiltinPublication(pkg.package_ref)
    const linkmlContent = pub?.artifacts["linkml-yaml"]?.content
    if (!pub || !linkmlContent) continue

    let parsed: Record<string, unknown> | null = null
    try {
      const raw = YAML.parse(linkmlContent) as unknown
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        parsed = raw as Record<string, unknown>
      }
    } catch {
      parsed = null
    }
    if (!parsed) continue

    const prefix =
      typeof parsed.default_prefix === "string" && parsed.default_prefix.trim()
        ? parsed.default_prefix.trim()
        : typeof parsed.name === "string" && parsed.name.trim()
          ? parsed.name.trim()
          : pkg.name
    const prefixesObj =
      parsed.prefixes && typeof parsed.prefixes === "object"
        ? (parsed.prefixes as Record<string, unknown>)
        : {}
    const baseNs =
      typeof prefixesObj[prefix] === "string"
        ? String(prefixesObj[prefix])
        : pub.metadata.base_url

    const classesObj =
      parsed.classes && typeof parsed.classes === "object"
        ? (parsed.classes as Record<string, unknown>)
        : {}
    for (const [clsName, rawDef] of Object.entries(classesObj)) {
      const def =
        rawDef && typeof rawDef === "object"
          ? (rawDef as Record<string, unknown>)
          : {}
      const curie = `${prefix}:${clsName}`
      if (!termsByCurie.has(curie.toLowerCase())) {
        termsByCurie.set(curie.toLowerCase(), {
          curie,
          iri:
            typeof def.class_uri === "string"
              ? def.class_uri
              : `${baseNs}${clsName}`,
          label: clsName,
          type: "class",
          description:
            typeof def.description === "string"
              ? def.description
              : `${pkg.title} class ${clsName}`,
          synonyms: [],
          standardPrefix: prefix,
          standardName: pkg.title,
          source: "builtin_ohi",
        })
      }
    }

    const slotsObj =
      parsed.slots && typeof parsed.slots === "object"
        ? (parsed.slots as Record<string, unknown>)
        : {}
    for (const [slotName, rawDef] of Object.entries(slotsObj)) {
      const def =
        rawDef && typeof rawDef === "object"
          ? (rawDef as Record<string, unknown>)
          : {}
      const curie = `${prefix}:${slotName}`
      if (!termsByCurie.has(curie.toLowerCase())) {
        termsByCurie.set(curie.toLowerCase(), {
          curie,
          iri:
            typeof def.slot_uri === "string"
              ? def.slot_uri
              : `${baseNs}${slotName}`,
          label: slotName,
          type: "slot",
          description:
            typeof def.description === "string"
              ? def.description
              : `${pkg.title} property ${slotName}`,
          synonyms: [],
          domain: typeof def.domain === "string" ? def.domain : undefined,
          range: typeof def.range === "string" ? def.range : undefined,
          standardPrefix: prefix,
          standardName: pkg.title,
          source: "builtin_ohi",
        })
      }
    }
  }

  cachedBuiltinTerms = Array.from(termsByCurie.values())
  return cachedBuiltinTerms
}

/**
 * Loads user-added & installed reference standards alongside built-in ohi.dev standards.
 * Gracefully degrades to built-in ohi.dev packages when DB is offline in unit tests.
 */
export async function loadAllAvailableStandardsAndTerms(options?: {
  includeBuiltinOhi?: boolean
}): Promise<{
  installedStandards: ReferenceOntologySummary[]
  builtinOhiPackages: OhiPackageSummary[]
  terms: StandardTermEntry[]
}> {
  const includeBuiltin = options?.includeBuiltinOhi ?? true
  const [ontosResult, dbTermsResult] = await Promise.allSettled([
    getReferenceOntologies(),
    getActiveReferenceTerms(),
  ])

  const installedStandards =
    ontosResult.status === "fulfilled" ? ontosResult.value : []
  const dbTerms =
    dbTermsResult.status === "fulfilled" ? dbTermsResult.value : []

  const ontoById = new Map(installedStandards.map((o) => [o.id, o]))
  const mergedByCurie = new Map<string, StandardTermEntry>()

  for (const term of dbTerms) {
    const parent = ontoById.get(term.referenceOntologyId)
    const source: StandardTermSource =
      parent?.sourceRegistry === "ohi" ? "installed_ohi" : "user_standard"
    const key = term.curie.toLowerCase()
    mergedByCurie.set(key, {
      curie: term.curie,
      iri: term.iri,
      label: term.label,
      type:
        term.type.toLowerCase().includes("prop") ||
        term.type.toLowerCase().includes("slot")
          ? "slot"
          : "class",
      description: term.description,
      synonyms: term.synonyms ?? [],
      standardPrefix: parent?.prefix ?? term.curie.split(":")[0] ?? "ref",
      standardName: parent?.name ?? "Reference Standard",
      source,
    })
  }

  const builtinOhiPackages = includeBuiltin ? getBuiltinPackageSummaries() : []
  if (includeBuiltin) {
    for (const builtinTerm of getBuiltinOhiStandardTerms()) {
      const key = builtinTerm.curie.toLowerCase()
      if (!mergedByCurie.has(key)) {
        mergedByCurie.set(key, builtinTerm)
      }
    }
  }

  return {
    installedStandards,
    builtinOhiPackages,
    terms: Array.from(mergedByCurie.values()),
  }
}

/**
 * Ranks matching standard terms across user-added vocabularies and built-in ohi.dev
 * packages using lexical + camelCase token overlap.
 */
export async function searchAllStandardTerms(
  query: string,
  options?: {
    limit?: number
    includeBuiltinOhi?: boolean
    preloadedTerms?: StandardTermEntry[]
  }
): Promise<StandardTermEntry[]> {
  const trimmed = query.trim().toLowerCase()
  const limit = options?.limit ?? 8
  const pool =
    options?.preloadedTerms ??
    (
      await loadAllAvailableStandardsAndTerms({
        includeBuiltinOhi: options?.includeBuiltinOhi ?? true,
      })
    ).terms

  if (!trimmed) {
    return pool.slice(0, limit)
  }

  const queryTokens = Array.from(new Set(normalizeTokens(query)))
  const scored: Array<{ term: StandardTermEntry; score: number }> = []

  for (const term of pool) {
    const labelLower = term.label.toLowerCase()
    const curieLower = term.curie.toLowerCase()
    const descLower = term.description.toLowerCase()
    const synLower = term.synonyms.map((s) => s.toLowerCase())

    let score = 0
    if (curieLower === trimmed || labelLower === trimmed) {
      score += 120
    } else if (
      labelLower.includes(trimmed) ||
      curieLower.includes(trimmed) ||
      synLower.some((s) => s.includes(trimmed))
    ) {
      score += 55
    } else if (descLower.includes(trimmed)) {
      score += 20
    }

    if (queryTokens.length > 0) {
      const haystackTokens = new Set([
        ...normalizeTokens(term.label),
        ...normalizeTokens(term.curie),
        ...term.synonyms.flatMap(normalizeTokens),
        ...normalizeTokens(term.description),
      ])
      for (const tok of queryTokens) {
        if (haystackTokens.has(tok)) {
          score += 18
        }
      }
    }

    if (score > 0) {
      // Slightly prefer explicitly installed / user-added standards on ties
      if (term.source === "user_standard") score += 6
      else if (term.source === "installed_ohi") score += 3
      scored.push({ term, score })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => s.term)
}
