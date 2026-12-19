import { NextRequest, NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { minimaxH3Workflow, h3EditFrames } from '@/lib/workflows/minimax-h3'
import { editBlockReason } from '@/lib/video/edit-source'
import { probeEditSource } from '@/lib/video/probe-source'
import { filmRenderParams, FILM_API_VERSION } from '@/lib/film/render-request'
import { loaderFiles } from '@/lib/film/graph'
import { filmDeps, submitFilmJob } from '@/lib/film/jobs'
import { prismCompactNow } from '@/lib/film/installed'

/**
 * One H3 render for a film: text, start/end frame, references with roles,
 * keyframes, Continue (`continueFrom`) or Edit. Built by Raccoon's own builder
 * (reference order, face cropping, binding all included), rendered unfinished,
 * saved under output/film/<jobId>/. Answers `201 { job }`.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const parsed = filmRenderParams(body)
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const params = parsed.params

  if (params.mode === 'edit') {
    // Validated against FILM_PATH, so it always has a folder.
    const source = String(body!.editSource)
    const cut = source.lastIndexOf('/')
    const url = `${getComfyUIBase()}/view?${new URLSearchParams({ filename: source.slice(cut + 1), subfolder: source.slice(0, cut), type: 'output' })}`
    try {
      const p = await probeEditSource(url)
      if ('error' in p) return NextResponse.json({ error: p.error }, { status: 400 })
      Object.assign(params, { editSourceWidth: p.width, editSourceHeight: p.height, editSourceFrames: p.frames, editSourceHasAudio: p.hasAudio })
    } catch (e) {
      // ffprobe reads the clip through ComfyUI: with ComfyUI down that is a 502 (retry later),
      // not a bad request Film Studio would drop for good.
      const up = await fetch(`${getComfyUIBase()}/queue`, { cache: 'no-store' }).then((r) => r.ok, () => false)
      return up
        ? NextResponse.json({ error: `Could not read the clip: ${(e as Error).message}` }, { status: 400 })
        : NextResponse.json({ error: 'ComfyUI is not reachable' }, { status: 502 })
    }
    // The app's own message names its Cut task, which Film Studio does not have.
    const frames = params.editSourceFrames ?? 0
    if (frames && h3EditFrames(frames) === null) {
      return NextResponse.json({ error: `This clip is ${(frames / 24).toFixed(1)} s; an edit takes up to 15 s. Trim it first.` }, { status: 400 })
    }
    const blocked = editBlockReason(params)
    if (blocked) return NextResponse.json({ error: blocked }, { status: 400 })
  }

  if (params.h3Checkpoint === 'prism') params.prismCompact = await prismCompactNow(getComfyUIBase())

  let graph
  try {
    graph = minimaxH3Workflow.buildPrompt(params)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
  const r = await submitFilmJob('render', graph, {
    api: FILM_API_VERSION, kind: 'render', request: body, seed: params.seed, models: loaderFiles(graph),
  }, filmDeps(req.signal))
  if ('job' in r) return NextResponse.json({ job: r.job }, { status: 201 })
  return NextResponse.json({ error: r.error, ...(r.missing ? { missing: r.missing } : {}) }, { status: r.status })
}
