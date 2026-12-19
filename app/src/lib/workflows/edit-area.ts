import type { ComfyUIPrompt } from '@/types/comfyui'
import type { GenerationParams } from '@/types/workflow'

/** Grow and soft edge of the mark, in picture pixels (mockup chips "Grow 8 px", "Soft edge 12 px"). */
export const EDIT_GROW_DEFAULT = 8
export const EDIT_SOFT_DEFAULT = 12
/** The canvas toolbar's menus. Soft edge stops at 30: ImageBlur takes blur_radius <= 31 and sigma <= 10 (v0.45.3). */
export const EDIT_GROW_CHOICES = [0, 8, 16, 32]
export const EDIT_SOFT_CHOICES = [0, 12, 20, 30]

const isLink = (v: unknown): v is [string, number] => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string'

/**
 * Edit Image's "Marked area" (spec 2026-11-24 part 2, approach A): picture 1 is
 * cropped to the context box, the unchanged edit graph renders the crop at the
 * model's full size, and the result is scaled back and composited onto the
 * full-size original through the grown, blurred mark — so nothing outside the
 * mark can change, and a small area gets the model's whole detail.
 *
 * One pass for every edit builder (all load picture 1 with a LoadImage and save
 * with SaveImage), like tiled VAE. The soft edge is GrowMask → blur, never
 * FeatherMask: that one fades the crop's borders, not the mark's edge.
 * Mutates and returns `wf`, as the other render-wide passes do.
 */
/**
 * A mark's paste mask, shared by Edit Image and Edit Video: grown by `grow` px, then blurred by `soft` px
 * (GrowMask → MaskToImage → ImageBlur → ImageToMask; never FeatherMask). Nodes `<prefix>:grow|mimg|blur|soft`.
 */
export function softMaskChain(wf: ComfyUIPrompt, mask: [string, number], grow: number, soft: number, prefix: string): [string, number] {
  wf[`${prefix}:grow`] = { class_type: 'GrowMask', inputs: { mask, expand: grow, tapered_corners: true } }
  wf[`${prefix}:mimg`] = { class_type: 'MaskToImage', inputs: { mask: [`${prefix}:grow`, 0] } }
  // Clamped too: a Regenerate of a job saved before the menu stopped at 30 px would otherwise fail validation.
  if (soft > 0) {
    wf[`${prefix}:blur`] = { class_type: 'ImageBlur', inputs: { image: [`${prefix}:mimg`, 0], blur_radius: Math.min(soft, 31), sigma: Math.min(soft / 2, 10) } }
  }
  wf[`${prefix}:soft`] = { class_type: 'ImageToMask', inputs: { image: [`${prefix}:${soft > 0 ? 'blur' : 'mimg'}`, 0], channel: 'red' } }
  return [`${prefix}:soft`, 0]
}

export function applyEditArea(wf: ComfyUIPrompt, params: GenerationParams): ComfyUIPrompt {
  const picture1 = params.qwenReferences?.[0]
  const box = params.editBox
  if (params.editWhere !== 'area' || !params.editMask || !box || !picture1 || params.editChip) return wf
  const loader = Object.keys(wf).find((id) => wf[id].class_type === 'LoadImage' && wf[id].inputs.image === picture1)
  if (!loader) return wf

  const grow = params.editGrow ?? EDIT_GROW_DEFAULT
  const soft = params.editSoft ?? EDIT_SOFT_DEFAULT
  const saves = Object.keys(wf).filter((id) => wf[id].class_type === 'SaveImage')

  // Everything that read picture 1 now reads the crop.
  for (const node of Object.values(wf)) {
    for (const [k, v] of Object.entries(node.inputs)) if (isLink(v) && v[0] === loader) node.inputs[k] = ['ea:crop', v[1]]
  }
  const at = { x: box.x, y: box.y, width: box.w, height: box.h }
  // ImageCropV2 (ImageCrop is deprecated in v0.45.3): its crop preview is a temp output, which the app never reads as a result.
  wf['ea:crop'] = { class_type: 'ImageCropV2', inputs: { image: [loader, 0], crop_region: at } }
  wf['ea:mask'] = { class_type: 'LoadImageMask', inputs: { image: params.editMask, channel: 'red' } }
  wf['ea:mcrop'] = { class_type: 'CropMask', inputs: { mask: ['ea:mask', 0], ...at } }
  const softMask = softMaskChain(wf, ['ea:mcrop', 0], grow, soft, 'ea')
  for (const save of saves) {
    wf[`ea:scale:${save}`] = {
      class_type: 'ImageScale',
      inputs: { image: wf[save].inputs.images, upscale_method: 'lanczos', width: box.w, height: box.h, crop: 'disabled' },
    }
    wf[`ea:comp:${save}`] = {
      class_type: 'ImageCompositeMasked',
      inputs: { destination: [loader, 0], source: [`ea:scale:${save}`, 0], x: box.x, y: box.y, resize_source: false, mask: softMask },
    }
    wf[save].inputs.images = [`ea:comp:${save}`, 0]
  }
  return wf
}

/**
 * Edit Image's Expand / New shape (plan 3b): picture 1 gets the stamped grey border (`editPad`) in the graph,
 * through core ImagePadForOutpaint (0.5 grey, the colour measured in plan 3a's route b), and the unchanged
 * edit graph renders the padded picture; the task's instruction asks the model to fill the border. Its mask is
 * unused, so `feathering: 0` also skips the node's per-pixel Python loop. Mutates and returns `wf`.
 */
export function applyEditExpand(wf: ComfyUIPrompt, params: GenerationParams): ComfyUIPrompt {
  const picture1 = params.qwenReferences?.[0]
  const pad = params.editPad
  if ((params.editTask !== 'expand' && params.editTask !== 'new-shape') || !pad || !picture1) return wf
  const loader = Object.keys(wf).find((id) => wf[id].class_type === 'LoadImage' && wf[id].inputs.image === picture1)
  if (!loader) return wf
  for (const node of Object.values(wf)) {
    for (const [k, v] of Object.entries(node.inputs)) if (isLink(v) && v[0] === loader) node.inputs[k] = ['ex:pad', v[1]]
  }
  wf['ex:pad'] = { class_type: 'ImagePadForOutpaint', inputs: { image: [loader, 0], ...pad, feathering: 0 } }
  return wf
}
