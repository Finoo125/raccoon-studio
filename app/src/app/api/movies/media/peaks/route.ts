import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import { isMovieMediaPath } from '@/lib/movies/projects'
import { assertEntitled } from '@/lib/addons/guard'
import { beatsFor, envelopeFor, peaksFor } from '@/lib/video-edit/media-cache'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

/**
 * A file's sound, measured for the timeline: `{ peaks }` (its waveform, one 0..255 value per bucket), or with
 * `what=envelope` `{ envelope }` (dBFS per 50 ms, for "Quieter when people talk"), or with `what=beats` `{ beats }`
 * (seconds, for Show beats).
 */
export async function GET(req: NextRequest) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const raw = req.nextUrl.searchParams.get('path')
  if (!raw) return NextResponse.json({ error: 'Missing path' }, { status: 400 })
  const filePath = path.resolve(raw)
  if (!isMovieMediaPath(filePath)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const what = req.nextUrl.searchParams.get('what')
  try {
    return NextResponse.json(await measure(filePath, what, req), { headers: { 'Cache-Control': 'private, max-age=3600' } })
  } catch (err) {
    // Not kept by the browser: an empty answer would read as silence for an hour (B-14).
    console.warn(`[peaks] ${filePath}:`, err instanceof Error ? err.message : err)
    return NextResponse.json({ error: `The sound of ${path.basename(filePath)} could not be read` }, { status: 500 })
  }
}

async function measure(filePath: string, what: string | null, req: NextRequest) {
  if (what === 'envelope') return { envelope: await envelopeFor(filePath) }
  if (what === 'beats') return { beats: await beatsFor(filePath) }
  // 40 a second for 10 minutes; a longer file gets fewer a second (the timeline slices by the real rate).
  const buckets = Math.min(24000, Math.max(1, Math.round(Number(req.nextUrl.searchParams.get('buckets')) || 400)))
  return { peaks: await peaksFor(filePath, buckets) }
}
