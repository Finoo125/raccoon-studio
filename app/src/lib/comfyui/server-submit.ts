import { guardedSubmit } from '@/lib/ai-writers/gpu-turn'
import { comboOptions } from '@/lib/models/installed'
import { nodeErrorsOf } from './missing-file'

// The big-model loader inputs identify which weights a job runs on. LoRA /
// VAE / encoder swaps don't count — ComfyUI patches or reloads those cheaply
// without holding two full checkpoints in VRAM.
const MODEL_INPUT_KEYS = ['ckpt_name', 'unet_name']

/**
 * What the last ACCEPTED job left in ComfyUI: the weights it ran on ('' until a
 * model-bearing job runs) and whether it was MiniMax H3. On globalThis because
 * every route bundle has its own module scope, and the browser proxy, the film
 * API and the helper route must all read ONE answer — a film job right after a
 * browser H3 job has to see that H3 job, or it skips the flush below.
 */
interface SubmitState { lastModels: string; lastWasH3: boolean; lastWasVoice?: boolean; chain?: Promise<unknown> }
const store = globalThis as typeof globalThis & { __raccoonSubmitState?: SubmitState }
const state = (): SubmitState => (store.__raccoonSubmitState ??= { lastModels: '', lastWasH3: false })

const runsClass = (prompt: unknown, prefix: string): boolean =>
  Object.values((prompt ?? {}) as Record<string, { class_type?: string }>)
    .some((n) => n?.class_type?.startsWith(prefix) === true)

/** True if the graph runs any MiniMax H3 node (`…ImageToVideo`, `…ReferenceToVideo`, `…SigmaShift`). */
export function isMinimaxH3(prompt: unknown): boolean {
  return runsClass(prompt, 'MiniMaxH3')
}

/** True for Generate Audio's VoxCPM2 graph. Its ~6 GB names no ckpt/unet, so the weights rule never sees it. */
export function isVoiceGraph(prompt: unknown): boolean {
  return runsClass(prompt, 'RaccoonVoxCPM')
}

export function modelsOf(prompt: unknown): string {
  const found = new Set<string>()
  const nodes = (prompt ?? {}) as Record<string, { inputs?: Record<string, unknown> }>
  for (const node of Object.values(nodes)) {
    for (const key of MODEL_INPUT_KEYS) {
      const v = node?.inputs?.[key]
      if (typeof v === 'string' && v && v !== 'None') found.add(v)
    }
  }
  return [...found].sort().join('|')
}

/** After a GPU turn freed ComfyUI: nothing is loaded, so the next job needs no flush of its own. */
export function forgetLoaded(): void {
  const s = state()
  s.lastModels = ''
  s.lastWasH3 = false
  s.lastWasVoice = false
}

/**
 * POST a prompt body (`{ prompt, client_id?, … }`) to ComfyUI at `base` and hand
 * back ComfyUI's answer as a fresh Response (status, body text, content type).
 * The browser's `/api/comfyui/prompt` proxy, the film API and the helper render
 * route submit through here. (The built-in prompt writer still posts through
 * `lib/comfyui/client.ts` - harmless today, it pins no H3 latents and the next
 * H3 job still flushes; route it here when the film API opens it, plan 1C.)
 *
 * Submits run ONE AT A TIME: each reads the state the previous one left, so a
 * browser job and a film job arriving together cannot both skip the flush.
 *
 * Switching to different model weights than the previous job first asks
 * ComfyUI to unload its cached models (POST /free — honored between jobs), so
 * the incoming checkpoint doesn't fight the old one for VRAM. Same weights =
 * no flush, the cache stays warm.
 *
 * H3 is the exception, and it needs the flush for a different reason than VRAM
 * contention. H3 packs VAE-encoded video *and* audio latents into its
 * conditioning — `minimax_payload`, a `CONDConstant` carrying
 * `cond_video_latents` / `cond_audio_latents` (`comfy/model_base.py`) — so
 * ComfyUI's per-node output cache pins them and `unload_all_models()` never
 * frees them. Two H3 jobs in a row run on the same weights, so the rule above
 * skips the flush, and every render's AV latents stay resident: that is the
 * "the Nth H3 render kills ComfyUI" failure, which reads as an OOM or a driver
 * fault rather than a leak. Only `free_memory` clears them (main.py calls
 * `PromptExecutor.reset()` on that flag).
 *
 * Keyed off the *previous* job, not this one — nothing is pinned before the
 * first H3 render, and the flush costs a full checkpoint reload. There is no
 * cheaper middle setting: `/free` ignores `unload_models: false` (server.py
 * only sets the flag when truthy) and main.py then defaults it to `free_memory`,
 * so a cache reset always unloads the weights too.
 *
 * Only a job ComfyUI accepted (2xx, no `node_errors`) loads weights — a rejected
 * one leaves the previous model resident and pinned nothing — so the state moves
 * only then. A network error propagates; the flush itself is best-effort.
 */
export function postPrompt(
  base: string,
  body: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  /** The caller's request: gone by the time the GPU is free (it waited behind a writer) = nothing is posted. */
  signal?: AbortSignal,
): Promise<Response> {
  const s = state()
  // The GPU guard first (Film Studio writers 2026-12-07 §4.1.1): no render while a writer holds the GPU.
  const run = (s.chain ?? Promise.resolve()).then(() => guardedSubmit(() => (signal?.aborted
    ? Promise.resolve(new Response(JSON.stringify({ error: 'The caller went away before the render could start' }), { status: 499 }))
    : submit(s, base, body, fetcher))))
  s.chain = run.catch(() => undefined) // a failed submit must not stall the next
  return run
}

async function submit(s: SubmitState, base: string, body: Record<string, unknown>, fetcher: typeof fetch): Promise<Response> {
  const models = modelsOf(body.prompt)
  const voice = isVoiceGraph(body.prompt)
  if ((models && s.lastModels && models !== s.lastModels) || s.lastWasH3 || (s.lastWasVoice && !voice)) {
    await fetcher(`${base}/free`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
    }).catch(() => undefined) // best-effort — never block the render on a flush
  }
  const send = (b: Record<string, unknown>) => fetcher(`${base}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  })
  let res = await send(body)
  let text = await res.text()
  if (!res.ok) {
    const fixed = await withListedNames(base, body.prompt, nodeErrorsOf(text), fetcher)
    if (fixed) {
      res = await send({ ...body, prompt: fixed })
      text = await res.text()
    }
  }
  if (res.ok) {
    let accepted = false
    try {
      const j = JSON.parse(text) as { node_errors?: Record<string, unknown> }
      accepted = Object.keys(j.node_errors ?? {}).length === 0
    } catch { /* not JSON: not an accept we can read */ }
    if (accepted) {
      if (models) s.lastModels = models
      s.lastWasH3 = isMinimaxH3(body.prompt)
      s.lastWasVoice = voice
    }
  }
  return new Response(text, {
    status: res.status,
    headers: { 'Content-Type': res.headers.get('Content-Type') ?? 'application/json' },
  })
}

/**
 * The graph with each rejected bare file name swapped for the one ComfyUI lists in a subfolder, or null.
 * Builders name the files the app knows bare (`x.safetensors`); a user who moved one into a subfolder has
 * ComfyUI list it as `sub/x.safetensors` (`sub\x.safetensors` on Windows), and ComfyUI matches names exactly,
 * so the render failed as "isn't downloaded" while the Models page showed it present. Its error leaves out
 * lists over 20 entries, so the node's list is asked for. Two listed files with that name: left alone.
 * The caller keeps `modelsOf` of the bare graph, so the next job on the same file still skips the flush.
 */
async function withListedNames(
  base: string,
  prompt: unknown,
  errors: ReturnType<typeof nodeErrorsOf>,
  fetcher: typeof fetch,
): Promise<Record<string, unknown> | null> {
  const nodes = structuredClone(prompt) as Record<string, { class_type?: string; inputs?: Record<string, unknown> }>
  let changed = false
  for (const [id, node] of Object.entries(errors ?? {})) {
    const cls = nodes?.[id]?.class_type
    for (const e of node.errors ?? []) {
      const input = e.extra_info?.input_name
      const value = e.extra_info?.received_value
      if (!cls || e.type !== 'value_not_in_list' || !input || typeof value !== 'string' || /[\\/]/.test(value)) continue
      const info = await fetcher(`${base}/object_info/${encodeURIComponent(cls)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
      const hits = comboOptions(info, cls, input).filter((n) => n.replace(/\\/g, '/').endsWith('/' + value))
      if (hits.length === 1) {
        nodes[id].inputs![input] = hits[0]
        changed = true
      }
    }
  }
  return changed ? nodes : null
}
