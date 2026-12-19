/**
 * Edit Video part 3's test round (spec 2026-11-29-edit-video-new-tasks-test-round-design.md): each candidate is
 * today's H3 graph plus one change, made by the small functions here. Throwaway harness code, not product code.
 */
import { h3PersonSwapPrompt, minimaxH3Workflow } from './minimax-h3'
import { VIGGLE_SIGMAS } from './h3-follow-frame'
// Its own file: the harness's vi.mock of h3-edit-chunks imports it, and this one would import that module back.
export { windowPlan } from './edit-new-tasks-windows'
import type { ComfyUIPrompt } from '@/types/comfyui'
import type { VideoGenerationParams } from '@/types/video-workflow'

export interface RoundLora { file: string; sha256?: string; url?: string; civitaiVersion?: number }

const ALISSON = 'https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI/resolve/main/loras'
export const ROUND_LORAS = {
  personRemover: {
    file: 'H3-Person-Remover-V1.safetensors',
    sha256: 'b01dc9fe888c2f4e455a8eb3b4878dfd4038ee0e2320a7b186c7935e65c93ba5',
    url: 'https://huggingface.co/akatz-ai/MiniMax-H3-Person-Remover-LoRA/resolve/main/H3-Person-Remover-V1.safetensors',
  },
  invisible: { file: 'h3_invis_r192.safetensors', sha256: 'ebe153b5a95cdb58b7fb1801fbc2846937e9eec65501b2ed9740688cc81e11b9', civitaiVersion: 3463216 },
  characterSwap: {
    file: 'minimax_h3_character_swap_v1.1_ref2va_fro.safetensors',
    sha256: 'ab21167bed71db99ac09527ad1f26f5f3517687ebf2e1f1bd5e91cc0bdf9b9c3',
    url: `${ALISSON}/minimax_h3_character_swap_v1.1_ref2va_fro.safetensors`,
  },
  motionTransfer: {
    file: 'minimax_h3_motion_transfer_v1.0_ref2va.safetensors',
    sha256: '7512973749c3658e0fa2b398b5810dfc8666a32aba6262cf689d407e297076da',
    url: `${ALISSON}/minimax_h3_motion_transfer_v1.0_ref2va.safetensors`,
  },
  motionFfp: {
    file: 'minimax_h3_motion_transfer_ffp_v1.0_ref2va.safetensors',
    sha256: '4c38bb2685af503e890bbae70a0aaa7cfc0241d98166771f637b726f57a09ee8',
    url: `${ALISSON}/minimax_h3_motion_transfer_ffp_v1.0_ref2va.safetensors`,
  },
  viggleEdit: {
    file: 'viggle_remake_edit_comfyui.safetensors',
    sha256: '98709d3f1c1a7a8b524d373868b245138e658e2e44ab47bc61ffb40b3dd545f9',
    url: 'https://huggingface.co/Viggle/Viggle-Remake/resolve/main/comfyui/viggle_remake_edit_comfyui.safetensors',
  },
} satisfies Record<string, RoundLora>

/** The Person Remover's prompt (akatz' workflow), for a person or the car. */
export const prPrompt = (target: 'person' | 'car'): string =>
  `Remove the green-masked ${target} and reconstruct the background. Preserve the rest of the video, including its camera motion and frame timing.`

/** Invisible people's prompt (gangstuhh's model page). */
export const invisPrompt = (target: 'everyone' | 'the red car'): string =>
  `vfx_edit: Make ${target} invisible, maintain the rest of the video including the timeline.`

/** Character Swap v1.1's template, verbatim from Alissonerdx' docs/character-swap.md. */

/** The round's Character Swap prompt: the product's own template (minimax-h3.ts). */
export const csPrompt = (details: string): string => h3PersonSwapPrompt(details)

export const CS_DETAILS_QUESTION =
  'Describe this person from head to toe on one line: start with the gender (woman or man), then hair, face, build, clothing and shoes, as a comma-separated list with no article and no full stop.'

const ofClass = (wf: ComfyUIPrompt, cls: string) => Object.entries(wf).filter(([, n]) => n.class_type === cls)

export function swapEditLora(wf: ComfyUIPrompt, from: string, to: string): ComfyUIPrompt {
  const hits = ofClass(wf, 'LoraLoaderModelOnly').filter(([, n]) => n.inputs.lora_name === from)
  if (!hits.length) throw new Error(`no LoRA ${from} in the graph`)
  for (const [, n] of hits) n.inputs.lora_name = to
  return wf
}

export function setEditPrompt(wf: ComfyUIPrompt, text: string): ComfyUIPrompt {
  const conds = ofClass(wf, 'MiniMaxH3ReferenceToVideo')
  if (!conds.length) throw new Error('no reference conditioning in the graph')
  for (const [, n] of conds) n.inputs.prompt = text
  return wf
}

/**
 * The Person Remover's input: each part's anchored source with the followed mark filled pure green, the same green
 * clip at half size as the part's <Video 1>. The marked region and the paste keep reading the untouched source.
 */
export function addGreenFill(wf: ComfyUIPrompt, o: { track: string; grow?: number }): ComfyUIPrompt {
  let n = 0
  const id = (k: string) => `green:${k}:${n}`
  for (const [, guide] of ofClass(wf, 'MiniMaxH3AddGuide')) {
    const src = wf[(guide.inputs.image as [string, number])[0]]
    if (src?.class_type !== 'VHS_LoadVideo') continue
    n++
    const { custom_width: w, custom_height: h, frame_load_cap: frames } = src.inputs
    wf[id('track')] = { class_type: 'VHS_LoadVideo', inputs: { ...src.inputs, video: o.track } }
    wf[id('mask')] = { class_type: 'ImageToMask', inputs: { image: [id('track'), 0], channel: 'red' } }
    wf[id('thr')] = { class_type: 'ThresholdMask', inputs: { mask: [id('mask'), 0], value: 0.5 } }
    wf[id('grow')] = { class_type: 'GrowMask', inputs: { mask: [id('thr'), 0], expand: o.grow ?? 5, tapered_corners: false } }
    wf[id('empty')] = { class_type: 'EmptyImage', inputs: { width: w, height: h, batch_size: frames, color: 65280 } }
    wf[id('fill')] = {
      class_type: 'ImageCompositeMasked',
      inputs: { destination: guide.inputs.image, source: [id('empty'), 0], x: 0, y: 0, resize_source: false, mask: [id('grow'), 0] },
    }
    guide.inputs.image = [id('fill'), 0]
    wf[id('half')] = {
      class_type: 'ImageScale',
      inputs: { image: [id('fill'), 0], upscale_method: 'lanczos', width: Number(w) / 2, height: Number(h) / 2, crop: 'disabled' },
    }
    wf[(guide.inputs.positive as [string, number])[0]].inputs['ref_videos.ref_video_0'] = [id('half'), 0]
  }
  return wf
}

/**
 * A new soundtrack under an unchanged picture: a text-only PRISM pass whose video latent is pinned to the source
 * everywhere (`RaccoonH3MaskedRegion` with an empty mark), so only the audio stream is sampled. H3's own sound is kept.
 */
export function soundOnlyGraph(o: {
  clip: string; size: { w: number; h: number }; frames: number; seed: number; prompt: string; prefix: string
}): ComfyUIPrompt {
  const wf = minimaxH3Workflow.buildPrompt({
    ...minimaxH3Workflow.defaultParams, mode: 't2v', videoModel: 'minimax-h3', h3Checkpoint: 'prism', seed: o.seed, prompt: o.prompt,
    durationSeconds: o.frames / 24, rife: false, upscale: false, sharpen: false, filmGrain: false, lora1: '', lora2: '', lora3: '', lora4: '',
  } as VideoGenerationParams) as ComfyUIPrompt
  const [, cond] = ofClass(wf, 'MiniMaxH3ImageToVideo')[0]
  Object.assign(cond.inputs, { width: o.size.w, height: o.size.h, length: o.frames, prompt: o.prompt })
  const [, decode] = ofClass(wf, 'VAEDecode')[0]
  const [, sampler] = ofClass(wf, 'SamplerCustomAdvanced')[0]
  wf['snd:load'] = {
    class_type: 'VHS_LoadVideo',
    inputs: { video: o.clip, force_rate: 24, custom_width: o.size.w, custom_height: o.size.h, frame_load_cap: o.frames, skip_first_frames: 0, select_every_nth: 1 },
  }
  wf['snd:mask'] = { class_type: 'SolidMask', inputs: { value: 0, width: o.size.w, height: o.size.h } }
  wf['snd:pin'] = {
    class_type: 'RaccoonH3MaskedRegion',
    inputs: { latent: sampler.inputs.latent_image, vae: decode.inputs.vae, images: ['snd:load', 0], mask: ['snd:mask', 0] },
  }
  sampler.inputs.latent_image = ['snd:pin', 0]
  ofClass(wf, 'SaveVideo')[0][1].inputs.filename_prefix = o.prefix
  return wf
}

/** Motion Transfer v1.0's manual prompt, verbatim from Alissonerdx' native workflow (v1.0). */
export const MT_PROMPT = "motion_transfer:\nsubject_definitions:\n<Subject 1> is the subject in <Picture 1>; preserve its visible identity, face, hair or fur, body proportions and outfit. Picture roles are defined by this prompt, not by slot number. Additional connected pictures may specify other subjects, outfits, objects, environments or style; edit these sections to assign each actual attached picture explicitly.\nsummary:\n[video generation + reference] Transfer the source performance to <Subject 1>, preserving the action order, timing and camera of the guide.\nretention_analysis:\n<Subject 1>: preserve the reference identity and appearance throughout the clip. Keep the guide setting unless a connected reference is explicitly assigned to replace it.\ndetailed_description:\n[Shot 1] <Subject 1> follows the guide's motion, poses, gestures, head movement and expression in order and at matching times. Keep identity stable during occlusion, turns and back views. Do not turn a back view into a front view. Several reference images may describe one subject; image count does not imply performer count. Do not copy an identity reference's still pose or backdrop as the motion or setting.\noverall_soundscape:\nKeep the source soundtrack when connected; do not invent dialogue.\nnon_diegetic_music:\nNo additional music requested."

/** Motion Transfer FFP's prompt format (docs/motion-transfer.md): `vfx_edit:`, the edit, then the first frame's role. */
export const mtFfpPrompt = (words: string): string =>
  `vfx_edit: ${words.trim()} <Picture 1> is the edited first frame of the video: propagate its changes through the whole clip while keeping the original motion, timing and camera.`

/** Viggle Remake's `edit` schedule (COMFYUI.md): the production one (Follow an edited frame's Viggle engine). */
export { VIGGLE_SIGMAS }

const viggleEdit = (change: string, subject: string, look: string, retained: string) => `subject_definitions:
<Video 1> is the source video for the target video edit.
<Picture 1> is a frame of the target video, exactly as the target video shows it at that moment.
<Subject 1> is the young woman from <Video 1>, walking towards the camera along a sunny London street, ${subject}

summary:
[video editing] The target video is an edited version of <Video 1>. The same shot of the young woman walking towards the camera along the sunny street exactly as in <Video 1>, but ${change}, from the very first frame to the last, with exactly the same framing, motion, camera and timing as <Video 1>.

retention_analysis:
<Video 1> (source video editing): fully_preserved - the street, the parked red car, the trees, the people far behind, the camera move, and her walk, pose, hands, bag and face are copied frame for frame.
<Picture 1> (target keyframe): fully_preserved - the target video passes through this exact frame.
<Subject 1> (appears in [Shot 1]): changed - ${retained}

detailed_description:
The target video is a natural, sunlit handheld street shot. No added captions, titles or logos.
[Shot 1] From 00:00.000 to 00:05.125, the camera moves back exactly as in <Video 1> while <Subject 1> walks towards it along the pavement. At 00:00.000 the scene matches <Picture 1>. ${look} She keeps walking exactly as in <Video 1>, her black bag on her shoulder, until the last frame.

overall_soundscape:
The street ambience of <Video 1>: footsteps, distant traffic and birds, unchanged.

non_diegetic_music:
N/A`

/** Viggle's six-section prompts for the round's two frame-0 edits of the walk clip (124 frames). */
export const VIGGLE_PROMPTS: Record<'jacket' | 'hair', string> = {
  jacket: viggleEdit(
    'her grey zip-up hoodie is now a red leather jacket',
    'wearing a fitted red leather jacket over her top, with blue jeans, sunglasses and long brown hair.',
    'Her red leather jacket catches the sunlight, its creases moving with her arms.',
    'only her grey hoodie becomes a fitted red leather jacket, in every frame, as in <Picture 1>; her face, hair, jeans, bag and walk stay exactly as in <Video 1>.',
  ),
  hair: viggleEdit(
    'her long brown hair is now platinum blonde',
    'with long platinum blonde hair, sunglasses, a grey zip-up hoodie and blue jeans.',
    'Her long platinum blonde hair moves with each step and shines in the sun.',
    'only her hair colour changes, from brown to platinum blonde, in every frame, as in <Picture 1>; its length and cut, her face, hoodie, jeans, bag and walk stay exactly as in <Video 1>.',
  ),
}

/** A one-pin Viggle prompt with a second keyframe, `<Picture 2>`, on the last frame (`last` = its frame index). */
const withLastPin = (prompt: string, last: number) => {
  const s = last / 24
  const stamp = `00:${String(Math.floor(s)).padStart(2, '0')}.${String(Math.round((s % 1) * 1000)).padStart(3, '0')}`
  return prompt
    .replace('the target video passes through this exact frame.', 'the target video passes through this exact frame.\n<Picture 2> (target keyframe): fully_preserved - the target video ends on this exact frame.')
    .replace('At 00:00.000 the scene matches <Picture 1>.', `At 00:00.000 the scene matches <Picture 1>. At ${stamp} the scene matches <Picture 2>.`)
}

/**
 * Viggle Remake's ComfyUI graph (COMFYUI.md) on the owner's installed nodes: the edited frame pinned at output frame 0
 * (and `edited2`, if given, at the last frame), the LoRA through `LoraLoaderBypassModelOnly` (or none, for its merged
 * checkpoint), euler on the edit sigmas; `until` = RemakeKeyframeUntil's sigma (default 0.9, 0 = pins on every step).
 */
export function viggleGraph(o: {
  clip: string; frames: number; shortEdge: number; edited: string; edited2?: string; until?: number
  prompt: string; seed: number; unet: string; lora: string | null; prefix: string
}): ComfyUIPrompt {
  const wf: ComfyUIPrompt = {
    'v:unet': { class_type: 'UNETLoader', inputs: { unet_name: o.unet, weight_dtype: 'default' } },
    'v:clip': { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', type: 'minimax', device: 'default' } },
    'v:vae': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' } },
    'v:avae': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' } },
    'v:load': {
      class_type: 'VHS_LoadVideo',
      inputs: { video: o.clip, force_rate: 24, custom_width: 0, custom_height: 0, frame_load_cap: o.frames, skip_first_frames: 0, select_every_nth: 1 },
    },
    'v:ref': { class_type: 'LoadImage', inputs: { image: o.edited } },
    'v:cond': {
      class_type: 'RemakeConditioning',
      inputs: {
        clip: ['v:clip', 0], vae: ['v:vae', 0], audio_vae: ['v:avae', 0], source: ['v:load', 0], ref_1: ['v:ref', 0],
        prompt: o.edited2 ? withLastPin(o.prompt, o.frames - 1) : o.prompt, pins: o.edited2 ? `0 ${o.frames - 1}` : '0',
        frames: o.frames, short_edge: o.shortEdge, audio: ['v:load', 2],
      },
    },
    'v:until': { class_type: 'RemakeKeyframeUntil', inputs: { model: o.lora ? ['v:lora', 0] : ['v:unet', 0], keyframe_until: o.until ?? 0.9 } },
    'v:guider': { class_type: 'BasicGuider', inputs: { model: ['v:until', 0], conditioning: ['v:cond', 0] } },
    'v:noise': { class_type: 'RemakeNoise', inputs: { positive: ['v:cond', 0], seed: o.seed } },
    'v:sampler': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    'v:sigmas': { class_type: 'ManualSigmas', inputs: { sigmas: VIGGLE_SIGMAS } },
    'v:sample': {
      class_type: 'SamplerCustomAdvanced',
      inputs: { noise: ['v:noise', 0], guider: ['v:guider', 0], sampler: ['v:sampler', 0], sigmas: ['v:sigmas', 0], latent_image: ['v:cond', 1] },
    },
    'v:dec': { class_type: 'VAEDecode', inputs: { samples: ['v:sample', 0], vae: ['v:vae', 0] } },
    'v:deca': { class_type: 'VAEDecodeAudio', inputs: { samples: ['v:sample', 0], vae: ['v:avae', 0] } },
    'v:video': { class_type: 'CreateVideo', inputs: { images: ['v:dec', 0], audio: ['v:deca', 0], fps: 24 } },
    'v:save': { class_type: 'SaveVideo', inputs: { video: ['v:video', 0], filename_prefix: o.prefix, format: 'mp4', codec: 'h264' } },
  }
  if (o.lora) wf['v:lora'] = { class_type: 'LoraLoaderBypassModelOnly', inputs: { model: ['v:unet', 0], lora_name: o.lora, strength_model: 1 } }
  if (o.edited2) {
    wf['v:ref2'] = { class_type: 'LoadImage', inputs: { image: o.edited2 } }
    wf['v:cond'].inputs.ref_2 = ['v:ref2', 0]
  }
  return wf
}
