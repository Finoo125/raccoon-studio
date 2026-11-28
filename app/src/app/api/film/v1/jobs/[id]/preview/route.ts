import { NextRequest, NextResponse } from 'next/server'
import { findFilmJob, FILM_JOB_ID } from '@/lib/film/jobs'
import { filmPreview } from '@/lib/film/progress'

export const dynamic = 'force-dynamic'

/** The latest live step preview of a running film job; 204 when there is none (yet). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!FILM_JOB_ID.test(id)) return NextResponse.json({ error: 'Not a film job id' }, { status: 400 })
  // The stored record is enough (the prompt id); no ComfyUI round trip per preview frame.
  const job = findFilmJob(id)
  if (!job) return NextResponse.json({ error: 'No such film job' }, { status: 404 })
  const frame = filmPreview(job.promptId)
  if (!frame) return new NextResponse(null, { status: 204 })
  return new NextResponse(frame, {
    headers: { 'Content-Type': frame.type || 'image/jpeg', 'Cache-Control': 'no-store' },
  })
}
