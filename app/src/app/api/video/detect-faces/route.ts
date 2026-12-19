import { guardedPost } from '@/lib/ai-writers/gpu-turn'
import { NextRequest, NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { buildDetectPictureFacesPrompt, MAX_SWAP_CHARACTERS } from '@/lib/workflows/video-face-swap'

const safeName = (v: unknown): v is string =>
  typeof v === 'string' && !!v && v.length <= 255 && !v.includes('..') && !/^[\\/]/.test(v) && !v.includes(':')

/**
 * The face check on an input/ picture (Swap person's Person picture, Swap face's frame), queued and answered with its
 * prompt id; the page reads the result off /history. Posted straight to ComfyUI at the FRONT of the queue like the
 * describer and Follow it: NOT through postPrompt, which flushes every model after an H3 job and would unload the edit
 * model for a one-second detection.
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as { image?: unknown; namePrefix?: unknown; maxFaces?: unknown; minScore?: unknown } | null
  const maxFaces = b?.maxFaces ?? 1
  const minScore = b?.minScore ?? 0.5
  if (!b || !safeName(b.image) || !safeName(b.namePrefix) || !Number.isInteger(maxFaces) || (maxFaces as number) < 1
    || (maxFaces as number) > MAX_SWAP_CHARACTERS || typeof minScore !== 'number' || minScore < 0 || minScore > 1) {
    return NextResponse.json({ error: 'Send { image, namePrefix, maxFaces?, minScore? }' }, { status: 400 })
  }
  try {
    const res = await guardedPost(`${getComfyUIBase()}/prompt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: buildDetectPictureFacesPrompt(b.image, b.namePrefix, { maxFaces: maxFaces as number, minScore }),
        client_id: 'raccoon-detect', front: true,
      }),
    })
    const out = await res.json().catch(() => ({})) as { prompt_id?: string; node_errors?: Record<string, unknown> }
    if (!res.ok || !out.prompt_id || Object.keys(out.node_errors ?? {}).length) {
      return NextResponse.json({ error: typeof (out as { error?: unknown }).error === 'string' ? (out as { error: string }).error : 'ComfyUI refused the face check', detail: out }, { status: 502 })
    }
    return NextResponse.json({ prompt_id: out.prompt_id })
  } catch (e) {
    return NextResponse.json({ error: 'ComfyUI unreachable', detail: String(e) }, { status: 502 })
  }
}
