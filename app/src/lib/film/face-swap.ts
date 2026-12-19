import { comboOptions } from '@/lib/models/installed'
import { H3_SAVE_ENCODING } from '@/lib/workflows/minimax-h3'
import { buildVideoFaceSwapPrompt, MAX_SWAP_CHARACTERS, OCCLUSION_OFF, VIDEO_SWAP_NODE } from '@/lib/workflows/video-face-swap'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { isOutputClip } from './prefills'
import { FILM_PATH } from './render-request'

/**
 * Film API face swaps (Film Studio's POV films): the people's own faces put back onto a finished take, as the last step.
 * The settings are the owner's (2026-12-15): H3's face flickers at its block borders, and InSwapper at 768 px gives a
 * steady, sharp one.
 */
export const FILM_SWAP_MODEL = 'inswapper_128.onnx'
const FILM_OCCLUDER = 'xseg_1.onnx'

/** `picture`: the face put on; `reference`: how that person looks in the clip (left out: `picture`). */
export interface FilmSwapFace { picture: string; reference?: string }
export interface FilmFaceSwap { clip: string; faces: FilmSwapFace[] }

const filmPath = (v: unknown): v is string => typeof v === 'string' && FILM_PATH.test(v)

/** `{ clip, faces: [{ picture, reference? }] }`: a clip in ComfyUI's output folder, faces from `uploads`. */
export function filmFaceSwapRequest(body: unknown): FilmFaceSwap | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Partial<FilmFaceSwap>
  if (!isOutputClip(b.clip)) return { error: 'Invalid clip' }
  if (!Array.isArray(b.faces) || !b.faces.length || b.faces.length > MAX_SWAP_CHARACTERS) return { error: `Invalid faces: 1 to ${MAX_SWAP_CHARACTERS}` }
  if (!b.faces.every((f) => filmPath(f?.picture) && (f.reference === undefined || filmPath(f.reference)))) return { error: 'Invalid faces' }
  return { clip: b.clip as string, faces: b.faces }
}

/** The swap's graph, or what this ComfyUI lacks for it. `info`: its `/object_info` of the swap node. */
export function filmFaceSwapGraph(r: FilmFaceSwap, info: unknown): { graph: ComfyUIPrompt } | { error: string; missing?: string[] } {
  if (!(info as Record<string, unknown> | null)?.[VIDEO_SWAP_NODE]) return { error: 'Raccoon’s face swap nodes are not loaded in ComfyUI' }
  if (!comboOptions(info, VIDEO_SWAP_NODE, 'swap_model').includes(FILM_SWAP_MODEL)) {
    return { error: `${FILM_SWAP_MODEL} is not installed`, missing: [FILM_SWAP_MODEL] }
  }
  const graph = buildVideoFaceSwapPrompt({
    clip: { file: r.clip, location: 'output' },
    characters: r.faces.map((f) => ({ reference: f.reference ?? f.picture, sourceImage: f.picture })),
    swapModel: FILM_SWAP_MODEL, pixelBoost: '768x768',
    occluder: comboOptions(info, VIDEO_SWAP_NODE, 'occlusion').includes(FILM_OCCLUDER) ? FILM_OCCLUDER : OCCLUSION_OFF,
    // A take that shows no face comes back as it is.
    strict: false,
  })
  const { video, filename_prefix } = graph['vfs:save'].inputs
  graph['vfs:save'].inputs = { video, filename_prefix, ...H3_SAVE_ENCODING }
  return { graph }
}
