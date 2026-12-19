import type { RenderPlan } from './plan'

/**
 * A colour-mixer grade is a 256³ Hald (`gradeTableSize`), and each clip's `haldclut` holds ~260 MB of ffmpeg memory at
 * export, also when clips share one grade (Results #16: 0.28 / 1.05 / 2.09 / 4.17 GB for 1 / 4 / 8 / 16 clips). The
 * export refuses what does not fit in the computer's free memory, minus a reserve for the rest of the pass (owner's
 * call, 2026-11-30: refuse above a budget).
 */
export const MIXER_CLIP_BYTES = 260e6
export const EXPORT_RESERVE_BYTES = 2e9

/** The planned clips whose grade runs through a 256³ table (the colour mixer). */
export function mixerClips(plan: RenderPlan): number {
  return plan.video.filter((v) => v.grade?.tableKey && v.grade.tableSize === 256).length
}

/** Why `clips` mixer clips cannot export with `freeBytes` free; null when they fit. */
export function mixerBudgetProblem(clips: number, freeBytes: number): string | null {
  const fits = Math.max(0, Math.floor((freeBytes - EXPORT_RESERVE_BYTES) / MIXER_CLIP_BYTES))
  if (clips <= fits) return null
  const over = clips - fits
  return `${clips} ${clips === 1 ? 'clip uses' : 'clips use'} the colour mixer and this computer has memory for ${fits} at once. `
    + `Take the mixer off ${over} ${over === 1 ? 'clip' : 'clips'} to export.`
}
