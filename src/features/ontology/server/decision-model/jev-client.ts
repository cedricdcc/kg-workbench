import "server-only"

import { callOpenAiCompatibleApi } from "@/server/llm/providers/openai-compatible"
import type { TokenLogprobEntry } from "@/server/llm/types"
import {
  getFallbackUiActionForTask,
  JEV_DECISION_JSON_SCHEMA,
  jevDecisionOutputSchema,
  validateJevDecisionConsistency,
  type JevDecisionOutput,
  type JevTask,
  type JevUiAction,
} from "@/features/ontology/schemas/jev-decision"
import type { JevCallResult } from "./types"

const JEV_SYSTEM_PROMPT =
  "You are Jev-LinkML, a fast System-1 ontology decision engine for kg-workbench. " +
  "Evaluate the LinkML subgraph state and task, and return ONLY a single compact JSON object " +
  "with keys: rationale (1 short sentence, <=240 chars), decision_type, choice, noul_valid, " +
  "score, confidence, and ui_action. Never emit markdown, prose outside JSON, or contradictory " +
  "auto_stage actions when validity is false or confidence < 0.70."

export function getJevBaseUrl(): string {
  return (
    process.env.JEV_BASE_URL?.trim() || "http://127.0.0.1:8089/v1"
  ).replace(/\/+$/, "")
}

export function getJevAutoStageThreshold(): number {
  const raw = Number(process.env.JEV_AUTO_STAGE_THRESHOLD)
  if (Number.isFinite(raw) && raw >= 0.5 && raw <= 0.99) {
    return raw
  }
  return 0.85
}

/**
 * Computes decision probability from OpenAI-style token logprobs aligned to the
 * primary decision value (`noul_valid` boolean or `choice` string).
 */
export function extractLogprobConfidence(
  logprobs: TokenLogprobEntry[] | undefined,
  output: JevDecisionOutput
): number | null {
  if (!logprobs || logprobs.length === 0) {
    return null
  }

  const targetKey = output.decision_type === "noul" ? "noul_valid" : "choice"
  const targetVal =
    output.decision_type === "noul"
      ? String(output.noul_valid)
      : String(output.choice ?? output.ui_action)

  const fullText = logprobs.map((entry) => entry.token).join("")
  const keyIndex = fullText.indexOf(`"${targetKey}"`)
  if (keyIndex !== -1 && targetVal.length > 0) {
    const valStart = fullText.indexOf(targetVal, keyIndex + targetKey.length)
    if (valStart !== -1) {
      const valEnd = valStart + targetVal.length
      let cursor = 0
      const matched: number[] = []
      for (const entry of logprobs) {
        const tokStart = cursor
        const tokEnd = cursor + entry.token.length
        cursor = tokEnd
        if (tokEnd > valStart && tokStart < valEnd) {
          matched.push(entry.logprob)
        }
      }
      if (matched.length > 0) {
        const avg = matched.reduce((sum, v) => sum + v, 0) / matched.length
        return Number(Math.max(0, Math.min(1, Math.exp(avg))).toFixed(4))
      }
    }
  }

  const avgAll =
    logprobs.reduce((sum, entry) => sum + entry.logprob, 0) / logprobs.length
  return Number(Math.max(0, Math.min(1, Math.exp(avgAll))).toFixed(4))
}

export interface EvaluateJevDecisionDeps {
  callApi?: typeof callOpenAiCompatibleApi
  baseUrl?: string
  model?: string
  threshold?: number
  timeoutMs?: number
}

/**
 * Evaluates a single compact LinkML state against the local Jev llama.cpp server
 * with strict json_schema grammar and token logprob calibration.
 * Fails open as `{ ok: false, offline: true }` if the sidecar is unavailable.
 */
export async function evaluateJevDecision(
  task: JevTask,
  state: Record<string, unknown>,
  deps?: EvaluateJevDecisionDeps
): Promise<JevCallResult> {
  const baseUrl = (deps?.baseUrl ?? getJevBaseUrl()).replace(/\/+$/, "")
  const model =
    deps?.model ??
    process.env.JEV_MODEL_NAME?.trim() ??
    "jev-ontology-q4_k_m.gguf"
  const threshold = deps?.threshold ?? getJevAutoStageThreshold()
  const callApi = deps?.callApi ?? callOpenAiCompatibleApi

  try {
    const raw = await callApi({
      model,
      baseUrl,
      prompt: {
        systemPrompt: JEV_SYSTEM_PROMPT,
        userPrompt: JSON.stringify({ task, state }),
      },
      temperature: 0,
      maxTokens: 256,
      timeoutMs: deps?.timeoutMs ?? 6000,
      responseFormat: "json",
      jsonSchema: JEV_DECISION_JSON_SCHEMA,
      logprobs: true,
      topLogprobs: 5,
    })

    const parsedJson = JSON.parse(raw.text) as unknown
    const schemaParsed = jevDecisionOutputSchema.safeParse(parsedJson)
    if (!schemaParsed.success) {
      return {
        ok: false,
        offline: true,
        reason: `Jev output schema mismatch: ${schemaParsed.error.message}`,
      }
    }

    const output = schemaParsed.data
    const consistencyErrors = validateJevDecisionConsistency(
      task,
      state,
      output
    )
    const logprobConfidence = extractLogprobConfidence(raw.logprobs, output)
    const effectiveConfidence = logprobConfidence ?? output.confidence

    let effectiveUiAction: JevUiAction = output.ui_action
    if (
      consistencyErrors.length > 0 ||
      (effectiveUiAction === "auto_stage" &&
        (output.noul_valid === false || effectiveConfidence < threshold))
    ) {
      effectiveUiAction = getFallbackUiActionForTask(task)
    }

    return {
      ok: true,
      modelId: model,
      output,
      verbalizedConfidence: output.confidence,
      logprobConfidence,
      effectiveConfidence,
      effectiveUiAction,
      latencyMs: raw.durationMs,
    }
  } catch (error) {
    return {
      ok: false,
      offline: true,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}
