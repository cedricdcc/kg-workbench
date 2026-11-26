import { NextResponse } from "next/server"
import { z } from "zod"
import type { AssistantStreamEvent } from "@/features/ontology/schemas/assistant-stream"
import { runOntologyAssistantTurn } from "@/features/ontology/server/assistant/agent"
import { persistAssistantTurn } from "@/features/ontology/server/assistant/history-store"
import { getCurrentGroupKeyOrThrow } from "@/server/group-access"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const assistantRequestSchema = z.object({
  ontologyId: z.string().min(1),
  conversationId: z.string().uuid().optional(),
  persist: z.boolean().optional(),
  stream: z.boolean().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      })
    )
    .min(1),
  provider: z.enum(["gemini", "vllm", "openai"]).optional(),
  model: z.string().min(1).optional(),
})

function isAccessDeniedError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return (
    error.message.includes("No valid app access group") ||
    error.message.includes("not accessible for the current group")
  )
}

function splitReplyIntoWordChunks(reply: string): string[] {
  if (!reply) return []
  const tokens = reply.match(/\S+\s*/g) ?? [reply]
  if (tokens.length === 0) return []
  const maxChunks = 45
  const wordsPerChunk = Math.max(4, Math.ceil(tokens.length / maxChunks))
  const chunks: string[] = []
  for (let i = 0; i < tokens.length; i += wordsPerChunk) {
    chunks.push(tokens.slice(i, i + wordsPerChunk).join(""))
  }
  return chunks
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function POST(request: Request): Promise<Response> {
  try {
    const rawBody: unknown = await request.json()
    const parsed = assistantRequestSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues.map((i) => i.message).join("; "),
        },
        { status: 400 }
      )
    }

    const groupKey = await getCurrentGroupKeyOrThrow()
    const acceptHeader = request.headers.get("accept") ?? ""
    const wantsStream =
      parsed.data.stream === true ||
      acceptHeader.includes("application/x-ndjson")

    const lastUserMessage = [...parsed.data.messages]
      .reverse()
      .find((m) => m.role === "user")

    if (!wantsStream) {
      const result = await runOntologyAssistantTurn({
        ontologyId: parsed.data.ontologyId,
        groupKey,
        messages: parsed.data.messages,
        provider: parsed.data.provider,
        model: parsed.data.model,
      })

      let persistenceMeta: {
        conversationId: string
        conversationTitle: string
        userMessageId: string
        assistantMessageId: string
      } | null = null

      if (parsed.data.persist !== false && lastUserMessage) {
        try {
          persistenceMeta = await persistAssistantTurn({
            ontologyId: parsed.data.ontologyId,
            groupKey,
            conversationId: parsed.data.conversationId,
            userContent: lastUserMessage.content,
            response: result,
          })
        } catch {
          persistenceMeta = null
        }
      }

      return NextResponse.json(
        persistenceMeta ? { ...result, ...persistenceMeta } : result,
        { status: 200 }
      )
    }

    const encoder = new TextEncoder()
    let closed = false

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: AssistantStreamEvent) => {
          if (closed) return
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
          } catch {
            closed = true
          }
        }

        const close = () => {
          if (closed) return
          closed = true
          try {
            controller.close()
          } catch {
            // Stream already closed
          }
        }

        try {
          const result = await runOntologyAssistantTurn({
            ontologyId: parsed.data.ontologyId,
            groupKey,
            messages: parsed.data.messages,
            provider: parsed.data.provider,
            model: parsed.data.model,
            onProgress: (event) => {
              send(event)
            },
          })

          let persistenceMeta: {
            conversationId: string
            conversationTitle: string
            userMessageId: string
            assistantMessageId: string
          } | null = null

          if (parsed.data.persist !== false && lastUserMessage) {
            send({
              type: "status",
              stage: "saving_history",
              message: "Saving conversation history...",
            })
            try {
              persistenceMeta = await persistAssistantTurn({
                ontologyId: parsed.data.ontologyId,
                groupKey,
                conversationId: parsed.data.conversationId,
                userContent: lastUserMessage.content,
                response: result,
              })
            } catch {
              persistenceMeta = null
            }
          }

          const chunks = splitReplyIntoWordChunks(result.reply)
          for (const delta of chunks) {
            if (closed) break
            send({ type: "reply_delta", delta })
            await delayMs(14)
          }

          send({
            type: "final",
            payload: persistenceMeta
              ? { ...result, ...persistenceMeta }
              : result,
          })
        } catch (error) {
          send({
            type: "error",
            error:
              error instanceof Error
                ? error.message
                : "Ontology assistant request failed.",
          })
        } finally {
          close()
        }
      },
      cancel() {
        closed = true
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    })
  } catch (error) {
    if (isAccessDeniedError(error)) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Unauthorized" },
        { status: 403 }
      )
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Ontology assistant request failed.",
      },
      { status: 500 }
    )
  }
}
