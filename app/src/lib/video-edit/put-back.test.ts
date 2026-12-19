import { describe, expect, test } from 'vitest'
import type { MovieAsset, MovieProject } from '@/types/movie'
import { clipLength, relayoutVideo, videoTrack } from './timeline'
import { defaultGrade } from './grade'
import { putBack } from './put-back'

const h3: MovieAsset = { id: 'a', kind: 'video', source: 'gallery', path: '/o/a.mp4', filename: 'a.mp4', durationSec: 10, hasAudio: true }
const look = { ...defaultGrade(), look: { id: 'noir', intensity: 0.6 } }
function proj(): MovieProject {
  return relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '', settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [h3],
    tracks: [{ id: 'v', kind: 'video', clips: [
      { id: 'A', assetId: 'a', startSec: 0, inSec: 2, outSec: 6, volume: 0.8, grade: look, speed: { rate: 0.5 },
        freezes: [{ atSec: 3, durationSec: 2 }, { atSec: 5.95, durationSec: 2 }], frame: { mode: 'fill', followFace: { path: [{ atSec: 2, x: 0.5, y: 0.5 }] } },
        volumePoints: [{ atSec: 2.5, gain: 1 }, { atSec: 5.5, gain: 0.5 }, { atSec: 7, gain: 0.2 }] },
      { id: 'B', assetId: 'a', startSec: 0, inSec: 0, outSec: 3, volume: 1 },
    ] }],
  })
}
const edited: MovieAsset = { id: 'e', kind: 'video', source: 'gallery', path: '/o/edited.mp4', filename: 'edited.mp4', durationSec: 4, hasAudio: true }

describe('putBack (Edit with AI)', () => {
  test('the clip plays the new file whole and keeps its settings; media-time data moves with the old trim', () => {
    const out = putBack(proj(), 'A', edited)!
    const a = videoTrack(out).clips[0]
    expect(out.assets.map((x) => x.id)).toEqual(['a', 'e'])
    expect(a).toMatchObject({ id: 'A', assetId: 'e', inSec: 0, outSec: 4, volume: 0.8, grade: look, speed: { rate: 0.5 } })
    expect(a.freezes).toEqual([{ atSec: 1, durationSec: 2 }, { atSec: 3.95, durationSec: 2 }])
    expect(a.volumePoints).toEqual([{ atSec: 0.5, gain: 1 }, { atSec: 3.5, gain: 0.5 }])
    expect(a.frame).toEqual({ mode: 'fill', followFace: {} })
  })

  test('the clips after it move by the length change (gapless)', () => {
    const before = proj()
    const out = putBack(before, 'A', { ...edited, durationSec: 3 })!
    const [a, b] = videoTrack(out).clips
    const [a0, b0] = videoTrack(before).clips
    expect(b.startSec - b0.startSec).toBeCloseTo(clipLength(a, 24) - clipLength(a0, 24), 6)
    expect(b.startSec - b0.startSec).toBeCloseTo(-4, 6) // 12 s (4 s at 0.5x + two freezes) becomes 8 s (3 s at 0.5x + one)
  })

  test('a clip that is gone puts nothing back', () => {
    expect(putBack(proj(), 'Z', edited)).toBeNull()
  })
})
