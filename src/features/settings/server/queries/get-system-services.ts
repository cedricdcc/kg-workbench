import "server-only"
import { getDb } from "@/server/db"
import {
  getServiceRegistryStatuses,
  type ServiceHealthStatus,
} from "@/server/events/services"

export type SystemServiceDisplay = {
  id: string
  displayName: string
  profile: string
  status: ServiceHealthStatus
  capabilities: string[]
  lastHeartbeat?: string | null
  metadata?: Record<string, unknown> | null
  description: string
}

interface SupportedServiceDefinition {
  id: string
  displayName: string
  profile: string
  description: string
  defaultCapabilities: string[]
}

const DEFAULT_SUPPORTED_SERVICES: SupportedServiceDefinition[] = [
  {
    id: "extractor",
    displayName: "Internal GraphRAG Extractor",
    profile: "extraction",
    description:
      "FastAPI service for LLM-based triple and entity extraction from unstructured text.",
    defaultCapabilities: ["text_extraction", "chunking", "llm_graphrag"],
  },
  {
    id: "reasoner",
    displayName: "Oxigraph SHACL Reasoner",
    profile: "reasoner",
    description:
      "Rust/Python semantic engine calculating blast radius, entailment, and SHACL constraint validation.",
    defaultCapabilities: ["blast_radius", "shacl_validation", "owl_reasoning"],
  },
  {
    id: "tabular",
    displayName: "DuckDB Tabular Connector",
    profile: "tabular",
    description:
      "In-process analytical database engine ingesting CSV, Parquet, and external SQL tables into RDF.",
    defaultCapabilities: [
      "duckdb_ingestion",
      "csv_parquet",
      "schema_induction",
    ],
  },
  {
    id: "analyst",
    displayName: "Knowledge Graph NL Analyst",
    profile: "analyst",
    description:
      "Conversational QA assistant executing multi-hop queries over accepted facts with paragraph citations.",
    defaultCapabilities: ["graph_qa", "vector_search", "drift_detection"],
  },
  {
    id: "jev",
    displayName: "Jev-LinkML Decision Model",
    profile: "jev",
    description:
      "Local System-1 quantized decision model gating entity kind, parent class, domain/range, and duplicate triage.",
    defaultCapabilities: [
      "entity_triage",
      "parent_selection",
      "domain_range_gate",
      "duplicate_detection",
    ],
  },
]

async function probeJevServiceStatus(): Promise<{
  status: ServiceHealthStatus
  metadata: Record<string, unknown> | null
}> {
  const baseUrl = (
    process.env.JEV_BASE_URL?.trim() || "http://127.0.0.1:8089/v1"
  ).replace(/\/+$/, "")

  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: "GET",
      signal: AbortSignal.timeout(1500),
    })
    if (!res.ok) {
      return { status: "offline", metadata: null }
    }
    const payload = (await res.json()) as {
      data?: Array<{ id?: string }>
    }
    const modelIds = Array.isArray(payload.data)
      ? payload.data
          .map((m) => m?.id)
          .filter((id): id is string => typeof id === "string")
      : []
    return {
      status: "online",
      metadata: {
        endpoint: baseUrl,
        models: modelIds,
      },
    }
  } catch {
    return { status: "offline", metadata: null }
  }
}

export async function getSystemServices(): Promise<SystemServiceDisplay[]> {
  let registeredMap = new Map<
    string,
    Awaited<ReturnType<typeof getServiceRegistryStatuses>>[number]
  >()
  try {
    const db = getDb()
    const registered = await getServiceRegistryStatuses(db)
    registeredMap = new Map(registered.map((s) => [s.id, s]))
  } catch {
    // Keep empty map when DB is unavailable
  }

  const jevProbe = registeredMap.has("jev")
    ? null
    : await probeJevServiceStatus()

  return DEFAULT_SUPPORTED_SERVICES.map((def) => {
    const live = registeredMap.get(def.id)
    if (live) {
      return {
        id: def.id,
        displayName: def.displayName,
        profile: def.profile,
        description: def.description,
        status: live.status,
        capabilities: live.capabilities,
        lastHeartbeat: live.lastHeartbeat ?? null,
        metadata: live.metadata ?? null,
      }
    }
    if (def.id === "jev" && jevProbe) {
      return {
        id: def.id,
        displayName: def.displayName,
        profile: def.profile,
        description: def.description,
        status: jevProbe.status,
        capabilities: def.defaultCapabilities,
        lastHeartbeat: null,
        metadata: jevProbe.metadata,
      }
    }
    return {
      id: def.id,
      displayName: def.displayName,
      profile: def.profile,
      description: def.description,
      status: "offline",
      capabilities: def.defaultCapabilities,
      lastHeartbeat: null,
      metadata: null,
    }
  })
}
