import type { GenerationParams, LoraParam, WorkflowDefinition } from '@/types/workflow'
import { lorasForSwitch } from '@/lib/workflows/lora-chain'
import { swapPromptPrefix } from '@/lib/workflows/anime-prompts'
import { toggleEditChip } from '@/lib/workflows/qwen21'
import { chipFor, taskFallback, taskOf } from '@/lib/workflows/edit-tasks'

/**
 * The form's params after switching preset `from` → `to` — what the preset
 * button does, shared with the gallery's Edit links so a link lands exactly as
 * a click would. Everything the target does not set in its `defaultParams`
 * (detailer, tiled VAE decode, job count, face swap…) stays the user's.
 *
 * The description follows the user; only the family's default text swaps
 * (Pony's score ladder for Illustrious's booru tags, nothing at all for the
 * photoreal families). LoRAs are family-specific (an SDXL LoRA won't load on
 * Z-Image), so they only travel between presets that share a pool; across
 * families the incoming preset's own last stack (`stashed`) comes back.
 */
/**
 * A saved session from before a preset moved to native 2 MP (2026-12-04: Qwen 2.1 Turbo, Krea2 Turbo, Klein) holds
 * the old 1 MP size with HiRes on. Its size ×1.5 is then on the preset's ladder: move to it and take the preset's
 * HiRes default, which is what a click on the preset would give.
 * ponytail: a hand-typed 1 MP size on such a preset is upgraded too, once per reload.
 */
export function nativeSizeUpgrade(p: Pick<GenerationParams, 'width' | 'height'>, w: WorkflowDefinition): Partial<GenerationParams> {
  const r = w.aspectRatios.find((a) => a.width === p.width * 1.5 && a.height === p.height * 1.5)
  if (!r) return {}
  return { width: r.width, height: r.height, upscale: w.defaultParams.upscale }
}

export function switchPresetParams(
  p: GenerationParams,
  from: WorkflowDefinition,
  to: WorkflowDefinition,
  stashed: LoraParam[] | undefined,
): GenerationParams {
  const next: GenerationParams = {
    ...p,
    ...to.defaultParams,
    loras: lorasForSwitch(p.loras, from.loraFamily, to.loraFamily, stashed),
    prompt: swapPromptPrefix(p.prompt, from.defaultParams.prompt, to.defaultParams.prompt),
    negativePrompt: swapPromptPrefix(p.negativePrompt ?? '', from.defaultParams.negativePrompt, to.defaultParams.negativePrompt),
    // A preset that defaults the detailer off (H3 Image) must not switch it off for the next one.
    ...(from.defaultParams.detailer === false && to.defaultParams.detailer === undefined ? { detailer: undefined } : {}),
  }
  // A chip the target does not offer turns off; its untouched instruction goes with it.
  const chipped = next.editChip && !to.editTasks?.includes(next.editChip)
    ? { ...next, ...toggleEditChip(next.editChip, next.prompt, next.editChip) }
    : next
  // A task the target edit model does not offer becomes Change something; the words stay.
  const tasked = { ...chipped, ...taskFallback(p, to.id)?.params }
  // The chip follows the task on the target (Klein's sheet → Qwen's sheet chip; Qwen's head swap → none).
  return { ...tasked, editChip: chipFor(taskOf(tasked), to.editTasks ?? []) }
}
