import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import { assertEntitled } from '@/lib/addons/guard'
import { loadProject, projectDir, sentProject } from '@/lib/movies/projects'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { buildPlan } from '@/lib/video-edit/plan'
import { readyDerived } from '@/lib/video-edit/derive'
import { projectNeeds } from '@/lib/video-edit/derive-spec'
import { buildFrameArgs, frameWindow } from '@/lib/video-edit/ffmpeg-args'
import { gradeMasks, gradeTables } from '@/lib/video-edit/grade-files'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { parseTitleImages } from '@/lib/video-edit/export-request'
import { writeTitleFiles } from '@/lib/movies/title-files'

/**
 * Check this frame (spec §4.1): the editor sends what it shows (saved first, like the export) and a frame; the answer
 * is that frame rendered by the export's own ffmpeg graph, as a PNG at the project size.
 */

type Ctx = { params: Promise<{ id: string }> }
const run = promisify(execFile)

export async function POST(req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { project?: unknown; frame?: unknown; titles?: unknown } | null
  const sent = parseTitleImages(body?.titles)
  if ('error' in sent) return NextResponse.json({ error: sent.error }, { status: 400 })
  // What the editor shows, read but not saved (autosave saves it; a save here would refuse its next one).
  const posted = body?.project !== undefined ? sentProject(id, body.project) : null
  if (posted && 'error' in posted) return NextResponse.json({ error: posted.error }, { status: posted.status })
  const project = posted ? posted.project : loadProject(id)?.project
  if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // The made files that are ready (a reversed clip, a stabilised one…), as the export reads them.
  const plan = buildPlan(project, undefined, readyDerived(projectNeeds(project)))
  const frame = Number(body?.frame)
  if (!Number.isInteger(frame) || frame < 0 || frame >= plan.durationFrames) return NextResponse.json({ error: 'That frame is not in the video' }, { status: 400 })

  const out = path.join(os.tmpdir(), `raccoon-frame-${randomUUID()}.png`)
  const bin = ffmpegBin()
  const { titles, remove } = writeTitleFiles(sent.titles)
  try {
    // Only the window's clips: a 256³ table of a clip elsewhere would cost ~3 s for nothing.
    const { w } = frameWindow(plan, frame)
    const args = buildFrameArgs(plan, frame, { tables: await gradeTables(w, projectDir(id)), masks: await gradeMasks(w), titles }, out)
    await run(bin, ['-v', 'error', ...args])
    return new NextResponse(new Uint8Array(fs.readFileSync(out)), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } })
  } catch (e) {
    const message = e instanceof Error && !('code' in e) ? e.message : friendlyFfmpegError(e, bin)
    return NextResponse.json({ error: message }, { status: 500 })
  } finally {
    fs.rmSync(out, { force: true })
    remove()
  }
}
