import crypto from 'crypto'
import type { StudioPrefill } from '@/lib/generation/studio-store'
import { inputViewUrl } from '@/lib/generation/upload'
import { H3_MAX_DURATION_S, H3_MIN_DURATION_S, H3_REF_BUDGET, ORIENTATIONS } from '@/lib/workflows/minimax-h3'
import { FILM_PATH } from './render-request'

/**
 * What Film Studio's story map hands Raccoon's Generate Video form (story-map design §5.3): a node's prompt, length,
 * shape and references, and how it starts — from a picture (`start`, a keyframe) or by continuing a clip
 * (`continueFrom`, Raccoon's own Continue). The person reviews it in the form and presses Generate there.
 */
export interface FilmVideoPrefill {
  prompt: string; durationSeconds: number; orientation: 'landscape' | 'portrait' | 'square'
  references: { file: string; role: 'character' | 'face' | 'outfit' | 'location' | 'prop' }[]
  start?: { file: string; width: number; height: number }
  continueFrom?: string
  /** The picture the video ends on (story-map joins, `GET info` `ends: true`): an end keyframe, in reference mode. */
  end?: { file: string; width: number; height: number }
  /** A middle keyframe (Film Studio AI frames, `GET info` `middles: true`): a growth video's halfway state, in reference mode. */
  middle?: { file: string; width: number; height: number }
  /** A saved voice's id (Film Studio's voices round, `GET info` `voices: true`): H3's voice for the speaker (S1). */
  voice?: string
  /** Set by the route, never sent: that voice's H3 sample (input-relative, stereo 32 kHz). */
  voiceSample?: string
}

/** A voice id as Raccoon makes them (`crypto.randomUUID`). */
export const VOICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const ROLES = ['character', 'face', 'outfit', 'location', 'prop']
const KEYS = ['prompt', 'durationSeconds', 'orientation', 'references', 'start', 'continueFrom', 'end', 'middle', 'voice']
/** A clip under ComfyUI's output/ (what `continueFrom` loads): plain segments, a video extension. */
const CLIP_PATH = /^(?:[\w .-]+\/)*[\w .-]+\.(?:mp4|webm|mov|mkv|m4v)$/i
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const file = (v: unknown): v is string => typeof v === 'string' && FILM_PATH.test(v)
const size = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 8192
/** A clip path under ComfyUI's output/: plain segments, a video extension, no `..` (also the Film API's cuts). */
export const isOutputClip = (v: unknown): v is string => typeof v === 'string' && CLIP_PATH.test(v) && v.split('/').every((s) => s !== '..' && s !== '.')

export function checkPrefill(body: unknown): FilmVideoPrefill | { error: string } {
  if (!isObj(body)) return { error: 'Send the video prefill' }
  const unknown = Object.keys(body).find((k) => !KEYS.includes(k))
  if (unknown) return { error: `Unknown field: ${unknown}` }
  const { prompt, durationSeconds: d, orientation, references, start, continueFrom, end, middle, voice } = body
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 20_000) return { error: 'Invalid prompt' }
  if (!Number.isInteger(d) || (d as number) < H3_MIN_DURATION_S || (d as number) > H3_MAX_DURATION_S) return { error: `Length is ${H3_MIN_DURATION_S}–${H3_MAX_DURATION_S} s` }
  if (!ORIENTATIONS.some((o) => o.value === orientation)) return { error: 'Invalid orientation' }
  if (!Array.isArray(references) || references.length > H3_REF_BUDGET
    || !references.every((r) => isObj(r) && file(r.file) && ROLES.includes(r.role as string) && Object.keys(r).every((k) => k === 'file' || k === 'role')))
    return { error: `Up to ${H3_REF_BUDGET} references, each a film/ picture with a role` }
  const picture = (v: unknown) => isObj(v) && file(v.file) && size(v.width) && size(v.height)
  if (start !== undefined && !picture(start)) return { error: 'Invalid start picture' }
  if (end !== undefined && !picture(end)) return { error: 'Invalid end picture' }
  if (middle !== undefined && !picture(middle)) return { error: 'Invalid middle picture' }
  if (continueFrom !== undefined && !isOutputClip(continueFrom)) return { error: 'Invalid clip to continue' }
  if (start !== undefined && continueFrom !== undefined) return { error: 'A video starts from a picture or continues a clip, not both' }
  if (voice !== undefined && (typeof voice !== 'string' || !VOICE_ID.test(voice))) return { error: 'Invalid voice' }
  // The voice is a reference sound: pictures, clips and sounds share H3's budget.
  if (voice !== undefined && references.length + 1 > H3_REF_BUDGET) return { error: `Up to ${H3_REF_BUDGET - 1} references with a voice` }
  return body as unknown as FilmVideoPrefill
}

/**
 * The form's own prefill: H3, reference mode when there are references or an end picture (H3's graph builds start + end
 * and Continue + end without reference pictures), the start and end as keyframes; else the start as i2v picture.
 */
/**
 * `readInput` = an input-dir file as base64, or null: an i2v start goes in as a `videoSeed` too, the way the
 * Director's beats send theirs, so the slot shows it and Help me write sees it. A start it cannot read is left out: the
 * form then asks for a start picture, instead of writing to one nobody could see.
 */
export function studioPrefill(p: FilmVideoPrefill, readInput?: (file: string) => string | null): StudioPrefill {
  const refs = p.references.length > 0 || !!p.end || !!p.middle || !!p.voiceSample
  const i2v = !refs && !!p.start && !p.continueFrom
  const b64 = i2v && readInput ? readInput(p.start!.file) : ''
  const shown = i2v && b64 !== null ? p.start : undefined
  const kf = (x: { file: string; width: number; height: number }) => ({ image: x.file, width: x.width, height: x.height })
  return {
    params: {
      videoModel: 'minimax-h3', mode: refs ? 'ref2v' : i2v ? 'i2v' : 't2v', seed: -1,
      prompt: p.prompt, durationSeconds: p.durationSeconds, orientation: p.orientation,
      // Spelled out empty, so nothing from the frame's last session rides along.
      refImages: p.references.map((r) => r.file), refImageRoles: p.references.map((r) => r.role),
      // A voice: H3's voice for the speaker; the graph binds it to (S1) when the prompt names no <Audio N>.
      refVideos: [], refAudios: p.voiceSample ? [p.voiceSample] : [], refAudioRoles: p.voiceSample ? [{ kind: 'voice' }] : [],
      keyframes: refs && (p.start || p.middle || p.end)
        ? { ...(p.start ? { start: kf(p.start) } : {}), ...(p.middle ? { middle: kf(p.middle) } : {}), ...(p.end ? { end: kf(p.end) } : {}) } : undefined,
      ...(i2v ? { inputImage: shown?.file, inputImageWidth: shown?.width, inputImageHeight: shown?.height } : {}),
      continueFrom: p.continueFrom,
    },
    ...(shown ? { videoSeed: { filename: shown.file, b64: b64 ?? '', previewUrl: inputViewUrl(shown.file) } } : {}),
  }
}

export const PREFILL_MS = 10 * 60_000
// ponytail: in memory; a Raccoon restart drops open prefills, and the panel then opens the form as it was.
// On globalThis: the POST and GET routes are separate bundles, and a reload of one must not split the store.
const g = globalThis as { filmPrefills?: Map<string, { prefill: FilmVideoPrefill; at: number }> }
const store = (g.filmPrefills ??= new Map())
const sweep = (now: number) => { for (const [id, v] of store) if (now - v.at > PREFILL_MS) store.delete(id) }

/** At most this many held at once (each may carry a start picture): the oldest goes first. */
export const MAX_PREFILLS = 50

export function putPrefill(prefill: FilmVideoPrefill, now = Date.now()): string {
  sweep(now)
  const id = crypto.randomBytes(16).toString('hex')
  store.set(id, { prefill, at: now })
  for (const old of store.keys()) { if (store.size <= MAX_PREFILLS) break; store.delete(old) } // a Map keeps insertion order
  return id
}

/** Kept until it expires, so reopening the panel (or a reload) still fills the form. */
export function takePrefill(id: string, now = Date.now()): FilmVideoPrefill | null {
  sweep(now)
  return store.get(id)?.prefill ?? null
}
