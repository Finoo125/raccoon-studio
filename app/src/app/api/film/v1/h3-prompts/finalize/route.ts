import { NextResponse } from 'next/server'
import { filmH3Finalize } from '@/lib/film/h3-prompts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * That writer's answer through the H3 doctrine's finalize: `{ prefill, text }` → `{ prompt }`; `""` when the answer
 * held no description (the caller decides what then). 403 while locked.
 */
export async function POST(req: Request) {
  const r = await filmH3Finalize(await req.json().catch(() => null))
  return 'error' in r ? NextResponse.json({ error: r.error, ...(r.feature ? { feature: r.feature } : {}) }, { status: r.status }) : NextResponse.json(r)
}
