import { NextRequest, NextResponse } from 'next/server'
import { filmExtra } from '@/lib/embed'
import { batchParams, estimateFor, isBatchLook, MAX_BATCH_TAKES, readRenderSettings } from '@/lib/film/batch'
import { prismCompactNow } from '@/lib/film/installed'
import { filmDeps, postFilmPrompt } from '@/lib/film/jobs'
import { takePrefill } from '@/lib/film/prefills'
import { PREFILL_ID } from '@/lib/film/tagged'
import { minimaxH3Workflow } from '@/lib/workflows/minimax-h3'

export const dynamic = 'force-dynamic'

/**
 * A Film Studio render card's Start (its design 2026-12-08): `{ takes }` renders of a prefill with the Generate Video
 * form's settings from its last film render (`lib/film/batch.ts`), each its own seed. Saved where the form saves and
 * tagged like the form's renders (`extra_data.film`), so `tagged` follows them and Film Studio takes them in as today.
 * `refMod: false` renders with RefMod off (Film Studio's AI mode, `info` `refModOff`). `look`: this render's `realismLora`, `matteSkin` and
 * `filmGrain` over the form's (POV films, `info` `pov`).
 * `201 { renders: [promptId], estimateS }`; a refusal after some were queued answers them too.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const body = (await req.json().catch(() => null)) as { takes?: unknown; refMod?: unknown; look?: unknown } | null
  const takes = body?.takes
  if (!Number.isInteger(takes) || (takes as number) < 1 || (takes as number) > MAX_BATCH_TAKES) {
    return NextResponse.json({ error: `takes is 1–${MAX_BATCH_TAKES}` }, { status: 400 })
  }
  if (body?.refMod !== undefined && body.refMod !== false) return NextResponse.json({ error: 'refMod is false or left out' }, { status: 400 })
  const look = body?.look
  if (look !== undefined && !isBatchLook(look)) return NextResponse.json({ error: 'look takes realismLora, matteSkin and filmGrain, each true or false' }, { status: 400 })
  const off = { ...(body?.refMod === false ? { refMod: false as const } : {}), ...(look ? { look } : {}) }
  const prefill = PREFILL_ID.test(id) ? takePrefill(id) : null
  if (!prefill) return NextResponse.json({ error: 'No such prefill' }, { status: 404 })
  const settings = readRenderSettings()
  if (!settings) return NextResponse.json({ error: "Make one take with Raccoon's video form first: a batch renders with its settings" }, { status: 409 })
  const d = filmDeps(req.signal)
  const prism = settings.params.h3Checkpoint === 'prism' ? await prismCompactNow(d.base) : undefined
  const first = Math.floor(Math.random() * 9_999_999_999)
  const renders: string[] = []
  let estimateS: number | null = 0
  for (let i = 0; i < (takes as number); i++) {
    const params = { ...batchParams(settings, prefill, first + i, off), ...(prism !== undefined ? { prismCompact: prism } : {}) }
    let graph
    try {
      graph = minimaxH3Workflow.buildPrompt(params)
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message, renders }, { status: 400 })
    }
    const one = estimateFor(settings, [params.durationSeconds])
    const r = await postFilmPrompt(graph, d, filmExtra(id, one, true))
    if ('error' in r) {
      // A file the saved settings name may be gone since: a take made with Create video saves what the form uses now.
      const error = r.error + (r.missing?.length ? ' Or make one take with Create video: batches render with the settings of its last render.' : '')
      return NextResponse.json({ error, renders, ...(r.missing ? { missing: r.missing } : {}) }, { status: r.status })
    }
    renders.push(r.promptId)
    estimateS = one === null || estimateS === null ? null : estimateS + one
  }
  return NextResponse.json({ renders, estimateS }, { status: 201 })
}
