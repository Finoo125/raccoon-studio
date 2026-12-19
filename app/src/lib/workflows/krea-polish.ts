import type { ComfyUIPrompt } from '@/types/comfyui'
import kreaGraph from '../../../workflows/image_krea2.json'
import { krea2TurboWorkflow } from './krea2'

/**
 * The Krea polish (Film Studio spec `2026-12-14-krea-polish-design.md`): a Qwen picture gets Krea 2's photo look and
 * size. Measured on the owner's sheets: Krea 2 Turbo at 0.10 over the picture, 4x-UltraSharp to 1.477x (Krea's own
 * ~2.3 MP), Krea at 0.10 again. euler, never er_sde: at low denoise er_sde lays a crackle over skin and background
 * (see KREA2_REFINE_SAMPLER in krea2.ts). No LoRA, no enhancer: the words are the whole prompt.
 */
export const KREA_POLISH = { engine: 'krea2-turbo', denoise: [0.1, 0.1], upscale: '4x-UltraSharp.pth', scale: 1.477 } as const

/** Every file the polish loads, by the list of ComfyUI's that names it (`Installed` in film/installed.ts). */
export const KREA_POLISH_FILES = {
  unet: [krea2TurboWorkflow.baseModel], textEncoder: [kreaGraph['k:clip'].inputs.clip_name],
  vae: [kreaGraph['k:vae'].inputs.vae_name], upscale: [KREA_POLISH.upscale as string],
}

const SAMPLER = { steps: 8, cfg: 1, sampler_name: 'euler', scheduler: 'simple' }

/** Puts the polish between the graph's picture and its one SaveImage node. */
export function appendKreaPolish(wf: ComfyUIPrompt, words: string, seed: number): void {
  const save = Object.values(wf).find((n) => n.class_type === 'SaveImage')
  if (!save) throw new Error('No picture to polish')
  const vae: [string, number] = ['polish:vae', 0]
  const pass = (n: 1 | 2, pixels: [string, number], denoise: number): [string, number] => {
    wf[`polish:encode${n}`] = { class_type: 'VAEEncode', inputs: { pixels, vae } }
    wf[`polish:sample${n}`] = {
      class_type: 'KSampler',
      inputs: { seed, ...SAMPLER, denoise, model: ['polish:unet', 0], positive: ['polish:pos', 0], negative: ['polish:neg', 0], latent_image: [`polish:encode${n}`, 0] },
    }
    wf[`polish:decode${n}`] = { class_type: 'VAEDecode', inputs: { samples: [`polish:sample${n}`, 0], vae } }
    return [`polish:decode${n}`, 0]
  }

  wf['polish:unet'] = { class_type: 'UNETLoader', inputs: { unet_name: KREA_POLISH_FILES.unet[0], weight_dtype: 'default' } }
  wf['polish:clip'] = { class_type: 'CLIPLoader', inputs: { clip_name: KREA_POLISH_FILES.textEncoder[0], type: 'krea2', device: 'default' } }
  wf['polish:vae'] = { class_type: 'VAELoader', inputs: { vae_name: KREA_POLISH_FILES.vae[0] } }
  wf['polish:pos'] = { class_type: 'CLIPTextEncode', inputs: { text: words, clip: ['polish:clip', 0] } }
  wf['polish:neg'] = { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['polish:pos', 0] } }

  // The picture before its own film grain: UltraSharp would sharpen the grain into specks (the live check's blotchy
  // sky, 2026-12-14). The grain node is left unused, so ComfyUI skips it; the polish grains once at the end.
  const src = save.inputs.images as [string, number]
  const grain = wf[src[0]]
  const first = pass(1, grain?.class_type === 'Film Grain' ? grain.inputs.image as [string, number] : src, KREA_POLISH.denoise[0])
  wf['polish:upscale_model'] = { class_type: 'UpscaleModelLoader', inputs: { model_name: KREA_POLISH.upscale } }
  wf['polish:upscale'] = { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['polish:upscale_model', 0], image: first } }
  wf['polish:scale'] = { class_type: 'ImageScaleBy', inputs: { upscale_method: 'lanczos', scale_by: KREA_POLISH.scale / 4, image: ['polish:upscale', 0] } }
  const second = pass(2, ['polish:scale', 0], KREA_POLISH.denoise[1])
  // ponytail: one grain at the end; the measured chain also grained after pass 1 (Raccoon's Krea graph always does).
  wf['polish:grain'] = {
    class_type: 'Film Grain',
    inputs: { image: second, density: 0.4, intensity: 0.04, highlights: 1.0, supersample_factor: 2, repeats: 1 },
  }
  save.inputs.images = ['polish:grain', 0]
}
