import type { GenerationParams } from '@/types/workflow'
import { QWEN21_BFS_PROMPT, QWEN21_SHEET_PROMPT, type EditChip } from './qwen21'

/**
 * Edit Image's one-click tasks (spec 2026-11-24 part 3): one table for the
 * "What to do" grid, the form's checks and the Film API's wordings. A task writes
 * its own instruction and the user's words follow it; the form keeps only the
 * words in `prompt` and `editTask` names the task, so Regenerate restores both.
 */
export type EditTaskId = 'change' | 'outfit' | 'face-closeup' | 'sheet' | 'bfs' | 'smooth-skin'
  | 'new-background' | 'relight' | 'weather' | 'angle' | 'framing' | 'colour-palette'
  | 'remove-object' | 'remove-text' | 'cut-out' | 'upscale' | 'expand' | 'new-shape'

export const EDIT_MODELS = ['qwen21-edit', 'moss-edit', 'klein-edit', 'h3-image-edit'] as const
export type EditModelId = typeof EDIT_MODELS[number]

export interface EditTask {
  id: EditTaskId
  group: 'person' | 'scene' | 'cleanup' | 'size'
  label: string
  /** What you get: the button's tooltip, and the text in place of the box when the task takes no words. */
  hint: string
  /** The task's own words; the user's follow them. */
  instruction?: string
  /** Character sheet and Head swap keep today's Qwen chip (picture limit, BFS LoRA). */
  chip?: EditChip
  tool?: 'upscale' | 'cut-out'
  words: 'required' | 'optional' | 'none'
  placeholder?: string
  where: 'whole' | 'either' | 'area'
  minPictures?: number
  /** true = offered; a string says why not. */
  offers: Record<EditModelId, true | string>
}

/** After the words of Change something: without it MOSS Edit left the picture unchanged 2/3 (Film API, plan 1B Task 6). */
export const KEEP_THE_REST = 'Keep everything else exactly the same.'

/** Expand and New shape: the wording measured on Qwen Edit in plan 3a Task 5 (route b), verbatim. */
export const EXPAND_FILL = 'Fill the plain grey border: continue the picture into it seamlessly; change nothing inside the original picture.'

const ALL: Record<EditModelId, true> = { 'qwen21-edit': true, 'moss-edit': true, 'klein-edit': true, 'h3-image-edit': true }
const notMoss = (why: string): Record<EditModelId, true | string> => ({ ...ALL, 'moss-edit': `MOSS Edit cannot change ${why}` })
/** Every model but these, each with why (the owner's verdicts on the measured contact sheets, 2026-11-25). */
const but = (why: Partial<Record<EditModelId, string>>): Record<EditModelId, true | string> => ({ ...ALL, ...why })
const MOSS_PLACE = 'MOSS Edit changed the whole place in our tests'
const H3_CAMERA = 'H3 Image Edit barely moved the camera in our tests'
/** Expand / New shape: the owner's verdicts on the 3b sheet (2026-11-26). */
const BORDER: Record<EditModelId, true | string> = {
  'qwen21-edit': true, 'moss-edit': 'MOSS Edit cannot change the framing', 'klein-edit': 'FLUX 3 Klein Edit did not fill the border in our tests',
  'h3-image-edit': 'H3 Image Edit filled the border only about half the time in our tests',
}
/** Remove object, two wordings measured (runs 1 and 2): only FLUX 3 Klein Edit removed the axe blade, 3/3 both times. */
const REMOVE_FAILED = 'Did not remove it in our tests: pick FLUX 3 Klein Edit'

/**
 * The wordings measured in the Film API (plan 1B Task 6, Klein Edit, 3 seeds each): "Show the same
 * scene … from a different camera angle." only pushed in (0/3 side views), so angle rotates the camera;
 * weather lit only the window, so it relights the scene. Framing, relight, sheet and face close-up
 * passed 3/3 as written. Every other pair was measured in plan 3a Task 5 (contact sheet
 * comfyui/ComfyUI/output/edit-tasks/2026-11-25/) and the owner judged it; `but` holds the verdicts.
 */
export const EDIT_TASKS: EditTask[] = [
  { id: 'change', group: 'person', label: 'Change something', hint: 'Say what to change; everything else stays as it is',
    words: 'required', placeholder: 'What to change, e.g. make her jacket red', where: 'either', offers: ALL },
  { id: 'outfit', group: 'person', label: 'Outfit from a picture', hint: 'The person in picture 1 wears the outfit from picture 2',
    instruction: 'Dress the person in picture 1 in the outfit from picture 2; keep their face, hair, body, pose and the background.',
    words: 'optional', placeholder: 'Anything to add, e.g. with the sleeves rolled up', where: 'either', minPictures: 2,
    offers: but({ 'moss-edit': 'MOSS Edit did not put the outfit on in our tests' }) },
  { id: 'face-closeup', group: 'person', label: 'Face close-up', hint: "A close-up of the person's face, looking at the camera",
    instruction: "A close-up portrait of this person's face, soft even diffused light, matte natural skin, looking at the camera.",
    words: 'optional', placeholder: 'Anything to add, e.g. smiling', where: 'whole', offers: notMoss('the framing') },
  { id: 'sheet', group: 'person', label: 'Character sheet', hint: 'Three full-body views of the person in picture 1: front, side and back',
    instruction: QWEN21_SHEET_PROMPT, chip: 'sheet', words: 'optional', placeholder: 'Anything to add, e.g. barefoot', where: 'whole',
    offers: notMoss('the pose') },
  { id: 'bfs', group: 'person', label: 'Head swap', hint: 'The head from picture 2, hair included, on the body, pose and light of picture 1',
    instruction: QWEN21_BFS_PROMPT, chip: 'bfs', words: 'none', where: 'whole', minPictures: 2,
    offers: { 'qwen21-edit': true, 'moss-edit': 'Head swap needs Qwen-Image 2.1 Edit', 'klein-edit': 'Head swap needs Qwen-Image 2.1 Edit', 'h3-image-edit': 'Head swap needs Qwen-Image 2.1 Edit' } },
  { id: 'smooth-skin', group: 'person', label: 'Smooth skin', hint: 'Even skin tone, softer blemishes; pores and texture stay',
    instruction: 'Smooth the skin: even out the tone and soften blemishes, keep the pores and natural texture; change nothing else.',
    words: 'optional', placeholder: 'Anything to add, e.g. only the face', where: 'either',
    offers: but({ 'moss-edit': 'MOSS Edit changed the skin colour in our tests' }) },
  { id: 'new-background', group: 'scene', label: 'New background', hint: 'The people stay; the background becomes the one you describe',
    instruction: 'Keep the people, their pose and the framing; replace the background and light the people to match it. The new background:',
    words: 'required', placeholder: 'The new background, e.g. a neon-lit city street at night', where: 'whole',
    offers: but({ 'moss-edit': 'MOSS Edit redrew the person in our tests' }) },
  { id: 'relight', group: 'scene', label: 'Relight', hint: 'The same scene in the light you describe',
    instruction: 'Keep the scene and people; change only the lighting as described.',
    // Optional since 3b: the controls always say something (relightWords).
    words: 'optional', placeholder: 'Anything to add, e.g. keep the candle lit', where: 'whole', offers: but({ 'moss-edit': MOSS_PLACE }) },
  { id: 'weather', group: 'scene', label: 'Weather', hint: 'Another time of day, weather or season',
    instruction: 'Keep the scene and people; change the time of day, weather or season as described, and light the whole scene to match.',
    words: 'required', placeholder: 'e.g. night, heavy rain', where: 'whole', offers: but({ 'moss-edit': MOSS_PLACE }) },
  { id: 'angle', group: 'scene', label: 'Camera angle', hint: 'The same scene from another viewpoint',
    instruction: 'Rotate the camera around the scene to a clearly different viewpoint, as described; keep the same people, faces, hair, clothes and place.',
    // Required, but a camera move stands in for words (taskProblem).
    words: 'required', placeholder: 'Anything to add, e.g. keep her face to the camera', where: 'whole',
    offers: { ...notMoss('the camera angle'), 'h3-image-edit': H3_CAMERA } },
  { id: 'framing', group: 'scene', label: 'Framing', hint: 'Closer or wider',
    instruction: 'Change the framing: closer or wider as described, keep everything else.',
    words: 'required', placeholder: 'e.g. much closer: a medium close-up of her', where: 'whole',
    offers: { ...notMoss('the framing'), 'h3-image-edit': H3_CAMERA } },
  { id: 'colour-palette', group: 'scene', label: 'Colour palette', hint: 'The whole picture recoloured; shapes and faces stay',
    instruction: 'Recolour the whole picture to this colour palette, keeping every shape, face and detail:',
    words: 'required', placeholder: 'e.g. teal and orange film look', where: 'whole',
    offers: but({ 'moss-edit': 'MOSS Edit posterised the picture in our tests' }) },
  { id: 'remove-object', group: 'cleanup', label: 'Remove object', hint: 'What you mark is removed and filled with what is around it',
    // Reworded after run 1 (owner 2026-11-25): "Remove this and fill its place with what is around it" left the
    // blade on MOSS and H3 and a flat patch on Qwen (2/3); only Klein removed it.
    instruction: 'Remove this completely and paint in what is behind it, matching the light and detail around it; change nothing else:',
    words: 'required', placeholder: 'What to remove, e.g. the axe', where: 'area',
    offers: { 'qwen21-edit': REMOVE_FAILED, 'moss-edit': REMOVE_FAILED, 'klein-edit': true, 'h3-image-edit': REMOVE_FAILED } },
  { id: 'cut-out', group: 'cleanup', label: 'Cut out', hint: 'A picture with a see-through background', tool: 'cut-out', words: 'none', where: 'whole', offers: ALL },
  { id: 'remove-text', group: 'cleanup', label: 'Remove text', hint: 'Text, logos and watermarks removed',
    instruction: 'Remove all text, letters, logos and watermarks and fill them in with what is behind them; change nothing else.',
    words: 'optional', placeholder: 'Anything to add, e.g. keep the shop sign', where: 'either',
    offers: but({ 'moss-edit': 'MOSS Edit left the text half there in our tests' }) },
  { id: 'upscale', group: 'size', label: 'Upscale', hint: '1.5× bigger, nothing redrawn', tool: 'upscale', words: 'none', where: 'whole', offers: ALL },
  // Plan 3b: picture 1 padded with grey in the graph (applyEditExpand), the edit model fills it (owner's route, 2026-11-25).
  // Measured 2026-11-26 (comfyui/ComfyUI/output/edit-tasks/2026-11-26-3b): Qwen filled it on every setting, 3/3.
  { id: 'expand', group: 'size', label: 'Expand', hint: 'Room around the picture, filled to match', instruction: EXPAND_FILL,
    words: 'optional', placeholder: 'What to put in the new room, e.g. more of the beach', where: 'whole', offers: BORDER },
  { id: 'new-shape', group: 'size', label: 'New shape', hint: 'Another shape: the picture stays, new room is filled', instruction: EXPAND_FILL,
    words: 'optional', placeholder: 'What to put in the new room, e.g. more of the beach', where: 'whole', offers: BORDER },
]

/** Expand: percent of each side, added on every side. */
export const EXPAND_BY = [10, 25, 50] as const
/** New shape: the presets' aspect list. */
export const NEW_SHAPES = ['2:3', '9:16', '1:1', '3:2', '16:9'] as const
export type NewShape = typeof NEW_SHAPES[number]
export type Pad = { left: number; top: number; right: number; bottom: number }

const by8 = (v: number) => 8 * Math.round(v / 8)
/** Split extra room between two sides, each a multiple of 8 (ImagePadForOutpaint's step). */
const split = (extra: number): [number, number] => {
  const a = 8 * Math.round(extra / 16)
  return [a, by8(extra - a)]
}

/** The grey border picture 1 gets for Expand / New shape; null for other tasks and for a shape the picture already has (±1 %). */
export function editPad(p: Pick<GenerationParams, 'editTask' | 'expandBy' | 'newShape'>, size: { w: number; h: number }): Pad | null {
  const { w, h } = size
  if (p.editTask === 'expand') {
    const by = (p.expandBy ?? 25) / 100
    const x = by8(w * by), y = by8(h * by)
    return { left: x, top: y, right: x, bottom: y }
  }
  if (p.editTask !== 'new-shape') return null
  const [a, b] = (p.newShape ?? '16:9').split(':').map(Number)
  const r = a / b
  if (Math.abs(w / h - r) / r <= 0.01) return null
  let pad: Pad
  if (w / h < r) {
    const [left, right] = split(Math.round(h * r) - w)
    pad = { left, top: 0, right, bottom: 0 }
  } else {
    const [top, bottom] = split(Math.round(w / r) - h)
    pad = { left: 0, top, right: 0, bottom }
  }
  // A small picture just outside the 1 %: a few pixels of room round to no border, so it has the shape.
  return pad.left + pad.right + pad.top + pad.bottom > 0 ? pad : null
}

export type RelightFrom = 'upper-left' | 'above' | 'upper-right' | 'left' | 'front' | 'right' | 'lower-left' | 'below' | 'lower-right'
/** The sun's 3 × 3 grid, in reading order. */
export const RELIGHT_FROM: RelightFrom[] = ['upper-left', 'above', 'upper-right', 'left', 'front', 'right', 'lower-left', 'below', 'lower-right']
export interface RelightSetting { from: RelightFrom; colour: 'daylight' | 'golden' | 'blue' | 'neon'; strength: 'soft' | 'medium' | 'hard' }
/** The mockup's lit chips. */
export const RELIGHT_DEFAULT: RelightSetting = { from: 'upper-right', colour: 'golden', strength: 'medium' }
const COLOUR_WORDS: Record<RelightSetting['colour'], string> = {
  daylight: 'neutral daylight', golden: 'warm golden-hour light', blue: 'cool blue-hour light', neon: 'pink and blue neon light',
}
/** "from the upper left", "from above", "from the front": the sun's button labels and the prompt. */
export const fromWords = (f: RelightFrom) => (f === 'above' || f === 'below' ? `from ${f}` : `from the ${f.replace('-', ' ')}`)

/** Relight's controls in words, e.g. "Warm golden-hour light from the upper right." */
export function relightWords(r: RelightSetting): string {
  const light = `${COLOUR_WORDS[r.colour]} ${fromWords(r.from)}`
  if (r.strength === 'soft') return `Soft, diffuse ${light}, with soft shadows.`
  if (r.strength === 'hard') return `Hard ${light}, with crisp shadows.`
  return `${light[0].toUpperCase()}${light.slice(1)}.`
}

export interface CameraSetting { turn: 0 | 45 | 90 | 135 | 180 | -45 | -90 | -135; height: 'below' | 'eye' | 'above'; distance: 'closer' | 'same' | 'farther' }
export const CAMERA_DEFAULT: CameraSetting = { turn: 0, height: 'eye', distance: 'same' }

/**
 * Camera settings a model failed on the 3b sheet (owner, 2026-11-26): Klein barely moved at 45° and ignored height;
 * its big turns and distance stay. The controls grey these and taskProblem refuses them.
 */
export const CAMERA_AVOID: Partial<Record<EditModelId, { turn: CameraSetting['turn'][]; height: CameraSetting['height'][]; why: string }>> = {
  'klein-edit': { turn: [45, -45], height: ['below', 'above'], why: 'Barely moved on FLUX 3 Klein Edit in our tests' },
}

/** Any angle in degrees (the dial, the range input) snapped to the 45° stops; straight behind is 180, never -180. */
export function snapTurn(deg: number): CameraSetting['turn'] {
  const t = (((Math.round(deg / 45) * 45) % 360) + 360) % 360
  return (t > 180 ? t - 360 : t) as CameraSetting['turn']
}
export const turnLabel = (t: number) => (t === 0 ? 'Front' : Math.abs(t) === 180 ? 'Behind' : `${Math.abs(t)}° ${t > 0 ? 'right' : 'left'}`)

/** Camera angle's controls in words; '' when nothing moves. */
export function cameraWords(c: CameraSetting): string {
  const deg = Math.abs(c.turn)
  const turn = c.turn === 0 ? ''
    : deg === 180 ? 'Orbit the camera 180 degrees around the subject, to a view from behind'
    : `Orbit the camera ${deg} degrees to the ${c.turn > 0 ? 'right' : 'left'} around the subject${deg === 90 ? ', to a side view' : deg === 135 ? ', to a three-quarter view from behind' : ''}`
  const height = c.height === 'below' ? 'view from a low angle, looking up' : c.height === 'above' ? 'view from a high angle, looking down' : ''
  const distance = c.distance === 'closer' ? 'move the camera closer' : c.distance === 'farther' ? 'move the camera farther back' : ''
  const parts = [turn, height, distance].filter(Boolean)
  if (!parts.length) return ''
  const s = parts.join('; ')
  return `${s[0].toUpperCase()}${s.slice(1)}.`
}

export function editTaskById(id: EditTaskId | undefined): EditTask {
  return EDIT_TASKS.find((t) => t.id === id) ?? EDIT_TASKS[0]
}

type InstructionTask = 'angle' | 'framing' | 'weather' | 'relight' | 'sheet' | 'face-closeup'
/** The Film API's instruction tasks, read from the same rows. */
export const TASK_INSTRUCTIONS = Object.fromEntries(
  (['angle', 'framing', 'weather', 'relight', 'sheet', 'face-closeup'] as const).map((id) => [id, editTaskById(id).instruction!]),
) as Record<InstructionTask, string>

/**
 * The prompt a job renders: no `editTask` = the prompt as it is (Film API, jobs from before tasks);
 * else the task's instruction and then the words. A saved form whose box still holds the chip's
 * text is not doubled.
 */
export function editTaskPrompt(p: Pick<GenerationParams, 'editTask' | 'prompt' | 'editRelight' | 'editCamera'>): string {
  if (!p.editTask) return p.prompt
  const t = editTaskById(p.editTask)
  if (t.tool) return ''
  let words = p.prompt.trim()
  // The instruction may already be in the words (a gallery sheet link, an old saved form, an old edited
  // chip job), and Reuse brings a composed Change prompt back: neither is said twice.
  if (t.instruction && words.startsWith(t.instruction)) words = words.slice(t.instruction.length).replace(/^[\s,.;:]+/, '')
  if (t.id === 'change') return `${words.replace(KEEP_THE_REST, '').trim().replace(/[.!\s]+$/, '')}. ${KEEP_THE_REST}`
  if (t.words === 'none') return t.instruction!
  // The controls speak only when the form stamped them (jobFields), so a job from before 3b renders as it did.
  const controls = t.id === 'relight' && p.editRelight ? relightWords(p.editRelight) : t.id === 'angle' && p.editCamera ? cameraWords(p.editCamera) : ''
  return [t.instruction, controls, words].filter(Boolean).join(' ')
}

type JobSettings = 'editRelight' | 'editPad' | 'expandBy' | 'newShape' | 'editCamera'

/**
 * What a job renders with, stamped at Generate: its task's own setting (the lit default when untouched) and the
 * border for Expand / New shape from picture 1's `size`. Every other setting is cleared on the job, so a
 * Regenerate brings back exactly what rendered (final review 3b #1).
 */
export function jobFields(p: GenerationParams, size: { w: number; h: number } | undefined): Pick<GenerationParams, JobSettings> {
  const task = taskOf(p)
  return {
    editRelight: task === 'relight' ? p.editRelight ?? RELIGHT_DEFAULT : undefined,
    editPad: size ? editPad({ ...p, editTask: task }, size) ?? undefined : undefined,
    expandBy: task === 'expand' ? p.expandBy ?? 25 : undefined,
    newShape: task === 'new-shape' ? p.newShape ?? '16:9' : undefined,
    editCamera: task === 'angle' ? p.editCamera ?? CAMERA_DEFAULT : undefined,
  }
}

/** The task a job or a saved form holds: `editTask`, else its chip (from before tasks), else Change something. */
export function taskOf(p: Pick<GenerationParams, 'editTask' | 'editChip'>): EditTaskId {
  return p.editTask ?? p.editChip ?? 'change'
}

/**
 * A task button's click: the task, its Qwen chip where the preset offers chips (`chips` = its
 * `editTasks`), the words kept unless the box still holds a chip's text, Where as the task needs it,
 * and one version for a tool (it changes nothing between seeds).
 */
export function pickTask(p: GenerationParams, id: EditTaskId, chips: EditChip[]): Partial<GenerationParams> {
  const t = editTaskById(id)
  const chipText = EDIT_TASKS.some((x) => x.chip && x.instruction === p.prompt)
  return {
    editTask: id,
    editChip: chipFor(id, chips),
    prompt: chipText ? '' : p.prompt,
    // Only Remove object writes Where: a whole-picture task shows and renders whole without touching the
    // user's choice, so stepping back to Change something keeps a marked area (final review #5).
    ...(t.where === 'area' ? { editWhere: 'area' as const } : {}),
    ...(t.tool ? { versions: 1 } : {}),
  }
}

/** The Qwen chip a task carries on a preset that offers it (`chips` = its `editTasks`); the chip always follows the task. */
export function chipFor(id: EditTaskId, chips: EditChip[]): EditChip | undefined {
  const c = editTaskById(id).chip
  return c && chips.includes(c) ? c : undefined
}

/** A job's task and chip, derived from the form's task: a stale chip can never ride along with another task. */
export function taskFields(p: Pick<GenerationParams, 'editTask' | 'editChip'>, chips: EditChip[]): Pick<GenerationParams, 'editTask' | 'editChip'> {
  const editTask = taskOf(p)
  return { editTask, editChip: chipFor(editTask, chips) }
}

/**
 * A prefill or link arriving in the form (Regenerate, Reuse, the Video Helper): it brings its own task, or
 * none (a job from before tasks, whose chip then decides), never the form's last one (final review #1).
 */
export function arriving(p: GenerationParams, incoming: Partial<GenerationParams>): GenerationParams {
  // The task's settings come with it too: a job has no key for a setting it did not stamp (JSON drops undefined),
  // so without this the form's last Expand amount, shape, light or camera move would render instead (3b review #1).
  return { ...p, editTask: undefined, editChip: undefined, expandBy: undefined, newShape: undefined, editPad: undefined,
    editRelight: undefined, editCamera: undefined, ...incoming }
}

/** Why the task cannot be queued yet, in the words the toast says; null when it can. */
export function taskProblem(
  p: GenerationParams,
  ctx: { model: EditModelId; marked: boolean; toolReady: Record<'upscale' | 'cut-out', boolean>; size?: { w: number; h: number } },
): string | null {
  const t = editTaskById(taskOf(p))
  const offer = t.offers[ctx.model]
  if (offer !== true) return offer
  if (t.tool === 'cut-out' && !ctx.toolReady['cut-out']) return 'Cut out needs BiRefNet: download it under What to do'
  if (t.tool === 'upscale' && !ctx.toolReady.upscale) return 'Upscale needs the 4x-UltraSharp upscaler: the installer fetches it — press Repair at the top right'
  if ((p.qwenReferences?.length ?? 0) < (t.minPictures ?? 1)) return t.id === 'outfit' ? 'Add the outfit as picture 2' : 'Add the head to bring in (picture 2)'
  const avoid = t.id === 'angle' ? CAMERA_AVOID[ctx.model] : undefined
  const cam = p.editCamera ?? CAMERA_DEFAULT
  if (avoid && avoid.turn.includes(cam.turn)) return `${turnLabel(cam.turn)}: ${avoid.why[0].toLowerCase()}${avoid.why.slice(1)}`
  if (avoid && avoid.height.includes(cam.height)) return `${cam.height === 'below' ? 'From below' : 'From above'}: ${avoid.why[0].toLowerCase()}${avoid.why.slice(1)}`
  if (t.id === 'angle' && !p.prompt.trim()) return cameraWords(cam) ? null : 'Move the camera first, or say how'
  if (t.words === 'required' && !p.prompt.trim()) return t.id === 'change' ? 'Say what to change first' : `Add words to steer ${t.label}`
  if (t.id === 'new-shape' && ctx.size && !editPad(p, ctx.size)) return 'The picture already has this shape'
  if (t.where === 'area' && !ctx.marked) return 'Mark what to remove on the picture first'
  return null
}

/** Switching to an edit model that does not offer the task: Change something, and why (the form toasts it). */
export function taskFallback(p: Pick<GenerationParams, 'editTask' | 'editChip'>, to: string): { params: Pick<GenerationParams, 'editTask'>; reason: string } | null {
  if (!(EDIT_MODELS as readonly string[]).includes(to)) return null
  const offer = editTaskById(taskOf(p)).offers[to as EditModelId]
  return offer === true ? null : { params: { editTask: 'change' }, reason: offer }
}

/**
 * The task an Edit Image link names (`?task=`, Raccoon Film Studio's face close-up from a sheet and place variant):
 * one that starts from picture 1 alone, else null (a link brings one picture).
 */
export function linkTask(value: string | null): EditTaskId | null {
  const t = EDIT_TASKS.find((x) => x.id === value)
  return t && !t.minPictures ? t.id : null
}
