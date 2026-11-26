import { NextResponse } from "next/server"
import { z } from "zod"

import {
  createAssistantConversation,
  listAssistantConversations,
} from "@/features/ontology/server/assistant/history-store"
import { getCurrentGroupKeyOrThrow } from "@/server/group-access"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const createSchema = z.object({
  ontologyId: z.string().uuid(),
  title: z.string().min(1).max(120).optional(),
})

function statusForError(error: unknown): number {
  const msg = error instanceof Error ? error.message.toLowerCase() : ""
  if (msg.includes("access") || msg.includes("unauthorized")) return 403
  return 500
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const ontologyId = url.searchParams.get("ontologyId")?.trim()
    if (!ontologyId) {
      return NextResponse.json(
        { error: "ontologyId query parameter is required" },
        { status: 400 }
      )
    }

    const groupKey = await getCurrentGroupKeyOrThrow()
    const conversations = await listAssistantConversations(ontologyId, groupKey)
    return NextResponse.json({ conversations })
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to list assistant conversations",
      },
      { status: statusForError(error) }
    )
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as unknown
    const parsed = createSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join("; ") },
        { status: 400 }
      )
    }

    const groupKey = await getCurrentGroupKeyOrThrow()
    const conversation = await createAssistantConversation(
      parsed.data.ontologyId,
      groupKey,
      parsed.data.title
    )
    return NextResponse.json({ conversation }, { status: 201 })
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create assistant conversation",
      },
      { status: statusForError(error) }
    )
  }
}
