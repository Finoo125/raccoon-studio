import type { VideoGenerationParams } from '@/types/video-workflow'
import { readJson, writeJson } from '@/lib/system/json-store'
import { renderUnits } from '@/lib/generation/video-cost'
import { H3_MAX_DURATION_S, H3_MIN_DURATION_S, h3Profile, h3TurboTier, minimaxH3Workflow } from '@/lib/workflows/minimax-h3'
import { studioPrefill, type FilmVideoPrefill } from './prefills'

/**
 * Film Studio's render card (its design 2026-12-08 "render card"): a prefill rendered N times with the Generate Video
 * form's settings from the person's last render for a film, so a batch take looks like one made by pressing Generate.
 * The form saves them at each film render (`PUT render-settings`); a batch merges the prefill over them the way the form
 * does when Create video opens it.
 */

/** The form settings a batch carries: how it renders, never what (prompt, pictures, clips, length, seed). */
// ponytail: an allow-list; a form setting added later renders at its default in a batch until it is listed here.
export const BATCH_KEYS: (keyof VideoGenerationParams)[] = [
  'fps', 'vramMode', 'h3Checkpoint', 'h3Sampler', 'h3Scheduler', 'turbo', 'ref2vTurbo', 'refHiFi', 'singleShot',
  'refMod', 'refModTokens', 'realismLora', 'matteSkin', 'rife', 'upscale', 'sharpen', 'filmGrain',
  'pov', 'povGender', 'music', 'environment', 'scenario', 'camera', 'dialogueTier', 'energy',
  'motionLora', 'motionIcLora', 'motionIcLoraStrength',
  'lora1', 'lora1Strength', 'lora2', 'lora2Strength', 'lora3', 'lora3Strength', 'lora4', 'lora4Strength',
]
export const MAX_BATCH_TAKES = 4
/** Lengths one estimate may add up: a card's renders. */
export const MAX_ESTIMATE_RENDERS = 60

export interface FilmRenderSettings {
  params: Partial<VideoGenerationParams>
  /** Seconds per render unit on this PC (`video-cost` `secondsPerUnit`) when the form had measured renders. */
  rate: number | null
  at: number
}

const FILE = 'film-render-settings.json'
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const plain = (v: unknown) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
const oneOf = (...ok: unknown[]) => (v: unknown) => ok.includes(v)
const count = (max: number) => (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= max
/** Keys with a fixed set of values or a range: a value outside it is left behind, so H3's default renders instead. */
const CHECKS: Partial<Record<keyof VideoGenerationParams, (v: unknown) => boolean>> = {
  h3Checkpoint: oneOf('base', 'eros', 'hybrid', 'sparseref', 'prism'),
  turbo: oneOf(true, false, 'draft', 'fast'),
  vramMode: oneOf('high', 'medium', 'low'),
  fps: (v) => typeof v === 'number' && v >= 8 && v <= 60,
  refModTokens: count(100_000),
}

/** The listed keys with plain values (checked where they have a set of values); the prompt, pictures, clips, objects stay behind. */
export function settingsOf(params: Record<string, unknown>): Partial<VideoGenerationParams> {
  const out: Record<string, unknown> = {}
  for (const k of BATCH_KEYS) if (plain(params[k]) && (CHECKS[k]?.(params[k]) ?? true)) out[k] = params[k]
  return out as Partial<VideoGenerationParams>
}

const measured = (rate: number | null) => (rate !== null && Number.isFinite(rate) && rate > 0 ? rate : null)

/** A render with no measured speed (the queue's history not read yet, or cleared) keeps the speed measured before. */
export function saveRenderSettings(params: Record<string, unknown>, rate: number | null, now = Date.now()): void {
  writeJson(FILE, { params: settingsOf(params), rate: measured(rate) ?? readRenderSettings()?.rate ?? null, at: now })
}

export function readRenderSettings(): FilmRenderSettings | null {
  const v = readJson<unknown>(FILE, null)
  if (!isObj(v) || !isObj(v.params)) return null
  return { params: settingsOf(v.params), rate: typeof v.rate === 'number' && v.rate > 0 ? v.rate : null, at: Number(v.at) || 0 }
}

/** What one render may set over the form's settings (POV films: clean skin, no grain, whatever the form last had). */
export const LOOK_KEYS = ['realismLora', 'matteSkin', 'filmGrain'] as const
export type BatchLook = Partial<Record<(typeof LOOK_KEYS)[number], boolean>>
export const isBatchLook = (v: unknown): v is BatchLook =>
  isObj(v) && Object.entries(v).every(([k, x]) => LOOK_KEYS.includes(k as (typeof LOOK_KEYS)[number]) && typeof x === 'boolean')

/**
 * One batch render: the form's settings, then the prefill, then this render's seed. Face swap and seed hunts stay off.
 * `refMod: false`: Film Studio's AI mode renders in plain reference mode, whatever the form last had.
 */
export function batchParams(s: FilmRenderSettings, p: FilmVideoPrefill, seed: number, o: { refMod?: false; look?: BatchLook } = {}): VideoGenerationParams {
  const params = {
    ...minimaxH3Workflow.defaultParams, ...s.params, ...studioPrefill(p).params, ...o.look,
    videoModel: 'minimax-h3', seed, seedHunt: false, swapFaces: false,
  } as VideoGenerationParams
  // `refMod` names a RefMod: none picked is no key at all.
  if (o.refMod === false) delete params.refMod
  return params
}

/** Seconds for renders of these lengths on this PC, or null before the form has measured one. */
export function estimateFor(s: FilmRenderSettings, seconds: number[]): number | null {
  if (s.rate === null) return null
  const units = seconds.reduce((t, d) => t + renderUnits('minimax-h3', {
    ...minimaxH3Workflow.defaultParams, ...s.params, mode: 'ref2v', durationSeconds: d,
  } as VideoGenerationParams), 0)
  return Math.round(units * s.rate)
}

/** `?seconds=6,6,8` → the lengths, or null when one is not an H3 length or there are too many. */
export function lengthsOf(q: string | null): number[] | null {
  if (!q) return []
  const out = q.split(',').map(Number)
  return out.length <= MAX_ESTIMATE_RENDERS && out.every((d) => Number.isFinite(d) && d >= H3_MIN_DURATION_S && d <= H3_MAX_DURATION_S) ? out : null
}

const CHECKPOINT: Record<string, string> = { eros: 'Eros', hybrid: 'Hybrid', sparseref: 'SparseRef', prism: 'PRISM' }

/** A few words for the card: "Eros · realism LoRA · 2 LoRAs · RIFE · grain", or "H3 · Fast" (Speed counts on the standard checkpoint only). */
export function settingsWords(p: Partial<VideoGenerationParams>): string[] {
  const loras = [p.lora1, p.lora2, p.lora3, p.lora4].filter(Boolean).length
  // A checkpoint with its own steps ignores the Speed row, as buildPrompt does.
  const speed = h3Profile(p) ? null : h3TurboTier(p.turbo)
  return [
    (Object.hasOwn(CHECKPOINT, p.h3Checkpoint ?? '') ? CHECKPOINT[p.h3Checkpoint!] : 'H3'),
    ...(speed === 'fast' ? ['Fast'] : speed === 'draft' ? ['Draft'] : []),
    ...(p.realismLora === true ? ['realism LoRA'] : []),
    ...(loras ? [`${loras} LoRA${loras > 1 ? 's' : ''}`] : []),
    ...(p.rife === true ? ['RIFE'] : []),
    ...(p.upscale === true ? ['upscale'] : []),
    ...(p.sharpen === true ? ['sharpen'] : []),
    ...(p.filmGrain === true ? ['grain'] : []),
  ]
}
