import { H3_REF_BUDGET, H3_REF_MAX } from '@/lib/workflows/minimax-h3'
import type { H3CheckpointId, VideoGenerationParams } from '@/types/video-workflow'
import type { StudioPrefill } from './studio-store'

/**
 * The creator's private link from their own Video Helper app into Generate Video / Generate Image.
 *
 * Unlisted add-on: no key grants it and the Add-ons page never shows it; it is open only where
 * `RACCOON_PRIVATE_ADDONS` names it (the creator's own `.env.local`). Everywhere else the link is ignored.
 *
 * The link carries `?handoff=<base64url JSON>` with pictures the helper already uploaded to ComfyUI's
 * input folder. It only fills the form — nothing renders until the user presses Generate.
 */
export const HELPER_LINK_ADDON = 'video-helper-link'

type Handoff = { page: '/generate-videos' | '/generate' | '/edit-image'; prefill: StudioPrefill }
type Obj = Record<string, unknown>

const ROLES = ['character', 'face', 'outfit', 'location', 'prop']
const SEGMENT = /^[\w.\- ]+$/
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
const onlyKeys = (o: Obj, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k))
/** A relative path of plain segments: no "..", no drive, no scheme, no leading slash. */
const isPath = (x: unknown, maxSegments: number) => {
  if (typeof x !== 'string' || !x || x.length > 300) return false
  const parts = x.split('/')
  return parts.length <= maxSegments && parts.every((p) => SEGMENT.test(p) && p !== '.' && p !== '..')
}
/** A ComfyUI input name: `name` or `subfolder/name`. */
const isInput = (x: unknown) => isPath(x, 2)
const isText = (x: unknown) => typeof x === 'string' && x.length <= 20000
const isSize = (x: unknown) => Number.isInteger(x) && (x as number) > 0 && (x as number) <= 8192

function decode(raw: string): unknown {
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))
  } catch {
    return null
  }
}

/** Two levels deep in Raccoon's gallery: video/<folder>/<day>/ (the helper's film folder). */
export const SAVE_FOLDER = /^[A-Za-z0-9_-]{1,64}$/
/** The shot's name in the file name: <time>-<name>_00001_.mp4, so the helper can find the owner's render. */
const SAVE_NAME = /^[A-Za-z0-9_-]{1,40}$/

const CHECKPOINTS: H3CheckpointId[] = ['base', 'eros', 'hybrid', 'sparseref', 'prism']
const MAX_SEED = Number.MAX_SAFE_INTEGER // 2^53 − 1; -1 = a new seed on every press
/** Samplers the helper may ask for instead of the checkpoint's own (its 2026-10-18 tests: lcm and res_multistep on 10Eros). */
const SAMPLERS = ['euler', 'lcm', 'res_multistep']
const SCHEDULERS = ['simple', 'beta57']
/** A LoRA file in ComfyUI's loras folder itself: one plain segment ending in .safetensors. */
const isLoraName = (x: unknown) =>
  typeof x === 'string' && x.length <= 200 && SEGMENT.test(x) && x.endsWith('.safetensors') && !x.includes('..')
const isKeyframe = (k: unknown) =>
  isObj(k) && onlyKeys(k, ['image', 'width', 'height']) && isInput(k.image) && isSize(k.width) && isSize(k.height)

/** The params a helper video payload stands for, or null if anything is off. Shared by the URL handoff and /api/helper/render. */
export function videoParams(p: Obj): StudioPrefill['params'] | null {
  const keys = ['mode', 'h3Checkpoint', 'durationSeconds', 'orientation', 'refImages', 'refImageRoles', 'refAudios', 'keyframes', 'continueFrom', 'prompt', 'loras', 'seed', 'sampler', 'scheduler', 'pov', 'povGender', 'singleShot', 'upscale']
  if (!onlyKeys(p, keys)) return null
  const { refImages: refs, refImageRoles: roles, refAudios: audios, keyframes, continueFrom, durationSeconds: d, loras, seed, sampler, scheduler, pov, povGender, singleShot, upscale } = p
  // The video helper says per shot whether Enhance may cut (a planned cut to her face) or must write one shot.
  if (singleShot !== undefined && typeof singleShot !== 'boolean') return null
  if (upscale !== undefined && typeof upscale !== 'boolean') return null
  if (p.mode !== 'ref2v' || !CHECKPOINTS.includes(p.h3Checkpoint as H3CheckpointId)) return null
  if (typeof d !== 'number' || !Number.isFinite(d) || d < 5 || d > 15) return null
  if (!['portrait', 'landscape', 'square'].includes(p.orientation as string) || !isText(p.prompt)) return null
  if (!Array.isArray(refs) || refs.length < 1 || refs.length > 6 || !refs.every(isInput)) return null
  if (!Array.isArray(roles) || roles.length !== refs.length || !roles.every((r) => ROLES.includes(r))) return null
  if (audios !== undefined && (!Array.isArray(audios) || audios.length > H3_REF_MAX.audios || !audios.every(isInput))) return null
  if (refs.length + (audios?.length ?? 0) > H3_REF_BUDGET) return null
  if (continueFrom !== undefined && !isPath(continueFrom, 8)) return null
  if (keyframes !== undefined) {
    if (!isObj(keyframes) || !Object.keys(keyframes).length || !onlyKeys(keyframes, ['start', 'middle', 'end'])) return null
    if (!Object.values(keyframes).every(isKeyframe)) return null
  }
  if (loras !== undefined) {
    if (!Array.isArray(loras) || loras.length > 2) return null
    const ok = (l: unknown) => isObj(l) && onlyKeys(l, ['name', 'strength']) && isLoraName(l.name) &&
      typeof l.strength === 'number' && l.strength >= 0 && l.strength <= 2
    if (!loras.every(ok)) return null
  }
  if (sampler !== undefined && !SAMPLERS.includes(sampler as string)) return null
  if (scheduler !== undefined && !SCHEDULERS.includes(scheduler as string)) return null
  if (seed !== undefined && !(Number.isInteger(seed) && (seed as number) >= -1 && (seed as number) <= MAX_SEED)) return null
  if (pov !== undefined && typeof pov !== 'boolean') return null
  if (povGender !== undefined && povGender !== 'female' && povGender !== 'male') return null
  const slots = ((loras ?? []) as { name: string; strength: number }[]).reduce<Partial<StudioPrefill['params']>>(
    (acc, l, i) => ({ ...acc, [`lora${i + 1}`]: l.name, [`lora${i + 1}Strength`]: l.strength }), {})
  return {
    videoModel: 'minimax-h3',
    mode: 'ref2v',
    h3Checkpoint: p.h3Checkpoint as H3CheckpointId,
    durationSeconds: d,
    orientation: p.orientation as string,
    refImages: refs as string[],
    refImageRoles: roles as string[],
    refAudios: audios?.length ? (audios as string[]) : undefined,
    prompt: p.prompt as string,
    // Always written, so a link without them clears a continuation or keyframes left in the form.
    continueFrom: continueFrom as string | undefined,
    keyframes: keyframes as StudioPrefill['params']['keyframes'],
    ...(seed !== undefined ? { seed: seed as number } : {}),
    ...(pov !== undefined ? { pov: pov as boolean } : {}),
    ...(povGender !== undefined ? { povGender: povGender as 'female' | 'male' } : {}),
    ...(singleShot !== undefined ? { singleShot: singleShot as boolean } : {}),
    ...(upscale !== undefined ? { upscale: upscale as boolean } : {}),
    ...(sampler !== undefined ? { h3Sampler: sampler as VideoGenerationParams['h3Sampler'] } : {}),
    ...(scheduler !== undefined ? { h3Scheduler: scheduler as VideoGenerationParams['h3Scheduler'] } : {}),
    ...slots,
  }
}

function videoHandoff(p: Obj): Handoff | null {
  // Where the owner's render of a film shot saves (the helper finds it there): one press of Generate, never stored.
  const { saveFolder, saveName, ...rest } = p
  if (saveFolder !== undefined && (typeof saveFolder !== 'string' || !SAVE_FOLDER.test(saveFolder))) return null
  if (saveName !== undefined && (saveFolder === undefined || typeof saveName !== 'string' || !SAVE_NAME.test(saveName))) return null
  const params = videoParams(rest)
  if (!params) return null
  const helperSave = saveFolder ? { folder: saveFolder as string, ...(saveName ? { name: saveName as string } : {}) } : undefined
  return { page: '/generate-videos', prefill: { workflowId: 'minimax-h3', params, ...(helperSave ? { helperSave } : {}) } }
}

function qwenHandoff(p: Obj): Handoff | null {
  if (!onlyKeys(p, ['qwenReferences', 'prompt'])) return null
  const refs = p.qwenReferences
  if (!Array.isArray(refs) || refs.length < 1 || refs.length > 4 || !refs.every(isInput) || !isText(p.prompt)) return null
  return {
    page: '/edit-image',
    prefill: { workflowId: 'qwen21-edit', params: { qwenReferences: refs as string[], editChip: undefined, editTask: 'change', prompt: p.prompt as string } },
  }
}

/** A validated prefill and the page it belongs on, or null for anything that is not exactly a helper link. */
export function parseHandoff(raw: string): Handoff | null {
  const data = decode(raw)
  if (!isObj(data) || data.v !== 1 || !isObj(data.params) || !onlyKeys(data, ['v', 'workflowId', 'params'])) return null
  if (data.workflowId === 'minimax-h3') return videoHandoff(data.params)
  if (data.workflowId === 'qwen21-edit') return qwenHandoff(data.params)
  return null
}
