/**
 * Which base-model family a LoRA was trained for, read out of the file itself.
 *
 * Filenames are worthless for this: a Civitai download lands as
 * `detailed_skin_v3.safetensors` with no hint of its base model, and users
 * rename files freely. Every `.safetensors` instead opens with
 * `[8-byte LE u64 header length][that many bytes of JSON]`, and that JSON is a
 * complete tensor index (name → shape/dtype) plus whatever `__metadata__` the
 * trainer chose to write. Reading it costs one `fs.read` of a few hundred KB —
 * the multi-hundred-MB weight blob behind it is never touched.
 *
 * ⚠️ Tensor keys first, metadata second — metadata lies. `ANIMA_muscgi_2` in
 * the reference install declares `modelspec.architecture = stable-diffusion-v1/lora`,
 * a leftover default from the sd-scripts fork it was trained with; trusting it
 * would file an Anima LoRA under SD1.5 and hide it from the model it belongs to.
 * (Its `ss_base_model_version = anima` is right, but only the tensor layout is
 * structurally incapable of being wrong: it *is* the weights.) The LTX LoRA
 * carries no metadata at all. So metadata only ever answers what the key rules
 * couldn't.
 *
 * ── Extending this to new models ────────────────────────────────────────────
 * This table is deliberately small and grows one row at a time as families are
 * added to the app. To add a model family:
 *   1. Put one of its LoRAs in `models/loras/`.
 *   2. Dump the header — the first few tensor names are enough:
 *      `node -e "const f=require('fs').openSync(process.argv[1]);const l=Buffer.alloc(8);
 *       require('fs').readSync(f,l,0,8,0);const n=Number(l.readBigUInt64LE(0));
 *       const b=Buffer.alloc(n);require('fs').readSync(f,b,0,n,8);
 *       console.log(Object.keys(JSON.parse(b)).slice(0,8))" <file>`
 *   3. Add a row to KEY_RULES with the distinguishing prefix, and a case to the
 *      test file. Add the family to `LoraFamily` and set `loraFamily` on the
 *      workflow definition.
 * Anything unrecognised returns null and stays visible everywhere — an unknown
 * LoRA is shown, never hidden, so a family we haven't fingerprinted yet degrades
 * to today's behaviour instead of vanishing from the picker.
 */

import fs from 'fs'
import type { LoraFamily } from './lora-family'

// Server-only: this module reads files. The `LoraFamily` type and the picker's
// filter live in `lora-family.ts` so components can import them without pulling
// `fs` into the browser bundle.
export type { LoraFamily }

interface TensorInfo {
  dtype?: string
  shape?: number[]
}

export interface SafetensorsHeader {
  __metadata__?: Record<string, string>
  [tensor: string]: TensorInfo | Record<string, string> | undefined
}

/** Headers run ~60 KB–700 KB in practice; anything past this is corrupt or hostile. */
const MAX_HEADER_BYTES = 32 * 1024 * 1024

/** 2.1's MLP sits directly under `img_mlp` (`gate_up` fused, or `gate_layer`/`proj`
 *  split, plus `out`); Qwen-Image 1.x nests it as `img_mlp.net.N`. */
const QWEN21_MLP = /(?:^|[._])transformer_blocks[._]\d+[._]img_mlp[._](?:gate_up|gate_layer|proj|out)[._]/

/** Qwen-Image 1.x (2509/2511/2512): the separate text stream 2.1 dropped. The
 *  attention half is anchored on ComfyUI's `diffusion_model.` prefix because
 *  diffusers-format Flux and SD3 LoRAs also carry `attn.add_q_proj`. */
const QWEN_IMAGE_STEM =
  /(?:^|[._])transformer_blocks[._]\d+[._](?:txt_mlp|img_mod|txt_mod|img_mlp[._]net)[._]|^diffusion_model\.transformer_blocks\.\d+\.attn\.(?:add_[qkv]_proj|to_add_out)\./

const QWEN_ATTN_DOWN = /(?:^|[._])transformer_blocks[._]\d+[._]attn[._]to_[qkv][._]lora_(?:a|down)\b/i
const DUAL_STREAM = /[._](?:add_[qkv]_proj|to_add_out)[._]/

/**
 * Qwen-Image 2.1. Its MLP names are unique to it; an attention-only adapter
 * (Viggle's turbo is one) carries no MLP key, so the projection's input width
 * decides — 4096 on 2.1, 3072 on Qwen-Image 1.x and on Flux, which also spells
 * `attn.to_q` but is dual-stream (`add_*_proj`) or has single blocks.
 */
function isQwen21Lora(header: SafetensorsHeader, names: string[]): boolean {
  if (names.some((k) => QWEN21_MLP.test(k))) return true
  if (names.some((k) => DUAL_STREAM.test(k) || k.includes('single_transformer_blocks'))) return false
  const down = names.find((k) => QWEN_ATTN_DOWN.test(k))
  return down !== undefined && (header[down] as TensorInfo | undefined)?.shape?.[1] === 4096
}

/**
 * Tensor-name prefixes that identify an architecture. Verified against real
 * files where noted; the rest follow the published key layout for that format.
 * Prefixes are disjoint, so rule order is documentation rather than precedence —
 * except that `lora_unet_blocks_` (Anima) is NOT a prefix of
 * `lora_unet_input_blocks_` (SDXL), which is why both can be matched with a
 * plain startsWith; and that krea2 must precede the Qwen rows, which must
 * precede ltx.
 */
const KEY_RULES: {
  family: LoraFamily
  prefixes?: string[]
  pattern?: RegExp
  /** For rules a prefix cannot express — the Qwen split reads a tensor's shape. */
  match?: (header: SafetensorsHeader, names: string[]) => boolean
}[] = [
  // Krea2 first: its diffusers LoRAs share the `transformer.` prefix with
  // Qwen-Image's, and only the TextFusion keys tell them apart.
  // verified: Krea2_TextFusion_Refusal_Reduction (ComfyUI keys), the Beinsezii
  // projector-scale LoRA (diffusers keys) and Comfy-Org's official
  // krea2_darkbrush style LoRA (diffusers keys, *empty* metadata — the key rule
  // is the only thing that can classify it). The bare `transformer.` prefix is
  // deliberately not used: QwenImage and SimpleTuner LoRAs share it. TextFusion
  // is unique to Krea2.
  // `lora_unet_txtfusion_` is the sd-scripts spelling of the same TextFusion
  // stack (verified: aria_muscgi_krea2_r32_ep08.safetensors, ss_network_module
  // networks.lora_krea2). It MUST stay above the anima row: such a file also
  // carries `lora_unet_blocks_*`, which is sd-scripts' generic block naming
  // rather than an architecture marker, so anima would otherwise claim it.
  // A Krea2 LoRA without TextFusion keys (verified: krea2_breast_slider_v1) still names its
  // blocks Krea2's way: attn.wq/wk/wv/wo/gate and mlp.up/down/gate.
  {
    family: 'krea2',
    prefixes: ['diffusion_model.txtfusion.', 'transformer.text_fusion.', 'lora_unet_txtfusion_'],
    pattern: /^diffusion_model\.blocks\.\d+\.(?:attn\.(?:wq|wk|wv|wo|gate)|mlp\.(?:up|down|gate))\./,
  },
  // Qwen-Image, both generations, ABOVE ltx: the ltx row claims every
  // `diffusion_model.transformer_blocks.` key, which is how ComfyUI-format Qwen
  // LoRAs were filed as LTX until 2026-10-01. LTX names its attention
  // `attn1`/`attn2`; Qwen names it `attn`. Verified: BFS head v1.1 + body v1.0
  // (Qwen 2.1, ComfyUI keys), Pruna 8-step and Viggle r128 (Qwen 2.1, diffusers
  // keys), Alibaba Fun-Acc (bare keys), BFS head v5 (Qwen-Image-Edit 2511).
  { family: 'qwen21', match: isQwen21Lora },
  { family: 'qwenimage', pattern: QWEN_IMAGE_STEM },
  // verified: LTX2.3_DMD_reshaped_r256.safetensors
  { family: 'ltx', prefixes: ['diffusion_model.transformer_blocks.', 'diffusion_model.audio_'] },
  // MOSS-Image ABOVE zimage, which claims every `diffusion_model.layers.` key: MOSS
  // names its block `layers.N.proj.*`, Z-Image `layers.N.attention.*` / `feed_forward.*`.
  // verified: moss_image_sft_4_steps_lora_v2 (Kijai) and lodestones' 8-step DMD
  // (`diffusion_model.` keys), chinoll's edit LoRA (bare keys), 2026-11-14.
  { family: 'moss', pattern: /^(?:diffusion_model\.)?layers\.\d+\.proj\./ },
  // verified: ZIT_muscgi_1.safetensors (dim 3840)
  { family: 'zimage', prefixes: ['diffusion_model.layers.'] },
  // verified: MysticXXX_MMH3-V2 (ComfyUI keys, MLP-only) and -V4 (sd-scripts
  // keys). The two builds of one LoRA share no prefix, which is why this row
  // needs a pattern as well: musubi-tuner spells H3 blocks `lora_unet_blocks_<n>_`,
  // the same sd-scripts convention Anima uses. So it MUST stay above the anima
  // row, or every Mystic download is filed as an Anima LoRA and offered on Anima
  // image renders, where it can only fail. `attn_qkv_proj` is the discriminator:
  // H3 fuses QKV, while Anima has adaLN modulation and separate wq/wk/wv.
  // The ComfyUI spelling is matched on H3's own block layers (attn.qkv_proj/out_proj,
  // mlp.fc1/fc2, adaln_proj), not on the bare `diffusion_model.blocks.` prefix: Krea2 and
  // Anima use that prefix too, and it filed their ComfyUI-format LoRAs as H3 (2026-11-15).
  {
    family: 'h3',
    pattern: /^(?:diffusion_model\.(?:token_refiner\.)?blocks\.\d+\.(?:attn\.(?:qkv_proj|out_proj)|mlp\.fc[12]|adaln_proj)\.|lora_unet_blocks_\d+_attn_qkv_proj\.)/,
  },
  // verified: ANIMA_muscgi_2.safetensors (DiT adaLN blocks, dim 2048); the ComfyUI spelling
  // by its adaLN modulation (verified: Anima_colorfix_v1, anima-highres-aesthetic-boost).
  { family: 'anima', prefixes: ['lora_unet_blocks_'], pattern: /^diffusion_model\.blocks\.\d+\.adaln_modulation_/ },
  // FLUX 3 ABOVE flux: its LoRAs also carry `diffusion_model.single_blocks.`, which the
  // flux row claims. The mode blocks are FLUX 3's own. verified: ausboss Klein Restore
  // (ComfyUI keys), akhaliq Klein angles (diffusers keys), 2026-11-14.
  { family: 'flux3', prefixes: ['diffusion_model.content_mode_blocks.', 'diffusion_model.txt_mode_blocks.', 'transformer.mode_blocks.', 'transformer.txt_mode_blocks.'] },
  { family: 'flux', prefixes: ['diffusion_model.double_blocks.', 'diffusion_model.single_blocks.', 'lora_unet_double_blocks_', 'lora_unet_single_blocks_'] },
  // ponytail: no Ernie LoRA on hand to fingerprint — Ernie is caught by the
  // metadata fallback below, or falls through to null (shown everywhere). Add a
  // prefix row here the first time one turns up.
]

/** Both SDXL and SD1.5 use these; they're split by context dim further down. */
const UNET_BLOCK_PREFIXES = [
  'lora_unet_input_blocks_', 'lora_unet_middle_block_', 'lora_unet_output_blocks_',
  // diffusers-native naming, also in circulation
  'lora_unet_down_blocks_', 'lora_unet_mid_block_', 'lora_unet_up_blocks_',
]

/**
 * The same fingerprinting for **base models** — full checkpoints and diffusion
 * models — so the Model dropdown can filter an imported checkpoint by family
 * exactly as the LoRA pickers do. It used to show only files whose *name*
 * carried a Patreon token, which hid every model a user imported themselves.
 *
 * A separate table because base weights share no naming with adapters (nothing
 * is `lora_*`). Two traps, both verified against the reference install:
 *   - ComfyUI's own `ModelSave` writes a `model.diffusion_model.` prefix that a
 *     raw download doesn't have (`aria_zit_01_00001_` vs `z_image_turbo_bf16`),
 *     so every name is matched with and without it.
 *   - `blocks.N.` belongs to Krea2 *and* H3, so neither may claim it: Krea2 is
 *     TextFusion (as in the LoRA table) and H3 is its audio stack.
 */
const BASE_KEY_RULES: { family: LoraFamily; prefixes?: string[]; pattern?: RegExp }[] = [
  // verified: ltx2310eros1.4 — the audio branch is unique to LTX 2.3.
  { family: 'ltx', prefixes: ['vocoder.', 'audio_vae.'] },
  // verified: aria_illu, waiMatureIllustrious_v30 — SDXL's two text encoders.
  { family: 'sdxl', prefixes: ['conditioner.embedders.'] },
  // SD1.5's single encoder sits in the same slot under a different name.
  { family: 'sd15', prefixes: ['cond_stage_model.transformer.'] },
  // verified: krea2_turbo_fp8_scaled
  { family: 'krea2', prefixes: ['txtfusion.'] },
  // verified: qwen_image_2.1_int8_convrot — the key ComfyUI's model_detection
  // itself keys Qwen-Image 2.1 on.
  { family: 'qwen21', prefixes: ['txt_in.text_norm.'] },
  // Qwen-Image 1.x keeps a separate text stream (`txt_mlp`, `img_mod`), which 2.1 dropped.
  { family: 'qwenimage', pattern: /^transformer_blocks\.\d+\.(?:img_mod|txt_mlp)\./ },
  // verified: minimax_h3_fl2va_pruned_int8_convrot, 10Eros_Max beta4, beta5 + beta6, SparseRef15
  { family: 'h3', prefixes: ['audio_patch_proj.'] },
  // MiniMax-H3-Image is the same DiT without the audio stack, so it has no key of its own:
  // H3's keys with no `audio_patch_proj.` (the row above) are the image model.
  // verified: minimax_h3_image_pruned_int8_convrot, 2026-11-15
  { family: 'h3image', prefixes: ['adaln_t_table'] },
  // verified: z_image_turbo_bf16, aria_zit_01_00001_
  { family: 'zimage', prefixes: ['cap_embedder.'] },
  // verified: moss_image_sft_int8_convrot — the key ComfyUI's model_detection keys MOSS-Image on.
  { family: 'moss', prefixes: ['shared_block_modulation.'] },
  // verified: flux3-image-klein-int8-convrot — FLUX 3's content mode blocks (model_detection's key).
  { family: 'flux3', prefixes: ['content_mode_blocks.'] },
  // verified: anima-base-v1.0 (`net.` wrapper) and anima-turbo-v1.0, which is a
  // ComfyUI re-save and has none — leaving bare `blocks.N.`, the naming Krea2 and
  // H3 also use. Both claim it above, so the discriminator is Anima's adaLN
  // modulation (H3 fuses QKV; Krea2 has neither).
  { family: 'anima', prefixes: ['net.llm_adapter.', 'net.blocks.'], pattern: /^blocks\.\d+\.adaln_modulation_/ },
  // ponytail: no Ernie checkpoint on hand to fingerprint — it falls through to
  // the metadata rules, then to null, which every picker shows rather than hides.
]

/**
 * Metadata fallback, consulted only when the tensor keys didn't resolve. Read
 * the warning at the top before extending this: these strings are whatever the
 * trainer felt like writing.
 */
const META_RULES: { family: LoraFamily; needles: string[] }[] = [
  { family: 'zimage', needles: ['zimage', 'z-image'] },
  { family: 'anima', needles: ['anima'] },
  { family: 'krea2', needles: ['krea2', 'krea-2'] },
  { family: 'ernie', needles: ['ernie'] },
  { family: 'ltx', needles: ['ltx'] },
  // Before flux, whose needle is a prefix of this one (ausboss writes `flux3`).
  { family: 'flux3', needles: ['flux3', 'flux-3', 'flux_3'] },
  { family: 'flux', needles: ['flux'] },
  { family: 'moss', needles: ['moss'] },
  { family: 'sdxl', needles: ['sdxl', 'stable-diffusion-xl'] },
]

/** Metadata fields worth trusting as a hint. Deliberately NOT the whole blob —
 *  `ss_datasets` embeds user tag names, so a dataset tagged "flux" would poison
 *  a naive full-text scan. */
const META_FIELDS = ['ss_base_model_version', 'modelspec.architecture', 'ss_sd_model_name', 'ss_network_module']

function tensorNames(header: SafetensorsHeader): string[] {
  return Object.keys(header).filter((k) => k !== '__metadata__')
}

/** SDXL and SD1.5 share the UNet block naming; the cross-attention context dim
 *  (2048 vs 768) separates them, and SDXL's second text encoder is a shortcut
 *  when the LoRA carries text-encoder weights at all. */
function splitUnetFamily(header: SafetensorsHeader, names: string[]): LoraFamily {
  if (names.some((k) => k.startsWith('lora_te2_'))) return 'sdxl'
  const crossAttn = names.find((k) => /attn2_to_k\.lora_down\.weight$/.test(k))
  const contextDim = crossAttn ? (header[crossAttn] as TensorInfo)?.shape?.[1] : undefined
  if (contextDim === 768) return 'sd15'
  // 2048 → SDXL; unknown → SDXL too, which is the overwhelmingly common UNet-only
  // case and errs toward showing the LoRA rather than hiding it.
  return 'sdxl'
}

/** Classify an already-parsed safetensors header. Null = unrecognised. */
export function classifyLoraHeader(header: SafetensorsHeader | null): LoraFamily | null {
  if (!header) return null
  const names = tensorNames(header)

  for (const rule of KEY_RULES) {
    if (
      rule.match?.(header, names) ||
      names.some((k) => rule.prefixes?.some((p) => k.startsWith(p)) || rule.pattern?.test(k))
    ) {
      return rule.family
    }
  }
  if (names.some((k) => UNET_BLOCK_PREFIXES.some((p) => k.startsWith(p)))) {
    return splitUnetFamily(header, names)
  }

  return classifyMetadata(header)
}

/** The metadata fallback, shared by both classifiers. Only ever consulted when
 *  the tensor keys didn't resolve — see the warning at the top of this file. */
function classifyMetadata(header: SafetensorsHeader): LoraFamily | null {
  const meta = header.__metadata__
  if (!meta) return null
  const hint = META_FIELDS.map((f) => meta[f] ?? '').join(' ').toLowerCase()
  for (const rule of META_RULES) {
    if (rule.needles.some((n) => hint.includes(n))) return rule.family
  }
  return null
}

/** Classify a base model (checkpoint or diffusion model). Null = unrecognised,
 *  which the pickers show rather than hide. */
export function classifyBaseHeader(header: SafetensorsHeader | null): LoraFamily | null {
  if (!header) return null
  const names = tensorNames(header).map((k) => k.replace(/^model\.diffusion_model\./, ''))
  for (const rule of BASE_KEY_RULES) {
    if (names.some((k) => rule.prefixes?.some((p) => k.startsWith(p)) || rule.pattern?.test(k))) {
      return rule.family
    }
  }
  return classifyMetadata(header)
}

/**
 * Read and parse a safetensors header. Returns null for anything that isn't a
 * readable safetensors file — a truncated download, a `.ckpt` pickle, or a
 * corrupt header claiming a preposterous length.
 */
export function readSafetensorsHeader(file: string): SafetensorsHeader | null {
  let fd: number | undefined
  try {
    const size = fs.statSync(file).size
    if (size < 8) return null
    fd = fs.openSync(file, 'r')

    const lengthBytes = Buffer.alloc(8)
    if (fs.readSync(fd, lengthBytes, 0, 8, 0) !== 8) return null
    const headerBytes = Number(lengthBytes.readBigUInt64LE(0))
    if (!headerBytes || headerBytes > MAX_HEADER_BYTES || headerBytes + 8 > size) return null

    const json = Buffer.alloc(headerBytes)
    if (fs.readSync(fd, json, 0, headerBytes, 8) !== headerBytes) return null

    const parsed: unknown = JSON.parse(json.toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as SafetensorsHeader
  } catch {
    return null
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd) } catch { /* already gone */ }
    }
  }
}

/** Convenience: read a LoRA file and classify it. Null = unrecognised (show it). */
export function classifyLoraFile(file: string): LoraFamily | null {
  return classifyLoraHeader(readSafetensorsHeader(file))
}

/** Convenience: read a checkpoint / diffusion model and classify it. */
export function classifyBaseFile(file: string): LoraFamily | null {
  return classifyBaseHeader(readSafetensorsHeader(file))
}
