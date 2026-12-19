import { NextRequest, NextResponse } from 'next/server'
import { estimateFor, lengthsOf, MAX_ESTIMATE_RENDERS, readRenderSettings, saveRenderSettings, settingsWords } from '@/lib/film/batch'
import { H3_MAX_DURATION_S, H3_MIN_DURATION_S } from '@/lib/workflows/minimax-h3'

export const dynamic = 'force-dynamic'

/**
 * The Generate Video form's settings from its last render for Film Studio (`lib/film/batch.ts`). `GET ?seconds=6,6,8`
 * → `{ saved: false }` or `{ saved: true, at, words, estimateS }` (null before this PC measured a render); the form
 * sends `PUT { params, rate }` at each film render.
 */
export async function GET(req: NextRequest) {
  const seconds = lengthsOf(req.nextUrl.searchParams.get('seconds'))
  if (!seconds) return NextResponse.json({ error: `Up to ${MAX_ESTIMATE_RENDERS} lengths of ${H3_MIN_DURATION_S}–${H3_MAX_DURATION_S} s` }, { status: 400 })
  const s = readRenderSettings()
  if (!s) return NextResponse.json({ saved: false })
  return NextResponse.json({ saved: true, at: s.at, words: settingsWords(s.params), estimateS: seconds.length ? estimateFor(s, seconds) : null })
}

export async function PUT(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { params?: unknown; rate?: unknown } | null
  const params = body?.params
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return NextResponse.json({ error: "Send the form's params" }, { status: 400 })
  const rate = body?.rate ?? null
  if (rate !== null && typeof rate !== 'number') return NextResponse.json({ error: 'Invalid rate' }, { status: 400 })
  saveRenderSettings(params as Record<string, unknown>, rate)
  return new NextResponse(null, { status: 204 })
}
