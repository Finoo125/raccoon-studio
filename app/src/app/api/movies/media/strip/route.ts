import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import { isMovieMediaPath } from '@/lib/movies/projects'
import { assertEntitled } from '@/lib/addons/guard'
import { probeMedia, readableSec } from '@/lib/movies/ffprobe'
import { stripFor } from '@/lib/video-edit/media-cache'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

/** A strip of `n` thumbnail frames side by side (JPEG, `h` px tall) for a clip on the timeline. */
export async function GET(req: NextRequest) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const raw = req.nextUrl.searchParams.get('path')
  if (!raw) return NextResponse.json({ error: 'Missing path' }, { status: 400 })
  const filePath = path.resolve(raw)
  if (!isMovieMediaPath(filePath)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const n = Math.min(32, Math.max(1, Math.round(Number(req.nextUrl.searchParams.get('n')) || 8)))
  const h = Math.min(240, Math.max(16, Math.round(Number(req.nextUrl.searchParams.get('h')) || 60)))
  try {
    // As long as the asset is (a cut-off clip's frames end early, and a strip over its header's length came out blank).
    const durationSec = await readableSec(filePath, await probeMedia(filePath))
    const jpg = await stripFor(filePath, durationSec, n, h)
    return new NextResponse(new Uint8Array(jpg), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' } })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}
