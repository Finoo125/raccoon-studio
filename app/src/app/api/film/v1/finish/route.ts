import { NextRequest, NextResponse } from 'next/server'
import { buildVideoFinishPrompt } from '@/lib/workflows/video-finish'
import { filmFinishRequest, FILM_API_VERSION } from '@/lib/film/render-request'
import { filmDeps, submitFilmJob } from '@/lib/film/jobs'

/**
 * Finish a picked take: Raccoon's finishing chain over the clip's own frames
 * (`{ clip, rife?, upscale?, sharpen?, filmGrain? }`, every pass on unless
 * turned off), so the picked performance is exactly what gets finished.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const parsed = filmFinishRequest(body)
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const graph = buildVideoFinishPrompt({ file: parsed.clip, location: 'output' }, parsed.post)
  const r = await submitFilmJob('finish', graph, { api: FILM_API_VERSION, kind: 'finish', request: body, models: [] }, filmDeps(req.signal))
  if ('job' in r) return NextResponse.json({ job: r.job }, { status: 201 })
  return NextResponse.json({ error: r.error, ...(r.missing ? { missing: r.missing } : {}) }, { status: r.status })
}
