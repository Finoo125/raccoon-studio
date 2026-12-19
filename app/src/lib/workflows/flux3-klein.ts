import type { WorkflowDefinition, GenerationParams, AspectRatio } from '@/types/workflow'
import type { ComfyUIPrompt } from '@/types/comfyui'
import baseWorkflow from '../../../workflows/image_flux3_klein.json'
import systemPrompts from './klein-system-prompts.json'
import { selectedLoras, prependLoraChain } from './lora-chain'
import { appendFaceDetailer } from './face-detailer'
import { appendFilmGrain } from './film-grain'
import { appendHiresFix, NATIVE_2MP_RATIOS } from './hires-fix'
import { appendImg2Img } from './img2img'
import { peRatio } from './qwen21'

/**
 * FLUX 3 Image Klein (Black Forest Labs, 5.6B, FLUX Kommunity License): the
 * distilled checkpoint, 16 steps at CFG 1, euler / simple — BFL's README and
 * ComfyUI v0.45's own `image_flux3_klein_distilled_*` templates. Core nodes
 * only: CLIPLoader `type: flux3` (Qwen3-VL-4B-Instruct), EmptyFlux2LatentImage.
 * The shift (1.93586) lives in `supported_models.py → Flux3`: no ModelSampling node.
 *
 * ⚠️ No face swap, ever (licence §4a iv bars "biometric processing" of anything
 * the model produces; owner, 2026-11-14): `supportsInputImage: false` hides the
 * control and the builder has no swap stage, whatever a saved form carries.
 *
 * Files come from the ungated ml-resources mirror of BFL's gated repo
 * (byte-identical; spec part 3, "Klein research pass").
 */

export const KLEIN_UNET = 'flux3-image-klein-int8-convrot.safetensors'
export const KLEIN_TE = 'qwen3vl_4b_int8_convrot.safetensors'
export const KLEIN_VAE = 'flux2-vae.safetensors'
/**
 * BFL's prompt upsampler, a Qwen3.5-9B fine-tune, w4a8. BFL: "Always run a prompt
 * upsampler … a short prompt sent as typed gives generic output." Its own file,
 * so the form confirms it before sending (`enhancerFile`).
 */
export const KLEIN_UPSAMPLER = 'qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors'
/** BFL's system prompts, verbatim (klein-system-prompts.json beside this file; app/workflows/ holds graphs only). */
export const KLEIN_T2I_SYSTEM: string = systemPrompts.t2i
export const KLEIN_EDIT_SYSTEM: string = systemPrompts.i2i

const KLEIN_STEPS = 16
const KLEIN_REFINE = { sampler_name: 'euler', scheduler: 'simple' } as const

const KLEIN_RATIOS: AspectRatio[] = [
  { label: 'Portrait 2:3', width: 832, height: 1216 },
  { label: 'Story 9:16', width: 768, height: 1344 },
  { label: 'Square 1:1', width: 1024, height: 1024 },
  { label: 'Landscape 3:2', width: 1216, height: 832 },
  { label: 'Wide 16:9', width: 1344, height: 768 },
]

/**
 * The upsampler: TextGenerateV2 on BFL's model with BFL's decoding
 * (`flux3/pup.py`): greedy (top_k 1 here — the node's temperature floor is
 * 0.01), top_p 0.95, 3584 new tokens, thinking OFF — the mode it was trained
 * in, unlike Krea2's 4B — and presence penalty 1.5 for text-to-image, 0 for edits.
 */
function upsampler(wf: ComfyUIPrompt, file: string, prompt: string, system: string, presence: number, seed: number, pictures: string[] = []): void {
  wf['f3:pup'] = { class_type: 'CLIPLoader', inputs: { clip_name: file, type: 'flux3', device: 'default' } }
  // The upsampler sees each picture at BFL's budget (pup.py MAX_PIXELS_BY_REFS:
  // 1024², 724² each for two, 512² from three on), on a 32 px grid.
  const mp = pictures.length === 1 ? 1 : pictures.length === 2 ? 0.5 : 0.25
  const seen: Record<string, [string, number]> = {}
  pictures.forEach((_, i) => {
    wf[`f3:pup:pic:${i}`] = {
      class_type: 'ImageScaleToTotalPixels',
      inputs: { image: [`f3:pic:${i}`, 0], upscale_method: 'lanczos', megapixels: mp, resolution_steps: 32 },
    }
    seen[`images.image${i + 1}`] = [`f3:pup:pic:${i}`, 0]
  })
  wf['f3:enhance'] = {
    class_type: 'TextGenerateV2',
    inputs: {
      clip: ['f3:pup', 0],
      prompt,
      system_prompt: system,
      max_length: 3584,
      sampling_mode: 'on',
      'sampling_mode.temperature': 1,
      'sampling_mode.top_k': 1,
      'sampling_mode.top_p': 0.95,
      'sampling_mode.min_p': 0,
      'sampling_mode.repetition_penalty': 1,
      'sampling_mode.presence_penalty': presence,
      'sampling_mode.seed': seed,
      thinking: false,
      use_default_template: true,
      mtp: 'off',
      ...seen,
    },
  }
  wf['f3:pos'].inputs.text = ['f3:enhance', 0]
}

/** pup.py's I2I scaffold: the user turn the upsampler was trained on for edits. */
const editScaffold = (instruction: string) =>
  `Reference images follow in order (the first image, the second image, ...).\nUser request: ${instruction}\nOutput the caption.`

/** Picture 1 plus three references, as Qwen Edit. ponytail: Klein takes 10 — raise when asked. */
export const KLEIN_EDIT_SLOTS = 4

interface KleinVariant {
  id: string
  name: string
  description: string
  /** The Edit preset: pictures in through ReferenceMultiLatent, no base-image modes. */
  edit?: boolean
  /**
   * Render the 2 MP ladder natively, HiRes off by default (Klein is native up to 4K). Measured 2026-12-04
   * (sampling-ab, eqsigma): more natural skin than 1 MP + HiRes at about the same time.
   */
  native2mp?: boolean
}

function kleinPreset(v: KleinVariant): WorkflowDefinition {
  return {
    id: v.id,
    name: v.name,
    description: v.description,
    baseModel: KLEIN_UNET,
    supportsNegativePrompt: false,
    supportsLoRA: true,
    loraFamily: 'flux3',
    supportsPromptEnhancer: true,
    enhancerFile: KLEIN_UPSAMPLER,
    supportsInputImage: false,
    supportsUpscale: true,
    supportsDetailer: true,
    supportsImg2Img: !v.edit,
    supportsControlNet: false,
    supportsIpAdapter: false,
    ariaModelKind: 'unet',
    referenceSlots: v.edit ? KLEIN_EDIT_SLOTS : undefined,
    aspectRatios: v.native2mp ? NATIVE_2MP_RATIOS : KLEIN_RATIOS,
    defaultParams: {
      width: v.native2mp ? NATIVE_2MP_RATIOS[0].width : 832,
      height: v.native2mp ? NATIVE_2MP_RATIOS[0].height : 1216,
      seed: -1,
      upscale: !v.native2mp,
      promptEnhancer: true,
      steps: KLEIN_STEPS,
      cfg: 1,
      sampler: 'euler',
      scheduler: 'simple',
    },
    buildPrompt(params: GenerationParams): ComfyUIPrompt {
      const wf = JSON.parse(JSON.stringify(baseWorkflow)) as ComfyUIPrompt
      const seed = params.seed < 0 ? Math.floor(Math.random() * 9999999999999) : params.seed

      wf['f3:unet'].inputs.unet_name = params.ariaModel || KLEIN_UNET
      Object.assign(wf['f3:sampler'].inputs, { seed, steps: KLEIN_STEPS })
      Object.assign(wf['f3:latent'].inputs, {
        width: params.width,
        height: params.height,
        batch_size: Math.max(1, Math.min(4, Math.round(params.batchSize ?? 1))),
      })
      wf['f3:pos'].inputs.text = params.prompt
      // Inert at cfg 1, real once Expert Mode raises CFG.
      wf['f3:neg'].inputs.text = params.negativePrompt ?? ''

      // Pictures = the Edit preset only: pictures an edit left in the form must
      // never reach a text-to-image render.
      const refs = v.edit ? (params.qwenReferences ?? []).slice(0, KLEIN_EDIT_SLOTS) : []
      refs.forEach((image, i) => {
        wf[`f3:pic:${i}`] = { class_type: 'LoadImage', inputs: { image, upload: 'image' } }
      })

      // Needs the toggle AND the confirmed file (the form sends it only once ComfyUI lists it).
      if (params.promptEnhancer === true && params.enhancerFile) {
        if (refs.length > 0) {
          upsampler(wf, params.enhancerFile, editScaffold(params.prompt), KLEIN_EDIT_SYSTEM, 0, seed, refs)
        } else {
          // The system prompt reads an optional "TARGET CANVAS: W:H" first line and composes for it.
          upsampler(wf, params.enhancerFile, `TARGET CANVAS: ${peRatio(params.width, params.height)}\n${params.prompt}`, KLEIN_T2I_SYSTEM, 1.5, seed)
        }
      }

      // The edit: every picture VAE-encoded into both conditionings at ~1 MP (the
      // template's choice; BFL's own pipeline keeps native size), and the sampler
      // starts from the empty latent the node sizes to picture 1.
      let positive: [string, number] = ['f3:pos', 0]
      let negative: [string, number] = ['f3:neg', 0]
      if (refs.length > 0) {
        wf['f3:refs'] = {
          class_type: 'ReferenceMultiLatent',
          inputs: {
            positive, negative, vae: ['f3:vae', 0], resolution: 'resize', 'resolution.megapixels': 1,
            ...Object.fromEntries(refs.map((_, i) => [`images.image${i}`, [`f3:pic:${i}`, 0]])),
          },
        }
        positive = ['f3:refs', 0]
        negative = ['f3:refs', 1]
        Object.assign(wf['f3:sampler'].inputs, { positive, negative, latent_image: ['f3:refs', 2] })
        delete wf['f3:latent']
      }

      const loras = selectedLoras(params)
      for (let i = 0; i < 4; i++) {
        const slot = `0${i + 1}`
        wf['f3:loras'].inputs[`lora_${slot}`] = loras[i]?.name ?? 'None'
        wf['f3:loras'].inputs[`strength_${slot}`] = loras[i]?.strength ?? 1
      }
      const loraSrc = prependLoraChain(wf, loras.slice(4), { model: ['f3:unet', 0], clip: ['f3:clip', 0] }, 'lora:x')
      wf['f3:loras'].inputs.model = loraSrc.model
      wf['f3:loras'].inputs.clip = loraSrc.clip

      // The Edit preset's canvas is picture 1: a base image left from another preset must not rewire it.
      const decoded: [string, number] = v.edit
        ? ['f3:decode', 0]
        : appendImg2Img(wf, params, { ksamplerId: 'f3:sampler', vae: ['f3:vae', 0], decoded: ['f3:decode', 0] })
      wf['f3:save'].inputs.images = decoded

      const refine = { steps: KLEIN_STEPS, cfg: 1, ...KLEIN_REFINE }
      if (params.upscale !== false) {
        appendHiresFix(wf, {
          saveNodeId: 'f3:save',
          imageSource: decoded,
          model: ['f3:loras', 0],
          positive,
          negative,
          vae: ['f3:vae', 0],
          upscaleModel: '4x-UltraSharp.pth',
          netScale: 1.5,
          modelScale: 4,
          sampler: { ...refine, denoise: 0.15, seed },
        })
      }
      // The detailer stays (detection, not identification); there is no swap stage.
      if (params.detailer !== false) {
        appendFaceDetailer(wf, {
          saveNodeId: 'f3:save',
          model: ['f3:loras', 0],
          clip: ['f3:loras', 1],
          vae: ['f3:vae', 0],
          positive,
          negative,
          sampler: { ...refine, denoise: 0.25, seed },
        })
      }

      appendFilmGrain(wf, 'f3:save', { intensity: 0.04 })
      return wf
    },
  }
}

export const kleinWorkflow = kleinPreset({
  id: 'klein',
  name: 'FLUX 3 Klein',
  description: 'Small-card all-rounder from Black Forest Labs; best with Enhance on. FLUX Kommunity License: pictures may be used commercially under US$5M yearly revenue. No face swap (licence).',
  // ponytail: 1 MP + HiRes again (owner 2026-12-06): native 2 MP aged faces in the muscular-women round.
})

/** Edit by instruction on small cards; the upsampler (on by default) rewrites the instruction into a caption of the result. */
export const kleinEditWorkflow = kleinPreset({
  id: 'klein-edit',
  name: 'FLUX 3 Klein Edit',
  description: 'Edit by instruction on small cards, up to four pictures. FLUX Kommunity License: pictures may be used commercially under US$5M yearly revenue. No face swap (licence).',
  edit: true,
})
