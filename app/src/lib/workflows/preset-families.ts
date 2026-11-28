import { workflows } from '@/lib/workflows'
import type { WorkflowDefinition } from '@/types/workflow'

/**
 * How presets are named by family, one place for the Generate panel's preset
 * cards and the Models catalog's image rows: the family is the label, each
 * preset is what is left of its name ("Krea2 RAW" → Krea2 · RAW, "Anima" →
 * Anima · Base). A family missing here shows its presets under their full names.
 */
const FAMILY_NAMES: Record<string, { label: string; prefix: string }> = {
  anima: { label: 'Anima', prefix: 'Anima' },
  krea2: { label: 'Krea2', prefix: 'Krea2' },
  qwen21: { label: 'Qwen 2.1', prefix: 'Qwen-Image 2.1' },
  moss: { label: 'MOSS', prefix: 'MOSS' },
  flux3: { label: 'FLUX 3', prefix: 'FLUX 3' },
  h3image: { label: 'MiniMax H3', prefix: 'MiniMax H3' },
  zimage: { label: 'Z-Image', prefix: 'Z Image' },
  sdxl: { label: 'SDXL', prefix: 'SDXL' },
}

export interface PresetName { family: string; variant: string }

export function presetName(w: Pick<WorkflowDefinition, 'id' | 'name' | 'loraFamily'>): PresetName {
  const fam = FAMILY_NAMES[w.loraFamily ?? w.id]
  if (!fam) return { family: w.name, variant: w.name }
  return { family: fam.label, variant: w.name.startsWith(fam.prefix) ? w.name.slice(fam.prefix.length).trim() || 'Base' : w.name }
}

/** The family/variant name of a registered preset id, or undefined for anything else. */
export function presetNameById(id: string): PresetName | undefined {
  const w = workflows.find((x) => x.id === id)
  return w && presetName(w)
}

export type PresetGroup = { label: string; presets: { w: WorkflowDefinition; variant: string }[] }

const groupByFamily = (list: WorkflowDefinition[]) => list.reduce<PresetGroup[]>((groups, w) => {
  const { family, variant } = presetName(w)
  const group = groups.find((g) => g.label === family)
  if (group) group.presets.push({ w, variant })
  else groups.push({ label: family, presets: [{ w, variant }] })
  return groups
}, [])

/**
 * The two picture pages. Instruction-edit presets (`referenceSlots`) live on Edit
 * Image; every other preset, and img2img/inpaint/outpaint with them, on Generate
 * Image (spec 2026-11-14-image-models-and-edit-page-design.md, part 2).
 */
export type ImagePage = 'image' | 'edit'
export const PAGE_PATH: Record<ImagePage, '/generate' | '/edit-image'> = { image: '/generate', edit: '/edit-image' }

/** The page a preset lives on. Unknown ids (a removed preset, an unstamped picture) and none go to Generate. */
export function pageOf(workflowId: string | undefined): ImagePage {
  return workflows.find((w) => w.id === workflowId)?.referenceSlots ? 'edit' : 'image'
}

// Built once: the form reads these in effect deps, where a fresh array every render would loop.
const ON: Record<ImagePage, WorkflowDefinition[]> = {
  image: workflows.filter((w) => pageOf(w.id) === 'image'),
  edit: workflows.filter((w) => pageOf(w.id) === 'edit'),
}
const GROUPS_ON: Record<ImagePage, PresetGroup[]> = { image: groupByFamily(ON.image), edit: groupByFamily(ON.edit) }

/** The presets a page offers, in registry order — the same array on every call. */
export function presetsOn(page: ImagePage): WorkflowDefinition[] {
  return ON[page]
}

/** A page's preset cards, grouped by family — the same array on every call. */
export function presetGroupsOn(page: ImagePage): PresetGroup[] {
  return GROUPS_ON[page]
}
