import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { resolveClip } from '@/lib/video/clip-root'
import { buildFirstFrameArgs, firstFrameSizeOk } from '@/lib/video/first-frame'

const execFileAsync = promisify(execFile)

/**
 * Edit Video's "Edit the first frame" (Follow an edited frame): frame 0 of a clip at the render size, as a PNG, decoded
 * as the render's loader decodes it (see `lib/video/first-frame.ts`). ffmpeg reads the file itself when the app knows
 * ComfyUI's folders, else ComfyUI's own `/view` URL, as Cut and the probe do (`resolveClip`). A small JSON body: the
 * proxy's matcher covers this route, so it needs no guard() of its own.
 *
 * Body: `{ filename, subfolder?, type: 'input'|'output', width, height }`.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { width?: number; height?: number } | null
  const clip = resolveClip(body, 'Need { filename, subfolder?, type: input|output, width, height }')
  if ('error' in clip) return NextResponse.json({ error: clip.error }, { status: clip.status })
  const { width, height } = body ?? {}
  if (typeof width !== 'number' || typeof height !== 'number' || !firstFrameSizeOk(width, height)) {
    return NextResponse.json({ error: 'Need a render size: whole pixels, 32–4096 a side' }, { status: 400 })
  }
  const ffmpeg = ffmpegBin()
  try {
    const { stdout } = await execFileAsync(ffmpeg, buildFirstFrameArgs(clip.input, width, height),
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })
    if (!stdout.length) return NextResponse.json({ error: 'The clip has no first frame to take.' }, { status: 422 })
    return new NextResponse(new Uint8Array(stdout), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } })
  } catch (e) {
    return NextResponse.json({ error: friendlyFfmpegError(e, ffmpeg) }, { status: 500 })
  }
}
