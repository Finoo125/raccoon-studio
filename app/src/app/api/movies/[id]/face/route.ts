import { guardedPost } from '@/lib/ai-writers/gpu-turn'
import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import { randomUUID } from 'node:crypto'
import { assertEntitled } from '@/lib/addons/guard'
import { isMovieMediaPath } from '@/lib/movies/projects'
import { displaySize, probeMedia } from '@/lib/movies/ffprobe'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { clipPath } from '@/lib/video/clip-root'
import { samCheckpoint } from '@/lib/workflows/edit-select'
import { faceGraph } from '@/lib/workflows/video-edit-face'
import { maskBoxes } from '@/lib/video-edit/face-mask'
import { facePart, facePath, faceRate } from '@/lib/video-edit/face-path'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

const POLL_MS = 1000
const TIMEOUT_MS = 10 * 60_000
/** SAM reads the clip at this long side (Results #6 ran at the clips' own 800–1216 px; 640 keeps a face well found). */
const LONG_SIDE = 640

type Saved = { gifs?: { filename: string; subfolder?: string; type?: string }[] }

/** Takes the job back: out of the queue while it waits, interrupted by its id while it runs (no other render is hit). */
async function takeBack(base: string, promptId: string): Promise<void> {
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => undefined)
  await post('/queue', { delete: [promptId] })
  await post('/interrupt', { prompt_id: promptId })
}

/**
 * Video Editing's Follow the face (spec §4.6): SAM 3.1 finds and follows the face through a clip on ComfyUI, and the
 * answer is the smoothed path of its centre ({ path }, media time, fractions of the upright picture). Of a long file only
 * the part in the film is read (`fromSec`, `toSec`; `facePart`), a long part at fewer frames a second. Like Edit Video's
 * Follow it, it posts straight to ComfyUI at the front of the queue (never `postPrompt`, which would flush its models),
 * and takes itself back past its time or once the browser has gone.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  await params
  const body = (await req.json().catch(() => null)) as { path?: unknown; fromSec?: unknown; toSec?: unknown } | null
  const file = body?.path
  if (typeof file !== 'string' || file.length > 1024 || !isMovieMediaPath(file)) {
    return NextResponse.json({ error: 'Send { path } of a clip in a project or the output folder' }, { status: 400 })
  }
  const base = getComfyUIBase()
  try {
    const info = await fetch(`${base}/object_info/CheckpointLoaderSimple`, { cache: 'no-store' }).then((r) => r.json())
    const ckpt = samCheckpoint((info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] as string[] | undefined) ?? [])
    if (!ckpt) return NextResponse.json({ error: 'Follow the face needs SAM 3.1', missing: 'sam' }, { status: 409 })
    const probe = await probeMedia(file)
    // The upright size: VHS hands over upright frames, and with both sizes set it crops to them (a phone clip stored
    // 1920×1080 with a 90° turn read as a landscape band of the upright picture, review #7).
    const { width, height } = displaySize(probe)
    if (!width || !height) return NextResponse.json({ error: 'This file has no picture to find a face in' }, { status: 400 })
    const scale = LONG_SIDE / Math.max(width, height)
    const size = { w: Math.round((width * scale) / 2) * 2, h: Math.round((height * scale) / 2) * 2 }
    const part = facePart(probe.durationSec, body?.fromSec, body?.toSec)
    const whole = part.fromSec === 0 && part.toSec === probe.durationSec
    const fps = probe.fps ?? 24
    const rate = faceRate(part.toSec - part.fromSec, fps)
    const skip = Math.floor(part.fromSec * rate)
    const graph = faceGraph(file, ckpt, `video-editing-faces/${randomUUID().slice(0, 12)}`, size, {
      rate: rate < fps ? rate : 0, skip, count: whole ? 0 : Math.ceil((part.toSec - part.fromSec) * rate),
    })
    const res = await guardedPost(`${base}/prompt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: graph, client_id: 'raccoon-face', front: true }),
    })
    const out = await res.json() as { prompt_id?: string; node_errors?: Record<string, unknown> }
    if (!res.ok || !out.prompt_id || Object.keys(out.node_errors ?? {}).length) {
      return NextResponse.json({ error: typeof (out as { error?: unknown }).error === 'string' ? (out as { error: string }).error : 'ComfyUI refused to look for the face', detail: out }, { status: 502 })
    }
    const until = Date.now() + TIMEOUT_MS
    for (;;) {
      if (req.signal.aborted) {
        await takeBack(base, out.prompt_id)
        return new NextResponse(null, { status: 499 })
      }
      const h = await fetch(`${base}/history/${out.prompt_id}`, { cache: 'no-store' }).then((r) => r.json())
      const job = h?.[out.prompt_id] as { status?: { status_str?: string }; outputs?: Record<string, Saved> } | undefined
      if (job?.status?.status_str === 'error') return NextResponse.json({ error: 'Finding the face failed in ComfyUI' }, { status: 502 })
      const saved = job?.outputs?.['face:save']?.gifs?.[0]
      if (saved) {
        const local = clipPath('output', saved.subfolder ?? '', saved.filename)
        const src = local && fs.existsSync(local)
          ? local
          : `${base}/view?${new URLSearchParams({ filename: saved.filename, subfolder: saved.subfolder ?? '', type: saved.type ?? 'output' })}`
        const path = facePath(await maskBoxes(src, size.w, size.h), rate).map((p) => ({ ...p, atSec: p.atSec + skip / rate }))
        if (local) fs.rmSync(local, { force: true })
        return path.length ? NextResponse.json({ path }) : NextResponse.json({ error: 'No face found in this clip' }, { status: 422 })
      }
      if (Date.now() > until) {
        await takeBack(base, out.prompt_id)
        return NextResponse.json({ error: 'ComfyUI is busy with a long render: try again when it is done' }, { status: 504 })
      }
      await new Promise((r) => setTimeout(r, POLL_MS))
    }
  } catch (e) {
    return NextResponse.json({ error: `ComfyUI is not reachable: ${(e as Error).message}` }, { status: 502 })
  }
}
