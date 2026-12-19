import { guardedPost } from '@/lib/ai-writers/gpu-turn'
import { NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { getSettings } from '@/lib/settings/settings'
import { chatText } from '@/lib/director/ollama'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { buildDescribePicturePrompt, cleanDescription, describeQuestion } from '@/lib/video/describe'

const POLL_MS = 500
/**
 * Long enough to wait behind a running H3 edit (~130 s) at the front of the queue would not always be; 120 s keeps
 * the request under RunPod's ~125 s idle-connection ceiling. Past it the job takes itself back out of the queue.
 */
const BUILTIN_TIMEOUT_MS = 120_000

/**
 * The built-in describer (Krea2's encoder writing about the picture), posted straight to ComfyUI's /prompt like Click
 * to select: NOT through postPrompt, whose shared submit flushes every model when the model set changes and would
 * unload H3 for a 3 s description. At the FRONT of the queue, so it waits only for the render already running.
 */
/** One /history read may hang on a stalled ComfyUI; it is given up after this and asked again. */
const HISTORY_READ_MS = 10_000

async function describeBuiltin(filename: string, question: string, signal: AbortSignal): Promise<NextResponse> {
  const base = getComfyUIBase()
  const res = await guardedPost(`${base}/prompt`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: buildDescribePicturePrompt(filename, question), client_id: 'raccoon-describe', front: true }),
  })
  const out = await res.json() as { prompt_id?: string; node_errors?: Record<string, unknown> }
  if (!res.ok || !out.prompt_id || Object.keys(out.node_errors ?? {}).length) {
    return NextResponse.json({ error: typeof (out as { error?: unknown }).error === 'string' ? (out as { error: string }).error : 'ComfyUI refused the built-in describer', detail: out }, { status: 502 })
  }
  const id = out.prompt_id
  // Out of the queue if it waits, stopped by id if it runs (an id-less interrupt would stop the user's render).
  const takeBack = async () => {
    const post = (path: string, body: unknown) => fetch(`${base}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => undefined)
    await post('/queue', { delete: [id] })
    await post('/interrupt', { prompt_id: id })
  }
  const until = Date.now() + BUILTIN_TIMEOUT_MS
  for (;;) {
    if (signal.aborted) {
      await takeBack()
      return NextResponse.json({ error: 'The page went away' }, { status: 499 })
    }
    const read = new AbortController()
    const timer = setTimeout(() => read.abort(), HISTORY_READ_MS)
    const h = await fetch(`${base}/history/${id}`, { cache: 'no-store', signal: read.signal }).then((r) => r.json()).catch(() => null)
    clearTimeout(timer)
    const job = h?.[id] as { status?: { status_str?: string }; outputs?: Record<string, { text?: string[] }> } | undefined
    if (job?.status?.status_str === 'error') return NextResponse.json({ error: 'The built-in describer failed in ComfyUI' }, { status: 502 })
    const text = job?.outputs?.['desc:out']?.text?.[0]
    if (text !== undefined) return NextResponse.json({ text: cleanDescription(text) })
    if (signal.aborted) continue
    if (Date.now() > until) {
      await takeBack()
      return NextResponse.json({ error: 'ComfyUI is busy with a long render: describe again when it is done' }, { status: 504 })
    }
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
}

/**
 * Describe one Edit picture (an input/ file ComfyUI serves) with an Ollama vision model, or with `model: 'builtin'`
 * the built-in describer in ComfyUI (`describeBuiltin`).
 */
export async function POST(req: Request) {
  const refused = guard(req)
  if (refused) return refused
  const b = (await req.json().catch(() => null)) as { filename?: unknown; role?: string | null; head?: boolean; model?: unknown } | null
  const parts = typeof b?.filename === 'string' ? b.filename.split(/[\\/]/) : null
  if (!b || !parts || typeof b.model !== 'string' || !b.model || parts.some((p) => p === '..' || p === '')) {
    return NextResponse.json({ error: 'Need { filename, model, role? }' }, { status: 400 })
  }
  const question = describeQuestion(b.role ?? null, b.head === true)
  if (b.model === 'builtin') {
    try {
      return await describeBuiltin(b.filename as string, question, req.signal)
    } catch (e) {
      return NextResponse.json({ error: `ComfyUI is not reachable: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 })
    }
  }
  // ComfyUI's /view takes a basename plus its subfolder.
  const filename = parts.pop()!
  const subfolder = parts.join('/')
  try {
    const view = `${getSettings().comfyuiBaseUrl.replace(/\/$/, '')}/view?${new URLSearchParams({ filename, subfolder, type: 'input' })}`
    const pic = await fetch(view)
    if (!pic.ok) return NextResponse.json({ error: `ComfyUI could not serve ${b.filename as string}` }, { status: 404 })
    const image = Buffer.from(await pic.arrayBuffer()).toString('base64')
    // The user's own Ollama timeout (Settings): a cold 27B vision model needs minutes.
    const raw = await chatText(b.model, [{ role: 'user', content: question, images: [image] }])
    return NextResponse.json({ text: cleanDescription(raw) })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
