import type { VideoGenerationParams } from '@/types/video-workflow'
import { H3_EDIT, H3_EDIT_FFP_LORA, h3EditFrames, h3EditKind, h3EditPictures, h3RefCheckpointReady, type H3EditKind } from '@/lib/workflows/minimax-h3'
import { assetInstalled } from '@/lib/models/ltx23-assets'
import { VIGGLE_LORA } from '@/lib/workflows/h3-follow-frame'
import { viewUrl } from '@/lib/comfyui/output-media'
import { videoEditTaskById, videoEditTaskOf, type VideoEditTaskId } from '@/lib/workflows/video-edit-tasks'
import { clipRefFromUrl, refToPath } from './join'

/**
 * Where an edit source lives, from its LoadVideo value. The gallery hands over
 * `<output path> [output]` (read in place, like Continue); an upload is a bare
 * input/ filename. Traversal is refused here so neither the probe route nor a
 * graph ever sees it.
 */
export function editSourceRef(source: string): { filename: string; subfolder: string; type: 'input' | 'output' } {
  const output = source.endsWith(' [output]')
  const path = (output ? source.slice(0, -' [output]'.length) : source).replace(/\\/g, '/')
  if (!path || path.split('/').some((p) => p === '..' || p === '')) throw new Error(`Bad clip path: ${source}`)
  const cut = path.lastIndexOf('/')
  return { filename: path.slice(cut + 1), subfolder: cut === -1 ? '' : path.slice(0, cut), type: output ? 'output' : 'input' }
}

/** The clip's proxied view URL, to fetch it back out of ComfyUI (the Edit helper's frame). Throws like `editSourceRef`. */
export const editSourceUrl = (source: string): string => viewUrl(editSourceRef(source))

/**
 * The clip's URL for a player: read from disk by the app (`/api/video/file`), never through ComfyUI's `/view`,
 * which on Windows stalls for everyone once two half-read clips are open (`serveVideoFile`). Throws like `editSourceRef`.
 */
export function clipPlayUrl(source: string): string {
  const { filename, subfolder, type } = editSourceRef(source)
  return `/api/video/file?${new URLSearchParams({ filename, subfolder, type })}`
}

/** A finished clip's player URL as a clip-to-edit value: '<output path> [output]'. */
export function clipSourceFromUrl(url: string): string | null {
  const ref = clipRefFromUrl(url)
  return ref ? `${refToPath(ref)} [output]` : null
}

/**
 * Frames at H3's 24 fps, from the VIDEO stream's duration. Floored with a 0.05
 * frame allowance: ffprobe reports milliseconds (a 362-frame clip arrives as
 * 15.083 s = 361.99), and over-counting is the expensive direction — VHS then
 * delivers one frame fewer than the cap, and MiniMaxH3AddGuide crops a short
 * guide down to the previous 17k+5, leaving the clip's last 0.7 s unanchored.
 */
export const framesFromDuration = (durationSec: number): number => Math.floor(durationSec * 24 + 0.05)

/** Seconds an edit of this clip renders (the frame grid can drop up to 0.7 s), or null. */
export function editRenderSeconds(p: Pick<VideoGenerationParams, 'editSourceFrames' | 'editVideoTask'>): number | null {
  // New sound delivers the original clip whole, its picture untouched (spec 2026-11-30).
  if (p.editVideoTask === 'new-sound') return h3EditFrames(p.editSourceFrames ?? NaN) === null ? null : p.editSourceFrames! / 24
  const n = h3EditFrames(p.editSourceFrames ?? NaN)
  return n === null ? null : n / 24
}

/**
 * Why Edit mode cannot submit yet, or null. One reader for the button and the toast.
 * `clipError`: the clip failed to load or probe (deleted from the Gallery) — said
 * instead of waiting for a probe that never comes.
 */
export function editBlockReason(p: VideoGenerationParams, clipError?: string | null): string | null {
  if (p.mode !== 'edit') return null
  if (!p.editSource) return 'Pick the clip to edit first.'
  // 'gone' = the file is missing (the probe's 404). Anything else is what went wrong reading it, and can be tried again.
  if (clipError === 'gone') return 'This clip is gone from the Gallery. Pick another step or another clip.'
  if (clipError) return `Could not read this clip: ${clipError}`
  if (!p.editSourceFrames || !p.editSourceWidth || !p.editSourceHeight) return 'Still reading the clip…'
  // Swap face streams the file, so any length goes.
  if (p.editVideoTask !== 'swap-face' && h3EditFrames(p.editSourceFrames, !!p.editKeepFrames) === null) {
    return `This clip is ${(p.editSourceFrames / 24).toFixed(1)} s. Cut a part of up to 15 seconds first.`
  }
  if (h3EditKind(p) === 'head' && h3EditPictures(p).length === 0) return 'Swap head needs a face picture — add it below.'
  return null
}

/**
 * Why an edit cannot render on THIS machine, or null: the kind's LoRA, or the
 * checkpoint the pick renders (Eros, or the stock ref2va weights). Separate
 * from `editBlockReason` because it reads install state, not the form — and
 * every path into Edit (the mode button, the gallery's "Edit video", a restored
 * session, a checkpoint flip) has to hit it before ComfyUI 400s on a missing file.
 */
export function editInstallReason(
  p: VideoGenerationParams,
  r: { editReady: EditFilesReady; erosReady: boolean; ref2vReady: boolean; hybridReady?: boolean; sparserefReady?: boolean; prismReady?: boolean },
): string | null {
  if (p.mode !== 'edit') return null
  // New sound renders a plain pass of the picked checkpoint (no edit LoRA, no reference model on Standard): only a
  // finetune it names must be on disk (final review, 2026-11-30). Viggle's pass is built the same way.
  const plainPass = () => (!p.h3Checkpoint || p.h3Checkpoint === 'base' ? null : refCheckpointReason(p, r))
  if (p.editVideoTask === 'new-sound') return plainPass()
  // Loosely runs MiniMax's own reference route — no edit LoRA to install.
  if (p.editFollow === 'loose') return refCheckpointReason(p, r)
  // Follow an edited frame (an old Change something + first frame job too) loads the first-frame file alone, or on
  // Viggle only Viggle's file.
  if (videoEditTaskById(videoEditTaskOf(p)).firstFrame) {
    if (p.editVideoTask === 'follow-frame' && p.editEngine === 'viggle') {
      return r.editReady.viggle ? plainPass() : 'Needs the Viggle file: download it under Engine.'
    }
    return r.editReady.ffp ? refCheckpointReason(p, r) : 'Needs the first-frame file: download it under What to do.'
  }
  const kind = h3EditKind(p)
  const KIND_LABEL: Record<H3EditKind, string> = { vfx: '"Change something"', style: '"Restyle"', head: '"Swap head"', person: '"Swap person"' }
  if (!r.editReady[kind]) {
    // Edit opens without any edit LoRA now (Loosely needs none), so say so.
    return `Install the ${KIND_LABEL[kind]} Edit LoRA on the Models page first${kind === 'vfx' ? ' — or switch "Follow the original" to Loosely, which needs none' : ''}.`
  }
  if (h3EditPictures(p).some((x) => x.firstFrame) && !r.editReady.ffp) {
    return 'Install the First-frame Edit LoRA on the Models page first — or clear the first frame.'
  }
  return refCheckpointReason(p, r)
}

/**
 * Why the picked checkpoint cannot render reference conditioning (References,
 * Edit), or null. Eros, the Hybrid, SparseRef15 and PRISM carry ref2va's weights themselves; only
 * the Standard pick needs the separate ref2va file (`h3RefCheckpointReady`).
 */
export function refCheckpointReason(
  p: VideoGenerationParams,
  r: { erosReady: boolean; ref2vReady: boolean; hybridReady?: boolean; sparserefReady?: boolean; prismReady?: boolean },
): string | null {
  if (h3RefCheckpointReady(p.h3Checkpoint, { ref2v: r.ref2vReady, eros: r.erosReady, hybrid: r.hybridReady === true, sparseref: r.sparserefReady === true, prism: r.prismReady === true })) return null
  if (p.h3Checkpoint === 'eros') return 'Install the 10Eros checkpoint on the Models page first.'
  if (p.h3Checkpoint === 'hybrid') return 'Install the Hybrid checkpoint on the Models page first.'
  if (p.h3Checkpoint === 'sparseref') return 'Install the SparseRef15 checkpoint on the Models page first.'
  if (p.h3Checkpoint === 'prism') return 'Install the PRISM checkpoint on the Models page first.'
  return `${p.mode === 'edit' ? 'Edit' : 'Reference mode'} on the Standard checkpoint needs the MiniMax H3 reference model — install it on the Models page, or pick 10Eros.`
}

/**
 * Has this edit got its instruction? Swap head may leave it empty when its face
 * picture is described — the builder then fills the template from the
 * description. One reader for the Generate button and the toast.
 */
export function editHasInstruction(p: VideoGenerationParams): boolean {
  if (p.prompt.trim()) return true
  return p.mode === 'edit' && h3EditKind(p) === 'head' && !!h3EditPictures(p)[0]?.note
}

/**
 * Apply a kind or follow change. When it flips whether this is a head swap, the
 * descriptions answered a different question (identity only vs the whole look),
 * so they go and are made again.
 */
export function withEditKindChange(
  p: VideoGenerationParams,
  change: Partial<Pick<VideoGenerationParams, 'editKind' | 'editFollow'>>,
): VideoGenerationParams {
  const next = { ...p, ...change }
  return (h3EditKind(p) === 'head') !== (h3EditKind(next) === 'head') ? { ...next, editPictureNotes: undefined } : next
}

/**
 * The clip's JPEG thumbnail, for a History step: the Gallery's own thumbnail (`/api/gallery/thumb`, addressed by the
 * id the Gallery gives a file: base64url of `subfolder/filename`). Only a clip in a subfolder of the output folder
 * has one; an upload returns null and shows its first frame instead. Throws like `editSourceRef`.
 */
export function clipThumbUrl(source: string): string | null {
  const { filename, subfolder, type } = editSourceRef(source)
  if (type !== 'output' || !subfolder) return null
  const bytes = new TextEncoder().encode(`${subfolder}/${filename}`)
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `/api/gallery/thumb?id=${id}`
}

/**
 * Pick a task on Edit Video. The LoRA and the picture's role follow the task
 * (never the other way round): slot 0 is the task's own picture, so a picture
 * left there for something else is taken out, and descriptions made for or
 * against a head swap are made again (`withEditKindChange`'s rule).
 */
/**
 * What an arriving edit (Regenerate, a reuse, a handoff) resets before its own params: its task decides, and a job from
 * before tasks reads as the task its kind names. Engine and colour match are stored only once touched, so a job that
 * rendered on the defaults must not take the form's (Plan 2 re-review). Its clip is read again: a job from before this
 * page carries no frame rate.
 */
export const EDIT_ARRIVAL_RESET: Partial<VideoGenerationParams> = {
  editVideoTask: undefined, editKind: undefined, editFollow: undefined, editEngine: undefined, editMatchColour: undefined,
  editSourceWidth: undefined, editSourceHeight: undefined, editSourceFrames: undefined, editSourceHasAudio: undefined, editSourceFps: undefined,
}

/** Picking an engine is picking Follow an edited frame (an old Change something + first frame job reads as it). */
export function withEditEngine(p: VideoGenerationParams, engine: 'standard' | 'viggle'): VideoGenerationParams {
  return { ...p, editEngine: engine, editVideoTask: 'follow-frame' }
}

/**
 * The words box when task `id` is picked: the words last typed for it, with the current ones kept for the task they were
 * written for. One task's words never go into another's instruction.
 */
export function wordsForTask(p: VideoGenerationParams, id: VideoEditTaskId): Pick<VideoGenerationParams, 'prompt' | 'editWords'> {
  // Under Loosely the grid reads Change something, the job still names its own task; a job from before tasks (or an old
  // Change something with a first frame) is the task it reads as.
  const from = p.editVideoTask && p.editVideoTask !== 'change' ? p.editVideoTask : videoEditTaskOf(p)
  if (from === id) return { prompt: p.prompt, editWords: p.editWords }
  const editWords = { ...p.editWords, [from]: p.prompt }
  return { prompt: editWords[id] ?? '', editWords }
}

export function withVideoEditTask(p: VideoGenerationParams, id: VideoEditTaskId): VideoGenerationParams {
  const task = videoEditTaskById(id)
  let next: VideoGenerationParams = { ...p, ...wordsForTask(p, id), editVideoTask: id, ...(task.kind ? { editKind: task.kind } : {}) }
  // A first frame makes Change something read as Follow an edited frame (videoEditTaskOf): another task drops it.
  if (!task.firstFrame) next = { ...next, editFirstFrame: undefined }
  // Loosely reads every task as Change something (videoEditTaskOf); a tool never reads Follow, so it drops it.
  if (task.tool) next = { ...next, editFollow: undefined }
  const role = task.picture?.role
  if (role) {
    if (p.editPictures?.[0] && p.editPictureRoles?.[0] !== role) {
      next = {
        ...next, editPictures: [undefined, ...p.editPictures.slice(1)],
        editPictureNotes: [undefined, ...(p.editPictureNotes ?? []).slice(1)], editFaceChecked: undefined,
      }
    }
    next = { ...next, editPictureRoles: [role, ...(p.editPictureRoles ?? []).slice(1)] }
  }
  return (h3EditKind(p) === 'head') !== (h3EditKind(next) === 'head') ? { ...next, editPictureNotes: undefined } : next
}

export type EditFilesReady = Record<H3EditKind | 'ffp' | 'viggle', boolean>
/** Until ComfyUI has listed its LoRAs nothing may read as missing: unknown counts as installed. */
export const EDIT_FILES_UNKNOWN: EditFilesReady = { vfx: true, style: true, head: true, person: true, ffp: true, viggle: true }
/** Which edit files ComfyUI's LoRA list holds; null when the list could not be read (ComfyUI off, still starting). */
export function editFilesListed(names: unknown): EditFilesReady | null {
  if (!Array.isArray(names)) return null
  const listed = new Set(names as string[])
  const has = (name: string) => assetInstalled(name, listed)
  return {
    vfx: has(H3_EDIT.vfx.lora), style: has(H3_EDIT.style.lora), head: has(H3_EDIT.head.lora), person: has(H3_EDIT.person.lora),
    ffp: has(H3_EDIT_FFP_LORA), viggle: has(VIGGLE_LORA),
  }
}
