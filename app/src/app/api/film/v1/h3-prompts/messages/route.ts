import { NextResponse } from 'next/server'
import { filmH3Messages } from '@/lib/film/h3-prompts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * The H3 writer's messages for a writer outside ComfyUI: `{ prefill }` → `{ system, messages, maxTokens }`, what
 * `h3-prompts` would send its writer (the pictures as data URLs in the last user message). 403 while locked.
 */
export async function POST(req: Request) {
  const r = await filmH3Messages(await req.json().catch(() => null))
  return 'error' in r ? NextResponse.json({ error: r.error, ...(r.feature ? { feature: r.feature } : {}) }, { status: r.status }) : NextResponse.json(r)
}
