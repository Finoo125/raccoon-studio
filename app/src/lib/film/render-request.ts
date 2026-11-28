import type { VideoGenerationParams } from '@/types/video-workflow'
import {
  minimaxH3Workflow, H3_REF_ROLES, H3_REF_MAX, H3_EDIT_PICTURE_MAX, ORIENTATIONS,
  H3_MIN_DURATION_S, H3_MAX_DURATION_S, H3_FPS, type VideoPostParams,
} from '@/lib/workflows/minimax-h3'

/** The Film API's contract version. A breaking change to any /api/film/v1 route means v2. */
export const FILM_API_VERSION = 1

/**
 * Every file a film request names: under film/ (input/film for pictures, sounds
 * and reference videos; output/film/... for clips and takes), plain segments
 * only — no `..`, no drive, no backslash.
 */
export const FILM_PATH = /^film\/(?:[\w-]+\/)*[\w-]+\.[a-z0-9]+$/i

/**
 * What every film render runs with. A film draft is UNFINISHED on purpose: the
 * picked take gets Raccoon's finishing chain later (/api/film/v1/finish), on its
 * own frames. The builder grains only on `filmGrain === true`, but the Generate
 * form shows grain ON when it is unset, so a film request spells out `false`.
 */
export const FILM_DRAFT_FORM: Partial<VideoGenerationParams> = {
  videoModel: 'minimax-h3', fps: H3_FPS, rife: false, upscale: false, sharpen: false, filmGrain: false,
  swapFaces: false, seedHunt: false, realismLora: false, ref2vTurbo: false, faceId: false, motionLora: false,
}

type Check = (v: unknown) => boolean
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const oneOf = (...xs: unknown[]): Check => (v) => xs.includes(v)
const filmPath: Check = (v) => typeof v === 'string' && FILM_PATH.test(v)
const posInt: Check = (v) => Number.isInteger(v) && (v as number) > 0
const paths = (max: number): Check => (v) => Array.isArray(v) && v.length <= max && v.every(filmPath)
const ROLE_IDS = H3_REF_ROLES.map((r) => r.id as string)
const roles: Check = (v) => Array.isArray(v) && v.every((r) => r === null || ROLE_IDS.includes(r))
const keyframes: Check = (v) => isObj(v) && Object.entries(v).every(([slot, k]) =>
  ['start', 'middle', 'end'].includes(slot) && isObj(k) && filmPath(k.image)
  && Object.keys(k).every((key) => ['image', 'width', 'height'].includes(key))
  && (k.width === undefined || posInt(k.width)) && (k.height === undefined || posInt(k.height)))

/** The fields a film render may set, each with its check. Anything else is refused by name. */
const FIELDS: Record<string, Check> = {
  mode: oneOf('t2v', 'i2v', 'ref2v', 'edit'),
  prompt: (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 20_000,
  seed: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffffffff,
  durationSeconds: (v) => typeof v === 'number' && v >= H3_MIN_DURATION_S && v <= H3_MAX_DURATION_S,
  orientation: oneOf(...ORIENTATIONS.map((o) => o.value)),
  vramMode: oneOf('low', 'medium', 'high'),
  turbo: oneOf(false, 'draft', 'fast'),
  h3Checkpoint: oneOf('base', 'eros', 'hybrid', 'sparseref', 'prism'),
  inputImage: filmPath, endImage: filmPath, continueFrom: filmPath, editSource: filmPath,
  inputImageWidth: posInt, inputImageHeight: posInt, endImageWidth: posInt, endImageHeight: posInt,
  refImages: paths(H3_REF_MAX.images), refVideos: paths(H3_REF_MAX.videos), refAudios: paths(H3_REF_MAX.audios),
  refImageRoles: roles,
  keyframes,
  editKind: oneOf('vfx', 'style', 'head'),
  editFollow: oneOf('exact', 'loose'),
  editJoin: oneOf('seamless', 'fast'),
  editPictures: paths(H3_EDIT_PICTURE_MAX),
  editPictureRoles: roles,
}

/** A role list must describe its picture list slot for slot. */
const sameLength = (b: Record<string, unknown>, list: string, rolesKey: string) =>
  b[rolesKey] === undefined || (Array.isArray(b[list]) && (b[list] as unknown[]).length === (b[rolesKey] as unknown[]).length)

/**
 * A film render request → the Generate Video form's params, or why not.
 * Callers are server-to-server (the request guard keeps other sites out), but
 * every value is still checked here: file names end up in a graph ComfyUI reads
 * from disk. Edit's probed fields (`editSource*` size, frames, sound) are not
 * accepted — the render route probes the source itself.
 */
export function filmRenderParams(body: unknown): { params: VideoGenerationParams } | { error: string } {
  if (!isObj(body)) return { error: 'The request must be a JSON object' }
  for (const [key, value] of Object.entries(body)) {
    const check = FIELDS[key]
    if (!check) return { error: `Unknown field: ${key}` }
    if (!check(value)) return { error: `Invalid ${key}` }
  }
  for (const key of ['mode', 'prompt', 'seed']) if (body[key] === undefined) return { error: `Missing ${key}` }
  const edit = body.mode === 'edit'
  if (!edit && body.durationSeconds === undefined) return { error: 'Missing durationSeconds' }
  if (edit !== (body.editSource !== undefined)) return { error: edit ? 'Missing editSource' : 'editSource is for mode edit only' }
  if (!sameLength(body, 'refImages', 'refImageRoles')) return { error: 'Invalid refImageRoles: one per picture' }
  if (!sameLength(body, 'editPictures', 'editPictureRoles')) return { error: 'Invalid editPictureRoles: one per picture' }

  const v = { ...body } as Record<string, unknown>
  // JSON has no undefined: a picture with no role arrives as null.
  for (const key of ['refImageRoles', 'editPictureRoles']) {
    if (Array.isArray(v[key])) v[key] = (v[key] as unknown[]).map((r) => r ?? undefined)
  }
  // Film clips live in ComfyUI's output folder; the annotation makes LoadVideo read from there.
  if (edit) v.editSource = `${v.editSource} [output]`
  return { params: { ...minimaxH3Workflow.defaultParams, ...FILM_DRAFT_FORM, ...v } as VideoGenerationParams }
}

const PASSES = ['rife', 'upscale', 'sharpen', 'filmGrain'] as const

/** A finish request (`{ clip, rife?, upscale?, sharpen?, filmGrain? }`); every pass defaults on (spec §5.5). */
export function filmFinishRequest(body: unknown): { clip: string; post: VideoPostParams } | { error: string } {
  if (!isObj(body)) return { error: 'The request must be a JSON object' }
  for (const [key, value] of Object.entries(body)) {
    if (key === 'clip') continue
    if (!(PASSES as readonly string[]).includes(key)) return { error: `Unknown field: ${key}` }
    if (typeof value !== 'boolean') return { error: `Invalid ${key}` }
  }
  if (!filmPath(body.clip)) return { error: 'Invalid clip' }
  const post = Object.fromEntries(PASSES.map((p) => [p, body[p] !== false])) as VideoPostParams
  return { clip: body.clip as string, post }
}
