import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import path from 'path'
import { getSettings } from '@/lib/settings/settings'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { buildCutArgs, cutLength, cutOutputName } from '@/lib/video/cut'
import { clipPath } from '@/lib/video/clip-root'

const execFileAsync = promisify(execFile)
const OUTPUT_DIR = process.env.COMFYUI_OUTPUT_DIR ?? ''

/**
 * Edit Video's Cut: save a part of a clip as a new gallery clip (24 fps, its own
 * size and sound), which becomes the next History step. ffmpeg reads the file
 * itself when the app knows ComfyUI's folders (no running ComfyUI needed, and none
 * of its `/view` stalls), else ComfyUI's own `/view` URL, as the probe route does. Free, like every Edit Video task. The proxy's
 * matcher covers this route (a small JSON body), so it needs no guard() of its own.
 *
 * Body: `{ filename, subfolder?, type: 'input'|'output', startSec, frames }`, where
 * `frames` is already a length an edit renders in full (`cutLength`).
 */
export async function POST(req: NextRequest) {
  if (!OUTPUT_DIR) return NextResponse.json({ error: 'COMFYUI_OUTPUT_DIR not configured' }, { status: 500 })
  const body = (await req.json().catch(() => null)) as
    { filename?: string; subfolder?: string; type?: string; startSec?: number; frames?: number } | null
  const { filename, subfolder = '', type, startSec, frames } = body ?? {}
  // Every path segment of both, either separator — a `..` anywhere is refused
  // before a command line is ever built.
  if (!filename || (type !== 'input' && type !== 'output') || `${subfolder}/${filename}`.split(/[\\/]/).some((p) => p === '..')) {
    return NextResponse.json({ error: 'Need { filename, subfolder?, type: input|output, startSec, frames }' }, { status: 400 })
  }
  if (typeof startSec !== 'number' || !(startSec >= 0) || typeof frames !== 'number' || cutLength(frames) !== frames) {
    return NextResponse.json({ error: 'Need startSec >= 0 and a frame count an edit renders in full' }, { status: 400 })
  }
  // The output folder is the app's own setting; the input folder is only a guess (beside it), wrong wherever the
  // output folder was moved (the wiki sandbox). So a gallery clip not on disk is gone, an upload not found is
  // simply asked of ComfyUI, which knows its own input folder.
  const guess = clipPath(type, subfolder, filename)
  const file = guess && fs.existsSync(guess) ? guess : null
  if (!file && guess && type === 'output') return NextResponse.json({ error: 'This clip is gone from the Gallery.' }, { status: 404 })
  const input = file ?? `${getSettings().comfyuiBaseUrl.replace(/\/$/, '')}/view?${new URLSearchParams({ filename, subfolder, type })}`
  const out = cutOutputName(new Date())
  const outDir = path.join(path.resolve(OUTPUT_DIR), out.subfolder)
  fs.mkdirSync(outDir, { recursive: true })

  const outPath = path.join(outDir, out.filename)
  const ffmpeg = ffmpegBin()
  try {
    // 15 s of video encodes in seconds; a read that hangs must not leave "Cutting…" up for good.
    await execFileAsync(ffmpeg, buildCutArgs(input, startSec, frames, outPath), { timeout: 5 * 60_000 })
  } catch (e) {
    // A half-written mp4 would show in the gallery as a broken clip.
    fs.rmSync(outPath, { force: true })
    return NextResponse.json({ error: friendlyFfmpegError(e, ffmpeg) }, { status: 500 })
  }
  return NextResponse.json({ filename: out.filename, subfolder: out.subfolder, type: 'output', frames })
}
