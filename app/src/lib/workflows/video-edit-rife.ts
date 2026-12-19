import type { ComfyUIPrompt } from '@/types/comfyui'
import { H3_SAVE_ENCODING } from './minimax-h3'

/**
 * Video Editing's Smooth slow motion (spec §4.6, Results #7): a file read from its path, RIFE-interpolated to the dense
 * rate and saved at that rate, so it keeps the source's timeline with more frames (from `window`'s start, when it reads
 * only that part). No sound: a retimed clip's sound is a file of its own. `prefix` lands under ComfyUI's output folder,
 * outside the Gallery's `images/` and `video/`. `chunk`: these source frames instead (`skip`, `cap`), keeping the first
 * `keep` frames RIFE makes (Smooth in chunks, `comfy-chunks.ts`).
 */
export function rifeGraph(path: string, sourceFps: number, fps: number, prefix: string, window?: { inSec: number; outSec: number }, chunk?: { skip: number; cap: number; keep: number | null }): ComfyUIPrompt {
  // Only the window's frames are loaded: ComfyUI holds them, and RIFE's, in memory.
  const skip = chunk ? chunk.skip : window ? Math.round(window.inSec * sourceFps) : 0
  const cap = chunk ? chunk.cap : window ? Math.round((window.outSec - window.inSec) * sourceFps) : 0
  const take: ComfyUIPrompt = chunk?.keep ? { 've:keep': { class_type: 'ImageFromBatch', inputs: { image: ['ve:rife', 0], batch_index: 0, length: chunk.keep } } } : {}
  return {
    ...take,
    've:load': {
      class_type: 'VHS_LoadVideoPath',
      inputs: { video: path, force_rate: 0, custom_width: 0, custom_height: 0, frame_load_cap: cap, skip_first_frames: skip, select_every_nth: 1 },
    },
    've:rife': { class_type: 'RIFEInterpolation', inputs: { images: ['ve:load', 0], source_fps: sourceFps, target_fps: fps, scale: 1 } },
    've:video': { class_type: 'CreateVideo', inputs: { images: [chunk?.keep ? 've:keep' : 've:rife', 0], fps } },
    've:save': { class_type: 'SaveVideo', inputs: { video: ['ve:video', 0], filename_prefix: prefix, ...H3_SAVE_ENCODING } },
  }
}
