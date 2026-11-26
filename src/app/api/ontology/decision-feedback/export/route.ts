import { and, asc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { getDb } from "@/server/database"
import { ontologyDecisionFeedback } from "@/server/db/schema"
import {
  assertOntologyDocumentAccess,
  getCurrentGroupKeyOrThrow,
} from "@/server/group-access"

const querySchema = z.object({
  ontologyId: z.string().uuid().optional(),
  format: z.enum(["ndjson", "json"]).optional(),
})

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const parsed = querySchema.safeParse({
      ontologyId: url.searchParams.get("ontologyId") ?? undefined,
      format: url.searchParams.get("format") ?? undefined,
    })

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid query parameters", details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const db = getDb()
    const groupKey = await getCurrentGroupKeyOrThrow()
    if (parsed.data.ontologyId) {
      await assertOntologyDocumentAccess(parsed.data.ontologyId, db)
    }

    const whereClause = parsed.data.ontologyId
      ? and(
          eq(ontologyDecisionFeedback.group_key, groupKey),
          eq(ontologyDecisionFeedback.ontology_id, parsed.data.ontologyId)
        )
      : eq(ontologyDecisionFeedback.group_key, groupKey)

    const rows = await db
      .select()
      .from(ontologyDecisionFeedback)
      .where(whereClause)
      .orderBy(asc(ontologyDecisionFeedback.created_at))

    const records = rows.map((row) => ({
      id: row.id,
      ontologyId: row.ontology_id,
      task: row.task,
      state: row.state_json,
      target_output: row.human_output_json ?? row.model_output_json,
      model_output: row.model_output_json,
      outcome: row.outcome,
      confidence: row.confidence,
      ui_action: row.ui_action,
      source: "workbench_feedback",
      created_at: row.created_at,
    }))

    if (parsed.data.format === "json") {
      return NextResponse.json({ records })
    }

    const ndjson = records.map((rec) => JSON.stringify(rec)).join("\n")
    return new NextResponse(ndjson ? `${ndjson}\n` : "", {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Content-Disposition": 'attachment; filename="jev-feedback.ndjson"',
      },
    })
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to export decision feedback"
    const status = message.toLowerCase().includes("access") ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
