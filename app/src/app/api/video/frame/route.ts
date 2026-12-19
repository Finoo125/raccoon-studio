import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { resolveClip } from '@/lib/video/clip-root'
import { buildFrameAtArgs } from '@/lib/video/first-frame'

const execFileAsync = promisify(execFile)

/**
 * Edit Video's Swap face: one frame of a clip at `seconds`, as a PNG at the clip's own size, taken by ffmpeg so a
 * many-minute clip is never decoded whole (see `buildFrameAtArgs`). Same file/URL resolution as first-frame
 * (`resolveClip`). A small JSON body: the proxy's matcher covers this route, so it needs no guard() of its own.
 *
 * Body: `{ filename, subfolder?, type: 'input'|'output', seconds }`.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { seconds?: number } | null
  const clip = resolveClip(body, 'Need { filename, subfolder?, type: input|output, seconds }')
  if ('error' in clip) return NextResponse.json({ error: clip.error }, { status: clip.status })
  const seconds = body?.seconds
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    return NextResponse.json({ error: 'Need seconds: a number' }, { status: 400 })
  }
  const ffmpeg = ffmpegBin()
  try {
    const { stdout } = await execFileAsync(ffmpeg, buildFrameAtArgs(clip.input, seconds),
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })
    if (!stdout.length) return NextResponse.json({ error: 'The clip has no frame there.' }, { status: 422 })
    return new NextResponse(new Uint8Array(stdout), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } })
  } catch (e) {
    return NextResponse.json({ error: friendlyFfmpegError(e, ffmpeg) }, { status: 500 })
  }
}
