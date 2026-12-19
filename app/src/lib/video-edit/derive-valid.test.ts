import { describe, expect, test } from 'vitest'
import path from 'path'
import type { ClipSpeed, MovieAsset, MovieClip } from '@/types/movie'
import { PROJECTS_DIR } from '@/lib/movies/projects'
import { clipNeeds } from './derive-spec'
import { validDeriveSpec } from './derive-valid'
import { CURVE_PRESETS } from './timing'

const asset: MovieAsset = { id: 'a', kind: 'video', source: 'imported', path: path.join(PROJECTS_DIR, 'p', 'a.mp4'), filename: 'a.mp4', durationSec: 60, width: 800, height: 544, hasAudio: true }

describe('validDeriveSpec', () => {
  test('every spec clipNeeds makes passes, over many trims, speeds and fps (review #1)', () => {
    const speeds: ClipSpeed[] = [
      { rate: 4 }, { rate: 0.25, slow: 'rife' }, { rate: 1, reverse: true, slow: 'blend' },
      ...(['ramp-up', 'bullet', 'montage', 'hero'] as const).map((p) => ({ rate: 1, curve: { preset: p, points: CURVE_PRESETS[p] } })),
    ]
    const refused: string[] = []
    for (const fps of [24, 25, 30]) {
      for (const speed of speeds) {
        for (let n = 2; n < 400; n += 3) {
          const c: MovieClip = { id: 'c', assetId: 'a', startSec: 0, inSec: 0, outSec: n / fps, volume: 1, speed, frame: { mode: 'fit', stabilise: true } }
          const { picture, sound } = clipNeeds(c, asset, fps)
          for (const s of [picture, sound]) {
            const kind = s?.kind
            if (s && !validDeriveSpec(s)) refused.push(`${fps} fps, ${JSON.stringify(speed).slice(0, 40)}, ${n} frames, ${kind}`)
          }
        }
      }
    }
    expect(refused.slice(0, 5)).toEqual([])
  })

  test('a path outside the projects and the output folder is refused', () => {
    expect(validDeriveSpec({ kind: 'stabilise', input: { path: 'C:/Windows/notepad.exe' } })).toBe(false)
    expect(validDeriveSpec({ kind: 'shell', input: { path: asset.path } } as never)).toBe(false)
  })
})
