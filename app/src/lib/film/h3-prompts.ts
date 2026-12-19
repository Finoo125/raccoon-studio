import fs from 'fs'
import path from 'path'
import { isFeatureUnlocked } from '@/lib/addons/entitlement'
import { runTurn, type Phase } from '@/lib/ai-writers/gpu-turn'
import { currentLmsPort } from '@/lib/ai-writers/lmstudio'
import { pointNodeAt } from '@/lib/ai-writers/point-node'
import { parseWriterId, type WriterRef } from '@/lib/ai-writers/writer-id'
import { getVoice } from '@/lib/audio/voices-store'
import { parseSseBuffer } from '@/lib/comfyui/cinematic'
import { buildEnhanceArgs, toBody } from '@/lib/comfyui/enhance-args'
import { getComfyUIBase, getComfyUIDir } from '@/lib/comfyui/server-state'
import { FALLBACK_OPTIONS } from '@/lib/comfyui/video-prompt-options'
import { getSettings } from '@/lib/settings/settings'
import { minimaxH3Workflow } from '@/lib/workflows/minimax-h3'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { batchParams, readRenderSettings, type FilmRenderSettings } from './batch'
import { checkPrefill, studioPrefill, type FilmVideoPrefill } from './prefills'

/**
 * H3 prompts for Film Studio (its AI mode design 2026-12-10 §9.1): the body the video prompt node's routes take
 * (`/rvn/generate_stream`, `/rvn/messages`, `/rvn/finalize`) for the render a prefill makes, built the way the
 * Generate Video form builds its Enhance (`buildEnhanceArgs`): the prefill's text is the intent, the presets are the
 * node's own non-picks, the start and end pictures are read from ComfyUI's input dir for the vision pass. With the
 * form's saved film settings (`settings`), the params are the batch render's own, so a RefMod there is told too.
 */
export function h3Body(prefill: FilmVideoPrefill, readInput: (file: string) => string | null,
  settings: FilmRenderSettings | null = null, pov?: 'male' | 'female'): Record<string, unknown> | { error: string } {
  // ponytail: the form reads a continued clip's last frame in the browser; here a Continue is Film Studio's own write.
  if (prefill.continueFrom) return { error: 'A video that continues a take needs its last frame: Film Studio writes it' }
  const read = (pic: { file: string } | undefined, what: string) => {
    if (!pic) return { b64: '' }
    const b64 = readInput(pic.file)
    return b64 ? { b64 } : { error: `Could not read the ${what} picture` }
  }
  const start = read(prefill.start, 'start')
  if ('error' in start) return start
  const end = read(prefill.end, 'end')
  if ('error' in end) return end
  const params = settings ? batchParams(settings, prefill, 0)
    : { ...minimaxH3Workflow.defaultParams, ...studioPrefill(prefill).params, videoModel: 'minimax-h3' } as VideoGenerationParams
  const args = buildEnhanceArgs({
    settings: {
      userIntent: prefill.prompt, model: '', environment: FALLBACK_OPTIONS.environments[0], scenario: FALLBACK_OPTIONS.scenarios[0],
      camera: FALLBACK_OPTIONS.cameras[0], music: FALLBACK_OPTIONS.music[0], dialogueTier: 'standard', energy: 5, pov: !!pov, povGender: pov ?? 'female',
    },
    params, workflowId: minimaxH3Workflow.id, imageB64: start.b64, endImageB64: end.b64,
    keyframeImages: [
      ...(start.b64 ? [{ slot: 'start' as const, b64: start.b64 }] : []),
      ...(end.b64 ? [{ slot: 'end' as const, b64: end.b64 }] : []),
    ],
  })
  return toBody(args)
}

type Fail = { error: string; status: 400 | 403 | 502 | 504; feature?: string }
const LOCKED: Fail = { error: 'Raccoon’s Prompt Helper add-on is locked', feature: 'prompt-builder', status: 403 }
/** ponytail: one script with vision is a minute or two on a local writer; past this it is stuck, not slow. */
export const H3_WRITE_MS = 300_000
const NODE_MS = 30_000
const DOWN = 'The video engine isn’t answering. Start it and try again.'

export interface H3Deps {
  unlocked: (feature: string) => Promise<boolean>
  /** Starts the writer and points the video node at it (`pointNodeAt`): null, or what went wrong. */
  point: (ref: WriterRef) => Promise<{ error: string; status: 400 | 502 } | null>
  /** Whether that writer can see pictures (`writerSees`). */
  sees: (ref: WriterRef) => Promise<boolean>
  /** The GPU turn around the write (gpu-turn.ts): a local writer waits for ComfyUI, frees it, writes, unloads. */
  turn: <T>(ref: WriterRef, write: (signal?: AbortSignal) => Promise<T>, o: { onPhase?: (p: Phase) => void; signal?: AbortSignal }) => Promise<T>
  fetch: typeof fetch
  comfy: () => string
  readInput: (file: string) => string | null
  settings: () => FilmRenderSettings | null
  /** A saved voice's H3 sample, as the prefill route resolves it. */
  voice: (id: string) => string | null
  timeoutMs: number
}

const defaults = (): H3Deps => ({
  unlocked: isFeatureUnlocked, point: pointNodeAt, turn: runTurn, fetch: (...a) => fetch(...a), comfy: getComfyUIBase,
  sees: (ref) => writerSees(ref, { fetch: (...a) => fetch(...a), ollamaBaseUrl: getSettings().ollamaBaseUrl, lmsPort: currentLmsPort() }),
  readInput: (file) => {
    const dir = getComfyUIDir()
    try { return dir ? fs.readFileSync(path.join(dir, 'input', file)).toString('base64') : null } catch { return null }
  },
  settings: readRenderSettings, voice: (id) => getVoice(id)?.h3Sample ?? null, timeoutMs: H3_WRITE_MS,
})

/**
 * Whether a writer can see pictures, by its own app's word: Ollama's `capabilities`, LM Studio's model `type`. The node
 * would otherwise send a text-only model the keyframes and fail with that app's own words (or write blind). Anything
 * that can't say (an older Ollama, LM Studio off, another server) may try.
 */
export async function writerSees(ref: WriterRef, env: { fetch: typeof fetch; ollamaBaseUrl: string; lmsPort: number }): Promise<boolean> {
  try {
    if (ref.kind === 'ollama') {
      const res = await env.fetch(`${env.ollamaBaseUrl}/api/show`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: ref.model }), signal: AbortSignal.timeout(10_000),
      })
      const caps = res.ok ? ((await res.json()) as { capabilities?: unknown }).capabilities : undefined
      return Array.isArray(caps) ? caps.includes('vision') : true
    }
    if (ref.kind === 'lmstudio') {
      const res = await env.fetch(`http://127.0.0.1:${env.lmsPort}/api/v0/models/${encodeURIComponent(ref.model)}`, { signal: AbortSignal.timeout(10_000) })
      const type = res.ok ? ((await res.json()) as { type?: unknown }).type : undefined
      return typeof type === 'string' ? type === 'vlm' : true
    }
  } catch { /* can't say: it may try */ }
  return true
}

/** The pictures the node's writer must see (`image_b64`: one or a list): a writer without eyes can't write to them. */
const pictured = (body: Record<string, unknown>) => Array.isArray(body.image_b64) ? body.image_b64.length > 0 : !!body.image_b64

/** The add-on gate first, then the prefill as `POST prefills` takes it (its voice → that voice's sample), then the node's body. */
async function prepare(prefill: unknown, d: H3Deps, pov?: unknown): Promise<{ body: Record<string, unknown> } | Fail> {
  if (!(await d.unlocked('prompt-builder').catch(() => false))) return LOCKED
  // Whose eyes the camera is (POV films); left out: not POV.
  if (pov !== undefined && pov !== 'male' && pov !== 'female') return { error: 'pov is male or female', status: 400 }
  const p = checkPrefill(prefill)
  if ('error' in p) return { error: p.error, status: 400 }
  const sample = p.voice ? d.voice(p.voice) : null
  if (p.voice && !sample) return { error: 'That voice is not in Raccoon any more', status: 400 }
  const body = h3Body(sample ? { ...p, voiceSample: sample } : p, d.readInput, d.settings(), pov)
  return typeof body.error === 'string' ? { error: body.error, status: 400 } : { body }
}

const words = async (res: Response) => {
  const j = (await res.json().catch(() => null)) as { error?: unknown } | null
  return typeof j?.error === 'string' ? j.error
    : res.status === 404 ? 'ComfyUI runs an older video prompt node: update ComfyUI from Raccoon, then try again'
    : `The video prompt node answered HTTP ${res.status}`
}

/** One JSON call to the node (`/rvn/messages`, `/rvn/finalize`); its 400 stays a 400, the rest is 502. */
async function node(d: H3Deps, route: string, body: object): Promise<{ answer: Record<string, unknown> } | Fail> {
  let res: Response
  try {
    res = await d.fetch(`${d.comfy()}/rvn/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(NODE_MS),
    })
  } catch {
    return { error: DOWN, status: 502 }
  }
  if (!res.ok) return { error: await words(res), status: res.status === 400 ? 400 : 502 }
  const answer = (await res.json().catch(() => null)) as Record<string, unknown> | null
  return answer ? { answer } : { error: 'The video prompt node sent no JSON', status: 502 }
}

/** The node's generate_stream until `done` (its script, trimmed) or `error` (thrown with its words). */
async function streamScript(d: H3Deps, body: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  const res = await d.fetch(`${d.comfy()}/rvn/generate_stream`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  }).catch((e) => { throw signal.aborted ? e : new Error(DOWN) })
  if (!res.ok || !res.body) throw new Error(await words(res))
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      const { events, rest } = parseSseBuffer(buf + dec.decode(value, { stream: true }))
      buf = rest
      for (const ev of events) {
        if (ev.type === 'error') throw new Error(ev.msg)
        if (ev.type === 'done') return (ev.prompt ?? '').trim()
      }
    }
  } finally {
    reader.cancel().catch(() => undefined)
  }
  throw new Error('The video prompt node stopped before the script was done')
}

/**
 * `POST h3-prompts`: `{ prefill, writer }` → `{ prompt }`, the script Raccoon's Prompt Helper writes for the render
 * that prefill makes, with that writer, inside a GPU turn. 403 while the add-on is locked.
 */
export async function filmH3Write(body: unknown, deps: Partial<H3Deps> = {},
  o: { onPhase?: (p: Phase) => void; signal?: AbortSignal } = {}): Promise<{ prompt: string } | Fail> {
  const d = { ...defaults(), ...deps }
  const b = (body ?? {}) as { prefill?: unknown; writer?: unknown; pov?: unknown }
  const prep = await prepare(b.prefill, d, b.pov)
  if ('error' in prep) return prep
  const ref = typeof b.writer === 'string' ? parseWriterId(b.writer) : null
  if (!ref) return { error: 'Pick a writer first', status: 400 }
  if (pictured(prep.body) && !(await d.sees(ref).catch(() => true))) {
    return { error: `${'model' in ref ? ref.model : 'This writer'} can’t see pictures (vision), and this video has them: pick a writer that can`, status: 400 }
  }
  // The node is pointed inside the turn, so the form's Enhance or another write can't switch it before this one writes.
  let refused: Fail | null = null
  // The clock starts when the writer does: a turn that waits for renders first is not a slow writer.
  let clock: AbortSignal | undefined
  try {
    const prompt = await d.turn(ref, async (signal) => {
      refused = await d.point(ref)
      if (refused) return ''
      clock = AbortSignal.timeout(d.timeoutMs)
      return streamScript(d, prep.body, signal ? AbortSignal.any([signal, clock]) : clock)
    }, o)
    if (refused) return refused
    return prompt ? { prompt } : { error: 'The writer sent back no script', status: 502 }
  } catch (e) {
    if (clock?.aborted) return { error: 'The writer took too long: try again, or pick a faster writer', status: 504 }
    return { error: e instanceof Error ? e.message : String(e), status: 502 }
  }
}

/**
 * `POST h3-prompts/messages`: `{ prefill }` → the writer's `{ system, messages, maxTokens }` as generate_stream would
 * send them (the pictures as data URLs in the last user message), for a writer outside ComfyUI. 403 while locked.
 */
export async function filmH3Messages(body: unknown, deps: Partial<H3Deps> = {}):
  Promise<{ system: string; messages: unknown[]; maxTokens: number } | Fail> {
  const d = { ...defaults(), ...deps }
  const prep = await prepare((body as { prefill?: unknown } | null)?.prefill, d, (body as { pov?: unknown } | null)?.pov)
  if ('error' in prep) return prep
  const out = await node(d, 'messages', prep.body)
  if ('error' in out) return out
  const a = out.answer
  // ponytail: the node still gets the pictures (localhost); the answer goes without them, as that writer has its own copies.
  const textOnly = (m: unknown) => {
    const c = (m as { content?: unknown }).content
    return Array.isArray(c) ? { ...(m as object), content: c.filter((p) => (p as { type?: unknown })?.type !== 'image_url') } : m
  }
  return { system: String(a.system ?? ''), messages: Array.isArray(a.messages) ? a.messages.map(textOnly) : [], maxTokens: Number(a.max_tokens) || 0 }
}

/**
 * `POST h3-prompts/finalize`: `{ prefill, text }` → `{ prompt }`, that writer's answer through the doctrine's finalize
 * (timestamps, one shot, the keyframe line). `prompt` is "" when the answer held no description: the caller decides.
 */
export async function filmH3Finalize(body: unknown, deps: Partial<H3Deps> = {}): Promise<{ prompt: string } | Fail> {
  const d = { ...defaults(), ...deps }
  const b = (body ?? {}) as { prefill?: unknown; text?: unknown; pov?: unknown }
  // finalize reads no pictures: they only stand in for h3Body's reads and are dropped below.
  const prep = await prepare(b.prefill, { ...d, readInput: () => 'unread' }, b.pov)
  if ('error' in prep) return prep
  if (typeof b.text !== 'string' || b.text.length > 24_000) return { error: 'text: up to 24000 characters', status: 400 }
  const { image_b64: _pictures, ...rest } = prep.body
  void _pictures
  const out = await node(d, 'finalize', { ...rest, text: b.text })
  if ('error' in out) return out
  return { prompt: typeof out.answer.prompt === 'string' ? out.answer.prompt : '' }
}
