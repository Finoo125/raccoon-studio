import { describe, expect, test } from 'vitest'
import type { MovieAsset, MovieClip, MovieProject } from '@/types/movie'
import { clipNeeds, projectNeeds, specKey } from './derive-spec'
import { CURVE_PRESETS, clipSegments } from './timing'

const asset = (extra: Partial<MovieAsset> = {}): MovieAsset => ({
  id: 'a', kind: 'video', source: 'gallery', path: '/o/a.mp4', filename: 'a.mp4', durationSec: 10, width: 800, height: 544, hasAudio: true, ...extra,
})
const clip = (extra: Partial<MovieClip> = {}): MovieClip => ({ id: 'c', assetId: 'a', startSec: 0, inSec: 1, outSec: 5, volume: 1, ...extra })

describe('slow motion from a fast source (part 6)', () => {
  test('a 60 fps clip at 0.5x in a 24 fps project needs no slow-motion copy', () => {
    expect(clipNeeds(clip({ speed: { rate: 0.5, slow: 'blend' } }), asset({ fps: 60 }), 24).picture).toBeNull()
    expect(clipNeeds(clip({ speed: { rate: 0.5, slow: 'rife' } }), asset({ fps: 60 }), 24).picture).toBeNull()
  })

  test('a 30 fps clip at 0.5x in 24 still gets 48', () => {
    expect(clipNeeds(clip({ speed: { rate: 0.5, slow: 'blend' } }), asset({ fps: 30 }), 24).picture).toMatchObject({ kind: 'dense', fps: 48 })
  })
})

describe('made files a clip needs', () => {
  test('a plain clip needs nothing', () => {
    expect(clipNeeds(clip(), asset(), 24)).toEqual({ picture: null, sound: null })
  })

  test('a stabilised 0.5x Smooth reversed clip chains all three', () => {
    const c = clip({ frame: { mode: 'fit', stabilise: true }, speed: { rate: 0.5, slow: 'rife', reverse: true } })
    expect(clipNeeds(c, asset(), 24).picture).toEqual({
      kind: 'dense', how: 'rife', fps: 48,
      input: { kind: 'reverse', inSec: 1, outSec: 5, input: { kind: 'stabilise', input: { path: '/o/a.mp4' } } },
    })
  })

  test('the dense rate rounds up to whole multiples', () => {
    const p = clipNeeds(clip({ speed: { rate: 0.4, slow: 'blend' } }), asset(), 24).picture
    expect(p).toMatchObject({ kind: 'dense', how: 'blend', fps: 72 })
  })

  test('a 0.1x curve is capped at 240 fps', () => {
    const p = clipNeeds(clip({ speed: { rate: 1, slow: 'rife', curve: { preset: 'bullet', points: CURVE_PRESETS.bullet } } }), asset(), 30).picture
    expect(p).toMatchObject({ kind: 'dense', fps: 240 })
  })

  test('repeated frames and a clip never slower than recorded need no copy', () => {
    expect(clipNeeds(clip({ speed: { rate: 0.5 } }), asset(), 24).picture).toBeNull()
    expect(clipNeeds(clip({ speed: { rate: 2, slow: 'rife' } }), asset(), 24).picture).toBeNull()
  })

  test('a retimed clip with sound needs its sound file', () => {
    const c = clip({ speed: { rate: 2 } })
    expect(clipNeeds(c, asset(), 24).sound).toEqual({
      kind: 'sound', path: '/o/a.mp4', inSec: 1, outSec: 5, reverse: false, keepPitch: true, fps: 24,
      segments: clipSegments(c, 24).map(({ frames, u0, rate }) => ({ frames, u0, rate })),
    })
  })

  test('a muted retimed clip, or one without sound, needs no sound', () => {
    expect(clipNeeds(clip({ speed: { rate: 2 }, muted: true }), asset(), 24).sound).toBeNull()
    expect(clipNeeds(clip({ speed: { rate: 2 } }), asset({ hasAudio: false }), 24).sound).toBeNull()
  })

  test('a picture needs nothing', () => {
    expect(clipNeeds(clip({ frame: { mode: 'fit', stabilise: true } }), asset({ kind: 'image' }), 24)).toEqual({ picture: null, sound: null })
  })

  test('specKey does not depend on key order', () => {
    expect(specKey({ kind: 'stabilise', input: { path: 'x' } })).toBe(specKey(JSON.parse('{"input":{"path":"x"},"kind":"stabilise"}')))
  })

  test('projectNeeds lists each file once, at the project fps', () => {
    const p: MovieProject = {
      version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '', settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
      assets: [asset()],
      tracks: [{ id: 'v', kind: 'video', clips: [clip({ id: 'x', frame: { mode: 'fit', stabilise: true } }), clip({ id: 'y', frame: { mode: 'fill', stabilise: true } })] }],
    }
    expect(projectNeeds(p)).toEqual([{ kind: 'stabilise', input: { path: '/o/a.mp4' } }])
    expect(projectNeeds({ ...p, tracks: [{ ...p.tracks[0], muted: true, clips: [clip({ speed: { rate: 2 } })] }] }, 30)).toEqual([])
  })
})

describe('Smooth within memory (final review #10)', () => {
  test('Smooth reads only the whole seconds around the trim; Blend the whole file', () => {
    expect(clipNeeds(clip({ inSec: 1.3, outSec: 3.7, speed: { rate: 0.5, slow: 'rife' } }), asset(), 24).picture)
      .toMatchObject({ kind: 'dense', how: 'rife', fps: 48, window: { inSec: 1, outSec: 4 } })
    expect(clipNeeds(clip({ inSec: 1.3, outSec: 3.7, speed: { rate: 0.5, slow: 'blend' } }), asset(), 24).picture).not.toHaveProperty('window')
  })

  test("Smooth keeps its full rate however long or large the clip: it is made in chunks (part 7)", () => {
    const big = asset({ width: 1920, height: 1080 })
    const bullet = { rate: 1, slow: 'rife' as const, curve: { preset: 'bullet' as const, points: CURVE_PRESETS.bullet } }
    expect(clipNeeds(clip({ inSec: 0, outSec: 10, speed: bullet }), big, 24).picture).toMatchObject({ fps: 240 })
    expect(clipNeeds(clip({ inSec: 0, outSec: 10, speed: { rate: 0.25, slow: 'rife' } }), big, 24).picture).toMatchObject({ fps: 96 })
  })
})
