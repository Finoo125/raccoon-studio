import { NextRequest, NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { VIDEO_SWAP_NODE } from '@/lib/workflows/video-face-swap'
import { filmFaceSwapGraph, filmFaceSwapRequest, FILM_SWAP_MODEL } from '@/lib/film/face-swap'
import { COMFY_READ_TIMEOUT_MS } from '@/lib/film/installed'
import { filmDeps, submitFilmJob } from '@/lib/film/jobs'
import { FILM_API_VERSION } from '@/lib/film/render-request'

/** People's faces swapped onto a finished take: `{ clip, faces }` (`lib/film/face-swap.ts`) → `201 { job }`, its one file the new clip. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const r = filmFaceSwapRequest(body)
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 })
  let info: unknown
  try {
    const res = await fetch(`${getComfyUIBase()}/object_info/${VIDEO_SWAP_NODE}`, { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`/object_info answered ${res.status}`)
    info = await res.json()
  } catch (e) {
    return NextResponse.json({ error: `ComfyUI is not reachable: ${(e as Error).message}` }, { status: 502 })
  }
  const g = filmFaceSwapGraph(r, info)
  if ('error' in g) return NextResponse.json(g, { status: 409 })
  const s = await submitFilmJob('face-swap', g.graph, { api: FILM_API_VERSION, kind: 'face-swap', request: body, models: [FILM_SWAP_MODEL] }, filmDeps(req.signal))
  if ('job' in s) return NextResponse.json({ job: s.job }, { status: 201 })
  return NextResponse.json({ error: s.error, ...(s.missing ? { missing: s.missing } : {}) }, { status: s.status })
}
