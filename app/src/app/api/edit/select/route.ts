import { guardedPost } from '@/lib/ai-writers/gpu-turn'
import { NextRequest, NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { selectGraph, samCheckpoint, type SelectPoint } from '@/lib/workflows/edit-select'

const MAX_POINTS = 16
const POLL_MS = 500
const TIMEOUT_MS = 90_000

function parse(body: unknown): { image: string; points: SelectPoint[] } | null {
  if (!body || typeof body !== 'object') return null
  const { image, points } = body as { image?: unknown; points?: unknown }
  if (typeof image !== 'string' || !image || image.length > 255 || image.includes('..') || /^[\\/]/.test(image) || image.includes(':')) return null
  if (!Array.isArray(points) || points.length === 0 || points.length > MAX_POINTS) return null
  const ok = points.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && typeof p.positive === 'boolean')
  return ok ? { image, points: points as SelectPoint[] } : null
}

/**
 * Click to select on Edit Image (spec 2026-11-24 part 2): SAM 3 on the clicked points of picture 1, answered
 * with the mask's temp view URL. Posts straight to ComfyUI's /prompt, NOT through postPrompt: the shared
 * submit flushes every model when the model set changes, so a click would unload the edit model and the
 * next edit would pay a full reload. It goes to the FRONT of the queue, so it waits only for the render
 * already running (an edit is ~9–70 s), never for the versions queued behind it; still waiting after
 * 90 s, it takes itself back out of the queue.
 */
export async function POST(req: NextRequest) {
  const input = parse(await req.json().catch(() => null))
  if (!input) return NextResponse.json({ error: 'Send { image, points: [{ x, y, positive }] } (1–16 points)' }, { status: 400 })
  const base = getComfyUIBase()
  try {
    const info = await fetch(`${base}/object_info/CheckpointLoaderSimple`, { cache: 'no-store' }).then((r) => r.json())
    const ckpt = samCheckpoint((info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] as string[] | undefined) ?? [])
    if (!ckpt) return NextResponse.json({ error: 'Click to select needs a SAM 3 model', missing: 'sam3' }, { status: 409 })

    const res = await guardedPost(`${base}/prompt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: selectGraph(input.image, ckpt, input.points), client_id: 'raccoon-select', front: true }),
    })
    const out = await res.json() as { prompt_id?: string; node_errors?: Record<string, unknown> }
    if (!res.ok || !out.prompt_id || Object.keys(out.node_errors ?? {}).length) {
      return NextResponse.json({ error: typeof (out as { error?: unknown }).error === 'string' ? (out as { error: string }).error : 'ComfyUI refused the selection', detail: out }, { status: 502 })
    }

    const until = Date.now() + TIMEOUT_MS
    for (;;) {
      const h = await fetch(`${base}/history/${out.prompt_id}`, { cache: 'no-store' }).then((r) => r.json())
      const job = h?.[out.prompt_id] as { status?: { status_str?: string }; outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }> } | undefined
      if (job?.status?.status_str === 'error') return NextResponse.json({ error: 'SAM 3 failed in ComfyUI' }, { status: 502 })
      const img = job?.outputs?.['s:out']?.images?.[0]
      if (img) {
        const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder ?? '', type: img.type ?? 'temp' })
        return NextResponse.json({ url: `/api/comfyui/view?${q}` })
      }
      if (Date.now() > until) {
        await fetch(`${base}/queue`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delete: [out.prompt_id] }),
        }).catch(() => undefined)
        return NextResponse.json({ error: 'ComfyUI is busy with a long render: try again when it is done' }, { status: 504 })
      }
      await new Promise((r) => setTimeout(r, POLL_MS))
    }
  } catch (e) {
    return NextResponse.json({ error: `ComfyUI is not reachable: ${(e as Error).message}` }, { status: 502 })
  }
}
