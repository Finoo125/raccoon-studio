/**
 * Edit Video's New sound (spec 2026-11-30-edit-video-new-tasks-design.md): what the render's length and prompt are.
 * Pure; the graph is built in minimax-h3.ts (`buildPrompt` hands a New sound job to its own builder).
 */

/** H3's trained ceiling (minimax-h3.ts `H3_EDIT_MAX_FRAMES`), copied so this file imports no builder. */
const MAX_FRAMES = 362
/** The longest clip an edit takes (15.5 s at 24 fps), as `h3EditFrames`. */
const MAX_SOURCE_FRAMES = 372

/**
 * The frames New sound renders: the clip snapped UP to the 17k+5 grid (an edit snaps down; here the sound must cover
 * the whole clip, the picture is padded with its last frame), capped at 362 — a clip of 363–372 frames gets silence
 * for its last ≤ 0.4 s (the mux pads it). Null under 5 or over 372 frames.
 */
export function h3SoundFrames(sourceFrames: number): number | null {
  if (!Number.isFinite(sourceFrames) || sourceFrames < 5 || sourceFrames > MAX_SOURCE_FRAMES) return null
  const n = Math.floor(sourceFrames)
  return Math.min(MAX_FRAMES, n + ((17 - ((n - 5) % 17)) % 17))
}

/** H3's own fields (as the round of 2026-11-29 rendered them); MiniMax writes N/A for an empty one. */
export function h3NewSoundPrompt(o: { sounds: string; music: string; scene?: string }): string {
  const field = (v: string) => v.trim() || 'N/A'
  return [
    ...(o.scene?.trim() ? [`integrated_multimodal_description: ${o.scene.trim()}`] : []),
    `overall_soundscape: ${field(o.sounds)}`,
    `non_diegetic_music: ${field(o.music)}`,
  ].join('\n')
}
