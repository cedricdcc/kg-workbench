import type { ProviderCallArgs, ProviderRawResponse } from "../types"

interface ModelCacheEntry {
  timestamp: number
  models: string[]
}

const CACHE_TTL_MS = 300_000 // 5 minutes
const modelCache = new Map<string, ModelCacheEntry>()

export function _clearModelCache(): void {
  modelCache.clear()
}

export async function callOpenAiCompatibleApi(
  options: ProviderCallArgs
): Promise<ProviderRawResponse> {
  const baseUrl = (
    options.baseUrl?.trim() ||
    process.env.VLLM_BASE_URL?.trim() ||
    "http://localhost:8000/v1"
  ).replace(/\/+$/, "")

  const url = `${baseUrl}/chat/completions`

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  }

  const apiKey = options.apiKey?.trim()
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`
  }

  const messages: Array<{ role: string; content: string }> = []
  if (options.prompt.systemPrompt) {
    messages.push({
      role: "system",
      content: options.prompt.systemPrompt,
    })
  }
  messages.push({
    role: "user",
    content: options.prompt.userPrompt,
  })

  const body: Record<string, unknown> = {
    model: options.model,
    messages,
  }

  if (options.temperature !== undefined) {
    body.temperature = options.temperature
  }
  if (options.maxTokens !== undefined) {
    body.max_tokens = options.maxTokens
  }
  if (options.responseFormat === "json") {
    if (options.jsonSchema) {
      body.response_format = {
        type: "json_schema",
        json_schema: {
          name: "StructuredOutput",
          strict: true,
          schema: options.jsonSchema,
        },
      }
    } else {
      body.response_format = { type: "json_object" }
    }
  }
  if (options.logprobs) {
    body.logprobs = true
    if (options.topLogprobs !== undefined) {
      body.top_logprobs = options.topLogprobs
    }
  }

  const timeoutMs = options.timeoutMs ?? 30000
  const startTime = performance.now()

  let response: Response
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Failed to reach OpenAI-compatible API at ${url}: ${message}`
    )
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => "")
    let errorMessage = errorText || response.statusText
    try {
      const parsed = JSON.parse(errorText)
      if (parsed.error?.message) {
        errorMessage = parsed.error.message
      }
    } catch {
      // Keep errorText
    }

    const error = new Error(
      `OpenAI-compatible API error (${response.status}): ${errorMessage}`
    ) as Error & { status?: number }
    error.status = response.status
    throw error
  }

  const durationMs = Math.round(performance.now() - startTime)
  let data: {
    choices?: Array<{
      message?: {
        content?: string
      }
      logprobs?: {
        content?: Array<{
          token?: string
          logprob?: number
        }>
      }
    }>
  }
  try {
    data = (await response.json()) as typeof data
  } catch {
    throw new Error(
      `Failed to parse OpenAI-compatible response as JSON from ${url}`
    )
  }

  const choice0 = data.choices?.[0]
  const text = choice0?.message?.content ?? ""
  const rawLogprobs = choice0?.logprobs?.content
  const logprobs = Array.isArray(rawLogprobs)
    ? rawLogprobs
        .filter(
          (entry): entry is { token: string; logprob: number } =>
            typeof entry?.token === "string" &&
            typeof entry?.logprob === "number"
        )
        .map((entry) => ({ token: entry.token, logprob: entry.logprob }))
    : undefined

  return {
    text,
    durationMs,
    ...(logprobs ? { logprobs } : {}),
  }
}

export async function discoverOpenAiModels(
  baseUrl: string,
  apiKey?: string
): Promise<string[]> {
  const normalizedBaseUrl = (
    baseUrl?.trim() ||
    process.env.VLLM_BASE_URL?.trim() ||
    "http://localhost:8000/v1"
  ).replace(/\/+$/, "")

  const cached = modelCache.get(normalizedBaseUrl)
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.models
  }

  const url = `${normalizedBaseUrl}/models`
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  }

  const key = apiKey?.trim()
  if (key) {
    headers["Authorization"] = `Bearer ${key}`
  }

  let response: Response
  try {
    response = await fetch(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(30000),
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Failed to reach OpenAI-compatible models endpoint at ${url}: ${message}`
    )
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => "")
    let errorMessage = errorText || response.statusText
    try {
      const parsed = JSON.parse(errorText)
      if (parsed.error?.message) {
        errorMessage = parsed.error.message
      }
    } catch {
      // Keep errorText
    }

    const error = new Error(
      `OpenAI-compatible API error (${response.status}): ${errorMessage}`
    ) as Error & { status?: number }
    error.status = response.status
    throw error
  }

  const data = (await response.json()) as {
    data?: Array<{
      id?: string
    }>
  }

  const models: string[] = Array.isArray(data.data)
    ? data.data
        .map((m) => m?.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    : []

  modelCache.set(normalizedBaseUrl, {
    timestamp: Date.now(),
    models,
  })

  return models
}
