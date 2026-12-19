import type { MovieClip } from '@/types/movie'
import { clipLength } from '@/lib/video-edit/timeline'

/** What a right-click selects: a clip of the selection keeps it (the menu's Delete deletes what Del does), another clip alone. */
export function menuSelection(selected: string[], clipId: string): string[] {
  return selected.includes(clipId) ? selected : [clipId]
}

/** Whether Split can cut this clip: the playhead strictly inside it (at its edges there is nothing to cut). */
export function splitsHere(clip: MovieClip, playheadSec: number, fps: number): boolean {
  return playheadSec > clip.startSec && playheadSec < clip.startSec + clipLength(clip, fps)
}
