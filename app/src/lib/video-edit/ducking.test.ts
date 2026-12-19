import { describe, expect, test } from 'vitest'
import type { MovieClip, MovieProject } from '@/types/movie'
import type { PlanAudio } from './plan'
import { buildPlan } from './plan'
import { relayoutVideo } from './timeline'
import { DUCK_DOWN_SEC, DUCK_UP_SEC, HOP_SEC, duckInputs, duckPoints, duckSignature, speechRegions } from './ducking'

/** An envelope (dBFS per 50 ms hop) of `sec` seconds at `floor`, with `loud` stretches (media seconds) at `level`. */
function env(sec: number, floor: number, loud: [number, number][], level = -20): number[] {
  return Array.from({ length: Math.round(sec / HOP_SEC) }, (_v, i) => {
    const t = (i + 0.5) * HOP_SEC
    return loud.some(([a, b]) => t >= a && t < b) ? level : floor
  })
}
const sound = (extra: Partial<PlanAudio> = {}): PlanAudio => ({
  clipId: 'V', assetPath: '/v.wav', startFrame: 0, frames: 240, srcInSec: 0, volume: 1, fadeInSec: 0, fadeOutSec: 0,
  crossfadeInFrames: 0, role: 'voice', line: [], ...extra,
})
const near = (got: { startSec: number; endSec: number }[], want: [number, number][]) => {
  expect(got).toHaveLength(want.length)
  got.forEach((r, i) => {
    expect(Math.abs(r.startSec - want[i][0])).toBeLessThanOrEqual(HOP_SEC + 1e-9)
    expect(Math.abs(r.endSec - want[i][1])).toBeLessThanOrEqual(HOP_SEC + 1e-9)
  })
}

describe('speechRegions', () => {
  test('a burst of speech gives one region with its edges', () => {
    near(speechRegions([{ audio: sound(), fps: 24, env: env(10, -60, [[2, 4]]) }]), [[2, 4]])
  })

  test('the regions are on the timeline: a sound placed at 5 s, from 1 s into its file', () => {
    near(speechRegions([{ audio: sound({ startFrame: 120, srcInSec: 1, frames: 120 }), fps: 24, env: env(10, -60, [[2, 4]]) }]), [[6, 8]])
  })

  test('gaps under 0.4 s are merged; blips under 0.1 s are dropped', () => {
    near(speechRegions([{ audio: sound(), fps: 24, env: env(10, -60, [[1, 2], [2.3, 3], [5, 5.05]]) }]), [[1, 3]])
  })

  test('a noisy floor raises the threshold', () => {
    near(speechRegions([{ audio: sound(), fps: 24, env: env(10, -30, [[3, 4]], -10) }]), [[3, 4]])
  })

  test('a muted or silent sound ducks nothing', () => {
    expect(speechRegions([{ audio: sound(), fps: 24, env: env(10, -90, []) }])).toEqual([])
    expect(speechRegions([{ audio: sound({ volume: 0 }), fps: 24, env: env(10, -60, [[2, 4]]) }])).toEqual([])
  })

  test('two sounds merge into one list', () => {
    const a = { audio: sound(), fps: 24, env: env(10, -60, [[1, 2]]) }
    const b = { audio: sound({ clipId: 'W' }), fps: 24, env: env(10, -60, [[5, 6]]) }
    near(speechRegions([a, b]), [[1, 2], [5, 6]])
  })
})

describe('duckPoints', () => {
  const music = (extra: Partial<MovieClip> = {}): MovieClip => ({ id: 'M', assetId: 'm', startSec: 0, inSec: 0, outSec: 20, volume: 1, ...extra })
  const k = 10 ** (-12 / 20)

  test('duck points ramp down before and up after, at the reduction', () => {
    const got = duckPoints(music(), [{ startSec: 2, endSec: 4 }], 12)!
    expect(got.map((p) => [+p.atSec.toFixed(6), +p.gain.toFixed(6), p.duck])).toEqual([
      [2 - DUCK_DOWN_SEC, 1, true], [2, +k.toFixed(6), true], [4, +k.toFixed(6), true], [4 + DUCK_UP_SEC, 1, true],
    ])
  })

  test('duck points are in the music clip\'s media time and at its level', () => {
    const got = duckPoints(music({ startSec: 5, inSec: 10, volume: 0.5 }), [{ startSec: 6, endSec: 7 }], 6)!
    expect(got.map((p) => +p.atSec.toFixed(6))).toEqual([11 - DUCK_DOWN_SEC, 11, 12, 12 + DUCK_UP_SEC])
    expect(got[0].gain).toBe(0.5)
    expect(got[1].gain).toBeCloseTo(0.5 * 10 ** (-6 / 20), 12)
  })

  test('hand-made points are kept, old duck points replaced', () => {
    const got = duckPoints(music({ volumePoints: [{ atSec: 3, gain: 0.9, duck: true }, { atSec: 8, gain: 0.5 }] }), [{ startSec: 12, endSec: 13 }], 12)!
    expect(got.filter((p) => !p.duck)).toEqual([{ atSec: 8, gain: 0.5 }])
    expect(got.filter((p) => p.duck).map((p) => +p.atSec.toFixed(6))).toEqual([12 - DUCK_DOWN_SEC, 12, 13, 13 + DUCK_UP_SEC])
  })

  test('regions close together share one dip', () => {
    const got = duckPoints(music(), [{ startSec: 2, endSec: 3 }, { startSec: 3.3, endSec: 4 }], 12)!
    expect(got.map((p) => +p.atSec.toFixed(6))).toEqual([2 - DUCK_DOWN_SEC, 2, 4, 4 + DUCK_UP_SEC])
  })

  test('regions outside the music clip give no points', () => {
    expect(duckPoints(music({ startSec: 10, outSec: 5 }), [{ startSec: 2, endSec: 4 }], 12)).toBeUndefined()
  })
})

describe('what ducking listens to', () => {
  const project = (): MovieProject => relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [
      { id: 'v', kind: 'video', source: 'gallery', path: '/v.mp4', filename: 'v.mp4', durationSec: 10, hasAudio: true },
      { id: 'm', kind: 'audio', source: 'imported', path: '/m.mp3', filename: 'm.mp3', durationSec: 30, hasAudio: true },
      { id: 't', kind: 'audio', source: 'recorded', path: '/t.wav', filename: 't.wav', durationSec: 3, hasAudio: true },
    ],
    tracks: [
      { id: 'video', kind: 'video', clips: [{ id: 'A', assetId: 'v', startSec: 0, inSec: 0, outSec: 4, volume: 1 }] },
      { id: 'cs', kind: 'audio', role: 'clip-sound', clips: [] },
      { id: 'mu', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 'm', startSec: 0, inSec: 0, outSec: 30, volume: 1, ducking: { on: true, listensTo: ['voice', 'clip-sound'], reduceDb: 12 } }] },
      { id: 'vo', kind: 'audio', role: 'voice', clips: [{ id: 'T', assetId: 't', startSec: 1, inSec: 0, outSec: 3, volume: 1 }] },
    ],
  })

  test("clip-sound listens to the clips' own sound and the Clip sound track; voice to Voice", () => {
    const plan = buildPlan(project())
    expect(duckInputs(plan, ['clip-sound']).map((a) => a.clipId)).toEqual(['A'])
    expect(duckInputs(plan, ['voice']).map((a) => a.clipId)).toEqual(['T'])
    expect(duckInputs(plan, ['voice', 'clip-sound']).map((a) => a.clipId).sort()).toEqual(['A', 'T'])
  })

  test("a retimed clip's stand-in sound is never listened to (part 7 review: it would duck at the wrong times)", () => {
    const plan = buildPlan(project())
    plan.audio = plan.audio.map((x) => (x.clipId === 'A' ? { ...x, rate: 2, standIn: true as const } : x))
    expect(duckInputs(plan, ['clip-sound'])).toEqual([])
  })

  test('the signature follows what is listened to, not the music\'s own points', () => {
    const p = project()
    const s = duckSignature(p)
    const withPoints = { ...p, tracks: p.tracks.map((t) => (t.id === 'mu' ? { ...t, clips: [{ ...t.clips[0], volumePoints: [{ atSec: 1, gain: 0.3, duck: true as const }] }] } : t)) }
    expect(duckSignature(withPoints)).toBe(s)
    const moved = { ...p, tracks: p.tracks.map((t) => (t.id === 'vo' ? { ...t, clips: [{ ...t.clips[0], startSec: 2 }] } : t)) }
    expect(duckSignature(moved)).not.toBe(s)
  })
})
