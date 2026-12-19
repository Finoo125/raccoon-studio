import type { WorkflowDefinition, GenerationParams, AspectRatio } from '@/types/workflow'
import type { ComfyUIPrompt } from '@/types/comfyui'
import baseWorkflow from '../../../workflows/image_moss.json'
import { selectedLoras, prependLoraChain } from './lora-chain'
import { appendFaceDetailer } from './face-detailer'
import { appendFaceSwap } from './face-swap'
import { appendFilmGrain } from './film-grain'
import { appendHiresFix } from './hires-fix'
import { appendImg2Img } from './img2img'

/**
 * MOSS-Image (OpenMOSS, Apache-2.0): a 5B single-stream DiT in FLUX.2's latent
 * space, a stock Qwen3.5-9B text encoder (`CLIPLoader type: moss_image`) and the
 * small FLUX.2 decoder. Core ComfyUI since v0.42; the low-VRAM file set below is
 * 13 GB and the spec's small-card pick (2026-11-14-image-models-and-edit-page-design.md, part 3).
 *
 * Recipe = OpenMOSS's own (50 steps, CFG 3, skip layer 22 over the whole run) on
 * er_sde / simple. It replaced ComfyUI's template (25 steps, CFG 2.5, SLG first half)
 * on 2026-11-15: better prompt following and colour, Laplacian p99 +5%, ~1.7x the time.
 * Their Euler measured -18% detail, so er_sde stays (owner folder 261115 - Bildqualität H3 MOSS Klein).
 *
 * ⚠️ Shift 5 is in the model config (`supported_models.py → MOSSImage`). Never add
 * `ModelSamplingSD3`: it renders uniform noise on every seed (ComfyUI #17119).
 * Turing/Pascal cards are covered by ComfyUI itself: MOSS lists bf16 and fp32 only,
 * so fp16 (which overflows to black) is never picked.
 */

export const MOSS_UNET = 'moss_image_sft_int8_convrot.safetensors'
/** The text encoder, w4a8: it is also the prompt enhancer (no second download). */
export const MOSS_TE = 'qwen3.5_9b_w4a8_gptq.safetensors'
export const MOSS_VAE = 'flux2-vae_small.safetensors'
/** OpenMOSS's recommended negative without its leading "nsfw": this app renders adult pictures on request. */
export const MOSS_NEGATIVE = 'worst quality, bad anatomy, watermark, jpeg artifact'
/**
 * MOSS Edit = chinoll's community edit LoRA (Comfy-Org's rehost, same bytes; no
 * stated licence) on the SFT model, run by core `TextEncodeMOSSImageEdit`. Its
 * `edit_format` must be the layout it was trained with: 'Moss-Image-Edit'.
 */
export const MOSS_EDIT_LORA = 'moss_image_edit_lora_rank_64_bf16.safetensors'
/**
 * MOSS Turbo = lodestones' DMD LoRA (Apache-2.0; their `lora.safetensors`, saved under
 * this name): distilled from SFT at 50 steps / CFG 3 to 8 steps with no CFG.
 */
export const MOSS_DMD_LORA = 'moss_image_sft_8_steps_dmd_lora.safetensors'
/** Picture 1 plus three references, as Qwen Edit. */
export const MOSS_EDIT_SLOTS = 4

/** Refinement passes run euler: a stochastic sampler at low denoise invents texture (krea2.ts). */
const MOSS_REFINE = { sampler_name: 'euler', scheduler: 'simple' } as const

/** The ~1 MP ladder every image family shares; MOSS wants multiples of 16. */
const MOSS_RATIOS: AspectRatio[] = [
  { label: 'Portrait 2:3', width: 832, height: 1216 },
  { label: 'Story 9:16', width: 768, height: 1344 },
  { label: 'Square 1:1', width: 1024, height: 1024 },
  { label: 'Landscape 3:2', width: 1216, height: 832 },
  { label: 'Wide 16:9', width: 1344, height: 768 },
]

interface MossVariant {
  id: string
  name: string
  description: string
  steps: number
  cfg: number
  sampler: string
  scheduler: string
  /** Steps for the low-denoise refinement passes (HiRes fix, detailer). */
  refineSteps: number
  /** Skip-layer guidance runs over this fraction of the schedule (template: t2i 0.5, edit 1.0); absent = none. */
  slgEnd?: number
  /** A built-in model-only LoRA first in the chain (the edit LoRA, the DMD speed LoRA). */
  builtInLora?: string
  /** The Edit preset: pictures in, no enhancer, no base-image modes. */
  edit?: boolean
  /**
   * HiRes off by default. Turbo, measured 2026-12-04 (sampling-ab, hires): the pass smoothed freckles and skin
   * texture away. A native 2 MP render is no way out either: it drifted the subject.
   */
  noHires?: boolean
}

function mossPreset(v: MossVariant): WorkflowDefinition {
  return {
    id: v.id,
    name: v.name,
    description: v.description,
    baseModel: MOSS_UNET,
    supportsNegativePrompt: true,
    supportsLoRA: true,
    loraFamily: 'moss',
    // Runs on the loaded text encoder, like Krea2's — no enhancerFile.
    supportsPromptEnhancer: !v.edit,
    supportsInputImage: true,
    supportsUpscale: true,
    supportsDetailer: true,
    supportsImg2Img: !v.edit,
    supportsControlNet: false,
    supportsIpAdapter: false,
    ariaModelKind: 'unet',
    referenceSlots: v.edit ? MOSS_EDIT_SLOTS : undefined,
    requiredLora: v.builtInLora,
    aspectRatios: MOSS_RATIOS,
    defaultParams: {
      width: 832,
      height: 1216,
      seed: -1,
      upscale: !v.noHires,
      // Opt-in, as on Krea2 and Qwen: the enhancer rewrites what the user typed.
      promptEnhancer: false,
      negativePrompt: MOSS_NEGATIVE,
      steps: v.steps,
      cfg: v.cfg,
      sampler: v.sampler,
      scheduler: v.scheduler,
    },
    buildPrompt(params: GenerationParams): ComfyUIPrompt {
      const wf = JSON.parse(JSON.stringify(baseWorkflow)) as ComfyUIPrompt
      const seed = params.seed < 0 ? Math.floor(Math.random() * 9999999999999) : params.seed
      const cfg = v.cfg

      wf['m:unet'].inputs.unet_name = params.ariaModel || MOSS_UNET
      Object.assign(wf['m:sampler'].inputs, { seed, steps: v.steps, cfg, sampler_name: v.sampler, scheduler: v.scheduler })
      Object.assign(wf['m:latent'].inputs, {
        width: params.width,
        height: params.height,
        batch_size: Math.max(1, Math.min(4, Math.round(params.batchSize ?? 1))),
      })
      wf['m:neg'].inputs.text = params.negativePrompt ?? MOSS_NEGATIVE
      // The guided model every sampler reads: skip-layer guidance on the LoRA stack, or the stack itself.
      let guided: [string, number] = ['m:slg', 0]
      if (v.slgEnd === undefined) {
        delete wf['m:slg']
        guided = ['m:loras', 0]
        wf['m:sampler'].inputs.model = guided
      } else {
        wf['m:slg'].inputs.end_percent = v.slgEnd
      }

      // Pictures = the Edit preset only: pictures an edit left in the form must
      // never reach a text-to-image render.
      const refs = v.edit ? (params.qwenReferences ?? []).slice(0, MOSS_EDIT_SLOTS) : []

      // Prompt enhancer by node presence (the Krea2 pattern). It reads the text
      // encoder before the LoRA stack: LoRAs here are model-only. `thinking: false`
      // in the template is measured (decision run D5, 2026-11-14): no reasoning leaked
      // into the caption either way (0/6 each, read through PreviewAny) and off took
      // 3–9 s against 33–44 s — unlike Qwen 2.1's finetune, which leaked with it off.
      if (params.promptEnhancer === true && !v.edit) {
        wf['m:enhance'].inputs.prompt = params.prompt
        // Follows the render seed: a fixed enhancer seed made one bad draw fail every time on Krea2.
        wf['m:enhance'].inputs['sampling_mode.seed'] = seed
        wf['m:pos'].inputs.text = ['m:enhance', 0]
      } else {
        delete wf['m:enhance']
        wf['m:pos'].inputs.text = params.prompt
      }

      if (refs.length > 0) {
        // ComfyUI's image_moss_image_edit.json: picture 1 at ~1 MP on a 16 px grid
        // sets the canvas; every reference enters at exactly that size (the
        // encode node feeds them to the model as they arrive).
        refs.forEach((image, i) => {
          wf[`m:pic:${i}`] = { class_type: 'LoadImage', inputs: { image, upload: 'image' } }
        })
        wf['m:pic:scale'] = { class_type: 'ImageScaleToTotalPixels', inputs: { image: ['m:pic:0', 0], upscale_method: 'lanczos', megapixels: 1, resolution_steps: 16 } }
        wf['m:pic:size'] = { class_type: 'GetImageSize', inputs: { image: ['m:pic:scale', 0] } }
        const pictures: Record<string, [string, number]> = { 'images.image_0': ['m:pic:scale', 0] }
        for (let i = 1; i < refs.length; i++) {
          wf[`m:pic:${i}:fit`] = {
            class_type: 'ImageScale',
            inputs: { image: [`m:pic:${i}`, 0], upscale_method: 'lanczos', width: ['m:pic:size', 0], height: ['m:pic:size', 1], crop: 'center' },
          }
          pictures[`images.image_${i}`] = [`m:pic:${i}:fit`, 0]
        }
        for (const id of ['m:pos', 'm:neg']) {
          const { text, clip } = wf[id].inputs
          wf[id] = {
            class_type: 'TextEncodeMOSSImageEdit',
            inputs: { clip, prompt: text, vae: ['m:vae', 0], edit_format: 'Moss-Image-Edit', image_strength: 1, ...pictures },
          }
        }
        Object.assign(wf['m:latent'].inputs, { width: ['m:pic:size', 0], height: ['m:pic:size', 1], batch_size: 1 })
      }

      // The built-in LoRA is part of the preset, not a user pick: model-only, upstream
      // of the user stack so it composes with theirs.
      const editSrc = prependLoraChain(wf, v.builtInLora ? [{ name: v.builtInLora, strength: 1 }] : [], { model: ['m:unet', 0] }, 'moss:edit')

      // User LoRA stack — every rgthree slot written explicitly, a fifth LoRA chained upstream.
      const loras = selectedLoras(params)
      for (let i = 0; i < 4; i++) {
        const slot = `0${i + 1}`
        wf['m:loras'].inputs[`lora_${slot}`] = loras[i]?.name ?? 'None'
        wf['m:loras'].inputs[`strength_${slot}`] = loras[i]?.strength ?? 1
      }
      const loraSrc = prependLoraChain(wf, loras.slice(4), { model: editSrc.model, clip: ['m:clip', 0] }, 'lora:x')
      wf['m:loras'].inputs.model = loraSrc.model
      wf['m:loras'].inputs.clip = loraSrc.clip

      // The Edit preset's canvas is picture 1: a base image left from another preset must not rewire it.
      const decoded: [string, number] = v.edit
        ? ['m:decode', 0]
        : appendImg2Img(wf, params, { ksamplerId: 'm:sampler', vae: ['m:vae', 0], decoded: ['m:decode', 0] })
      wf['m:save'].inputs.images = decoded

      const faceFromModel = params.faceSwapSource === 'model'
      const faceSwapActive = Boolean(params.faceSwap && (faceFromModel ? params.faceModel : params.inputImage))
      const refine = { steps: v.refineSteps, cfg, ...MOSS_REFINE }

      if (params.upscale !== false) {
        appendHiresFix(wf, {
          saveNodeId: 'm:save',
          imageSource: decoded,
          model: guided,
          positive: ['m:pos', 0],
          negative: ['m:neg', 0],
          vae: ['m:vae', 0],
          upscaleModel: '4x-UltraSharp.pth',
          netScale: 1.5,
          modelScale: 4,
          sampler: { ...refine, denoise: 0.15, seed },
        })
      }

      // Forced on whenever a swap is active: the detailer-then-swap order keeps the
      // swapped identity, and on Krea2 it is what stopped black frames (krea2.ts).
      if (params.detailer !== false || faceSwapActive) {
        appendFaceDetailer(wf, {
          saveNodeId: 'm:save',
          model: guided,
          clip: ['m:loras', 1],
          vae: ['m:vae', 0],
          positive: ['m:pos', 0],
          negative: ['m:neg', 0],
          sampler: { ...refine, denoise: 0.25, seed },
        })
      }

      if (faceSwapActive) {
        appendFaceSwap(wf, {
          saveNodeId: 'm:save',
          ...(faceFromModel ? { faceModelName: params.faceModel! } : { faceFilename: params.inputImage! }),
          swapModel: params.faceSwapModel,
          pixelBoost: params.faceSwapPixelBoost,
          pixelBoostSize: params.faceSwapPixelBoostSize,
          identity: params.faceSwapIdentity,
        })
      }

      appendFilmGrain(wf, 'm:save', { intensity: 0.04 })
      return wf
    },
  }
}

export const mossImageWorkflow = mossPreset({
  id: 'moss',
  name: 'MOSS Image',
  description: 'Small-card all-rounder: photos, anime and text in pictures. Apache-2.0.',
  steps: 50,
  cfg: 3,
  sampler: 'er_sde',
  scheduler: 'simple',
  refineSteps: 12,
  slgEnd: 1,
})

/**
 * MOSS Turbo (owner's pick, 2026-11-15): the DMD LoRA's own recipe — 8 steps, CFG 1,
 * euler / simple, no skip-layer guidance (it needs a negative branch). Decision run D3:
 * clean, no banding, Laplacian p99 0.91 / 0.83x of the 25-step template recipe at about a tenth of the time.
 */
export const mossTurboWorkflow = mossPreset({
  id: 'moss-turbo',
  name: 'MOSS Turbo',
  description: 'MOSS Image in 8 steps with the DMD speed LoRA: much faster, slightly less fine detail. Apache-2.0.',
  steps: 8,
  cfg: 1,
  sampler: 'euler',
  scheduler: 'simple',
  refineSteps: 8,
  builtInLora: MOSS_DMD_LORA,
  noHires: true,
})

/**
 * MOSS Edit: the template's recipe — 30 steps, CFG 4 (the negative branch
 * matters: lower and jewellery appears out of nowhere), euler / normal, SLG over
 * the whole schedule. Small edits by words (colour, clothes, hair); it fails
 * pose changes, and most one-click tasks are greyed for it (edit-tasks.ts).
 */
export const mossEditWorkflow = mossPreset({
  id: 'moss-edit',
  name: 'MOSS Edit',
  description: 'Edit by instruction on small cards: colours, clothes, hair. No pose changes; few one-click tasks. Community edit LoRA, no stated licence.',
  steps: 30,
  cfg: 4,
  sampler: 'euler',
  scheduler: 'normal',
  refineSteps: 12,
  slgEnd: 1,
  builtInLora: MOSS_EDIT_LORA,
  edit: true,
})
