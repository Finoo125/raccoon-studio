/** The image presets' downloadable files — one list for the Models page and the first-start setup. Moved out of models/page.tsx, which a Next page file cannot export from. */

import { KREA2_REFUSAL_LORA, KREA2_PROJECTOR_LORA } from '@/lib/workflows/krea2'
import { QWEN21_BASE_UNET, QWEN21_TURBO_UNET, QWEN21_EXPERIMENTAL } from '@/lib/workflows/qwen21'
import { MOSS_UNET, MOSS_TE, MOSS_VAE, MOSS_EDIT_LORA, MOSS_DMD_LORA } from '@/lib/workflows/moss'
import { KLEIN_UNET, KLEIN_TE, KLEIN_VAE, KLEIN_UPSAMPLER } from '@/lib/workflows/flux3-klein'
import { H3_IMAGE_UNET, H3_IMAGE_TE, H3_IMAGE_VAE, H3_IMAGE_PE } from '@/lib/workflows/h3-image'
import { MINIMAX_H3_ASSETS } from './minimax-h3-assets'

export interface ModelFile {
  name: string
  path: string
  url: string
  sizeMb: number
  /** Not needed to render — an extra the preset uses when present (patched in only once ComfyUI reports it). */
  optional?: boolean
}

export interface PresetDefinition {
  id: string
  name: string
  description: string
  files: ModelFile[]
}

// The SDXL fp16-fix VAE is a required part of working with the SDXL-family
// checkpoints (SDXL/Pony/Illustrious all decode through it to avoid washed-out
// colors), so it ships inside each of those presets. One shared file object —
// the download de-dupes on disk, so grabbing any one model fetches it once.
// Name/path must match SDXL_FIX_VAE in lib/workflows/sdxl.ts.
const SDXL_VAE_FILE: ModelFile = {
  name: 'sdxl_vae.safetensors',
  path: 'vae',
  url: 'https://huggingface.co/madebyollin/sdxl-vae-fp16-fix/resolve/main/sdxl.vae.safetensors',
  sizeMb: 335,
}

// Both Anima checkpoints run on the same Qwen text encoder + VAE, so those two
// files appear in both presets — the download de-dupes on disk, so whichever
// preset is grabbed second only fetches its checkpoint.
const ANIMA_SHARED_FILES: ModelFile[] = [
  {
    name: 'qwen_3_06b_base.safetensors',
    path: 'text_encoders',
    url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/text_encoders/qwen_3_06b_base.safetensors',
    sizeMb: 1200,
  },
  {
    name: 'qwen_image_vae.safetensors',
    path: 'vae',
    url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/vae/qwen_image_vae.safetensors',
    sizeMb: 160,
  },
]

// Krea2 Turbo and RAW run on the same Qwen3-VL text encoder, VAE and pair of
// built-in LoRAs, so those four files appear in both presets — the download
// de-dupes on disk, so whichever preset is grabbed second only fetches its
// 13 GB checkpoint. The VAE de-dupes with Anima's copy of the same file too.
// Both LoRA filenames come from lib/workflows/krea2.ts: the builder asks ComfyUI
// for exactly these names, so renaming one here is a silent generation failure.
const KREA2_SHARED_FILES: ModelFile[] = [
  {
    name: 'qwen3vl_4b_fp8_scaled.safetensors',
    path: 'text_encoders',
    url: 'https://huggingface.co/Comfy-Org/Krea-2/resolve/main/text_encoders/qwen3vl_4b_fp8_scaled.safetensors',
    sizeMb: 5000,
  },
  {
    name: 'qwen_image_vae.safetensors',
    path: 'vae',
    url: 'https://huggingface.co/Comfy-Org/Krea-2/resolve/main/vae/qwen_image_vae.safetensors',
    sizeMb: 242,
  },
  {
    // TextFusion refusal-reduction patch, applied at strength 1. Hosted on a
    // third-party mirror because the canonical Civitai listing (model 2775340)
    // requires an API token; verified public and unauthenticated 2026-07-27.
    name: KREA2_REFUSAL_LORA,
    optional: true,
    path: 'loras',
    url: 'https://huggingface.co/Kutches/Kr3a/resolve/main/Krea2_TextFusion_Refusal_Reduction.safetensors',
    sizeMb: 27,
  },
  {
    // Projector-scale patch (the "NSFW filter" slider in Generate). Upstream
    // ships it under the generic name `pytorch_lora_weights.safetensors`, which
    // is meaningless in a shared loras/ folder, so it is renamed on the way in.
    // All of 268 bytes — two rank-1 tensors on the text-fusion projector.
    name: KREA2_PROJECTOR_LORA,
    optional: true,
    path: 'loras',
    url: 'https://huggingface.co/Beinsezii/Krea-2-Turbo-Projector-Scale-LoRA-Diffusers/resolve/main/pytorch_lora_weights.safetensors',
    sizeMb: 1,
  },
  {
    // Danrisi's Lenovo UltraReal for Krea 2 (Civitai model 1662740, version 3075606): a candid real-camera look and
    // real light, the owner's pick against plastic Krea2 skin (2026-10-14, at 0.6 — 0.6 and 0.9 looked alike, 1.2
    // was more than needed). Offered with the preset so it is there to pick in the LoRA slots; nothing applies it by
    // itself. The Civitai download link answers without a token (verified 2026-10-14) — move it to a mirror the day
    // it does not, as the refusal LoRA above had to. Renamed from `lenovo_krea2.safetensors` on the way in.
    name: 'krea2_lenovo_ultrareal_v1.safetensors',
    optional: true,
    path: 'loras',
    url: 'https://civitai.com/api/download/models/3075606',
    sizeMb: 109,
  },
]

// Both Qwen-Image 2.1 presets run on the same Qwen3-VL-8B text encoder and VAE,
// so those two files appear in both — the download de-dupes on disk. The model
// filenames come from lib/workflows/qwen21.ts: the builder loads exactly these.
const QWEN21_HF = 'https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main'
const QWEN21_SHARED_FILES: ModelFile[] = [
  {
    name: 'qwen3vl_8b_int8_convrot.safetensors',
    path: 'text_encoders',
    url: `${QWEN21_HF}/text_encoders/qwen3vl_8b_int8_convrot.safetensors`,
    sizeMb: 8918,
  },
  {
    name: 'qwen_image_2.1_vae_bf16.safetensors',
    path: 'vae',
    url: `${QWEN21_HF}/vae/qwen_image_2.1_vae_bf16.safetensors`,
    sizeMb: 644,
  },
  {
    // Danrisi's Lenovo UltraReal for Qwen-Image 2.1 (trigger l3n0v0, 0.7 on its card): candid phone-photo light,
    // the realism half of the 2026-10-14 Qwen recipe. Public, ungated Hugging Face repo; renamed on the way in so
    // it sits beside its Krea2 twin. Offered for the LoRA slots; nothing applies it by itself.
    name: 'qwen21_lenovo_ultrareal_v1.safetensors',
    optional: true,
    path: 'loras',
    url: 'https://huggingface.co/Danrisi/lenovo_qwen2.1/resolve/main/lenovo_qwen21.safetensors',
    sizeMb: 76,
  },
]

const QWEN21_BASE_FILE: ModelFile = {
  name: QWEN21_BASE_UNET,
  path: 'diffusion_models',
  url: `${QWEN21_HF}/diffusion_models/${QWEN21_BASE_UNET}`,
  sizeMb: 6921,
}

// MOSS-Image (Apache-2.0): Comfy-Org's low-VRAM set. The edit LoRA (chinoll's, rehosted by
// Comfy-Org, no stated licence) rides along as an extra: MOSS Edit needs it, MOSS Image does not.
const MOSS_HF = 'https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main'
// MOSS Image and MOSS Turbo share these; the download de-dupes on disk.
const MOSS_FILES: ModelFile[] = [
  { name: MOSS_UNET, path: 'diffusion_models', url: `${MOSS_HF}/diffusion_models/${MOSS_UNET}`, sizeMb: 5410 },
  { name: MOSS_TE, path: 'text_encoders', url: `${MOSS_HF}/text_encoders/${MOSS_TE}`, sizeMb: 7340 },
  { name: MOSS_VAE, path: 'vae', url: `${MOSS_HF}/vae/${MOSS_VAE}`, sizeMb: 250 },
]
// FLUX 3 Klein (FLUX Kommunity License): BFL's repo is gated, so the files come from the ungated
// ml-resources mirror — byte-identical to BFL's (spec part 3); the VAE from Comfy-Org's own copy.
// The upsampler is required: decision run D2 (2026-11-14) found Klein's pictures generic without it.
const KLEIN_HF = 'https://huggingface.co/ml-resources/flux-3-image-klein-comfy/resolve/main'
// MiniMax H3 image (part 4). H3-Image shares the H3 video text encoder (same file, same URL as
// the video catalog) and takes MOSS's encoder as its optional expander (same sha256). Pruna's P-H3
// was built and dropped (owner, 2026-11-15). Never bundle H3-Image weights into a RunPod image
// (its licence's Hosted Service clause).
const H3_IMAGE_HF = 'https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/main'
const H3_TE_URL = MINIMAX_H3_ASSETS.find((a) => a.name === H3_IMAGE_TE)!.url!

export const IMAGE_PRESETS: PresetDefinition[] = [
  {
    id: 'anima',
    name: 'Anima',
    description: 'Anime-style text-to-image',
    files: [
      {
        name: 'anima-aesthetic-v1.1.safetensors',
        path: 'diffusion_models',
        url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/diffusion_models/anima-aesthetic-v1.1.safetensors',
        sizeMb: 4000,
      },
      ...ANIMA_SHARED_FILES,
    ],
  },
  {
    id: 'anima-turbo',
    name: 'Anima Turbo',
    description: 'Distilled Anima — same look, ~3× fewer steps',
    files: [
      {
        name: 'anima-turbo-v1.0.safetensors',
        path: 'diffusion_models',
        url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/diffusion_models/anima-turbo-v1.0.safetensors',
        sizeMb: 4000,
      },
      ...ANIMA_SHARED_FILES,
    ],
  },
  {
    id: 'krea2-turbo',
    name: 'Krea2 Turbo',
    description: 'Fast 8-step Krea2 — the everyday model',
    files: [
      {
        name: 'krea2_turbo_fp8_scaled.safetensors',
        path: 'diffusion_models',
        url: 'https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_turbo_fp8_scaled.safetensors',
        sizeMb: 12533,
      },
      ...KREA2_SHARED_FILES,
    ],
  },
  {
    id: 'krea2-raw',
    name: 'Krea2 RAW',
    description: 'Full 52-step Krea2 base — slower, highest fidelity',
    files: [
      {
        name: 'krea2_raw_fp8_scaled.safetensors',
        path: 'diffusion_models',
        url: 'https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_raw_fp8_scaled.safetensors',
        sizeMb: 12533,
      },
      ...KREA2_SHARED_FILES,
    ],
  },
  {
    id: 'qwen21-turbo',
    name: 'Qwen-Image 2.1 Turbo',
    description: `Fast few-step Qwen-Image 2.1 — the everyday model, and what the Edit preset runs. ${QWEN21_EXPERIMENTAL} Qwen Research License — research or evaluation use only.`,
    files: [
      {
        name: QWEN21_TURBO_UNET,
        path: 'diffusion_models',
        url: `https://huggingface.co/Viggle/Qwen-Image-2.1-viggle-turbo/resolve/main/${QWEN21_TURBO_UNET}`,
        sizeMb: 6921,
      },
      ...QWEN21_SHARED_FILES,
    ],
  },
  {
    id: 'qwen21',
    name: 'Qwen-Image 2.1',
    description: `Full 40-step Qwen-Image 2.1 — slower, highest fidelity. ${QWEN21_EXPERIMENTAL} Qwen Research License — research or evaluation use only.`,
    files: [QWEN21_BASE_FILE, ...QWEN21_SHARED_FILES],
  },
  {
    id: 'z-image-turbo',
    name: 'Z Image Turbo',
    description: 'Fast turbo with optional 1.5× upscale',
    files: [
      {
        name: 'z_image_turbo_bf16.safetensors',
        path: 'diffusion_models',
        url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/diffusion_models/z_image_turbo_bf16.safetensors',
        sizeMb: 12000,
      },
      {
        name: 'qwen_3_4b.safetensors',
        path: 'text_encoders',
        url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors',
        sizeMb: 8070,
      },
      {
        name: 'ae.safetensors',
        path: 'vae',
        url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/vae/ae.safetensors',
        sizeMb: 335,
      },
    ],
  },
  {
    id: 'moss',
    name: 'MOSS Image',
    description: 'Photos, anime and text in pictures on small graphics cards; MOSS Edit runs on it with its edit LoRA. Apache-2.0 (the edit LoRA has no stated licence).',
    files: [
      ...MOSS_FILES,
      { name: MOSS_EDIT_LORA, optional: true, path: 'loras', url: `${MOSS_HF}/loras/${MOSS_EDIT_LORA}`, sizeMb: 297 },
    ],
  },
  {
    id: 'moss-turbo',
    name: 'MOSS Turbo',
    description: 'MOSS Image in 8 steps with the DMD speed LoRA (lodestones): much faster, slightly less fine detail. Apache-2.0.',
    files: [
      ...MOSS_FILES,
      { name: MOSS_DMD_LORA, path: 'loras', url: 'https://huggingface.co/lodestones/MOSS-Image-SFT-8-steps-dmd/resolve/main/lora.safetensors', sizeMb: 1189 },
    ],
  },
  {
    id: 'klein',
    name: 'FLUX 3 Klein',
    description: 'Fast photos and edits on small graphics cards, from Black Forest Labs. FLUX Kommunity License: pictures may be used commercially under US$5M yearly revenue; no face swap on Klein pictures.',
    files: [
      { name: KLEIN_UNET, path: 'diffusion_models', url: `${KLEIN_HF}/diffusion_models/${KLEIN_UNET}`, sizeMb: 5828 },
      { name: KLEIN_TE, path: 'text_encoders', url: `${KLEIN_HF}/text_encoders/${KLEIN_TE}`, sizeMb: 4859 },
      { name: KLEIN_VAE, path: 'vae', url: 'https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/resolve/main/split_files/vae/flux2-vae.safetensors', sizeMb: 336 },
      { name: KLEIN_UPSAMPLER, path: 'text_encoders', url: `${KLEIN_HF}/text_encoders/${KLEIN_UPSAMPLER}`, sizeMb: 6724 },
    ],
  },
  {
    id: 'h3-image',
    name: 'MiniMax H3 Image',
    description: 'MiniMax-H3-Image: 8 or 16 MP stills and 4 MP edits that look like H3 video; uses the H3 video text encoder. MiniMax-H3-Image Community License: commercial use above US$1M yearly revenue, or as a hosted service, needs MiniMax\'s permission.',
    files: [
      { name: H3_IMAGE_UNET, path: 'diffusion_models', url: `${H3_IMAGE_HF}/diffusion_models/${H3_IMAGE_UNET}`, sizeMb: 20979 },
      { name: H3_IMAGE_TE, path: 'text_encoders', url: H3_TE_URL, sizeMb: 15690 },
      { name: H3_IMAGE_VAE, path: 'vae', url: `${H3_IMAGE_HF}/vae/${H3_IMAGE_VAE}`, sizeMb: 1169 },
      { name: H3_IMAGE_PE, optional: true, path: 'text_encoders', url: `${H3_IMAGE_HF}/text_encoders/${H3_IMAGE_PE}`, sizeMb: 7344 },
    ],
  },
  {
    id: 'sdxl',
    name: 'SDXL',
    description: 'Stable Diffusion XL base 1.0',
    files: [
      {
        name: 'sd_xl_base_1.0.safetensors',
        path: 'checkpoints',
        url: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors',
        sizeMb: 6940,
      },
      SDXL_VAE_FILE,
    ],
  },
  {
    id: 'pony',
    name: 'Pony',
    description: 'Pony Diffusion V6 XL (score_* tags)',
    files: [
      {
        name: 'ponyDiffusionV6XL_v6StartWithThisOne.safetensors',
        path: 'checkpoints',
        url: 'https://huggingface.co/LyliaEngine/Pony_Diffusion_V6_XL/resolve/main/ponyDiffusionV6XL_v6StartWithThisOne.safetensors',
        sizeMb: 6940,
      },
      SDXL_VAE_FILE,
    ],
  },
  {
    id: 'illustrious',
    name: 'Illustrious',
    description: 'Illustrious XL v0.1 (Danbooru anime base)',
    files: [
      {
        name: 'Illustrious-XL-v0.1.safetensors',
        path: 'checkpoints',
        url: 'https://huggingface.co/OnomaAIResearch/Illustrious-xl-early-release-v0/resolve/main/Illustrious-XL-v0.1.safetensors',
        sizeMb: 6940,
      },
      SDXL_VAE_FILE,
    ],
  },
]
