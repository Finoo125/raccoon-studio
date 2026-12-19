/**
 * What Simple renders with (spec §2–§4). The form keeps one set of values; in
 * Simple, handleGenerate lays these over them before building the job, so every
 * Advanced value survives a round trip through Simple. The same lists name what
 * an arriving job needs Advanced for.
 *
 * Adding an Advanced-only control? Add its key here, or Simple renders with it.
 */
import type { GenerationParams, WorkflowDefinition } from '@/types/workflow'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { videoEditTaskById, videoEditTaskOf } from './video-edit-tasks'

/**
 * Every setting of each form, placed: `kept` = Simple shows it, or the form/builder fills it
 * (injected filenames, per-machine facts); `reset` = hidden in Simple, so the overlay below
 * sets it. A new key fails tsc until it is placed here, and simple-values.test.ts fails until
 * a `reset` key is in the overlay (spec §4, the hidden-keys guard).
 */
type Place = 'kept' | 'reset'
export const IMAGE_KEYS: Record<keyof GenerationParams, Place> = {
  prompt: 'kept', width: 'kept', height: 'kept', batchSize: 'kept', upscale: 'kept', detailer: 'kept',
  ariaModel: 'kept', ariaModelStrength: 'kept',
  sdxlVae: 'kept', krea2RefusalLora: 'kept', krea2ProjectorLora: 'kept', enhancerFile: 'kept',
  // Simple's Edit steps show the pictures and the task; the head swap always uses the default build
  qwenReferences: 'kept', editChip: 'kept', editTask: 'kept',
  // Edit Image's versions show in both modes; the group stamps are filled per job by the form
  versions: 'kept', editGroup: 'kept', editFrom: 'kept',
  // Where shows in both modes; the mask and its box come from the canvas, grow/soft from its toolbar
  editWhere: 'kept', editMask: 'kept', editBox: 'kept', editGrow: 'kept', editSoft: 'kept',
  // The task settings show in both modes; the border is stamped per job
  expandBy: 'kept', newShape: 'kept', editPad: 'kept', editRelight: 'kept', editCamera: 'kept',
  negativePrompt: 'reset', seed: 'reset', jobCount: 'reset',
  expertMode: 'reset', steps: 'reset', cfg: 'reset', sampler: 'reset', scheduler: 'reset',
  loras: 'reset', promptEnhancer: 'reset',
  krea2Nsfw: 'reset', krea2ProjectorStrength: 'reset',
  bfsVariant: 'reset',
  faceSwap: 'reset', inputImage: 'reset', faceSwapModel: 'reset', faceSwapPixelBoost: 'reset',
  faceSwapPixelBoostSize: 'reset', faceSwapIdentity: 'reset', faceSwapSource: 'reset', faceModel: 'reset',
  tiledVaeDecode: 'reset', tiledVaeTileSize: 'reset',
  baseImage: 'reset', editMode: 'reset', denoise: 'reset', maskImage: 'reset', outpaint: 'reset',
  controlNet: 'reset', ipAdapter: 'reset',
}
export const VIDEO_KEYS: Record<keyof VideoGenerationParams, Place> = {
  prompt: 'kept', videoModel: 'kept', orientation: 'kept', durationSeconds: 'kept', fps: 'kept', vramMode: 'kept', budgetMp: 'kept',
  inputImage: 'kept', inputImageWidth: 'kept', inputImageHeight: 'kept', refImages: 'kept', refImageRoles: 'kept',
  h3Checkpoint: 'kept', prismCompact: 'kept', h3Sampler: 'reset', h3Scheduler: 'reset', turbo: 'kept', ref2vTurbo: 'kept', continueFrom: 'kept',
  mode: 'reset', seed: 'reset', seedHunt: 'reset',
  endImage: 'reset', endImageWidth: 'reset', endImageHeight: 'reset', keyframes: 'reset',
  refVideos: 'reset', refAudios: 'reset', refAudioRoles: 'reset', refHiFi: 'reset', singleShot: 'reset',
  // RefMod is an Advanced pick (spec 2026-12-05)
  refMod: 'reset', refModTokens: 'reset',
  pov: 'reset', povGender: 'reset', music: 'reset', environment: 'reset', scenario: 'reset',
  camera: 'reset', dialogueTier: 'reset', energy: 'reset',
  realismLora: 'reset', matteSkin: 'reset', rife: 'reset', upscale: 'reset', filmGrain: 'reset', sharpen: 'reset', swapFaces: 'reset',
  faceId: 'reset', faceIdImage: 'reset', faceIdStrength: 'reset', faceIdWholeSubject: 'reset',
  motionLora: 'reset', motionIcLora: 'reset', motionIcLoraStrength: 'reset',
  lora1: 'reset', lora1Strength: 'reset', lora2: 'reset', lora2Strength: 'reset',
  lora3: 'reset', lora3Strength: 'reset', lora4: 'reset', lora4Strength: 'reset',
  editSource: 'reset', editKind: 'reset', editVideoTask: 'reset', editWords: 'reset', versions: 'reset', editGroup: 'reset', editFrom: 'reset', editSourceWidth: 'reset', editSourceHeight: 'reset',
  editSourceFrames: 'reset', editSourceHasAudio: 'reset', editSourceFps: 'reset', editJoin: 'reset', editPictures: 'reset',
  editCarry: 'reset', editKeepFrames: 'reset',
  editPictureRoles: 'reset', editSwapFace: 'reset', editSwapFaces: 'reset', editSwapKeep: 'reset', editSwapTune: 'reset', editFaceChecked: 'reset', editFirstFrame: 'reset',
  editDescribeWith: 'reset', editPictureNotes: 'reset', editFollow: 'reset',
  editWhere: 'reset', editTrack: 'reset', editKeys: 'reset', editMarkFollow: 'reset', editGrow: 'reset', editSoft: 'reset',
  editMusic: 'reset', editSoundMix: 'reset', editSoundKeep: 'reset',
  editEngine: 'reset', editMatchColour: 'reset',
  timeline: 'reset', promptBoundary: 'reset', keyframeFit: 'reset',
}

/**
 * The Edit Video page's Simple (spec 2026-11-28 §Simple and Advanced): the model, the clip
 * and its probed facts, the task, its words and the versions show; everything else is reset.
 */
const EDIT_VIDEO_KEPT = new Set<keyof VideoGenerationParams>([
  'prompt', 'mode', 'videoModel', 'h3Checkpoint', 'prismCompact', 'turbo', 'ref2vTurbo', 'vramMode', 'budgetMp',
  'editSource', 'editSourceWidth', 'editSourceHeight', 'editSourceFrames', 'editSourceHasAudio', 'editSourceFps',
  'editVideoTask', 'editKind', 'versions', 'editGroup', 'editFrom',
  // Mark an area: Where shows in both modes; the mark and its settings are stamped at Generate from the canvas
  'editWhere', 'editTrack', 'editKeys', 'editMarkFollow', 'editGrow', 'editSoft',
  // New sound's own inputs show in both modes (spec 2026-11-30)
  'editMusic', 'editSoundMix', 'editSoundKeep',
  // Swap face: the faces found and the two checkboxes show in both modes; the tuning is Advanced's
  'editSwapFaces', 'editSwapKeep',
])
export const EDIT_VIDEO_KEYS = Object.fromEntries(
  Object.keys(VIDEO_KEYS).map((k) => [k, EDIT_VIDEO_KEPT.has(k as keyof VideoGenerationParams) ? 'kept' : 'reset']),
) as Record<keyof VideoGenerationParams, Place>

export function simpleImageValues(w: WorkflowDefinition): Partial<GenerationParams> {
  return {
    expertMode: false,
    steps: w.defaultParams.steps,
    cfg: w.defaultParams.cfg,
    sampler: w.defaultParams.sampler,
    scheduler: w.defaultParams.scheduler,
    loras: [],
    negativePrompt: w.defaultParams.negativePrompt ?? '',
    seed: -1,
    jobCount: 1,
    promptEnhancer: w.defaultParams.promptEnhancer ?? false,
    bfsVariant: undefined,
    faceSwap: false,
    inputImage: undefined, faceSwapModel: undefined, faceSwapPixelBoost: undefined, faceSwapPixelBoostSize: undefined,
    faceSwapIdentity: undefined, faceSwapSource: undefined, faceModel: undefined,
    baseImage: undefined,
    editMode: undefined,
    denoise: undefined,
    maskImage: undefined,
    outpaint: undefined,
    controlNet: undefined,
    ipAdapter: undefined,
    tiledVaeDecode: false,
    tiledVaeTileSize: undefined,
    krea2Nsfw: 'patch',
    krea2ProjectorStrength: w.defaultParams.krea2ProjectorStrength,
  }
}

export type SimpleVideoMode = 't2v' | 'i2v' | 'ref2v'
const SIMPLE_VIDEO_MODES: readonly string[] = ['t2v', 'i2v', 'ref2v']

/** Edit and Director live in Advanced; a session left in one renders as text-to-video in Simple. */
export function simpleVideoMode(mode: VideoGenerationParams['mode']): SimpleVideoMode {
  return SIMPLE_VIDEO_MODES.includes(mode) ? (mode as SimpleVideoMode) : 't2v'
}

export function simpleVideoValues(p: VideoGenerationParams, opts: { motionReady: boolean; realismReady?: boolean; matteReady?: boolean }): Partial<VideoGenerationParams> {
  return {
    mode: simpleVideoMode(p.mode),
    endImage: undefined,
    endImageWidth: undefined,
    endImageHeight: undefined,
    keyframes: undefined,
    h3Sampler: undefined,
    h3Scheduler: undefined,
    refVideos: undefined,
    refAudios: undefined,
    refAudioRoles: undefined,
    refHiFi: false,
    singleShot: false,
    refMod: undefined,
    refModTokens: undefined,
    seedHunt: false,
    // The Enhance panel's choices also shape LTX's negative prompt (ltx23.ts). Simple pins them on
    // purpose to what the writer is told (simpleLtxSettings, video-picks.ts) — keep the two equal:
    // no POV (the male-POV negatives are inert then) and standard talking. music stays undefined:
    // LTX23.json's saved "None — LLM decides" is the no-music key (the node reads any "None…" so).
    pov: false, dialogueTier: 'standard',
    povGender: undefined, music: undefined, environment: undefined, scenario: undefined,
    camera: undefined, energy: undefined,
    faceId: false, faceIdImage: undefined, faceIdStrength: undefined, faceIdWholeSubject: undefined,
    // LTX's Stabilised motion is on by default whenever its LoRA is installed (video-form-context).
    motionLora: opts.motionReady,
    motionIcLora: undefined, motionIcLoraStrength: undefined,
    // Edit and Director data: inert once mode is mapped, cleared so nothing reads a stale source
    editSource: undefined, editKind: undefined, editVideoTask: undefined, editWords: undefined, versions: undefined, editGroup: undefined, editFrom: undefined, editSourceWidth: undefined, editSourceHeight: undefined,
    editSourceFrames: undefined, editSourceHasAudio: undefined, editSourceFps: undefined, editJoin: undefined, editPictures: undefined,
    editPictureRoles: undefined, editSwapFace: undefined, editSwapFaces: undefined, editSwapKeep: undefined, editSwapTune: undefined, editFaceChecked: undefined, editFirstFrame: undefined,
    editDescribeWith: undefined, editPictureNotes: undefined, editFollow: undefined,
    editWhere: undefined, editTrack: undefined, editKeys: undefined, editMarkFollow: undefined, editGrow: undefined, editSoft: undefined,
    editMusic: undefined, editSoundMix: undefined, editSoundKeep: undefined,
    editEngine: undefined, editMatchColour: undefined, editCarry: undefined, editKeepFrames: undefined,
    timeline: undefined, promptBoundary: undefined, keyframeFit: undefined,
    // undefined = each builder's own default (H3: off; LTX keeps RIFE on)
    rife: undefined,
    filmGrain: undefined,
    // H3's realism adapter is on whenever its LoRA is installed, like the motion LoRA (video-form-context).
    realismLora: opts.realismReady === true,
    matteSkin: opts.matteReady === true,
    sharpen: undefined,
    upscale: undefined,
    swapFaces: undefined,
    lora1: '', lora2: '', lora3: '', lora4: '',
    lora1Strength: undefined, lora2Strength: undefined, lora3Strength: undefined, lora4Strength: undefined,
    seed: -1,
  }
}

/**
 * What Simple renders an edit with: every hidden setting unset (each builder's own default:
 * Exactly, Seamless joins, no first frame, no descriptions, no finishing switches), no LoRAs,
 * a new seed, no face swap after the edit, and only the task's own picture (slot 0).
 */
export function simpleEditVideoValues(p: VideoGenerationParams, opts: { realismReady?: boolean; matteReady?: boolean }): Partial<VideoGenerationParams> {
  // Simple renders Exactly, so the task is read without Advanced's Loosely.
  const task = videoEditTaskById(videoEditTaskOf({ editVideoTask: p.editVideoTask, editKind: p.editKind, editFirstFrame: p.editFirstFrame }))
  const own = <T>(slots: T[] | undefined) => (task.picture ? slots?.slice(0, 1) : undefined)
  return {
    ...Object.fromEntries(Object.entries(EDIT_VIDEO_KEYS).filter(([, place]) => place === 'reset').map(([k]) => [k, undefined])),
    seed: -1,
    lora1: '', lora2: '', lora3: '', lora4: '',
    editSwapFace: false,
    // H3's realism adapter is on whenever its LoRA is installed, as on Generate Video.
    realismLora: opts.realismReady === true,
    matteSkin: opts.matteReady === true,
    editPictures: own(p.editPictures),
    editPictureRoles: own(p.editPictureRoles),
    // Swap person's face swap afterwards is always on (owner, 2026-11-30): its picture's face check stays.
    ...(task.id === 'swap-person' ? { editFaceChecked: p.editFaceChecked } : {}),
    // Follow an edited frame shows its frame in Simple (spec 2026-11-30 part 3); Standard with the match on.
    ...(task.firstFrame ? { editFirstFrame: p.editFirstFrame } : {}),
  }
}

const has = (s: string | undefined) => typeof s === 'string' && s.length > 0
const once = (xs: string[]) => [...new Set(xs)]

/** Why params arriving from the gallery or a link need Advanced; [] = Simple can render them. */
export function advancedImageReasons(incoming: Partial<GenerationParams>, w: WorkflowDefinition): string[] {
  const r: string[] = []
  if (incoming.loras?.some((l) => has(l.name))) r.push('LoRAs')
  if (w.supportsNegativePrompt && has(incoming.negativePrompt) && incoming.negativePrompt !== (w.defaultParams.negativePrompt ?? '')) {
    r.push('a negative prompt')
  }
  if (incoming.expertMode) r.push('Expert mode')
  if (incoming.faceSwap) r.push('face swap')
  if (incoming.baseImage) r.push('a starting picture')
  if (incoming.controlNet || incoming.ipAdapter) r.push('reference guidance')
  if (incoming.tiledVaeDecode) r.push('tiled decoding')
  // A preset switch keeps other families' fields (switchPresetParams spreads them), so only the family's own count.
  if (w.loraFamily === 'krea2' && (
      incoming.krea2Nsfw === 'off' || // a saved 'kroma' (removed in 2.2.0) renders as the patch, Simple's own default
      (incoming.krea2ProjectorStrength !== undefined && incoming.krea2ProjectorStrength !== w.defaultParams.krea2ProjectorStrength))) {
    r.push('NSFW settings')
  }
  if (w.referenceSlots && incoming.editChip === 'bfs' && incoming.bfsVariant === 'v1.1') r.push('the v1.1 head swap')
  // Simple renders with the preset's own default (FLUX 3 Klein keeps its upsampler on), so only a difference counts.
  if (incoming.promptEnhancer !== undefined && incoming.promptEnhancer !== (w.defaultParams.promptEnhancer ?? false)) r.push('the prompt enhancer')
  return once(r)
}

export function advancedVideoReasons(incoming: Partial<VideoGenerationParams>, huntCount = 0): string[] {
  const r: string[] = []
  if (incoming.mode === 'director') r.push('Director')
  if (incoming.endImage) r.push('an end frame')
  if (incoming.keyframes && Object.values(incoming.keyframes).some(Boolean)) r.push('keyframes')
  if (incoming.refVideos?.some(Boolean) || incoming.refAudios?.some(Boolean)) r.push('reference clips or sounds')
  if ([incoming.lora1, incoming.lora2, incoming.lora3, incoming.lora4].some(has)) r.push('LoRAs')
  if (incoming.refHiFi) r.push('high-fidelity references')
  if (incoming.singleShot) r.push('one continuous shot')
  if (incoming.faceId) r.push('identity lock')
  if (incoming.refMod) r.push('a RefMod')
  if (incoming.filmGrain || incoming.realismLora || incoming.matteSkin || incoming.sharpen || incoming.upscale || incoming.swapFaces) r.push('finishing touches')
  if (incoming.seedHunt || huntCount > 1) r.push('several takes')
  return once(r)
}

/** Why an edit arriving on the Edit Video page (Regenerate, a link) needs Advanced; [] = Simple renders it. */
export function advancedEditVideoReasons(incoming: Partial<VideoGenerationParams>): string[] {
  const r: string[] = []
  if (incoming.editFollow === 'loose') r.push('following the clip loosely')
  // An edited first frame is Simple's own since part 3 (Follow an edited frame); its Advanced-only settings are not.
  if (incoming.editEngine === 'viggle') r.push('the Viggle engine')
  if (incoming.editMatchColour === false) r.push('no colour match')
  if (incoming.editSwapTune && Object.keys(incoming.editSwapTune).length) r.push('swap settings')
  if (incoming.editDescribeWith || incoming.editPictureNotes?.some(has)) r.push('picture descriptions')
  // Simple keeps only the task's own picture, in slot 0.
  const task = videoEditTaskById(videoEditTaskOf({ editVideoTask: incoming.editVideoTask, editKind: incoming.editKind, editFirstFrame: incoming.editFirstFrame }))
  if (incoming.editPictures?.some((f, slot) => f && !(task.picture && slot === 0))) r.push('pictures')
  if ([incoming.lora1, incoming.lora2, incoming.lora3, incoming.lora4].some(has)) r.push('LoRAs')
  if (incoming.editJoin === 'fast') r.push('fast joins')
  if (incoming.refMod) r.push('a RefMod')
  // The realism adapter is not one: Simple turns it on whenever it is installed.
  if (incoming.filmGrain || incoming.sharpen || incoming.upscale || incoming.rife || incoming.swapFaces) r.push('finishing touches')
  return once(r)
}

export type Shape = 'portrait' | 'square' | 'landscape'
const SHAPE_WORD: Record<Shape, string> = { portrait: 'Portrait', square: 'Square', landscape: 'Landscape' }

export function shapeOf(width: number, height: number): Shape {
  return width < height ? 'portrait' : width > height ? 'landscape' : 'square'
}

/** Simple's three shape buttons: each shape's "Portrait / Square / Landscape" ratio, else its first. */
export function simpleShapes<R extends { label: string; width: number; height: number }>(ratios: R[]): { shape: Shape; ratio: R }[] {
  return (['portrait', 'square', 'landscape'] as const).flatMap((shape) => {
    const same = ratios.filter((r) => shapeOf(r.width, r.height) === shape)
    const ratio = same.find((r) => r.label.startsWith(SHAPE_WORD[shape])) ?? same[0]
    return ratio ? [{ shape, ratio }] : []
  })
}

/**
 * Simple's model cards: every preset this install can run, in the setup's order,
 * once, plus the current pick, so Simple never silently swaps the model.
 */
export function simplePresetIds(order: string[], usable: (id: string) => boolean, current: string): string[] {
  const ids = [...new Set(order)].filter(usable)
  return ids.includes(current) ? ids : [...ids, current]
}
