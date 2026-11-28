import { NextRequest, NextResponse } from 'next/server'
import { getFilmJob, deleteFilmJob, FILM_JOB_ID } from '@/lib/film/jobs'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }
const badId = () => NextResponse.json({ error: 'Not a film job id' }, { status: 400 })
const unknown = () => NextResponse.json({ error: 'No such film job' }, { status: 404 })

/** Raccoon's own seekable ComfyUI proxy for a file under output/. */
function viewUrl(file: string) {
  const cut = file.lastIndexOf('/')
  const name = file.slice(cut + 1)
  return { name, url: `/api/comfyui/view?${new URLSearchParams({ filename: name, subfolder: file.slice(0, Math.max(cut, 0)), type: 'output' })}` }
}

/** Where a film job stands (`progress` while it runs), and its files with URLs to fetch them. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  if (!FILM_JOB_ID.test(id)) return badId()
  const job = await getFilmJob(id)
  if (!job) return unknown()
  return NextResponse.json({ job, files: job.files.map(viewUrl) })
}

/** Done with a job: cancel it if it still runs, delete output/film/<id>/, forget it. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  if (!FILM_JOB_ID.test(id)) return badId()
  return (await deleteFilmJob(id)) ? new NextResponse(null, { status: 204 }) : unknown()
}
