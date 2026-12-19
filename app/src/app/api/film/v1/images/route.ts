import { NextRequest, NextResponse } from 'next/server'
import type { GenerationParams } from '@/types/workflow'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { getSettings } from '@/lib/settings/settings'
import { detectHardware } from '@/lib/hardware'
import { getWorkflow } from '@/lib/workflows'
import { buildPictureFaceSwapPrompt, buildPictureUpscalePrompt } from '@/lib/workflows/picture-tools'
import { FILM_API_VERSION, FILM_PATH } from '@/lib/film/render-request'
import { readInstalled } from '@/lib/film/installed'
import { familiesIn } from '@/lib/models/model-families'
import { pickEngine } from '@/lib/film/image-tasks'
import { filmImagePlan, filmImageRequestProblem, type FilmImagePlan } from '@/lib/film/image-request'
import { removeFilmGrain } from '@/lib/workflows/film-grain'
import { appendKreaPolish, KREA_POLISH } from '@/lib/workflows/krea-polish'
import { loaderFiles } from '@/lib/film/graph'
import { filmDeps, submitFilmJob, pictureSize, type FilmJob, type FilmExpandFollowUp } from '@/lib/film/jobs'
import { putCanvas } from '@/lib/film/canvas'

export const runtime = 'nodejs'

/** A follow-up is needed when picture 1's shape is more than this far off the film's (spec §5.2). */
const SHAPE_TOLERANCE = 0.02

function graphFor(engine: string, params: GenerationParams): ComfyUIPrompt {
  if (engine === 'face-swap') return buildPictureFaceSwapPrompt(params.baseImage!, params.inputImage!)
  if (engine === 'upscale') return buildPictureUpscalePrompt(params.baseImage!)
  return getWorkflow(engine)!.buildPrompt(params)
}

/**
 * Make or edit film pictures (Picture Studio spec §5–§6): `count` jobs of kind
 * `image`, one picture each, seeds `seed … seed+count-1`. Raccoon picks the
 * engine for this PC, orders and caps the references, and fills what the form
 * would. Answers `201 { jobs }`; `409 { missing }` when the engine is not
 * installed. A submit that fails part-way answers its error with the jobs
 * already queued, so Film Studio can still follow or cancel them.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  // A request that is wrong on its own says so, also while ComfyUI is down.
  const problem = filmImageRequestProblem(body)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  const base = getComfyUIBase()
  const [hardware, installed] = await Promise.all([
    detectHardware(getSettings().comfyuiBaseUrl, process.env.COMFYUI_MODELS_DIR ?? ''),
    readInstalled(base).catch(() => null),
  ])
  if (!installed) return NextResponse.json({ error: 'ComfyUI is not reachable' }, { status: 502 })
  const vramGb = hardware.vramGb
  const sizeOf = async (file: string) => pictureSize(base, file).catch(() => null)

  // Expand to an aspect works from the source's size, which only the picture can tell.
  let sourceSize
  if (body?.task === 'expand' && body.expand === undefined && typeof body.source === 'string' && FILM_PATH.test(body.source)) {
    sourceSize = await sizeOf(body.source)
    if (!sourceSize) return NextResponse.json({ error: 'Could not read the source picture' }, { status: 400 })
  }
  // LoRAs must fit the engine: their families are read only when the request names some.
  const loraFamilies = Array.isArray(body?.loras) ? familiesIn('loras') : undefined
  const plan = filmImagePlan(body, { vramGb, installed, ...(sourceSize ? { sourceSize } : {}), ...(loraFamilies ? { loraFamilies } : {}) })
  if ('error' in plan) {
    return plan.missing
      ? NextResponse.json({ error: plan.error, missing: plan.missing }, { status: 409 })
      : NextResponse.json({ error: plan.error }, { status: 400 })
  }
  const followUp = await followUpFor(plan, String(body!.prompt ?? '').trim(), vramGb, installed, sizeOf)
  if (followUp && 'error' in followUp) return NextResponse.json(followUp, { status: followUp.missing ? 409 : 400 })
  if (plan.canvas) {
    try {
      await putCanvas(base, plan.canvas)
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 502 })
    }
  }

  const request = body!
  const seed = request.seed as number
  // ponytail: face swap and upscale have no seed, so "4 at once" would be four copies: they run once.
  const count = plan.engine === 'face-swap' || plan.engine === 'upscale' ? 1 : (request.count as number | undefined) ?? 1
  const jobs: FilmJob[] = []
  for (let i = 0; i < count; i++) {
    const params = { ...plan.params, seed: seed + i }
    let graph
    try {
      graph = graphFor(plan.engine, params)
      if (plan.polish) appendKreaPolish(graph, plan.polish, seed + i)
      if (plan.grain === false) removeFilmGrain(graph)
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message, jobs }, { status: 400 })
    }
    const recipe = {
      api: FILM_API_VERSION, kind: 'image', task: request.task, engine: plan.engine, request, seed: seed + i,
      models: loaderFiles(graph), dropped: plan.dropped, ...(plan.polish ? { polish: KREA_POLISH } : {}),
    }
    const r = await submitFilmJob('image', graph, recipe, filmDeps(req.signal), followUp ? { ...followUp, seed: seed + i } : undefined)
    if (!('job' in r)) return NextResponse.json({ error: r.error, ...(r.missing ? { missing: r.missing } : {}), jobs }, { status: r.status })
    jobs.push(r.job)
  }
  return NextResponse.json({ jobs }, { status: 201 })
}

/**
 * The expand step a "character first" picture needs to reach the film's shape:
 * none when picture 1 already has it. Its engine is picked now, so a missing
 * expand model is a 409 before anything renders.
 */
async function followUpFor(
  plan: FilmImagePlan, words: string, vramGb: number | null, installed: Awaited<ReturnType<typeof readInstalled>>,
  sizeOf: (file: string) => Promise<{ width: number; height: number } | null>,
): Promise<Omit<FilmExpandFollowUp, 'seed'> | { error: string; missing?: string[] } | undefined> {
  if (!plan.followUp) return undefined
  const first = plan.params.qwenReferences![0].replace(/ \[output\]$/, '')
  const size = await sizeOf(first)
  if (!size) return { error: `Could not read ${first}` }
  const { aspect } = plan.followUp
  if (Math.abs(size.width / size.height / aspect - 1) <= SHAPE_TOLERANCE) return undefined
  const picked = pickEngine('expand', { vramGb, installed, hasReferences: false })
  if ('missing' in picked) return { error: `Needs ${picked.missing.join(', ')} to bring the picture to the film's shape`, missing: picked.missing }
  // The patron's words only: the expand model sees no references, so the picture legend means nothing to it.
  return { task: 'expand', aspect, engine: picked.engine, ...(words ? { prompt: words } : {}) }
}
