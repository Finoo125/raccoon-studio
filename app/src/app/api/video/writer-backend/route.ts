import { NextResponse } from 'next/server'
import { pointNodeAt } from '@/lib/ai-writers/point-node'
import { parseWriterId } from '@/lib/ai-writers/writer-id'
import { migrateWriterId } from '@/lib/prompt-builder/video-picks'

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

/** Starts the picked writer's app if it is off, then points the video node at it. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { engine?: string }
  // A bare Ollama model name (a form saved before writer ids) still means Ollama.
  const ref = parseWriterId(migrateWriterId(body.engine ?? ''))
  if (!ref) return fail('Pick a writer first.', 400)
  const refused = await pointNodeAt(ref)
  return refused ? fail(refused.error, refused.status) : NextResponse.json({ ok: true })
}
