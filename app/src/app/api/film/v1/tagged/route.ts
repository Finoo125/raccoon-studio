import { NextResponse } from 'next/server'
import { MAX_TAGGED_IDS, PREFILL_ID, taggedRenders } from '@/lib/film/tagged'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * What the renders sent from Film Studio's prefilled frames are doing (design 2026-12-03 §5.2):
 * `?prefill=<id>[,<id>…]` (at most 50) → `{ renders }`, newest first. Its own path: `POST renders` submits renders.
 */
export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get('prefill') ?? '').split(',').filter(Boolean)
  if (!ids.length || ids.length > MAX_TAGGED_IDS || !ids.every((id) => PREFILL_ID.test(id))) {
    return NextResponse.json({ error: `Send 1 to ${MAX_TAGGED_IDS} prefill ids` }, { status: 400 })
  }
  try {
    return NextResponse.json({ renders: await taggedRenders(ids) })
  } catch (e) {
    return NextResponse.json({ error: `ComfyUI could not be read: ${(e as Error).message}` }, { status: 502 })
  }
}
