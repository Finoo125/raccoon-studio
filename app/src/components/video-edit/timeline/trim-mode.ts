export type TrimMode = 'ripple-start' | 'ripple-end' | 'roll' | 'slip' | 'move'

/**
 * What a drag on a clip does, picked by where it starts (Resolve's way: no tool palette to learn). On an edge that
 * touches the next or previous clip, the outer few pixels roll the cut; a little further in is a ripple trim of this
 * clip; the middle moves the clip, or slips its picture with Alt. Edge zones shrink on narrow clips so the middle
 * stays grabbable.
 */
export function trimModeAt(xInClip: number, clipWidth: number, nearCut: 'left' | 'right' | null, alt: boolean): TrimMode {
  const edge = Math.min(10, clipWidth / 4)
  const roll = Math.min(4, clipWidth / 8)
  if (xInClip < edge) return nearCut === 'left' && xInClip < roll ? 'roll' : 'ripple-start'
  if (xInClip > clipWidth - edge) return nearCut === 'right' && xInClip > clipWidth - roll ? 'roll' : 'ripple-end'
  return alt ? 'slip' : 'move'
}
