import { guardedPost } from '@/lib/ai-writers/gpu-turn'
import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { followGraph } from '@/lib/workflows/edit-follow'
import { samCheckpoint } from '@/lib/workflows/edit-select'
import { clipPlayUrl, editSourceRef } from '@/lib/video/edit-source'
import { maskShares } from '@/lib/video/mask-share'
import { MAX_MARK_KEYS, type MarkKey, type MarkTrack } from '@/lib/video/edit-marks'

const POLL_MS = 1000
/** A 15 s clip is 360 frames, followed forwards and backwards from every key. */
const TIMEOUT_MS = 10 * 60_000

interface FollowBody { clip: string; width: number; height: number; frames: number; keys: MarkKey[]; follow: boolean; signature: string }

const safeName = (v: unknown): v is string =>
  typeof v === 'string' && !!v && v.length <= 255 && !v.includes('..') && !/^[\\/]/.test(v) && !v.includes(':')
const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max

function parse(body: unknown): FollowBody | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const clip = typeof b.clip === 'string' ? b.clip.replace(/ \[output\]$/, '') : null
  if (!safeName(clip)) return null
  try { editSourceRef(b.clip as string) } catch { return null }
  if (!int(b.width, 32, 4096) || !int(b.height, 32, 4096) || !int(b.frames, 1, 4000)) return null
  if (typeof b.follow !== 'boolean' || typeof b.signature !== 'string') return null
  const keys = b.keys
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_MARK_KEYS) return null
  const ok = keys.every((k) => k && int(k.frame, 0, (b.frames as number) - 1) && safeName(k.image) && safeName(k.mask))
  return ok ? (b as unknown as FollowBody) : null
}

type Saved = { gifs?: { filename: string; subfolder?: string; type?: string }[] }

/** Takes a follow back: out of the queue while it waits, interrupted BY ITS ID while it runs (no other render is hit). */
async function takeBack(base: string, promptId: string): Promise<void> {
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => undefined)
  await post('/queue', { delete: [promptId] })
  await post('/interrupt', { prompt_id: promptId })
}

/**
 * Edit Video's Follow it (spec 2026-11-29-edit-video-mark-area-design.md): follows the keys' marks through the
 * clip at its render size and answers the mask clip, its overlay and the marked share per frame. Like Click to
 * select it posts straight to ComfyUI at the front of the queue, never through postPrompt (the shared submit would
 * flush the edit model). Past its time, or once the browser has gone, it takes itself back (`takeBack`).
 */
export async function POST(req: NextRequest) {
  const input = parse(await req.json().catch(() => null))
  if (!input) {
    return NextResponse.json({ error: `Send { clip, width, height, frames, keys (1–${MAX_MARK_KEYS}), follow, signature }` }, { status: 400 })
  }
  const base = getComfyUIBase()
  try {
    let ckpt: string | null = null
    if (input.follow) {
      const info = await fetch(`${base}/object_info/CheckpointLoaderSimple`, { cache: 'no-store' }).then((r) => r.json())
      ckpt = samCheckpoint((info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] as string[] | undefined) ?? [])
      if (!ckpt) return NextResponse.json({ error: 'Follow it needs a SAM 3 model', missing: 'sam3' }, { status: 409 })
    }
    const graph = followGraph({ ...input, ckpt, name: randomUUID().slice(0, 12) })
    const res = await guardedPost(`${base}/prompt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: graph, client_id: 'raccoon-follow', front: true }),
    })
    const out = await res.json() as { prompt_id?: string; node_errors?: Record<string, unknown> }
    if (!res.ok || !out.prompt_id || Object.keys(out.node_errors ?? {}).length) {
      return NextResponse.json({ error: typeof (out as { error?: unknown }).error === 'string' ? (out as { error: string }).error : 'ComfyUI refused to follow the mark', detail: out }, { status: 502 })
    }

    const until = Date.now() + TIMEOUT_MS
    for (;;) {
      // The browser went away (tab closed, page left): nobody will read this follow.
      if (req.signal.aborted) {
        await takeBack(base, out.prompt_id)
        return new NextResponse(null, { status: 499 })
      }
      const h = await fetch(`${base}/history/${out.prompt_id}`, { cache: 'no-store' }).then((r) => r.json())
      const job = h?.[out.prompt_id] as { status?: { status_str?: string }; outputs?: Record<string, Saved> } | undefined
      if (job?.status?.status_str === 'error') return NextResponse.json({ error: 'Following the mark failed in ComfyUI' }, { status: 502 })
      const lossless = job?.outputs?.['f:lossless']?.gifs?.[0]
      const overlay = job?.outputs?.['f:overlay']?.gifs?.[0]
      if (lossless && overlay) {
        const at = (f: { filename: string; subfolder?: string }) => `${f.subfolder ? `${f.subfolder}/` : ''}${f.filename} [output]`
        const file = at(lossless)
        const track: MarkTrack = { file, overlay: clipPlayUrl(at(overlay)), shares: await maskShares(file, input.width, input.height), signature: input.signature }
        return NextResponse.json({ track })
      }
      if (Date.now() > until) {
        const q = await fetch(`${base}/queue`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null) as { queue_running?: unknown[][] } | null
        const ran = !!q?.queue_running?.some((item) => item[1] === out.prompt_id)
        await takeBack(base, out.prompt_id)
        return NextResponse.json({
          error: ran
            ? 'Following the mark took too long: try it with fewer marked frames'
            : 'ComfyUI is busy with a long render: try again when it is done',
        }, { status: 504 })
      }
      await new Promise((r) => setTimeout(r, POLL_MS))
    }
  } catch (e) {
    return NextResponse.json({ error: `ComfyUI is not reachable: ${(e as Error).message}` }, { status: 502 })
  }
}
