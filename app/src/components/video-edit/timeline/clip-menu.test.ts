import { describe, expect, test } from 'vitest'
import type { MovieClip } from '@/types/movie'
import { menuSelection, splitsHere } from './clip-menu'

describe("a clip's right-click menu (part 7 review)", () => {
  test('a right-click on a clip of the selection keeps the selection (Delete then deletes what Del would)', () => {
    expect(menuSelection(['a', 'b'], 'b')).toEqual(['a', 'b'])
  })

  test('a right-click on another clip selects that clip alone', () => {
    expect(menuSelection(['a', 'b'], 'c')).toEqual(['c'])
    expect(menuSelection([], 'c')).toEqual(['c'])
  })

  const clip: MovieClip = { id: 'c', assetId: 'x', startSec: 2, inSec: 0, outSec: 3, volume: 1 }

  test('Split works only with the playhead strictly inside the clip', () => {
    expect(splitsHere(clip, 3, 24)).toBe(true)
    expect(splitsHere(clip, 2, 24)).toBe(false) // its first frame
    expect(splitsHere(clip, 5, 24)).toBe(false) // its end
    expect(splitsHere(clip, 1, 24)).toBe(false)
    expect(splitsHere(clip, 7, 24)).toBe(false)
  })
})
