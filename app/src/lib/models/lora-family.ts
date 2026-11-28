/**
 * The shared LoRA-family vocabulary, kept free of Node built-ins so client
 * components can import it. The detection that reads safetensors headers lives
 * in `lora-arch.ts`, which is server-only — importing that from a component
 * drags `fs` into the browser bundle and fails the build.
 */
import { selectionIsStale } from './installed'

/**
 * Families the app can generate with, plus the ones it can only recognise well
 * enough to rule out (`sd15`, `flux` and `qwenimage` — Qwen-Image 2509/2511/2512
 * — match no workflow, so they get filtered out of every picker rather than
 * offered and failing at validation).
 */
export type LoraFamily =
  | 'sdxl' | 'zimage' | 'anima' | 'ernie' | 'krea2' | 'qwen21' | 'ltx' | 'h3'
  | 'sd15' | 'flux' | 'qwenimage' | 'moss' | 'flux3' | 'h3image'

/**
 * The LoRA family a preset's slots list. MiniMax H3 Image has a family of its own
 * for its Model picker, but takes H3 LoRAs: same blocks, same keys, and nothing in
 * the file tells an image LoRA from a video one (ai-toolkit writes `minimax_h3` for both).
 */
export function loraPoolFor(family?: LoraFamily): LoraFamily | undefined {
  return family === 'h3image' ? 'h3' : family
}

/**
 * Narrow a list of ComfyUI model filenames to the ones that belong to `family` —
 * LoRAs in the LoRA slots, checkpoints and diffusion models in the Model picker.
 *
 * `names` come from ComfyUI (`/object_info`), `families` from
 * `/api/models/lora-arch`. ComfyUI reports subfolders with OS separators while
 * the API keys use '/', so names are normalised before lookup. Two deliberate
 * pass-throughs: an unrecognised file (no entry, or null) stays listed rather
 * than silently vanishing, and a `selected` value is always kept so a live
 * selection never leaves the picker rendering blank.
 */
export function visibleForFamily(
  names: string[],
  families: Record<string, LoraFamily | null>,
  family?: LoraFamily,
  selected?: string,
): string[] {
  if (!family) return names
  const kept = names.filter((n) => {
    const arch = families[n.replace(/\\/g, '/')]
    return !arch || arch === family
  })
  return selected && !kept.includes(selected) ? [selected, ...kept] : kept
}

/**
 * True when a picked LoRA is not among the ones ComfyUI actually reports.
 *
 * Selections survive reloads and arrive from gallery deep-links, so a name can
 * outlive the file — and ComfyUI rejects a name it can't resolve with
 * `value_not_in_list`, which surfaces as a raw "Generation failed".
 *
 * `loaded` says whether ComfyUI answered. It used to be inferred as
 * `installed.length > 0`, which silently exempted the worst case: an install
 * with **zero** LoRAs reports an empty list, so a name left in localStorage by a
 * previous install was forwarded forever and broke every job.
 */
export function loraIsMissing(selected: string, installed: string[], loaded: boolean): boolean {
  return selectionIsStale(selected, installed, loaded)
}

/**
 * The Model picker's list for a preset: its family's models, or none for a preset with no
 * family. Unfiltered, a model picked under another family followed the user in and was
 * sent to the wrong loader.
 */
export function modelsForFamily(names: string[], families: Record<string, LoraFamily | null>, family?: LoraFamily): string[] {
  return family ? visibleForFamily(names, families, family) : []
}
