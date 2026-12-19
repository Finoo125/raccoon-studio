/**
 * Edit Video's "What to do" grid: the ONE table of tasks (spec 2026-11-28, Part 1).
 * Each row says what renders it (an H3 edit LoRA, or a tool with no H3 pass), its
 * instruction and the words and picture it takes. The form keeps only the user's
 * words in `prompt`; `editVideoTask` names the task and the builder composes the rest.
 * A job without `editVideoTask` renders exactly as before tasks (minimax-h3.ts).
 *
 * Imports only types, so minimax-h3.ts can read this file with no cycle.
 */
import type { EditSwapFace, H3CheckpointId, VideoGenerationParams } from '@/types/video-workflow'

export type VideoEditTaskId = 'change' | 'outfit' | 'swap-head' | 'swap-face' | 'swap-person' | 'follow-frame' | 'new-background'
  | 'weather' | 'relight' | 'colour-look' | 'restyle' | 'remove' | 'new-sound' | 'cut' | 'upscale' | 'smoother'

export interface VideoEditTask {
  id: VideoEditTaskId
  /** `face-swap` is no grid group: Swap face is picked by its own box under the model (spec 2026-12-02). */
  group: 'person' | 'scene' | 'cleanup' | 'sound' | 'size' | 'face-swap'
  label: string
  hint: string
  /** The LoRA an H3 task renders with (`H3_EDIT`). */
  kind?: 'vfx' | 'style' | 'head' | 'person'
  /** No H3 pass. */
  tool?: 'swap-face' | 'cut' | 'upscale' | 'smoother'
  /** An H3 pass with no edit file: the picture is pinned and only the sound is sampled (New sound). */
  sound?: true
  instruction?: string
  /** Put before the user's words when there are words. */
  lead?: string
  words: 'required' | 'optional' | 'none'
  placeholder?: string
  picture?: { role: 'outfit' | 'location' | 'character'; need: 'optional' | 'required' }
  /** The task's picture is the edited first frame (`editFirstFrame`), required; the FFP file renders it. */
  firstFrame?: true
  /** Words or the picture, at least one. */
  needsOne?: true
  /** Per H3 version: true, or the reason shown under the greyed button. */
  offers: Record<H3CheckpointId, true | string>
  /**
   * Mark an area (spec 2026-11-29): 'either' = Whole clip or Marked area, the user's pick; 'whole' = the whole
   * clip only (the Where row greys). No task is 'area'-only yet; the type keeps Edit Image's three values.
   */
  where: 'whole' | 'either' | 'area'
}

/** The versions the tasks were measured on; the others show a line saying so. */
export const TESTED_CHECKPOINTS: H3CheckpointId[] = ['prism', 'eros']

// The owner's verdicts (2026-11-29, on the round of 2026-11-28; pinned in the test): every task on every version.
// Rendered on PRISM and 10Eros Max; Hybrid, SparseRef15 and Standard take PRISM's verdict. A task that fails on one
// version gets its reason here in place of `true`, and the button shows it.
const ALL: Record<H3CheckpointId, true> = { base: true, eros: true, hybrid: true, sparseref: true, prism: true }

export const VIDEO_EDIT_TASKS: VideoEditTask[] = [
  {
    id: 'change', group: 'person', label: 'Change something', where: 'either', kind: 'vfx', words: 'required',
    hint: 'Say what to change; the rest of the clip stays as it is.',
    placeholder: 'Change her jacket into red leather; keep her face, pose, motion and the café.', offers: { ...ALL },
  },
  {
    id: 'outfit', group: 'person', label: 'Outfit', where: 'either', kind: 'vfx', words: 'optional', needsOne: true,
    instruction: "Change the person's outfit; keep their face, hair, body, pose, motion and the place.",
    lead: 'The new outfit:', picture: { role: 'outfit', need: 'optional' },
    hint: 'New clothes on the person, from words or a picture.',
    placeholder: 'The new outfit, e.g. a red leather jacket and black jeans', offers: { ...ALL },
  },
  {
    // The builder writes the head-swap template (h3HeadSwapPrompt); the words are the face.
    id: 'swap-head', group: 'person', label: 'Swap head', where: 'whole', kind: 'head', words: 'required',
    picture: { role: 'character', need: 'required' },
    hint: 'The whole head from a face picture, hair included.',
    placeholder: 'Describe the new face: woman, fifties, oval face, blue-grey eyes, short silver pixie cut.', offers: { ...ALL },
  },
  {
    id: 'swap-face', group: 'face-swap', label: 'Swap face', where: 'whole', tool: 'swap-face', words: 'none',
    hint: 'Only the face, from a photo; several people at once.', offers: { ...ALL },
  },
  {
    // Character Swap v1.1 (spec 2026-11-30): the builder writes the author's body_swap template; the words are the person.
    id: 'swap-person', group: 'person', label: 'Swap person', where: 'whole', kind: 'person', words: 'required',
    picture: { role: 'character', need: 'required' },
    hint: 'The whole person from a picture: face, hair, body and clothes.',
    placeholder: 'Describe them: woman, long platinum blonde hair, oval face, athletic build, black bikini, barefoot', offers: { ...ALL },
  },
  {
    // Today's first-frame route (the vfx FFP file), as its own task (spec 2026-11-30 part 3); the words say what changed.
    id: 'follow-frame', group: 'person', label: 'Follow an edited frame', where: 'whole', kind: 'vfx', words: 'required', firstFrame: true,
    hint: 'Edit the first frame on Edit Image; the whole clip follows it.',
    placeholder: 'What changed, e.g. a red leather jacket', offers: { ...ALL },
  },
  {
    id: 'new-background', group: 'scene', label: 'New background', where: 'whole', kind: 'vfx', words: 'optional', needsOne: true,
    instruction: 'Replace the background and light the people to match it; keep the people, their clothes, pose, motion and the framing.',
    lead: 'The new background:', picture: { role: 'location', need: 'optional' },
    hint: 'A new place behind the people, from words or a picture.',
    placeholder: 'The new background, e.g. a neon-lit city street at night', offers: { ...ALL },
  },
  {
    id: 'weather', group: 'scene', label: 'Weather', where: 'whole', kind: 'vfx', words: 'required',
    instruction: 'Change the time of day, weather or season and light the whole scene to match; keep the people, their motion and the place.',
    lead: 'Make it:', hint: 'Another time of day, weather or season.', placeholder: 'e.g. night, heavy rain', offers: { ...ALL },
  },
  {
    id: 'relight', group: 'scene', label: 'Relight', where: 'whole', kind: 'vfx', words: 'required',
    instruction: 'Change only the lighting; keep the people, their motion, the place and the framing.',
    lead: 'The new light:', hint: 'New light on the same scene.', placeholder: 'e.g. warm evening light from the left', offers: { ...ALL },
  },
  {
    id: 'colour-look', group: 'scene', label: 'Colour look', where: 'whole', kind: 'vfx', words: 'required',
    instruction: 'Recolour the whole clip; keep every shape, face and movement.',
    lead: 'The colour look:', hint: 'A new colour grade for the whole clip.', placeholder: 'e.g. teal and orange film look', offers: { ...ALL },
  },
  {
    id: 'restyle', group: 'scene', label: 'Restyle', where: 'whole', kind: 'style', words: 'required', instruction: 'Transform this video into',
    hint: 'The same clip in another look, such as anime or oil paint.',
    placeholder: 'a hand-drawn anime style with clean ink lines', offers: { ...ALL },
  },
  {
    id: 'remove', group: 'cleanup', label: 'Remove something', where: 'either', kind: 'vfx', words: 'required',
    instruction: 'Remove this completely and fill in what is behind it, matching the light and motion around it; change nothing else.',
    lead: 'Remove:', hint: 'Takes a small thing out of the clip (a cup, a sign, a logo) and fills in what was behind it.',
    placeholder: 'What to remove, e.g. the cup on the table', offers: { ...ALL },
  },
  {
    // Sounds in the words, music in `editMusic`; the picture is the original file's (spec 2026-11-30).
    id: 'new-sound', group: 'sound', label: 'New sound', where: 'whole', sound: true, words: 'optional', needsOne: true,
    hint: 'A new soundtrack from words; the picture stays exactly as it is.',
    placeholder: 'e.g. heavy rain on the car, distant thunder', offers: { ...ALL },
  },
  {
    id: 'cut', group: 'size', label: 'Cut', where: 'whole', tool: 'cut', words: 'none',
    hint: 'Keeps a part of up to 15 seconds, at 24 frames a second.', offers: { ...ALL },
  },
  {
    id: 'upscale', group: 'size', label: 'Upscale 1.5×', where: 'whole', tool: 'upscale', words: 'none',
    hint: '1.5× bigger, nothing redrawn. Do it last: an edit after it renders at the edit size again.', offers: { ...ALL },
  },
  {
    id: 'smoother', group: 'size', label: 'Smoother motion', where: 'whole', tool: 'smoother', words: 'none',
    hint: '36 frames a second instead of 24.', offers: { ...ALL },
  },
]

/** A stale id (a task left out later) reads as Change something. */
export function videoEditTaskById(id: VideoEditTaskId): VideoEditTask {
  return VIDEO_EDIT_TASKS.find((t) => t.id === id) ?? VIDEO_EDIT_TASKS[0]
}

/**
 * The task a job means: its own, or for a job from before tasks the one its kind names. Loosely is always 'change'.
 * Change something with an edited first frame (Advanced's field before part 3) is Follow an edited frame now; the
 * job keeps the task it stored, so its graph stays byte for byte.
 */
export function videoEditTaskOf(p: Pick<VideoGenerationParams, 'editVideoTask' | 'editKind' | 'editFollow' | 'editFirstFrame'>): VideoEditTaskId {
  // Loosely re-performs the clip (Change something only); New sound never reads Follow, so it stays itself.
  if (p.editFollow === 'loose' && p.editVideoTask !== 'new-sound') return 'change'
  const task = p.editVideoTask ?? (p.editKind === 'style' ? 'restyle' : p.editKind === 'head' ? 'swap-head' : 'change')
  return task === 'change' && p.editFirstFrame ? 'follow-frame' : task
}

/** Whether the render runs Viggle: the builder's own rule, so the panel never shows Viggle on a job that renders Standard. */
export function usesViggle(p: Pick<VideoGenerationParams, 'editVideoTask' | 'editEngine' | 'editFollow'>): boolean {
  return p.editVideoTask === 'follow-frame' && p.editEngine === 'viggle' && p.editFollow !== 'loose'
}

/** Whether Loosely greys this task ("Exactly only"): every H3 task but Change something and New sound (no Follow). */
export function looseRefuses(t: VideoEditTask): boolean {
  return !t.tool && t.id !== 'change' && t.id !== 'new-sound'
}

/** Trigger, the task's instruction, the lead and the words, then one sentence per picture. */
export function videoEditTaskPrompt(task: VideoEditTask, trigger: string, words: string, pictureSentences: string[]): string {
  const said = words && task.lead ? `${task.lead} ${words}` : words
  return [trigger, task.instruction, said, ...pictureSentences].filter(Boolean).join(' ')
}

const MISSING: Partial<Record<VideoEditTaskId, string>> = {
  outfit: 'Describe the outfit, or add a picture of it.',
  'new-background': 'Describe the background, or add a picture of it.',
  'swap-head': 'Swap head needs a face picture.',
  'swap-person': 'Swap person needs a picture of the person.',
  'new-sound': 'Describe the new sound or the music first.',
  'follow-frame': 'Edit the first frame first, or add it.',
}

/** The faces found on the clip now being edited; faces found on another clip are stale. */
export function swapFacesFor(p: VideoGenerationParams): EditSwapFace[] {
  return p.editSwapFaces && p.editSwapFaces.clip === p.editSource ? p.editSwapFaces.faces : []
}

/** Why this task cannot render with these inputs yet, or null (words, picture). */
export function videoTaskInputProblem(task: VideoEditTask, p: VideoGenerationParams): string | null {
  // Swap face: a face found on THIS clip with a replacement; one with none cannot be built.
  if (task.tool === 'swap-face') {
    return swapFacesFor(p).some((f) => f.faceModel || f.sourceImage) ? null : 'Find the faces in this clip and pick who replaces whom'
  }
  // The task's picture lives in slot 0 (the panel's picture field, Simple's overlay).
  const picture = !!p.editPictures?.[0]
  // A described face picture stands in for the face words (Advanced's describer).
  const words = !!p.prompt.trim() || (task.kind === 'head' && !!p.editPictureNotes?.[0]?.trim())
  // New sound's "one of": the sounds (the words) or the music.
  if (task.sound) return words || !!p.editMusic?.trim() ? null : MISSING[task.id]!
  if (task.needsOne) return words || picture ? null : MISSING[task.id]!
  if (task.picture?.need === 'required' && !picture) return MISSING[task.id]!
  if (task.firstFrame && !p.editFirstFrame) return MISSING[task.id]!
  if (task.words === 'required' && !words) {
    return task.kind === 'head' ? 'Describe the new face first.' : task.kind === 'person' ? 'Describe the person first.'
      : task.firstFrame ? 'Say what changed first.' : 'Say what to change first.'
  }
  return null
}

const LABEL_MAX = 40

/** A History step's caption: the task and its words, as Edit Image's `stepLabel`. */
export function videoStepLabel(p: Pick<VideoGenerationParams, 'prompt' | 'editVideoTask' | 'editKind' | 'editFollow'>): string {
  const task = videoEditTaskById(videoEditTaskOf(p))
  const words = p.prompt.trim()
  const text = task.id === 'change' ? words : task.words === 'none' || !words ? task.label : `${task.label}: ${words}`
  return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX)}…` : text
}

// Copied, not imported: this file reads only types from minimax-h3.ts (no import cycle).
/** The longest clip an edit takes, `h3EditFrames`' bound (15.5 s at 24 fps). */
const EDIT_MAX_SOURCE_FRAMES = 372
/** H3's canvas (768 × 1344): no edit renders larger, so a bigger clip needs no Upscale. */
const EDIT_MAX_AREA = 768 * 1344

/** Why this clip does not fit the task, or null. Nothing is converted behind the user's back. */
export function videoTaskClipProblem(task: VideoEditTask, clip: { frames: number; fps?: number; width: number; height: number }): string | null {
  if (task.tool === 'cut') return null
  if (task.tool !== 'swap-face' && clip.frames > EDIT_MAX_SOURCE_FRAMES) return 'Cut a part of up to 15 seconds first'
  const near = (fps: number) => clip.fps !== undefined && Math.abs(clip.fps - fps) <= 0.5
  // RIFE's 24 → 36 pass is only right from 24 fps; an unknown rate counts as not 24.
  if (task.tool === 'smoother' && near(36)) return 'Already smooth'
  if (task.tool === 'smoother' && !near(24)) return 'Needs a 24 fps clip. Cut makes one.'
  if (task.tool === 'upscale' && clip.width * clip.height > EDIT_MAX_AREA) return 'This clip is already larger than an edit renders'
  return null
}
