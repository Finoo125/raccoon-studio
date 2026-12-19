import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { promisify } from 'util'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { assertEntitled } from '@/lib/addons/guard'
import { loadProject, sentProject } from '@/lib/movies/projects'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { channelStats, fitMatch } from '@/lib/video-edit/colour-match'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

/**
 * Colour match (spec §4.1): the editor sends what it shows (saved first, like the export) and which clip is the
 * reference; every other named clip gets the `gain · v + offset` that gives it the reference's per-channel mean and
 * spread, measured on five frames spread over each clip's trim, 160 px wide. Four clips are measured at a time, and the
 * work stops when the editor stops waiting (minors round, review #16: a long film was 5 ffmpegs a clip, one by one, to the
 * end).
 */

type Ctx = { params: Promise<{ id: string }> }
const run = promisify(execFile)
const WIDTH = 160
const FRAMES = 5

async function sample(asset: MovieAsset, clip: MovieClip, signal: AbortSignal): Promise<Uint8Array> {
  const bin = ffmpegBin()
  const times = asset.kind === 'image' ? [0] : Array.from({ length: FRAMES }, (_, k) => clip.inSec + ((k + 0.5) / FRAMES) * (clip.outSec - clip.inSec))
  const parts: Uint8Array[] = []
  for (const t of times) {
    signal.throwIfAborted()
    try {
      const { stdout } = await run(bin, ['-v', 'error', ...(asset.kind === 'image' ? [] : ['-ss', String(t)]), '-i', asset.path, '-frames:v', '1',
        '-vf', `scale=${WIDTH}:-2:in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int+full_chroma_inp`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { encoding: 'buffer', maxBuffer: 16 << 20, signal })
      parts.push(new Uint8Array(stdout))
    } catch (e) {
      signal.throwIfAborted()
      throw new Error(friendlyFfmpegError(e, bin))
    }
  }
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  parts.reduce((at, p) => { all.set(p, at); return at + p.length }, 0)
  return all
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { project?: unknown; referenceClipId?: unknown; clipIds?: unknown } | null
  // What the editor shows, read but not saved (autosave saves it; a save here would refuse its next one).
  const sent = body?.project !== undefined ? sentProject(id, body.project) : null
  if (sent && 'error' in sent) return NextResponse.json({ error: sent.error }, { status: sent.status })
  const project = sent ? sent.project : loadProject(id)?.project
  if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const clips = project.tracks.find((t) => t.kind === 'video')?.clips ?? []
  const byId = new Map(clips.map((c) => [c.id, c]))
  const assetOf = (c: MovieClip) => project.assets.find((a) => a.id === c.assetId && !a.offline)
  const ref = byId.get(String(body?.referenceClipId))
  if (!ref || !assetOf(ref)) return NextResponse.json({ error: 'Pick a clip on the video track to match to' }, { status: 400 })
  const targets = (Array.isArray(body?.clipIds) ? body.clipIds : []).map((x) => byId.get(String(x))).filter((c): c is MovieClip => !!c && c.id !== ref.id)
  const signal = req.signal
  try {
    const refStats = channelStats(await sample(assetOf(ref)!, ref, signal))
    const matches: Record<string, ReturnType<typeof fitMatch>> = {}
    const todo = targets.filter((c) => assetOf(c))
    for (let k = 0; k < todo.length; k += 4) {
      await Promise.all(todo.slice(k, k + 4).map(async (c) => { matches[c.id] = fitMatch(refStats, channelStats(await sample(assetOf(c)!, c, signal))) }))
    }
    return NextResponse.json({ matches })
  } catch (e) {
    if (signal.aborted) return new NextResponse(null, { status: 499 }) // nobody is waiting for it
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
