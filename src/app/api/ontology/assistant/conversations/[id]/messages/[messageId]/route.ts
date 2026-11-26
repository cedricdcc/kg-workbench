import { NextResponse } from "next/server"
import { z } from "zod"

import { patchAssistantMessageState } from "@/features/ontology/server/assistant/history-store"
import { getCurrentGroupKeyOrThrow } from "@/server/group-access"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const uuidSchema = z.string().uuid()
const patchSchema = z.object({
  proposal: z.record(z.string(), z.unknown()).nullable().optional(),
  resolvedTriageIndices: z.array(z.number().int().nonnegative()).optional(),
  proposalStatus: z.enum(["pending", "applied", "discarded"]).optional(),
  appliedCount: z.number().int().nonnegative().nullable().optional(),
  applyError: z.string().nullable().optional(),
})

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; messageId: string }> }
) {
  try {
    const { id, messageId } = await context.params
    if (
      !uuidSchema.safeParse(id).success ||
      !uuidSchema.safeParse(messageId).success
    ) {
      return NextResponse.json(
        { error: "Invalid conversation or message id" },
        { status: 400 }
      )
    }

    const body = (await request.json()) as unknown
    const parsed = patchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join("; ") },
        { status: 400 }
      )
    }

    const groupKey = await getCurrentGroupKeyOrThrow()
    const updated = await patchAssistantMessageState({
      conversationId: id,
      messageId,
      groupKey,
      patch: parsed.data,
    })

    if (!updated) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    const msg =
      error instanceof Error
        ? error.message
        : "Failed to update assistant message"
    const status = msg.toLowerCase().includes("access") ? 403 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}
