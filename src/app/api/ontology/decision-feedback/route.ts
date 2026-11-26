import { NextResponse } from "next/server"
import { ZodError } from "zod"

import { logDecisionFeedbackAction } from "@/features/ontology/server/actions/log-decision-feedback"

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Parameters<
      typeof logDecisionFeedbackAction
    >[0]
    const result = await logDecisionFeedbackAction(body)
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid feedback payload", details: err.flatten() },
        { status: 400 }
      )
    }
    const message =
      err instanceof Error ? err.message : "Failed to log decision feedback"
    const status = message.toLowerCase().includes("access") ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
