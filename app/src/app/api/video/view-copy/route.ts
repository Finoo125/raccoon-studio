import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import path from 'path'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { clipRoot, resolveClip } from '@/lib/video/clip-root'
import { buildViewCopyArgs, pruneViewCopies, viewCopyName } from '@/lib/video/view-copy'

const execFileAsync = promisify(execFile)

/** Copies being made right now, by path: a second request for the same copy waits on the first ffmpeg run. */
const making = new Map<string, Promise<void>>()

/**
 * Edit Video's viewing copy: a light H.264 file for a clip the browser cannot play, written to
 * `<output>/edit-video-view/` (outside the Gallery) and served by /api/video/file. Making one deletes the copies
 * there unused for a week (`pruneViewCopies`). A small JSON body: the proxy's
 * matcher covers this route, so it needs no guard() of its own.
 *
 * Body: `{ filename, subfolder?, type: 'input'|'output' }` -> `{ url }`.
 */
export async function POST(req: NextRequest) {
  const clip = resolveClip(await req.json().catch(() => null), 'Need { filename, subfolder?, type: input|output }')
  if ('error' in clip) return NextResponse.json({ error: clip.error }, { status: clip.status })
  const outRoot = clipRoot('output')
  if (!outRoot) return NextResponse.json({ error: 'The output folder is not known.' }, { status: 500 })
  // Not on this disk: played through ComfyUI's /view, named with no file stamp.
  const stat = clip.file ? fs.statSync(clip.file) : null
  const name = viewCopyName(clip.ref, stat?.size ?? 0, stat?.mtimeMs ?? 0)
  const dir = path.join(outRoot, 'edit-video-view')
  const finalPath = path.join(dir, name)
  const url = '/api/video/file?' + new URLSearchParams({ type: 'output', subfolder: 'edit-video-view', filename: name })
  if (fs.existsSync(finalPath)) {
    // Touched on every reuse, so pruneViewCopies only ever takes copies nobody has opened for a week.
    try { const now = new Date(); fs.utimesSync(finalPath, now, now) } catch { /* the copy still serves */ }
    return NextResponse.json({ url })
  }

  const input = clip.input
  const ffmpeg = ffmpegBin()
  let run = making.get(finalPath)
  if (!run) {
    const part = path.join(dir, name.replace(/\.mp4$/, '.part.mp4'))
    run = (async () => {
      fs.mkdirSync(dir, { recursive: true })
      pruneViewCopies(dir)
      try {
        await execFileAsync(ffmpeg, buildViewCopyArgs(input, part), { timeout: 30 * 60_000 })
        fs.renameSync(part, finalPath)
      } catch (e) {
        fs.rmSync(part, { force: true })
        throw e
      }
    })().finally(() => making.delete(finalPath))
    making.set(finalPath, run)
  }
  try {
    await run
    return NextResponse.json({ url })
  } catch (e) {
    return NextResponse.json({ error: friendlyFfmpegError(e, ffmpeg) }, { status: 500 })
  }
}
