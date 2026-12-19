import { cutLength } from '@/lib/video/cut'

/**
 * Edit Video's Before / After: two clips shown at the same moment. They are
 * matched by time, not by frame, so a step with another size or frame rate
 * (Upscale, Smoother motion) compares correctly; a Cut step starts later in its
 * parent (`EditStep.startInParent`).
 */

/** Where Before stands when After shows `afterTime`. */
export function beforeTime(afterTime: number, startInParent = 0): number {
  return afterTime + startInParent
}

/** How far Before may run off After before it is re-seeked: under two frames at 24 fps. */
const DRIFT = 0.08

export function needsResync(afterTime: number, beforeAt: number, startInParent = 0): boolean {
  return Math.abs(beforeAt - beforeTime(afterTime, startInParent)) > DRIFT + 1e-9
}

/** The Cut handles as a start and a frame count an edit renders in full; null when the part is too short. */
export function cutFromHandles(startSec: number, endSec: number): { startSec: number; frames: number } | null {
  const frames = cutLength(Math.round((endSec - startSec) * 24))
  return frames === null ? null : { startSec, frames }
}

/** Where the End handle stands: the end of the part that is kept, or as dragged while the part is too short to keep. */
export function cutEnd(startSec: number, endSec: number): number {
  const kept = cutFromHandles(startSec, endSec)
  return kept ? startSec + kept.frames / 24 : endSec
}

/** End one length (17 frames) further or back, for the arrow keys: one frame would snap straight back. */
export function nextCutEnd(startSec: number, endSec: number, step: 1 | -1): number {
  return cutEnd(startSec, endSec) + (step * 17) / 24
}
