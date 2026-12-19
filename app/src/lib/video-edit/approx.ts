import type { RenderPlan } from './plan'

/**
 * What the export applies that the preview cannot show exactly (spec §4.8), in plain words for the "≈" mark's tooltip.
 * Pitch after a speed change joins in part 4. Everything else must match; a mismatch is a bug.
 */
export function approxReasons(plan: RenderPlan): string[] {
  const out: string[] = [...plan.pending]
  if (plan.video.some((v) => (v.grade?.grain ?? 0) > 0)) out.push('Film grain: its pattern changes in every export')
  if (plan.sound.denoise && plan.audio.some((a) => a.role !== 'music')) out.push('Remove hiss and hum is heard only in the export')
  if (plan.sound.loudnessLufs !== null && plan.audio.length > 0) out.push('Even loudness is heard only in the export')
  return out
}
