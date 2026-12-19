import type { WorkflowDefinition, GenerationParams, AspectRatio } from '@/types/workflow'
import type { ComfyUIPrompt } from '@/types/comfyui'
import baseWorkflow from '../../../workflows/image_h3_image.json'
import prompts from './h3-image-prompts.json'
import { appendFaceDetailer } from './face-detailer'
import { appendFaceSwap } from './face-swap'
import { appendFilmGrain } from './film-grain'
import { MOSS_TE } from './moss'
import { selectedLoras, prependLoraChain } from './lora-chain'

/**
 * MiniMax-H3-Image (MiniMax, 2026-11-10): the H3 video DiT without its audio
 * layers, PDD-distilled to 6 steps at CFG 1, with its own 2D image VAE. Recipe =
 * ComfyUI v0.45's `image_minimax_h3_image_t2i.json`: core
 * `MiniMaxH3ImageConditioning` makes the latent, a plain KSampler euler / simple,
 * **no shift node**. It works from 4 MP up (best ~16 MP); below that it goes soft.
 *
 * Family `'h3image'`, never `'h3'`: `presetOk` counts installed models of a
 * preset's family as available, so every H3 *video* checkpoint would light this
 * preset up and fill its Model list. Its DiT is the video one minus the audio
 * stack (lora-arch.ts); its LoRA slots list the H3 LoRAs (`loraPoolFor`).
 *
 * Licence: MiniMax-H3-Image Community License — the name must show in the UI
 * (preset names carry it), and no RunPod image may bundle these weights.
 */

export const H3_IMAGE_UNET = 'minimax_h3_image_pruned_int8_convrot.safetensors'
export const H3_IMAGE_VAE = 'minimax_h3_image_vae_fp16.safetensors'
/** The H3 video text encoder, unchanged ("If you run MiniMax H3 today, you already have that file"). */
export const H3_IMAGE_TE = 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'
/** The prompt expander: byte-identical to MOSS's text encoder (same sha256 in both HF repos). */
export const H3_IMAGE_PE = MOSS_TE

/** Picture 1 plus three references, as the other edit presets (the model takes 16). */
export const H3_IMAGE_EDIT_SLOTS = 4

/** Refinement passes run euler: a stochastic sampler at low denoise invents texture (krea2.ts). */
const H3_REFINE = { sampler_name: 'euler', scheduler: 'simple' } as const

// The ladders (multiples of 32), index for index. 8 MP is the default for every card
// (owner, 2026-11-15); the "16 MP" switch (`upscale`) renders the same shape from the
// 16 MP ladder — MiniMax says the model is best near 16 MP. 25.9 s vs 15.8 s on the 5090.
export const H3_RATIOS_8MP: AspectRatio[] = [
  { label: 'Portrait 2:3', width: 2368, height: 3552 },
  { label: 'Story 9:16', width: 2176, height: 3872 },
  { label: 'Square 1:1', width: 2912, height: 2912 },
  { label: 'Landscape 3:2', width: 3552, height: 2368 },
  { label: 'Wide 16:9', width: 3872, height: 2176 },
]
export const H3_RATIOS_16MP: AspectRatio[] = [
  { label: 'Portrait 2:3', width: 3360, height: 5024 },
  { label: 'Story 9:16', width: 3072, height: 5472 },
  { label: 'Square 1:1', width: 4096, height: 4096 },
  { label: 'Landscape 3:2', width: 5024, height: 3360 },
  { label: 'Wide 16:9', width: 5472, height: 3072 },
]

interface H3ImageVariant {
  id: string
  name: string
  description: string
  /** The Edit preset: pictures in, picture 1 scaled to 4 MP sets the canvas. */
  edit?: boolean
}

function h3ImagePreset(v: H3ImageVariant): WorkflowDefinition {
  // Edits follow picture 1 at 4 MP, so the 16 MP switch is text-to-image only.
  const ratios = H3_RATIOS_8MP
  return {
    id: v.id,
    name: v.name,
    description: v.description,
    baseModel: H3_IMAGE_UNET,
    loraFamily: 'h3image',
    supportsNegativePrompt: false,
    supportsLoRA: true,
    supportsPromptEnhancer: true,
    enhancerFile: H3_IMAGE_PE,
    supportsInputImage: true,
    supportsUpscale: !v.edit,
    upscaleTile: { label: '16 MP', hint: 'Renders at 16 MP instead of 8: more detail, about 1.6× the time' },
    supportsDetailer: true,
    supportsImg2Img: false,
    supportsControlNet: false,
    supportsIpAdapter: false,
    ariaModelKind: 'unet',
    referenceSlots: v.edit ? H3_IMAGE_EDIT_SLOTS : undefined,
    aspectRatios: ratios,
    defaultParams: {
      width: ratios[0].width,
      height: ratios[0].height,
      seed: -1,
      upscale: false,
      // ComfyUI's templates: off for t2i (it rewrites what the user typed), on for edits.
      promptEnhancer: v.edit === true,
      // Off: at 8-16 MP its ~1 MP face redraw comes back blotchy and over-sharpened,
      // every seed of the 2026-11-15 A/B (owner folder 261115 - Bildqualität H3 MOSS Klein).
      detailer: false,
      steps: 6,
      cfg: 1,
      sampler: 'euler',
      scheduler: 'simple',
    },
    buildPrompt(params: GenerationParams): ComfyUIPrompt {
      const wf = JSON.parse(JSON.stringify(baseWorkflow)) as ComfyUIPrompt
      const seed = params.seed < 0 ? Math.floor(Math.random() * 9999999999999) : params.seed

      wf['h:unet'].inputs.unet_name = params.ariaModel || H3_IMAGE_UNET
      wf['h:sampler'].inputs.seed = seed
      // A size off the 8 MP ladder (an older job's 16 MP) renders as it was saved.
      const i = H3_RATIOS_8MP.findIndex((r) => r.width === params.width && r.height === params.height)
      const size = !v.edit && params.upscale === true && i >= 0 ? H3_RATIOS_16MP[i] : params
      Object.assign(wf['h:cond'].inputs, { prompt: params.prompt, width: size.width, height: size.height })

      // H3 LoRAs patch the DiT only (no text-encoder keys); the detailer redraws with the same stack.
      const model = prependLoraChain(wf, selectedLoras(params), { model: ['h:unet', 0] }, 'h:lora').model
      wf['h:sampler'].inputs.model = model
      // Pictures = the Edit preset only: pictures an edit left in the form must
      // never reach a text-to-image render.
      const refs = v.edit ? (params.qwenReferences ?? []).slice(0, H3_IMAGE_EDIT_SLOTS) : []
      const batch = refs.length > 0 ? 1 : Math.max(1, Math.min(4, Math.round(params.batchSize ?? 1)))
      if (batch > 1) {
        wf['h:batch'] = { class_type: 'RepeatLatentBatch', inputs: { samples: ['h:cond', 1], amount: batch } }
        wf['h:sampler'].inputs.latent_image = ['h:batch', 0]
      }

      // ComfyUI's edit template: picture 1 scaled to 4 MP on a 32 px grid is the canvas
      // and <Picture 1>; the others go in as loaded (the node scales references itself).
      const pictures: Record<string, [string, number]> = {}
      refs.forEach((image, i) => {
        wf[`h:pic:${i}`] = { class_type: 'LoadImage', inputs: { image, upload: 'image' } }
        pictures[`images.image_${i + 1}`] = i === 0 ? ['h:pic:32', 0] : [`h:pic:${i}`, 0]
      })
      if (refs.length > 0) {
        wf['h:pic:4mp'] = { class_type: 'ResizeImageMaskNode', inputs: { input: ['h:pic:0', 0], resize_type: 'scale total pixels', 'resize_type.megapixels': 4, scale_method: 'area' } }
        wf['h:pic:32'] = { class_type: 'ResizeImageMaskNode', inputs: { input: ['h:pic:4mp', 0], resize_type: 'scale to multiple', 'resize_type.multiple': 32, scale_method: 'area' } }
        wf['h:pic:size'] = { class_type: 'GetImageSize', inputs: { image: ['h:pic:32', 0] } }
        Object.assign(wf['h:cond'].inputs, { width: ['h:pic:size', 0], height: ['h:pic:size', 1], ...pictures })
      }

      // The expander answers with JSON {expanded_caption, aspect_ratio}. A bad answer
      // extracts to "", which would render with no prompt at all: fall back to the
      // typed one. The answer's aspect_ratio is ignored — the canvas is the user's.
      if (params.promptEnhancer === true && params.enhancerFile) {
        wf['h:pe:clip'] = { class_type: 'CLIPLoader', inputs: { clip_name: params.enhancerFile, type: 'minimax', device: 'default' } }
        wf['h:pe'] = {
          class_type: 'TextGenerateV2',
          inputs: {
            clip: ['h:pe:clip', 0],
            prompt: (refs.length > 0 ? prompts.edit_user : prompts.t2i_user).replace('{input text}', () => params.prompt), // a function, or a typed "$&" expands
            system_prompt: prompts.system,
            max_length: 8192,
            sampling_mode: 'on',
            'sampling_mode.temperature': 1,
            'sampling_mode.top_k': 20,
            'sampling_mode.top_p': 0.95,
            'sampling_mode.min_p': 0,
            'sampling_mode.repetition_penalty': 1,
            'sampling_mode.presence_penalty': 0,
            'sampling_mode.seed': seed,
            thinking: true,
            use_default_template: true,
            mtp: 'auto',
            // It reads the pictures too (TextGenerateV2's slots have no underscore).
            ...Object.fromEntries(Object.entries(pictures).map(([k, ref]) => [k.replace('image_', 'image'), ref])),
          },
        }
        wf['h:pe:json'] = { class_type: 'JsonExtractString', inputs: { json_string: ['h:pe', 0], key: 'expanded_caption' } }
        wf['h:pe:empty'] = { class_type: 'StringCompare', inputs: { string_a: ['h:pe:json', 0], string_b: '', mode: 'Equal', case_sensitive: true } }
        wf['h:pe:pick'] = { class_type: 'ComfySwitchNode', inputs: { switch: ['h:pe:empty', 0], on_true: params.prompt, on_false: ['h:pe:json', 0] } }
        wf['h:cond'].inputs.prompt = ['h:pe:pick', 0]
      }

      const faceFromModel = params.faceSwapSource === 'model'
      const faceSwapActive = Boolean(params.faceSwap && (faceFromModel ? params.faceModel : params.inputImage))

      // Off unless asked for (absent = off, as `upscale`; see defaultParams). Forced on
      // whenever a swap is active: detailer-then-swap keeps the swapped identity, and on
      // Krea2 it is what stopped black frames (krea2.ts).
      if (params.detailer === true || faceSwapActive) {
        appendFaceDetailer(wf, {
          saveNodeId: 'h:save',
          model,
          clip: ['h:clip', 0],
          vae: ['h:vae', 0],
          positive: ['h:cond', 0],
          negative: ['h:neg', 0],
          sampler: { steps: 6, cfg: 1, ...H3_REFINE, denoise: 0.25, seed },
          // No [CONCAT] text: tokens added after MiniMaxH3ImageConditioning carry no
          // minimax_token_tags, and the model raises IndexError (decision run D4).
          wildcard: '',
        })
      }

      if (faceSwapActive) {
        appendFaceSwap(wf, {
          saveNodeId: 'h:save',
          ...(faceFromModel ? { faceModelName: params.faceModel! } : { faceFilename: params.inputImage! }),
          swapModel: params.faceSwapModel,
          pixelBoost: params.faceSwapPixelBoost,
          pixelBoostSize: params.faceSwapPixelBoostSize,
          identity: params.faceSwapIdentity,
        })
      }

      appendFilmGrain(wf, 'h:save', { intensity: 0.04 })
      return wf
    },
  }
}

export const h3ImageWorkflow = h3ImagePreset({
  id: 'h3-image',
  name: 'MiniMax H3 Image',
  description: 'MiniMax-H3-Image: 8 or 16 MP stills that look like H3 video, on the H3 video text encoder. MiniMax-H3-Image Community License.',
})

/** Edit by instruction, up to four pictures; the expander (on by default, as in ComfyUI's template) sees them all. */
export const h3ImageEditWorkflow = h3ImagePreset({
  id: 'h3-image-edit',
  name: 'MiniMax H3 Image Edit',
  description: 'MiniMax-H3-Image edits by instruction, up to four pictures, at 4 MP. MiniMax-H3-Image Community License.',
  edit: true,
})
