import { workflows, getWorkflow } from '@/lib/workflows'
import type { WorkflowDefinition } from '@/types/workflow'
import { fileInstalled } from '@/lib/models/installed'
import { STARTER_MODELS, NO_HARDWARE, versionFor } from '@/lib/models/starter'
import { KLEIN_UPSAMPLER } from '@/lib/workflows/flux3-klein'
import { DEFAULT_SWAP_MODEL } from '@/lib/workflows/face-swap'
import { HIRES_UPSCALE_MODEL } from '@/lib/workflows/hires-fix'
import { visibleForFamily, loraPoolFor, type LoraFamily } from '@/lib/models/lora-family'

/** What Picture Studio asks for (spec §5). The patron picks a task; Raccoon picks the engine. */
export type FilmImageTask = 'new' | 'change' | 'angle' | 'framing' | 'weather' | 'relight' | 'sheet' | 'face-closeup'
  | 'empty-place' | 'face-from-card' | 'inpaint' | 'expand' | 'upscale'

export const FILM_IMAGE_TASKS: FilmImageTask[] = ['new', 'change', 'angle', 'framing', 'weather', 'relight', 'sheet',
  'face-closeup', 'empty-place', 'face-from-card', 'inpaint', 'expand', 'upscale']

/** A Raccoon preset id, or one of the two picture graphs of picture-tools.ts. */
export type FilmImageEngine = string

/** ComfyUI's own file lists, as its loaders offer them. */
export interface Installed {
  unet: string[]; checkpoint: string[]; lora: string[]; vae: string[]; textEncoder: string[]; upscale: string[]; swap: string[]
}

export interface PickContext {
  vramGb: number | null
  installed: Installed
  hasReferences: boolean
  speed?: 'quality' | 'fast'
}

const EDIT = ['qwen21-edit', 'klein-edit']
const T2I = ['qwen21', 'z-image-turbo', 'klein']
const T2I_FAST = ['z-image-turbo', 'klein']

/**
 * Each task's engines, best first (spec §5, §5.1). Under 16 GB Qwen drops out by
 * its starter threshold and the fallback after it takes over; MOSS Edit appears
 * only for change, never for a pose, angle or framing change, which it fails.
 */
const ROWS: Record<FilmImageTask, string[]> = {
  new: T2I, 'empty-place': T2I,
  change: ['qwen21-edit', 'moss-edit'],
  angle: EDIT, framing: EDIT, weather: EDIT, relight: EDIT, sheet: EDIT, 'face-closeup': EDIT,
  'face-from-card': ['face-swap'],
  inpaint: ['z-image-turbo'], expand: ['z-image-turbo'],
  upscale: ['upscale'],
}

function rowFor(task: FilmImageTask, ctx: PickContext): string[] {
  if (task === 'new' && ctx.hasReferences) return EDIT
  if ((task === 'new' || task === 'empty-place') && ctx.speed === 'fast') return T2I_FAST
  return ROWS[task]
}

/** Presets with no starter row of their own that share one's model size (Qwen 2.1 text-to-image = Qwen Edit's 16 GB). */
const STARTER_OF: Record<string, string> = { qwen21: 'qwen21-edit', 'qwen21-turbo': 'qwen21-edit' }

/** Whether this card runs the engine, by the starter table's own threshold and tolerance. Unknown VRAM: yes. */
function fits(id: string, vramGb: number | null): boolean {
  const starter = STARTER_MODELS.find((m) => m.id === (STARTER_OF[id] ?? id))
  return !starter || vramGb === null || versionFor(starter, { ...NO_HARDWARE, vramGb }) !== null
}

const ids = (keep: (w: WorkflowDefinition) => boolean) => workflows.filter(keep).map((w) => w.id)

/** The presets Advanced may pick for a task. */
export function advancedEngines(task: FilmImageTask, hasReferences = false): string[] {
  switch (task) {
    case 'face-from-card': case 'upscale': return []
    case 'inpaint': case 'expand': return ids((w) => w.supportsImg2Img)
    case 'empty-place': return ids((w) => !w.referenceSlots)
    case 'new': return hasReferences ? ids((w) => !!w.referenceSlots && w.id !== 'moss-edit') : ids((w) => !w.referenceSlots)
    case 'change': case 'weather': case 'relight': return ids((w) => !!w.referenceSlots)
    default: return ids((w) => !!w.referenceSlots && w.id !== 'moss-edit')
  }
}

/** The files an engine still needs; [] = ready. Klein's upsampler counts: Klein is not run without it. */
export function presetInstalled(id: string, installed: Installed): string[] {
  const need = (file: string, list: string[]) => (fileInstalled(file, list) ? [] : [file])
  if (id === 'face-swap') return need(DEFAULT_SWAP_MODEL, installed.swap)
  if (id === 'upscale') return need(HIRES_UPSCALE_MODEL, installed.upscale)
  const w = getWorkflow(id)
  if (!w) return [id]
  return [
    ...need(w.baseModel, [...installed.unet, ...installed.checkpoint]),
    ...(w.requiredLora ? need(w.requiredLora, installed.lora) : []),
    ...(w.enhancerFile === KLEIN_UPSAMPLER ? need(KLEIN_UPSAMPLER, installed.textEncoder) : []),
  ]
}

/**
 * The engine this PC uses for a task: an Advanced pick when the task allows it,
 * else the first engine of the task's row that fits the card and is installed.
 * Nothing ready → what the first one that fits is missing (never a 500, never
 * an attempt on a model the card cannot run).
 */
export function pickEngine(task: FilmImageTask, ctx: PickContext, override?: string): { engine: FilmImageEngine } | { missing: string[] } {
  if (override && advancedEngines(task, ctx.hasReferences).includes(override)) {
    // The patron's own pick: say what it lacks rather than run something else.
    const missing = presetInstalled(override, ctx.installed)
    return missing.length ? { missing } : { engine: override }
  }
  const row = rowFor(task, ctx)
  // ponytail: a card under every threshold (< 8 GB) still gets the row's smallest engine tried.
  const fitting = row.filter((id) => fits(id, ctx.vramGb))
  const candidates = fitting.length ? fitting : row.slice(-1)
  const ready = candidates.find((id) => presetInstalled(id, ctx.installed).length === 0)
  return ready ? { engine: ready } : { missing: presetInstalled(candidates[0], ctx.installed) }
}

/**
 * The installed LoRAs an engine can load (Advanced → LoRAs, Picture Studio Pro):
 * its family's, plus files whose family is unknown (the pickers keep those too).
 * None for an engine without a LoRA family (face swap, upscale).
 */
export function fittingLoras(engine: string, installed: Installed, families: Record<string, LoraFamily | null>): string[] {
  const family = getWorkflow(engine)?.loraFamily
  return family ? visibleForFamily(installed.lora, families, loraPoolFor(family)) : []
}
