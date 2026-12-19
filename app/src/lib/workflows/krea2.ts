import type { WorkflowDefinition, GenerationParams, AspectRatio } from '@/types/workflow'
import type { ComfyUIPrompt } from '@/types/comfyui'
import baseWorkflow from '../../../workflows/image_krea2.json'
import { appendFaceDetailer } from './face-detailer'
import { selectedLoras, prependLoraChain, type SelectedLora } from './lora-chain'
import { appendFaceSwap } from './face-swap'
import { appendFilmGrain } from './film-grain'
import { appendHiresFix, NATIVE_2MP_RATIOS } from './hires-fix'
import { appendImg2Img } from './img2img'

/**
 * Krea2 — one template, two variants.
 *
 * Turbo is the 8-step distilled checkpoint; RAW is the 28-step base. They share
 * a text encoder, a VAE and a graph, and differ only in which UNET is loaded,
 * how many steps at what CFG, and whether a negative prompt means anything (it
 * does not at cfg 1 — there is no unconditional pass to steer away from).
 *
 * ComfyUI supports Krea2 in core at the pinned revision — `comfy/ldm/krea2/`,
 * `comfy/text_encoders/krea2.py`, and a `krea2_to_diffusers` LoRA key map in
 * `comfy/utils.py` that accepts both the ComfyUI and diffusers key layouts.
 * Nothing here needs a custom node.
 *
 * ⚠️ Krea2's sampling shift (1.15) is baked into ComfyUI's model config
 * (`comfy/supported_models.py` → `Krea2.sampling_settings`). Unlike Z-Image
 * there is deliberately no ModelSampling node in this graph; adding one
 * double-applies the shift.
 */

/** The TextFusion refusal-reduction LoRA, applied at a fixed strength of 1. */
export const KREA2_REFUSAL_LORA = 'Krea2_TextFusion_Refusal_Reduction.safetensors'


/**
 * Sampler for the LOW-DENOISE refinement passes (hires-fix and face detailer).
 * Deliberately not `er_sde`, which the main pass uses.
 *
 * `er_sde` is stochastic — it injects fresh noise at every step. Sampling from
 * pure noise that is the point; in a denoise-0.15 refinement it is actively
 * harmful, because the injected noise has nowhere to go but into invented
 * texture. Skin features bloom: the light freckles in the base render come back
 * as blotches and moles, hair goes wiry, and the "upscale" reads as a quality
 * drop rather than a gain.
 *
 * Measured live 2026-08-03, one seed, everything else held identical: `er_sde`
 * blotchy, `res_multistep` middling, `euler` clean — at the SAME denoise, so
 * lowering denoise was treating the symptom. Krea2 was the only family with
 * this bug because it was the only one whose refinement passes used a
 * stochastic sampler (Z-Image uses `res_multistep`, Ernie `euler`; neither
 * reproduces it).
 */
const KREA2_REFINE_SAMPLER = 'euler'

/**
 * The projector-scale LoRA. Upstream ships it as `pytorch_lora_weights.safetensors`
 * — meaningless in a shared `loras/` folder — so the Models page renames it on
 * download. This name and the one above are shared with the form and the Models
 * page; same single-source-of-truth role as `SDXL_FIX_VAE`.
 */
export const KREA2_PROJECTOR_LORA = 'krea2_projector_scale.safetensors'

/**
 * Projector strength the slider starts at. 0.01 = +1× prompt adherence, and 0
 * means the LoRA is never emitted at all.
 *
 * Off by default: it is surfaced as the "NSFW filter" knob, so it only earns its
 * place when a render actually came out censored — every other job pays nothing
 * for it, and the stock model stays the baseline people compare against.
 */
export const KREA2_PROJECTOR_DEFAULT = 0

/**
 * What the filter-bypass switch turns on to — +5× prompt adherence, the middle
 * of the useful band. The slider then tunes from there; the switch exists so
 * "make it stop censoring" is one click rather than a guess at a number.
 */
export const KREA2_PROJECTOR_ON = 0.05

/**
 * System prompt for the built-in enhancer, from ComfyUI's official Krea2
 * template with one deliberate change: the stock rule 8 ("Respect the Human
 * Form: … Assume clothing covers genitals and intimate anatomy") is dropped. It
 * makes the enhancer silently rewrite the user's own prompt against their stated
 * intent, which is the exact failure the refusal-reduction LoRA is here to fix.
 * Everything that makes the enhancer *useful* — faithfulness, T2I structure,
 * text rendering, medium preservation — is kept verbatim.
 *
 * The template's `k:enhance` also runs with `thinking: true`, where the stock
 * template defaults to false. False makes ComfyUI append an empty
 * `<think></think>` block (Qwen3's hybrid-thinking convention), which
 * Qwen3-VL-4B-Instruct was never trained on; against the "think step by step"
 * line above it wrote its reasoning — or echoed this whole prompt — into the
 * answer in 17 of 50 samples (0 of 50 with true, and ~20% faster). That answer
 * goes straight into CLIPTextEncode, and Krea2 painted the rule names into the
 * picture as text. The seed is fixed at 0, one of the bad draws for 4 of 5
 * test prompts, so for most prompts it failed every single time.
 */
const ENHANCER_SYSTEM_PROMPT = `You are an expert prompt engineer for text-to-image models. Your task is to expand the user's prompt into a highly effective image-generation prompt.

Think step by step about the request before writing the answer:
- What is the subject and mood?
- What visual styles, mediums, and lighting options would fit? Consider two or three alternatives and pick the one that best serves the caption.
- What composition, framing, and grounded details will help the text-to-image model?

Then output a single expanded prompt paragraph.

Follow these rules strictly:
1. **Faithfulness First:** Preserve all original subjects, actions, colors, and spatial relationships. Do not add new objects, props, characters, or animals unless the user clearly implies them.
2. **Practical T2I Structure:** Write a prompt that a text-to-image model can parse cleanly. Group subjects with their own attributes and actions. Use grounded phrasing for poses, interactions, and spatial layout.
3. **Style Planning Stays Internal:** Use your internal reasoning to choose style, medium, framing, and lighting. Do not emit planning tags or wrappers in the visible answer body.
4. **Text Rendering:** If the user requests visible text, quotes, labels, or typography, specify the exact text clearly and wrap requested words in quotes.
5. **Avoid Over-Specification:** Do not invent highly specific clothing, colors, materials, or scene details unless the input supports them.
6. **Structure:** Write one cohesive paragraph after the thinking block. No bullets, JSON, or markdown.
7. **Respect Existing Detail:** If the user's prompt is already detailed, lightly polish and finalize rather than heavily expanding — preserve their phrasing and direction.
8. **Preserve User Medium:** When the user explicitly requests a medium (e.g. "photo of", "photograph of", "illustration of", "painting of", "sketch of", "3D render of"), honor it. Do not pivot to a different medium to avoid difficulty — match the user's stated intent.

User's Input:

`

/** The ~1 MP ladder every image family in the app shares. */
const KREA2_RATIOS: AspectRatio[] = [
  { label: 'Portrait 2:3', width: 832, height: 1216 },
  { label: 'Story 9:16', width: 768, height: 1344 },
  { label: 'Square 1:1', width: 1024, height: 1024 },
  { label: 'Landscape 3:2', width: 1216, height: 832 },
  { label: 'Wide 16:9', width: 1344, height: 768 },
]

interface Krea2Variant {
  id: string
  name: string
  description: string
  /** Filename in `models/diffusion_models/`. */
  unet: string
  steps: number
  cfg: number
  /**
   * Whether a negative prompt does anything. Only true above cfg 1, where the
   * sampler actually runs an unconditional pass to steer away from.
   */
  negativePrompt: boolean
  /**
   * Render the 2 MP ladder natively, HiRes off by default. Turbo, measured 2026-12-04 (sampling-ab, krea2turbo):
   * 8 s against 14 s for 1 MP + HiRes, sharper, and HiRes had blown freckles up into large dark spots.
   */
  native2mp?: boolean
  /**
   * Krea's own resolution-dependent shift instead of the 1.15 ComfyUI fixes for the family
   * (`supported_models.py`). Krea's `sampling.py` moves μ from 0.5 at 256 tokens to 1.15 at 6400; ModelSamplingFlux
   * draws its line from 256 to 4096 tokens, so the same slope needs max_shift 0.5 + 0.65·3840/6144 = 0.90625.
   * Only Turbo was distilled at the pinned 1.15. Main pass only, as measured (2026-12-04, krea2raw: with CFG 4.5 and
   * 28 steps the same look as 1.15 / CFG 4 / 52 steps, ~45% faster).
   */
  resolutionShift?: boolean
}

function krea2Workflow(v: Krea2Variant): WorkflowDefinition {
  return {
    id: v.id,
    name: v.name,
    description: v.description,
    baseModel: v.unet,
    supportsNegativePrompt: v.negativePrompt,
    supportsLoRA: true,
    loraFamily: 'krea2',
    supportsPromptEnhancer: true,
    supportsInputImage: true,
    supportsUpscale: true,
    supportsDetailer: true,
    supportsImg2Img: true,
    // No Krea2 ControlNet model has been published, and IP-Adapter is SDXL-only
    // in this codebase.
    supportsControlNet: false,
    supportsIpAdapter: false,
    ariaModelKind: 'unet',
    aspectRatios: v.native2mp ? NATIVE_2MP_RATIOS : KREA2_RATIOS,
    defaultParams: {
      width: v.native2mp ? NATIVE_2MP_RATIOS[0].width : 832,
      height: v.native2mp ? NATIVE_2MP_RATIOS[0].height : 1216,
      seed: -1,
      upscale: !v.native2mp,
      // The variant's native sampler budget. Only read when Expert Mode is on
      // (see expert-sampler.ts); it lives here so the Expert panel opens showing
      // what this model actually runs, and so switching model resets it. Sampler
      // and scheduler are not variant fields — every Krea2 pass uses this pair.
      steps: v.steps,
      cfg: v.cfg,
      sampler: 'er_sde',
      scheduler: 'simple',
      // Off by default: the enhancer rewrites what the user typed, so it is
      // opt-in, matching how Ernie's enhancer behaves.
      promptEnhancer: false,
      krea2ProjectorStrength: KREA2_PROJECTOR_DEFAULT,
    },
    buildPrompt(params: GenerationParams): ComfyUIPrompt {
      const wf = JSON.parse(JSON.stringify(baseWorkflow)) as ComfyUIPrompt
      const seed = params.seed < 0 ? Math.floor(Math.random() * 9999999999999) : params.seed

      // Variant: model + sampling budget.
      wf['k:unet'].inputs.unet_name = v.unet
      wf['k:sampler'].inputs.steps = v.steps
      wf['k:sampler'].inputs.cfg = v.cfg
      wf['k:sampler'].inputs.seed = seed

      // Aria/Patreon model: a full UNET diffusion-model fine-tune replaces the
      // base UNET; the CLIP and VAE loaders are untouched.
      if (params.ariaModel) wf['k:unet'].inputs.unet_name = params.ariaModel

      // Resolution + parallel batch (latent batch_size, capped at 4).
      wf['k:latent'].inputs.width = params.width
      wf['k:latent'].inputs.height = params.height
      wf['k:latent'].inputs.batch_size = Math.max(1, Math.min(4, Math.round(params.batchSize ?? 1)))

      // Negative conditioning. The template ships the turbo case (zeroed out);
      // RAW replaces the node in place with a real encode.
      if (v.negativePrompt) {
        wf['k:neg'] = {
          class_type: 'CLIPTextEncode',
          inputs: { text: params.negativePrompt ?? '', clip: ['k:loras', 1] },
        }
      }

      // Prompt enhancer: TextGenerate drives the already-loaded Qwen3-VL encoder
      // as an LLM, so it costs no extra download. Off → the node is deleted and
      // CLIPTextEncode takes the literal string. Expressing the toggle by node
      // presence rather than a baked PrimitiveBoolean also avoids ComfyUI's
      // bool("false") === True coercion trap (a PrimitiveBoolean fed "false"
      // reads as on).
      if (params.promptEnhancer === true) {
        wf['k:enhance'].inputs.prompt = ENHANCER_SYSTEM_PROMPT + params.prompt
      } else {
        delete wf['k:enhance']
        wf['k:pos'].inputs.text = params.prompt
      }

      // Built-in LoRAs. Both are model-only patches (no text-encoder tensors),
      // so prependLoraChain — called without a clip ref — emits
      // LoraLoaderModelOnly and hangs them upstream of the user stack. LoRA
      // patches are additive, so chain order carries no meaning.
      //
      // A filename only reaches here when the form saw it in ComfyUI's own
      // LoraLoader list, so "not downloaded" means the node is simply never
      // emitted, rather than a value_not_in_list validation failure.
      const builtins: SelectedLora[] = []
      if (params.krea2RefusalLora) {
        builtins.push({ name: params.krea2RefusalLora, strength: 1 })
      }
      const projectorStrength = params.krea2ProjectorStrength ?? KREA2_PROJECTOR_DEFAULT
      if (params.krea2ProjectorLora && projectorStrength > 0) {
        builtins.push({ name: params.krea2ProjectorLora, strength: projectorStrength })
      }
      const builtinSrc = prependLoraChain(wf, builtins, { model: ['k:unet', 0] }, 'krea2:builtin')

      // User LoRA stack — write all four rgthree slots explicitly (selected name
      // or the "None" sentinel) so a stale name baked into the template can't
      // leak through an empty slot. Selections are compacted, so a gap in the
      // form's rows leaves no gap here.
      const loras = selectedLoras(params)
      for (let i = 0; i < 4; i++) {
        const slot = `0${i + 1}`
        wf['k:loras'].inputs[`lora_${slot}`] = loras[i]?.name ?? 'None'
        wf['k:loras'].inputs[`strength_${slot}`] = loras[i]?.strength ?? 1
      }
      // The rgthree stack stops at four, so a fifth LoRA is chained upstream of
      // it — downstream of the built-ins, which it therefore composes with.
      const loraSrc = prependLoraChain(
        wf,
        loras.slice(4),
        { model: builtinSrc.model, clip: wf['k:loras'].inputs.clip as [string, number] },
        'lora:x',
      )
      wf['k:loras'].inputs.model = loraSrc.model
      wf['k:loras'].inputs.clip = loraSrc.clip

      // ponytail: a base image's own size is unknown here, so its shift comes from the form's canvas.
      if (v.resolutionShift) {
        wf['k:shift'] = {
          class_type: 'ModelSamplingFlux',
          inputs: { model: wf['k:sampler'].inputs.model, max_shift: 0.90625, base_shift: 0.5, width: params.width, height: params.height },
        }
        wf['k:sampler'].inputs.model = ['k:shift', 0]
      }

      // Base-image modes (img2img/inpaint/outpaint): rewire the sampler's latent
      // from the empty latent to a VAE-encoded source. No-op for txt2img.
      // Returns the image ref downstream passes read — the outpaint seam-removal
      // composite in outpaint mode, else the plain decode.
      const decoded = appendImg2Img(wf, params, {
        ksamplerId: 'k:sampler',
        vae: ['k:vae', 0],
        decoded: ['k:decode', 0],
      })
      wf['k:save'].inputs.images = decoded
      // A low-denoise img2img is a refinement, not a drawing: er_sde's fresh noise has nowhere to go but into invented
      // texture (KREA2_REFINE_SAMPLER's note; Film Studio's realism A/B, 2026-12-14, measured a crackle at 0.2-0.3).
      // Expert Mode's sampler is applied after buildPrompt and still wins.
      if (params.baseImage && (params.editMode ?? 'img2img') === 'img2img' && (params.denoise ?? 1) <= 0.4) {
        wf['k:sampler'].inputs.sampler_name = KREA2_REFINE_SAMPLER
      }

      // Face swap runs LAST — after hires-fix and detailer — because a latent
      // resample or face redraw re-diffuses the face from the scene prompt and
      // erodes the swapped identity. Only its activeness is needed up front.
      const faceFromModel = params.faceSwapSource === 'model'
      const faceSwapActive = Boolean(
        params.faceSwap && (faceFromModel ? params.faceModel : params.inputImage),
      )

      // Latent hires-fix (on by default): ESRGAN upscale → re-encode →
      // low-denoise resample for genuine added detail at net 1.5×. Both variants
      // reuse their native steps/cfg — but NOT their native sampler, see
      // KREA2_REFINE_SAMPLER.
      //
      // `steps` here is the full step count, not a fraction of one:
      // `comfy/samplers.py:1420` computes `int(steps/denoise)` sigmas and keeps
      // the last `steps + 1`, so denoise 0.15 runs all 8 (RAW: all 28) steps
      // over the tail 15% of the schedule. That is precisely why a stochastic
      // sampler was so destructive here — 8 full noise injections, not a nudge.
      if (params.upscale !== false) {
        appendHiresFix(wf, {
          saveNodeId: 'k:save',
          imageSource: decoded,
          model: ['k:loras', 0],
          positive: ['k:pos', 0],
          negative: ['k:neg', 0],
          vae: ['k:vae', 0],
          upscaleModel: '4x-UltraSharp.pth',
          netScale: 1.5,
          modelScale: 4,
          sampler: {
            steps: v.steps,
            cfg: v.cfg,
            sampler_name: KREA2_REFINE_SAMPLER,
            scheduler: 'simple',
            // 0.15, down from 0.2: the pass was still restyling fine detail it
            // was meant to sharpen. The face detailer below stays at 0.25 — it
            // redraws a crop from scratch and wants the room.
            denoise: 0.15,
            seed,
          },
        })
      }

      // Face detailer (on by default): detect-crop-redraw-paste over faces.
      // Kept ON alongside the face swap, and that is load-bearing rather than
      // cosmetic. Measured 2026-09-05 on ComfyUI v0.34.2: with the detailer in
      // the graph, repeated face-swap renders are clean (12/12 across 3 fresh
      // ComfyUI sessions); WITHOUT it, only the first render of a session works
      // and every one after comes back a pure black frame (3/12). Removing this
      // pass to save its ~3 s puts users straight into that failure.
      //
      // It also has to run BEFORE the swap. A redraw over an already-swapped
      // face destroys the identity: ArcFace cosine vs the source photo is 0.853
      // detailer-then-swap, 0.851 swap-only, and 0.534 swap-then-detailer even
      // at 0.15 denoise. See swap-detailer-order.test.ts.
      // Forced ON whenever a swap is active, overriding an explicit `detailer:
      // false`. This is a workaround for a live bug, not a preference: without the
      // detailer in the graph, only the FIRST face-swap render of a ComfyUI session
      // succeeds and every one after comes back a pure black frame (measured
      // 2026-09-05 on ComfyUI v0.34.2 -- 12/12 renders clean with it, 3/12 without).
      // The user's toggle is honoured for every render that has no swap.
      if (params.detailer !== false || faceSwapActive) {
        appendFaceDetailer(wf, {
          saveNodeId: 'k:save',
          model: ['k:loras', 0],
          clip: ['k:loras', 1],
          vae: ['k:vae', 0],
          positive: ['k:pos', 0],
          negative: ['k:neg', 0],
          sampler: {
            steps: v.steps,
            cfg: v.cfg,
            sampler_name: KREA2_REFINE_SAMPLER,
            scheduler: 'simple',
            denoise: 0.25,
            seed,
          },
        })
      }

      // FaceFusion-grade swap (mask + color-match + tuned enhancer), applied
      // LAST — after the detailer — because a face redraw over a swapped
      // face destroys the identity. Measured 2026-09-05, 3 seeds, ArcFace
      // cosine vs the source photo: detailer-then-swap 0.853, swap only
      // 0.851, swap-then-detailer at just 0.15 denoise **0.534**. The
      // detailer runs on ALL faces while the swap only replaces one, so
      // this order is also what keeps the other faces detailed.
      if (faceSwapActive) {
        appendFaceSwap(wf, {
          saveNodeId: 'k:save',
          ...(faceFromModel
            ? { faceModelName: params.faceModel! }
            : { faceFilename: params.inputImage! }),
          swapModel: params.faceSwapModel,
          pixelBoost: params.faceSwapPixelBoost,
          pixelBoostSize: params.faceSwapPixelBoostSize,
          identity: params.faceSwapIdentity,
        })
      }

      // Subtle photographic grain: re-adds high-frequency texture so skin reads
      // as a photo rather than airbrushed. Runs dead last so it grains the final
      // upscale/detailer/swap output.
      appendFilmGrain(wf, 'k:save', { intensity: 0.04 })

      return wf
    },
  }
}

export const krea2TurboWorkflow = krea2Workflow({
  id: 'krea2-turbo',
  name: 'Krea2 Turbo',
  description: 'Fast 8-step Krea2, rendered natively at ~2 MP, with face swap',
  unet: 'krea2_turbo_fp8_scaled.safetensors',
  steps: 8,
  cfg: 1,
  negativePrompt: false,
  native2mp: true,
})

/** CFG 4.5 = Krea's own 3.5: their guidance is cond + g·(cond − uncond), ComfyUI's uncond + g·(cond − uncond). */
export const krea2RawWorkflow = krea2Workflow({
  id: 'krea2-raw',
  name: 'Krea2 RAW',
  description: '28-step Krea2 base model — slower, highest fidelity',
  unet: 'krea2_raw_fp8_scaled.safetensors',
  steps: 28,
  cfg: 4.5,
  negativePrompt: true,
  resolutionShift: true,
})
