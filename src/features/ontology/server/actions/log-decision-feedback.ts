"use server"

import { z } from "zod"

import {
  JEV_TASKS,
  JEV_UI_ACTIONS,
  jevDecisionOutputSchema,
} from "@/features/ontology/schemas/jev-decision"
import { getDb } from "@/server/database"
import { ontologyDecisionFeedback } from "@/server/db/schema"
import { assertOntologyDocumentAccess } from "@/server/group-access"

const feedbackEntrySchema = z.object({
  task: z.enum(JEV_TASKS),
  state: z.record(z.string(), z.unknown()),
  modelOutput: jevDecisionOutputSchema,
  humanOutput: jevDecisionOutputSchema.nullable(),
  outcome: z.enum(["accepted", "modified", "rejected"]),
  confidence: z.number().min(0).max(1),
  uiAction: z.enum(JEV_UI_ACTIONS),
})

const logDecisionFeedbackSchema = z.object({
  ontologyId: z.string().uuid(),
  entries: z.array(feedbackEntrySchema).min(1).max(100),
})

export type DecisionFeedbackEntryInput = z.infer<typeof feedbackEntrySchema>

/**
 * Persists human-in-the-loop accept/modify/reject outcomes for Jev triage
 * decisions so future LoRA fine-tuning runs can distill workbench feedback.
 */
export async function logDecisionFeedbackAction(input: {
  ontologyId: string
  entries: DecisionFeedbackEntryInput[]
}): Promise<{ ok: true; loggedCount: number }> {
  const parsed = logDecisionFeedbackSchema.parse(input)
  const db = getDb()
  const groupKey = await assertOntologyDocumentAccess(parsed.ontologyId, db)

  await db.insert(ontologyDecisionFeedback).values(
    parsed.entries.map((entry) => ({
      ontology_id: parsed.ontologyId,
      group_key: groupKey,
      task: entry.task,
      state_json: entry.state,
      model_output_json: entry.modelOutput,
      human_output_json: entry.humanOutput,
      outcome: entry.outcome,
      confidence: entry.confidence,
      ui_action: entry.uiAction,
    }))
  )

  return { ok: true, loggedCount: parsed.entries.length }
}
