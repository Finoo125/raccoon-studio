import { NextResponse } from 'next/server'
import { filmWrite } from '@/lib/film/write'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * One free write for Film Studio: `{ writer, system, user, long?, stream? }` → `{ text }`. Free (Film Studio's AI is
 * free, owner); Raccoon appends its writer safety lines to the system text. 504 on the writer's timeout, else 502.
 * `long`: a story's limits (8000 / 24000 characters, 4096 tokens). `stream`: NDJSON, the GPU turn's phases
 * (`{ phase }`) then `{ text }` or `{ error, status }` (Film Studio writers 2026-12-07 §4.2); closing the request
 * aborts the write, streamed or not, and the writer is still unloaded.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  if ((body as { stream?: unknown } | null)?.stream !== true) {
    const out = await filmWrite(body, {}, { signal: req.signal })
    return 'error' in out ? NextResponse.json({ error: out.error }, { status: out.status }) : NextResponse.json(out)
  }
  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (line: object) => { try { c.enqueue(enc.encode(`${JSON.stringify(line)}\n`)) } catch { /* reader gone */ } }
      send(await filmWrite(body, {}, { onPhase: send, signal: req.signal }))
      try { c.close() } catch { /* reader gone */ }
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } })
}
