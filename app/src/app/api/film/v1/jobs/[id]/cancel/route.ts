import { NextRequest, NextResponse } from 'next/server'
import { cancelFilmJob, FILM_JOB_ID } from '@/lib/film/jobs'

/** Stop a film job: a running one by its prompt id only, a waiting one out of the queue. */
export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!FILM_JOB_ID.test(id)) return NextResponse.json({ error: 'Not a film job id' }, { status: 400 })
  const job = await cancelFilmJob(id)
  return job ? NextResponse.json({ job }) : NextResponse.json({ error: 'No such film job' }, { status: 404 })
}
