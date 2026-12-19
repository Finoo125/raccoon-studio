import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { isMovieMediaPath } from '@/lib/movies/projects'
import { assertEntitled } from '@/lib/addons/guard'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { buildFrameAtArgs } from '@/lib/video/first-frame'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

const execFileAsync = promisify(execFile)

/** One frame of a project's clip at `t` seconds (PNG, the clip's own size): the light editor's trim view of a cut. */
export async function GET(req: NextRequest) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const raw = req.nextUrl.searchParams.get('path')
  const t = Number(req.nextUrl.searchParams.get('t') ?? NaN)
  if (!raw || !Number.isFinite(t) || t < 0) return NextResponse.json({ error: 'Need path and t (seconds)' }, { status: 400 })
  const filePath = path.resolve(raw)
  if (!isMovieMediaPath(filePath)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const ffmpeg = ffmpegBin()
  try {
    const { stdout } = await execFileAsync(ffmpeg, buildFrameAtArgs(filePath, t), { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })
    if (!stdout.length) return NextResponse.json({ error: 'The clip has no frame there.' }, { status: 422 })
    return new NextResponse(new Uint8Array(stdout), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' } })
  } catch (e) {
    return NextResponse.json({ error: friendlyFfmpegError(e, ffmpeg) }, { status: 500 })
  }
}
