import type { ComfyUIPrompt } from '@/types/comfyui'
import type { StarterFile } from '@/lib/models/starter'

/**
 * SAM 3.1 for Click to select (owner 2026-11-25): ComfyUI's own repackage, ungated. Meta's SAM License
 * allows use, redistribution and commercial use (it bars military and weapons uses); we link, not host.
 */
export const SAM3_FILE: StarterFile = {
  name: 'sam3.1_multiplex_fp16.safetensors',
  folder: 'checkpoints',
  url: 'https://huggingface.co/Comfy-Org/sam3.1/resolve/main/checkpoints/sam3.1_multiplex_fp16.safetensors',
  sizeMb: 1746,
}

export interface SelectPoint {
  x: number
  y: number
  /** false = "not this" (Alt-click). */
  positive: boolean
}

const coords = (points: SelectPoint[], positive: boolean) =>
  JSON.stringify(points.filter((p) => p.positive === positive).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })))

/**
 * Edit Image's Click to select: core ComfyUI's SAM 3 finds the object under the
 * clicked points on picture 1. The mask comes back as a temp PreviewImage
 * (white = selected), never a gallery file.
 */
export function selectGraph(image: string, ckpt: string, points: SelectPoint[]): ComfyUIPrompt {
  return {
    's:ckpt': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
    's:img': { class_type: 'LoadImage', inputs: { image, upload: 'image' } },
    's:det': {
      class_type: 'SAM3_Detect',
      inputs: {
        model: ['s:ckpt', 0], image: ['s:img', 0], threshold: 0.5, refine_iterations: 2, individual_masks: false,
        positive_coords: coords(points, true), negative_coords: coords(points, false),
      },
    },
    's:mimg': { class_type: 'MaskToImage', inputs: { mask: ['s:det', 0] } },
    's:out': { class_type: 'PreviewImage', inputs: { images: ['s:mimg', 0] } },
  }
}

/** The SAM 3 checkpoint ComfyUI lists, if any. */
export function samCheckpoint(ckpts: string[]): string | null {
  return ckpts.find((n) => /sam3/i.test(n)) ?? null
}
