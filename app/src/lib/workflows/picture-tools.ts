import type { ComfyUIPrompt } from '@/types/comfyui'
import type { GenerationParams } from '@/types/workflow'
import type { StarterFile } from '@/lib/models/starter'
import { appendFaceSwap } from './face-swap'
import { HIRES_UPSCALE_MODEL, HIRES_MODEL_SCALE } from './hires-fix'
import { editTaskById } from './edit-tasks'

/**
 * Small graphs that work on an existing picture (Film API, Picture Studio
 * spec §5): no model renders, so they run in seconds. `picture` and `face` are
 * LoadImage names (an output carries its ` [output]` annotation).
 */

/** Face from card: the card's face swapped onto the picture with Raccoon's own chain and default model, last, like every swap. */
export function buildPictureFaceSwapPrompt(picture: string, face: string): ComfyUIPrompt {
  const wf = {
    'pic:load': { class_type: 'LoadImage', inputs: { image: picture } },
    'pic:save': { class_type: 'SaveImage', inputs: { filename_prefix: 'FaceSwap_', images: ['pic:load', 0] } },
  } as unknown as ComfyUIPrompt
  appendFaceSwap(wf, { saveNodeId: 'pic:save', faceFilename: face })
  return wf
}

/**
 * A plain ESRGAN upscale to `netScale`× with the model hires fix uses: no resample, so nothing in the picture changes.
 * The alpha (LoadImage's MASK, 1 − alpha) is joined back, so a cut-out stays see-through; JoinImageWithAlpha resizes
 * it to the picture, and a picture without alpha (ComfyUI's empty 64×64 mask) comes out opaque.
 * ponytail: the 4× intermediate of a 4096 px picture is ~3 GB of RAM; cap the side if that bites.
 */
export function buildPictureUpscalePrompt(picture: string, netScale = 1.5, prefix = 'Upscale_'): ComfyUIPrompt {
  return {
    'pic:load': { class_type: 'LoadImage', inputs: { image: picture } },
    'pic:model': { class_type: 'UpscaleModelLoader', inputs: { model_name: HIRES_UPSCALE_MODEL } },
    'pic:up': { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['pic:model', 0], image: ['pic:load', 0] } },
    'pic:scale': { class_type: 'ImageScaleBy', inputs: { upscale_method: 'lanczos', scale_by: netScale / HIRES_MODEL_SCALE, image: ['pic:up', 0] } },
    'pic:alpha': { class_type: 'JoinImageWithAlpha', inputs: { image: ['pic:scale', 0], alpha: ['pic:load', 1] } },
    'pic:save': { class_type: 'SaveImage', inputs: { filename_prefix: prefix, images: ['pic:alpha', 0] } },
  } as unknown as ComfyUIPrompt
}

/** Cut out's model (owner 2026-11-25): ComfyUI's own repackage of BiRefNet, MIT. */
export const BIREFNET_FILE: StarterFile = {
  name: 'birefnet.safetensors',
  folder: 'background_removal',
  url: 'https://huggingface.co/Comfy-Org/BiRefNet/resolve/main/background_removal/birefnet.safetensors',
  sizeMb: 444,
}

/**
 * Cut out: BiRefNet's foreground as the alpha of a PNG — ComfyUI's own template (JoinImageWithAlpha takes
 * 1 − mask) — with white under the see-through part: an edit model reads RGB only, and the next edit of a
 * cut-out otherwise brought the old background back (live, 2026-11-25). Screen with the background as white.
 */
export function buildCutOutPrompt(picture: string, prefix = 'CutOut_'): ComfyUIPrompt {
  return {
    'cut:load': { class_type: 'LoadImage', inputs: { image: picture } },
    'cut:model': { class_type: 'LoadBackgroundRemovalModel', inputs: { bg_removal_name: BIREFNET_FILE.name } },
    'cut:mask': { class_type: 'RemoveBackground', inputs: { bg_removal_model: ['cut:model', 0], image: ['cut:load', 0] } },
    'cut:inv': { class_type: 'InvertMask', inputs: { mask: ['cut:mask', 0] } },
    'cut:bg': { class_type: 'MaskToImage', inputs: { mask: ['cut:inv', 0] } },
    'cut:white': { class_type: 'ImageBlend', inputs: { image1: ['cut:load', 0], image2: ['cut:bg', 0], blend_factor: 1, blend_mode: 'screen' } },
    'cut:join': { class_type: 'JoinImageWithAlpha', inputs: { image: ['cut:white', 0], alpha: ['cut:inv', 0] } },
    'cut:save': { class_type: 'SaveImage', inputs: { images: ['cut:join', 0], filename_prefix: prefix } },
  } as unknown as ComfyUIPrompt
}

/** Where Edit Image's tool results are saved: the gallery's images folder, like the edit models' own. */
export const EDIT_TOOL_PREFIX = 'images/EDIT/%year%-%month%-%day%/%hour%%minute%%second%-'

/** Edit Image's tool tasks: their own small graph on picture 1, whatever edit model is picked; null for a task a model renders. */
export function editToolPrompt(p: GenerationParams): ComfyUIPrompt | null {
  const tool = p.editTask && editTaskById(p.editTask).tool
  const picture = p.qwenReferences?.[0]
  if (!tool || !picture) return null
  return tool === 'upscale'
    ? buildPictureUpscalePrompt(picture, 1.5, `${EDIT_TOOL_PREFIX}Upscale_`)
    : buildCutOutPrompt(picture, `${EDIT_TOOL_PREFIX}CutOut_`)
}
