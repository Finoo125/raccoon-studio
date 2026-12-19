import os from 'os'
import { NextRequest, NextResponse } from 'next/server'
import { buildPlan } from '@/lib/video-edit/plan'
import { mixerBudgetProblem, mixerClips } from '@/lib/video-edit/mixer-budget'
import { loadProject, saveSentProject } from '@/lib/movies/projects'
import { cancelExport, getExportJob, startExport } from '@/lib/movies/export-job'
import { parseExportRequest } from '@/lib/video-edit/export-request'
import { assertEntitled } from '@/lib/addons/guard'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { ffmpegCaps } from '@/lib/video-edit/ffmpeg-caps'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { project?: unknown; base?: unknown } | null
  // A body that is not JSON was cut short: the proxy cuts a request at 10 MB (titles are the big part).
  if (body === null) return NextResponse.json({ error: 'The export request is too big. Make the titles smaller or fewer.' }, { status: 413 })
  // The editor sends what it shows: saved first, so the file is the preview even if autosave hasn't run (or failed).
  let savedAt: string | undefined
  if (body?.project !== undefined) {
    const saved = saveSentProject(id, body.project, typeof body.base === 'string' ? body.base : undefined)
    if ('error' in saved) return NextResponse.json({ error: saved.error }, { status: saved.status })
    savedAt = saved.project.modifiedAt
  }
  // Every answer after the save names the file's new `modifiedAt`, the base of the editor's next autosave (a refused
  // export saved the project all the same).
  const answer = (data: object, status: number) => NextResponse.json({ ...data, ...(savedAt ? { modifiedAt: savedAt } : {}) }, { status })
  const project = loadProject(id)?.project // re-read: marks clips whose files vanished
  if (!project) return answer({ error: 'Not found' }, 404)
  const parsed = parseExportRequest(body, project.settings.shape)
  if ('error' in parsed) return answer({ error: parsed.error }, 400)
  const tooBig = mixerBudgetProblem(mixerClips(buildPlan(project)), os.freemem())
  if (tooBig) return answer({ error: tooBig }, 400)
  try {
    return answer({ job: await startExport(project, parsed.request) }, 202)
  } catch (err) {
    return answer({ error: err instanceof Error ? err.message : String(err) }, 400)
  }
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  // nvenc: the dialog says an MP4 encodes on the graphics card before it starts; freeBytes: its colour-mixer budget.
  return NextResponse.json({ job: getExportJob(id), nvenc: (await ffmpegCaps()).nvenc, freeBytes: os.freemem() })
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  return NextResponse.json({ cancelled: cancelExport(id) })
}
