import fs from 'fs'
import { NextRequest, NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { buildDetectPictureFacesPrompt, VIDEO_SWAP_NODE } from '@/lib/workflows/video-face-swap'
import { readRenderSettings } from '@/lib/film/batch'
import { buildWindow, editRunParams, faceCheckPrefix, filmEditRequest, runProblem, unswapped, type FilmEditFollowUp } from '@/lib/film/edits'
import { loaderFiles } from '@/lib/film/graph'
import { filmDeps, submitFilmJob } from '@/lib/film/jobs'
import { FILM_API_VERSION } from '@/lib/film/render-request'
import { COMFY_READ_TIMEOUT_MS } from '@/lib/film/installed'
import { clipPath } from '@/lib/video/clip-root'

/** Whether ComfyUI has the face swap Swap person finishes with; null = it did not say (busy, down). */
async function swapInstalled(base: string): Promise<boolean | null> {
  try {
    const res = await fetch(`${base}/object_info/${VIDEO_SWAP_NODE}`, { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
    return res.ok ? !!(await res.json())?.[VIDEO_SWAP_NODE] : null
  } catch {
    return null
  }
}

/**
 * One edit over a run of clips that continue each other (Film Studio's long-video edits): `{ sources, task, words?,
 * picture?, carry?, seed? }` → `201 { job }`, a job of kind `edit` whose `files` are the edited clips, one per source,
 * in order, as each window finishes (`lib/film/edits.ts`). Swap person starts with its face check, as in Edit Video; a job
 * that renders without the swap says why in `warning`.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const r = filmEditRequest(body)
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 })
  const params = editRunParams(r, readRenderSettings()?.params)
  if ('error' in params) return NextResponse.json({ error: params.error }, { status: 400 })
  const problem = await runProblem(r)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })

  const base = getComfyUIBase()
  const id = crypto.randomUUID()
  // A window's source is made before the job exists: a refusal takes it away again.
  const refuse = (error: string, status: number, extra: Record<string, unknown> = {}) => {
    const dir = clipPath('output', 'film', id)
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    return NextResponse.json({ error, ...extra }, { status })
  }
  const first: FilmEditFollowUp = { task: 'edit', params, sources: r.sources, at: 0, ...(r.carry ? { carry: r.carry } : {}) }
  let graph
  let next: FilmEditFollowUp | undefined
  const swaps = r.task === 'swap-person' && r.picture ? await swapInstalled(base) : undefined
  if (swaps === null) return refuse('ComfyUI did not say whether it has the face swap: try again', 502)
  if (swaps) {
    graph = buildDetectPictureFacesPrompt(r.picture!, faceCheckPrefix(id))
    next = { ...first, face: r.picture }
  } else {
    const w = await buildWindow(id, first, base)
    if ('error' in w) return refuse(w.error, 400)
    graph = w.graph
    next = w.next
  }
  const s = await submitFilmJob('edit', graph, {
    api: FILM_API_VERSION, kind: 'edit', request: body, seed: r.seed, models: loaderFiles(graph),
  }, filmDeps(req.signal), next, id, swaps === false ? unswapped('Raccoon’s face swap is not installed in ComfyUI') : undefined)
  if ('job' in s) return NextResponse.json({ job: s.job }, { status: 201 })
  return refuse(s.error, s.status, s.missing ? { missing: s.missing } : {})
}
