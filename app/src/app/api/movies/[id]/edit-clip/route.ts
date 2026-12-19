import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import { assertEntitled } from '@/lib/addons/guard'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { insideFolder, isMovieMediaPath, loadProject, sentProject } from '@/lib/movies/projects'
import { clipRoot } from '@/lib/video/clip-root'
import { cutOutputName } from '@/lib/video/cut'
import { runFfmpeg } from '@/lib/movies/run-ffmpeg'

type Ctx = { params: Promise<{ id: string }> }

/** Two frames at 24 fps: a clip trimmed by less than this still counts as whole. */
const WHOLE = 2 / 24

/**
 * Edit with AI (spec §7): the clip as Edit Video will read it, `<output-relative path> [output]`. A clip that plays its
 * whole file from ComfyUI's output goes as it is; otherwise its trimmed range is cut exactly (Edit Video snaps it to
 * H3's grid when it renders) into Edit Video's folder, like its own Cut. An imported file is always cut: Edit Video
 * reads only ComfyUI's folders.
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { clipId?: unknown; project?: unknown } | null
  // What the editor shows, read but not saved (autosave saves it; a save here would refuse its next one).
  const sent = body?.project !== undefined ? sentProject(id, body.project) : null
  if (sent && 'error' in sent) return NextResponse.json({ error: sent.error }, { status: sent.status })
  const project = sent ? sent.project : loadProject(id)?.project
  if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const clip = project.tracks.find((t) => t.kind === 'video')?.clips.find((c) => c.id === body?.clipId)
  const asset = clip && project.assets.find((a) => a.id === clip.assetId)
  if (!clip || !asset) return NextResponse.json({ error: 'That clip is not in the project' }, { status: 404 })
  if (asset.kind !== 'video') return NextResponse.json({ error: 'Edit with AI works on video clips' }, { status: 400 })

  const root = clipRoot('output')
  if (!root) return NextResponse.json({ error: 'ComfyUI’s output folder is not known' }, { status: 500 })
  const file = path.resolve(asset.path)
  const inOutput = insideFolder(file, root)
  if (!inOutput && !isMovieMediaPath(file)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!fs.existsSync(file)) return NextResponse.json({ error: 'This clip’s file is missing' }, { status: 404 })
  const rel = (abs: string) => path.relative(root, abs).split(path.sep).join('/')

  const whole = clip.inSec < WHOLE && clip.outSec > asset.durationSec - WHOLE
  if (inOutput && whole) return NextResponse.json({ file: `${rel(file)} [output]` })

  const { subfolder, filename } = cutOutputName(new Date())
  const out = path.join(root, ...subfolder.split('/'), filename)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  try {
    await runFfmpeg(['-y', '-ss', clip.inSec.toFixed(3), '-i', file, '-t', (clip.outSec - clip.inSec).toFixed(6),
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '14', '-preset', 'medium', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out])
  } catch (e) {
    fs.rmSync(out, { force: true })
    return NextResponse.json({ error: `The clip could not be cut: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 })
  }
  return NextResponse.json({ file: `${rel(out)} [output]` })
}
