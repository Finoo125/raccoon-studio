import { NextResponse } from 'next/server'
import { filmH3Write } from '@/lib/film/h3-prompts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const out = (r: Awaited<ReturnType<typeof filmH3Write>>) =>
  'error' in r ? NextResponse.json({ error: r.error, ...(r.feature ? { feature: r.feature } : {}) }, { status: r.status }) : NextResponse.json(r)

/**
 * Film Studio's H3 prompt by Raccoon's Prompt Helper: `{ prefill, writer, stream? }` → `{ prompt }`, the script for
 * the render that prefill (a `FilmVideoPrefill`) makes, written with that writer inside a GPU turn. 403
 * `{ error, feature: 'prompt-builder' }` while the add-on is locked; 504 when the writer takes too long, else 502.
 * `stream`: NDJSON, the turn's phases (`{ phase }`) then `{ prompt }` or `{ error, status }`, as `write` does.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  if ((body as { stream?: unknown } | null)?.stream !== true) return out(await filmH3Write(body, {}, { signal: req.signal }))
  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (line: object) => { try { c.enqueue(enc.encode(`${JSON.stringify(line)}\n`)) } catch { /* reader gone */ } }
      send(await filmH3Write(body, {}, { onPhase: send, signal: req.signal }))
      try { c.close() } catch { /* reader gone */ }
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } })
}
