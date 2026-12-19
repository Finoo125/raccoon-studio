import type { GenerationParams, WorkflowDefinition } from '@/types/workflow'
import { getWorkflow } from '@/lib/workflows'
import { simpleImageValues } from '@/lib/workflows/simple-values'
import { editPictureLimit } from '@/lib/workflows/qwen21'
import { TASK_INSTRUCTIONS, KEEP_THE_REST } from '@/lib/workflows/edit-tasks'
import { KREA2_REFUSAL_LORA } from '@/lib/workflows/krea2'
import { SDXL_FIX_VAE } from '@/lib/workflows/sdxl'
import { KREA_POLISH_FILES } from '@/lib/workflows/krea-polish'
import { fileInstalled } from '@/lib/models/installed'
import { FILM_PATH } from './render-request'
import type { LoraFamily } from '@/lib/models/lora-family'
import { advancedEngines, pickEngine, fittingLoras, FILM_IMAGE_TASKS, type FilmImageTask, type FilmImageEngine, type Installed } from './image-tasks'

/** A reference picture. `name` (the character's, place's or prop's) links a face and a sheet of one person in the legend. */
export interface FilmImageRef { file: string; role: 'character' | 'face' | 'place' | 'prop' | 'look'; name?: string }

export interface FilmImagePlan {
  engine: FilmImageEngine
  params: GenerationParams
  /** References the engine could not take (over its picture cap, or none at all): never silently lost. */
  dropped: FilmImageRef[]
  /** Expand the result to the film's shape (spec §5.2). The route drops it when picture 1 already has that shape. */
  followUp?: { task: 'expand'; aspect: number }
  /** The Krea polish's words, on a Qwen engine only (Film Studio spec 2026-12-14-krea-polish-design.md): the route appends it. */
  polish?: string
  /** No film grain on it (POV films: a picture that is edited again): the route takes the node out. */
  grain?: false
  /** The empty film-shaped canvas picture 1 is (`film/` in ComfyUI's input): the route puts it there before submitting. */
  canvas?: { file: string; width: number; height: number }
}

/**
 * How a new picture with references gets the film's shape (Picture Studio spec
 * §5.2; the owner keeps all three open, 2026-11-19): `canvas` (default) puts an
 * empty canvas of that shape first; `place` lets the place picture lead (no
 * place: the character, then expand); `expand` lets the character lead, then
 * expands. Measured plan 1B Task 6, 3 seeds on Qwen Edit: canvas 3/3 clean;
 * place doubled the person once; character + expand smeared the new sides 3/3.
 */
export type FilmShape = 'canvas' | 'place' | 'expand'

export type InstructionTask = keyof typeof TASK_INSTRUCTIONS
/** The instruction tasks' wordings live in Edit Image's task table (`edit-tasks.ts`), read by both. */
export { TASK_INSTRUCTIONS }

const EMPTY_PLACE = 'no people, empty, clear light'
/** The canvas's pixel budget: ~1 MP, what Qwen Edit's encode samples picture 1 at. */
const CANVAS_AREA = 1024 * 1024
const ROLES: FilmImageRef['role'][] = ['character', 'face', 'place', 'prop', 'look']
/** The cap keeps them in this order (spec §5.2): the place, each face close-up, then the sheets, then the rest. */
const RANK: Record<FilmImageRef['role'], number> = { place: 0, face: 1, character: 2, prop: 3, look: 3 }
const OUTPAINT_FEATHER = 24
const SIDE_MAX = 2048

type Check = (v: unknown) => boolean
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const filmPath: Check = (v) => typeof v === 'string' && FILM_PATH.test(v)
const between = (lo: number, hi: number): Check => (v) => typeof v === 'number' && v >= lo && v <= hi
const intBetween = (lo: number, hi: number): Check => (v) => Number.isInteger(v) && between(lo, hi)(v)
const exactKeys = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every((k) => keys.includes(k))
const SIDES = ['left', 'top', 'right', 'bottom']
/** An exact picture size (Picture Studio Pro, Advanced): what the builders accept, in the latent's steps of 16. */
const side: Check = (v) => intBetween(256, 4096)(v) && (v as number) % 16 === 0

/** The engines that made a picture and its ancestors (Film Studio keeps it, spec §5.1). */
const lineage: Check = (v) => Array.isArray(v) && v.length <= 100 && v.every((s) => typeof s === 'string' && s.length <= 64)

/** The fields a picture request may set, each with its check. Anything else is refused by name. */
const FIELDS: Record<string, Check> = {
  task: (v) => FILM_IMAGE_TASKS.includes(v as FilmImageTask),
  prompt: (v) => typeof v === 'string' && v.length <= 20_000,
  seed: intBetween(0, 0xffffffffffff),
  count: intBetween(1, 4),
  aspect: between(0.25, 4),
  references: (v) => Array.isArray(v) && v.length <= 8 && v.every((r) =>
    isObj(r) && exactKeys(r, ['file', 'role', 'name']) && filmPath(r.file) && ROLES.includes(r.role as FilmImageRef['role'])
    && (r.name === undefined || (typeof r.name === 'string' && r.name.trim().length > 0 && r.name.length <= 64))),
  source: filmPath,
  mask: filmPath,
  expand: (v) => isObj(v) && exactKeys(v, SIDES) && SIDES.every((s) => intBetween(0, SIDE_MAX)(v[s] ?? 0)),
  faces: (v) => Array.isArray(v) && v.length <= 8 && v.every(filmPath),
  sourceLineage: (v) => lineage(v),
  facesLineage: (v) => Array.isArray(v) && v.length <= 8 && v.every(lineage),
  model: (v) => typeof v === 'string' && v.length <= 64,
  speed: (v) => v === 'quality' || v === 'fast',
  shape: (v) => v === 'canvas' || v === 'place' || v === 'expand',
  width: side,
  height: side,
  steps: intBetween(1, 150),
  detailer: (v) => v === false,
  grain: (v) => v === false,
  polish: (v) => isObj(v) && exactKeys(v, ['words']) && typeof v.words === 'string' && v.words.trim().length > 0 && v.words.length <= 20_000,
  loras: (v) => Array.isArray(v) && v.length <= 4 && v.every((r) => isObj(r) && exactKeys(r, ['name', 'strength'])
    && typeof r.name === 'string' && r.name.length > 0 && r.name.length <= 260 && (r.strength === undefined || between(-2, 2)(r.strength))),
}

/** Fields only some tasks use: sent to another task, they are a caller's mistake, not something to ignore. */
const SAMPLED = FILM_IMAGE_TASKS.filter((t) => t !== 'face-from-card' && t !== 'upscale')
const ONLY: Record<string, FilmImageTask[]> = {
  mask: ['inpaint'], expand: ['expand'], faces: ['face-from-card'], facesLineage: ['face-from-card'],
  width: ['new', 'empty-place'], height: ['new', 'empty-place'], steps: SAMPLED, loras: SAMPLED,
  detailer: ['change'], shape: ['new'], speed: ['new', 'empty-place'], polish: SAMPLED, grain: SAMPLED,
}
const NEEDS_PROMPT: FilmImageTask[] = ['new', 'change', 'empty-place', 'inpaint']
const NO_SOURCE: FilmImageTask[] = ['new', 'empty-place']
const KLEIN = ['klein', 'klein-edit']

/**
 * A film file as ComfyUI's LoadImage names it. Uploads sit flat in input/film/;
 * anything in a subfolder (film/<jobId>/…) is a film output, which the
 * annotation makes LoadImage read from the output folder.
 */
export const isFilmOutput = (file: string) => file.split('/').length > 2
const comfyFile = (file: string) => (isFilmOutput(file) ? `${file} [output]` : file)

/** The sides to pad a width × height picture with to reach `aspect` (width/height), split evenly. */
export function outpaintSides(width: number, height: number, aspect: number) {
  const wide = width / height < aspect
  const add = Math.max(0, wide ? Math.round(height * aspect) - width : Math.round(width / aspect) - height)
  const [a, b] = [Math.floor(add / 2), Math.ceil(add / 2)]
  return wide ? { left: a, top: 0, right: b, bottom: 0 } : { left: 0, top: a, right: 0, bottom: b }
}

/** Width × height for `aspect` within the pixel budget of the preset's nearest listed ratio, in steps of 16. */
function sizeFor(w: WorkflowDefinition, aspect: number): { width: number; height: number } {
  const off = (r: { width: number; height: number }) => Math.abs(Math.log(r.width / r.height / aspect))
  const nearest = w.aspectRatios.reduce((best, r) => (off(r) < off(best) ? r : best))
  const round16 = (n: number) => Math.max(16, Math.round(n / 16) * 16)
  const width = round16(Math.sqrt(nearest.width * nearest.height * aspect))
  return { width, height: round16(width / aspect) }
}

/** The values the browser form fills from what ComfyUI lists (GenerationForm handleGenerate); absent = the builder's safe default. */
function formValues(w: WorkflowDefinition, installed: Installed): Partial<GenerationParams> {
  return {
    ...(w.loraFamily === 'krea2' && fileInstalled(KREA2_REFUSAL_LORA, installed.lora) ? { krea2RefusalLora: KREA2_REFUSAL_LORA } : {}),
    ...(w.controlNetKind === 'sdxl-union' && fileInstalled(SDXL_FIX_VAE, installed.vae) ? { sdxlVae: SDXL_FIX_VAE } : {}),
    ...(w.enhancerFile
      ? fileInstalled(w.enhancerFile, installed.textEncoder) ? { enhancerFile: w.enhancerFile } : { promptEnhancer: false }
      : {}),
  }
}

/** Place first, faces, sheets, the rest; the first character leads when `characterFirst` or when there is no place (spec §5.2). */
function ordered(refs: FilmImageRef[], characterFirst: boolean): FilmImageRef[] {
  const sorted = [...refs].sort((a, b) => RANK[a.role] - RANK[b.role])
  if (!characterFirst && sorted.some((r) => r.role === 'place')) return sorted
  const lead = sorted.findIndex((r) => r.role === 'character')
  return lead > 0 ? [sorted[lead], ...sorted.slice(0, lead), ...sorted.slice(lead + 1)] : sorted
}

const PART = { face: 'the face close-up', character: 'the whole figure and outfit' }

/**
 * What each picture of a new picture is, before the patron's words: Raccoon
 * orders the pictures, so Film Studio's words name no picture numbers.
 */
function legend(pictures: { role: FilmImageRef['role'] | 'canvas'; name?: string }[]): string {
  const lines = pictures.map((p, i) => {
    const n = i + 1
    switch (p.role) {
      case 'canvas': return `Picture ${n} is an empty canvas in the shape of the film frame: fill all of it with the scene.`
      case 'place': return `Picture ${n} shows the place${p.name ? `, ${p.name}` : ''}.`
      case 'look': return `Picture ${n} shows the look to match: colours, light and style.`
      case 'prop': return `Picture ${n} shows ${p.name ?? 'a prop'}.`
      default: return `Picture ${n} shows ${p.name ?? 'a person'}: ${PART[p.role]}.`
    }
  })
  if (pictures.some((p) => p.role === 'face' || p.role === 'character')) lines.push('Show each person once.')
  return lines.join(' ')
}

/**
 * A new picture takes a person's sheet without their face close-up beside it:
 * with both, Qwen Edit drew the person twice (plan 1B Task 6: 5 of 9, still 3 of
 * 9 with a picture legend; the sheet alone 3/3 one person; owner 2026-11-19).
 * The face waits in `dropped` for Face from card. Faces pair with sheets by
 * name; unnamed, one face and one sheet are one person.
 */
function besideItsSheet(refs: FilmImageRef[]): (r: FilmImageRef) => boolean {
  const sheets = refs.filter((r) => r.role === 'character')
  const unnamedPair = refs.filter((r) => r.role === 'face' && !r.name).length === 1 && sheets.filter((r) => !r.name).length === 1
  return (r) => r.role === 'face' && (r.name ? sheets.some((sh) => sh.name === r.name) : unnamedPair)
}

/** The empty canvas for a film aspect, ~1 MP in steps of 16 (16:9 → 1360×768). */
function canvasFor(aspect: number): NonNullable<FilmImagePlan['canvas']> {
  const round16 = (n: number) => Math.max(16, Math.round(n / 16) * 16)
  const width = round16(Math.sqrt(CANVAS_AREA * aspect))
  const height = round16(width / aspect)
  return { file: `film/canvas-${width}x${height}.png`, width, height }
}

function promptFor(task: FilmImageTask, detail: string): string {
  if (task in TASK_INSTRUCTIONS) return [TASK_INSTRUCTIONS[task as InstructionTask], detail].filter(Boolean).join(' ')
  if (task === 'empty-place') return `${detail}, ${EMPTY_PLACE}`
  if (task === 'change') return `${detail.replace(/[.!\s]+$/, '')}. ${KEEP_THE_REST}`
  return task === 'face-from-card' || task === 'upscale' ? '' : detail
}

/**
 * A film picture request → the engine and its params, or why not. Callers are
 * server to server, but every value is checked here: file names end up in a
 * graph ComfyUI reads from disk. `sourceSize` is the source picture's size, which
 * the route reads for an `expand` to an aspect.
 */
/** What is wrong with a film picture request on its own (no ComfyUI needed), or null. */
export function filmImageRequestProblem(body: unknown): string | null {
  if (!isObj(body)) return 'The request must be a JSON object'
  for (const [key, value] of Object.entries(body)) {
    const check = FIELDS[key]
    if (!check) return `Unknown field: ${key}`
    if (!check(value)) return `Invalid ${key}`
  }
  for (const key of ['task', 'seed']) if (body[key] === undefined) return `Missing ${key}`
  const task = body.task as FilmImageTask
  const detail = ((body.prompt as string | undefined) ?? '').trim()
  if ((body.width === undefined) !== (body.height === undefined)) return 'width and height go together'
  if (body.width !== undefined && body.aspect !== undefined) return 'Send aspect or width/height, not both'
  for (const [key, tasks] of Object.entries(ONLY)) {
    if (body[key] !== undefined && !tasks.includes(task)) return `${key} is for ${tasks.join(', ')} only`
  }
  if (NEEDS_PROMPT.includes(task) && !detail) return 'Missing prompt'
  if (NO_SOURCE.includes(task) === (body.source !== undefined)) {
    return NO_SOURCE.includes(task) ? `source is not used by ${task}` : 'Missing source'
  }
  if (task === 'inpaint' && body.mask === undefined) return 'Missing mask'
  if (task === 'expand' && body.expand === undefined && body.aspect === undefined) return 'Missing expand or aspect'
  if (task === 'face-from-card') {
    // ponytail: one person per picture until plan 1D's multi-face swap (spec §5.3).
    if ((body.faces as string[] | undefined)?.length !== 1) return 'face-from-card takes exactly one face: one person per picture for now'
    const faces = body.facesLineage as string[][] | undefined
    if (faces && faces.length !== (body.faces as string[]).length) return 'Invalid facesLineage: one per face'
    // The card's face counts as much as the picture: the swap embeds it, biometric processing of a Klein output.
    if ([body.sourceLineage as string[] | undefined, ...(faces ?? [])].some((l) => l?.some((e) => KLEIN.includes(e)))) {
      return "This picture or the card's face was made with FLUX 3 Klein, whose licence forbids a face swap on its pictures"
    }
  }

  const refs = (body.references as FilmImageRef[] | undefined) ?? []
  // An Advanced pick the task cannot use is refused, never swapped: the recipe would name a model that did not run.
  if (body.model !== undefined && !advancedEngines(task, refs.length > 0).includes(body.model as string)) {
    return `${body.model} cannot do ${task}${task === 'new' ? (refs.length ? ' with references' : ' without references') : ''}`
  }
  return null
}

export function filmImagePlan(
  input: unknown,
  ctx: {
    vramGb: number | null; installed: Installed; sourceSize?: { width: number; height: number }
    /** LoRA file → family (Raccoon's lora-arch scan); needed when the request names LoRAs. */
    loraFamilies?: Record<string, LoraFamily | null>
  },
): FilmImagePlan | { error: string; missing?: string[] } {
  const problem = filmImageRequestProblem(input)
  if (problem) return { error: problem }
  const body = input as Record<string, unknown>
  const task = body.task as FilmImageTask
  const detail = ((body.prompt as string | undefined) ?? '').trim()
  const refs = (body.references as FilmImageRef[] | undefined) ?? []
  const picked = pickEngine(task, {
    vramGb: ctx.vramGb, installed: ctx.installed, hasReferences: refs.length > 0, speed: body.speed as 'quality' | 'fast' | undefined,
  }, body.model as string | undefined)
  if ('missing' in picked) return { error: `Needs ${picked.missing.join(', ')}: download it in Raccoon`, missing: picked.missing }
  const engine = picked.engine
  // The polish is for Qwen's look: elsewhere (a small card's Klein or MOSS, inpaint, expand) it is left out, not refused.
  let polish: string | undefined
  if (body.polish && (engine === 'qwen21' || engine === 'qwen21-edit')) {
    const missing = (Object.entries(KREA_POLISH_FILES) as [keyof typeof KREA_POLISH_FILES, string[]][])
      .flatMap(([list, files]) => files.filter((f) => !fileInstalled(f, ctx.installed[list] ?? [])))
    if (missing.length) return { error: `Needs ${missing.join(', ')}: download it in Raccoon`, missing }
    polish = (body.polish as { words: string }).words.trim()
  }
  const seed = body.seed as number
  const source = body.source as string | undefined
  // An exact size stands in for the aspect everywhere the aspect is used (canvas, shape, text-to-image size).
  const size = body.width !== undefined ? { width: body.width as number, height: body.height as number } : undefined
  const aspect = size ? size.width / size.height : (body.aspect as number | undefined)

  if (engine === 'face-swap' || engine === 'upscale') {
    // Only the files picture-tools.ts takes: the picture and (face swap) the card's face.
    const face = (body.faces as string[] | undefined)?.[0]
    const params = { prompt: '', seed, baseImage: comfyFile(source!), ...(face ? { inputImage: comfyFile(face) } : {}) }
    return { engine, params: params as GenerationParams, dropped: refs }
  }

  const w = getWorkflow(engine)!
  const params: GenerationParams = {
    ...w.defaultParams, ...simpleImageValues(w), ...formValues(w, ctx.installed),
    prompt: promptFor(task, detail), seed, batchSize: 1,
  } as GenerationParams
  // Expert Mode with only the step count set: applyExpertSampler leaves cfg, sampler and scheduler to the family.
  if (body.steps !== undefined) {
    Object.assign(params, { expertMode: true, steps: body.steps, cfg: undefined, sampler: undefined, scheduler: undefined })
  }
  // The owner (2026-12-14) wants no face detailer on a head swap; the Edit preset honours the switch.
  if (body.detailer === false) params.detailer = false
  if (body.loras) {
    const fit = fittingLoras(engine, ctx.installed, ctx.loraFamilies ?? {})
    const loras = body.loras as { name: string; strength?: number }[]
    const wrong = loras.find((l) => !fit.includes(l.name))
    if (wrong) return { error: `LoRA ${wrong.name} does not fit ${engine}` }
    params.loras = loras.map((l) => ({ name: l.name, strength: l.strength ?? 1 }))
  }
  let dropped: FilmImageRef[] = refs
  let followUp: FilmImagePlan['followUp']
  let canvas: FilmImagePlan['canvas']

  if (w.referenceSlots) {
    const chip = task === 'sheet' && w.editTasks?.includes('sheet') ? 'sheet' as const : undefined
    // A new picture with references and the film's aspect is a keyframe: it gets the film's shape.
    const shape = task === 'new' && aspect !== undefined ? (body.shape as FilmShape | undefined) ?? 'canvas' : undefined
    if (shape === 'canvas') canvas = size ? { file: `film/canvas-${size.width}x${size.height}.png`, ...size } : canvasFor(aspect!)
    const cap = Math.min(w.referenceSlots, editPictureLimit(chip)) - (source || canvas ? 1 : 0)
    const twin = task === 'new' ? besideItsSheet(refs) : () => false
    const sorted = ordered(refs.filter((r) => !twin(r)), shape === 'expand')
    const kept = sorted.slice(0, cap)
    const pictures = [...(source ? [source] : []), ...(canvas ? [canvas.file] : []), ...kept.map((r) => r.file)]
    dropped = [...refs.filter(twin), ...sorted.slice(cap)]
    Object.assign(params, { qwenReferences: pictures.map(comfyFile), ...(chip ? { editChip: chip } : {}) })
    // ponytail: the legend is measured on new pictures only; an edit's words stay the patron's (and its task's).
    if (task === 'new') params.prompt = `${legend([...(canvas ? [{ role: 'canvas' as const }] : []), ...kept])} ${params.prompt}`
    if (shape === 'expand' || (shape === 'place' && !refs.some((r) => r.role === 'place'))) followUp = { task: 'expand', aspect: aspect! }
  } else if (task === 'inpaint' || task === 'expand') {
    let sides = body.expand as Record<string, number> | undefined
    if (task === 'expand' && !sides) {
      if (!ctx.sourceSize) return { error: 'expand to an aspect needs the source picture size' }
      sides = outpaintSides(ctx.sourceSize.width, ctx.sourceSize.height, aspect!)
    }
    Object.assign(params, {
      baseImage: comfyFile(source!),
      editMode: task === 'inpaint' ? 'inpaint' : 'outpaint',
      // The hires pass works on the whole picture and fights a local edit (the form's mask-mode default),
      // and would grow the picture 1.5× on every step.
      upscale: false,
      ...(task === 'inpaint'
        ? { maskImage: comfyFile(body.mask as string) }
        : { outpaint: { left: 0, top: 0, right: 0, bottom: 0, ...sides, feather: OUTPAINT_FEATHER } }),
    })
  } else if (aspect !== undefined) {
    // An exact size is the picture's size: the 1.5× finishing pass would make 1920×1088 into 2880×1632.
    Object.assign(params, size ? { ...size, upscale: false } : sizeFor(w, aspect))
  }
  // The polish is the finishing pass: Qwen's own 1.5x HiRes before it would make Krea run on ~5 MP (review I3).
  if (polish) params.upscale = false
  return { engine, params, dropped, ...(followUp ? { followUp } : {}), ...(canvas ? { canvas } : {}), ...(polish ? { polish } : {}), ...(body.grain === false ? { grain: false as const } : {}) }
}
