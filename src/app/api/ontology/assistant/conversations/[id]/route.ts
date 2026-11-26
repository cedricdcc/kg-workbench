import { NextResponse } from "next/server"
import { z } from "zod"

import {
  deleteAssistantConversation,
  getAssistantConversationWithMessages,
} from "@/features/ontology/server/assistant/history-store"
import { getCurrentGroupKeyOrThrow } from "@/server/group-access"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const idSchema = z.string().uuid()

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params
    if (!idSchema.safeParse(id).success) {
      return NextResponse.json(
        { error: "Invalid conversation id" },
        { status: 400 }
      )
    }

    const groupKey = await getCurrentGroupKeyOrThrow()
    const result = await getAssistantConversationWithMessages(id, groupKey)
    if (!result) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 }
      )
    }
    return NextResponse.json(result)
  } catch (error) {
    const msg =
      error instanceof Error
        ? error.message
        : "Failed to load assistant conversation"
    const status = msg.toLowerCase().includes("access") ? 403 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params
    if (!idSchema.safeParse(id).success) {
      return NextResponse.json(
        { error: "Invalid conversation id" },
        { status: 400 }
      )
    }

    const groupKey = await getCurrentGroupKeyOrThrow()
    const deleted = await deleteAssistantConversation(id, groupKey)
    if (!deleted) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 }
      )
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    const msg =
      error instanceof Error
        ? error.message
        : "Failed to delete assistant conversation"
    const status = msg.toLowerCase().includes("access") ? 403 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}
