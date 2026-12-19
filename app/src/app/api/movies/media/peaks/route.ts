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
  if (what === 'envelope') return NextResponse.json({ envelope: await envelopeFor(filePath) }, { headers: { 'Cache-Control': 'private, max-age=3600' } })
  if (what === 'beats') return NextResponse.json({ beats: await beatsFor(filePath) }, { headers: { 'Cache-Control': 'private, max-age=3600' } })
  // 40 a second for 10 minutes; a longer file gets fewer a second (the timeline slices by the real rate).
  const buckets = Math.min(24000, Math.max(1, Math.round(Number(req.nextUrl.searchParams.get('buckets')) || 400)))
  return NextResponse.json({ peaks: await peaksFor(filePath, buckets) }, { headers: { 'Cache-Control': 'private, max-age=3600' } })
}
