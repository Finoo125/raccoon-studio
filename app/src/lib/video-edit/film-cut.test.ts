import { describe, expect, test } from 'vitest'
import type { MovieAsset, MovieProject } from '@/types/movie'
import { makeCut, type CutShot } from '@/lib/film/cut'
import { splitAt, videoTrack } from './timeline'
import { chapterBands, cutNear, jointsOf, wholeTake, otherTakes, putBackIndex, putBackLength, shotLabel, stripBox, swapTake, trayShots } from './film-cut'
import { clampZoom } from './timeline'

const LEN: Record<string, number> = { 'video/H3/a2.mp4': 3 }
let n = 0
const assetOf = (file: string): MovieAsset => ({
  id: `as${++n}`, kind: 'video', source: 'gallery', path: `/out/${file}`, filename: file.split('/').pop()!,
  durationSec: LEN[file] ?? 5, hasAudio: true,
})
const empty = (): MovieProject => ({
  version: 2, id: 'p', name: 'x', createdAt: '', modifiedAt: '', settings: { width: 1280, height: 720, fps: 24, shape: '16:9' }, assets: [],
  tracks: [{ id: 'v', kind: 'video', clips: [] }, { id: 's', kind: 'audio', role: 'clip-sound', clips: [] }],
})
const shot = (node: string, index: number, takes: string[], more: Partial<CutShot> = {}): CutShot => ({
  node, name: `Shot ${node}`, index, picked: takes[0], takes: takes.map((id) => ({ id, file: `video/H3/${id}.mp4` })), ...more,
})
/** A, B (continues A) in chapter Arrival; C in Storm. A has two takes. */
const film = () => makeCut(empty(), {
  name: 'F', shape: '16:9', shots: [
    shot('A', 1, ['a1', 'a2'], { chapter: 'Arrival', color: 'blue' }),
    shot('B', 2, ['b1'], { chapter: 'Arrival', color: 'blue', after: 'A', outSec: 4 }),
    shot('C', 3, ['c1'], { chapter: 'Storm', color: 'red' }),
  ],
}, assetOf)
const clips = (p: MovieProject) => videoTrack(p).clips
const assetIdOf = (p: MovieProject, take: string) => p.assets.find((a) => a.shot?.id === take)!.id
const remove = (p: MovieProject, i: number): MovieProject => ({ ...p, tracks: p.tracks.map((t) => (t.kind === 'video' ? { ...t, clips: t.clips.filter((_, k) => k !== i) } : t)) })

describe('shotLabel', () => {
  test('number and name, the name alone off the path, the file name for other assets', () => {
    const p = film()
    expect(shotLabel(p.assets[0])).toBe('1 · Shot A')
    expect(shotLabel({ ...p.assets[0], shot: { ...p.assets[0].shot!, index: undefined } })).toBe('Shot A')
    expect(shotLabel({ ...p.assets[0], shot: undefined, filename: 'sunset.mp4' })).toBe('sunset')
    expect(shotLabel(undefined)).toBe('')
  })
})

describe('chapterBands', () => {
  test('neighbouring clips of one chapter make one band', () => {
    expect(chapterBands(film())).toEqual([
      { chapter: 'Arrival', color: 'blue', startSec: 0, endSec: 9 },
      { chapter: 'Storm', color: 'red', startSec: 9, endSec: 14 },
    ])
  })
})

describe('jointsOf', () => {
  test('one joint between each two clips; continued when the right shot continues the left', () => {
    const j = jointsOf(film())
    expect(j.map((x) => [x.atSec, x.continued])).toEqual([[5, true], [9, false]])
  })
  test('a single clip has no joint', () => {
    expect(jointsOf(remove(remove(film(), 2), 1))).toEqual([])
  })
})

describe('the tray', () => {
  test('a shot with no clip on the track shows its picked take, and goes back after its path neighbour', () => {
    const p = remove(film(), 1)
    expect(trayShots(p).map((a) => a.shot!.id)).toEqual(['b1'])
    expect(putBackIndex(p, 'B')).toBe(1)
    expect(putBackIndex(remove(p, 0), 'B')).toBe(0)
  })
})

describe('takes', () => {
  test("the clip's shot's takes in order", () => {
    const p = film()
    expect(otherTakes(p, clips(p)[0].id).map((a) => a.shot!.take)).toEqual([1, 2])
  })
  test('a take gone from the map is not offered, unless the clip still plays it', () => {
    const p = film()
    const gone = (q: MovieProject, take: number) => ({ ...q, assets: q.assets.map((a) => (a.shot?.take === take ? { ...a, shot: { ...a.shot, picked: false, gone: true } } : a)) })
    expect(otherTakes(gone(p, 2), clips(p)[0].id).map((a) => a.shot!.take)).toEqual([1])
    expect(otherTakes(gone(p, 1), clips(p)[0].id).map((a) => a.shot!.take)).toEqual([1, 2])
  })
  test('swapping a take keeps the trim, clamped to the new take, and only on the clicked half', () => {
    let p = film()
    p = splitAt(p, 2, () => 'half')!
    const [left, right] = clips(p)
    const q = swapTake(p, right.id, assetIdOf(p, 'a2'))!
    expect(clips(q)[0]).toMatchObject({ id: left.id, assetId: left.assetId })
    expect(clips(q)[1]).toMatchObject({ assetId: assetIdOf(p, 'a2'), inSec: 2, outSec: 3 })
  })
})

describe('stripBox', () => {
  test('the whole-take strip sized and shifted so the clip shows its used part', () => {
    const p = film()
    const c = { ...clips(p)[0], inSec: 1, outSec: 3 }
    expect(stripBox(c, p.assets[0], 100)).toEqual({ width: 250, left: -50 })
  })
})

describe('cutNear (↑ ↓)', () => {
  test('the previous or next cut, the start and end of the film included', () => {
    const p = film()
    expect(cutNear(p, 6, 1)).toBe(9)
    expect(cutNear(p, 9, 1)).toBe(14)
    expect(cutNear(p, 14, 1)).toBe(14)
    expect(cutNear(p, 6, -1)).toBe(5)
    expect(cutNear(p, 5, -1)).toBe(0)
    expect(cutNear(p, 0, -1)).toBe(0)
  })
})

describe('wholeTake', () => {
  test('the clip plays its whole take again; null when it already does', () => {
    const p = film()
    const b = clips(p)[1]
    expect(clips(wholeTake(p, b.id)!)[1]).toMatchObject({ inSec: 0, outSec: 5 })
    expect(wholeTake(p, clips(p)[0].id)).toBeNull()
  })
})

describe('light editor minors', () => {
  const a = (durationSec: number, autoOut?: number) => ({ durationSec, shot: autoOut === undefined ? undefined : { autoOut } }) as unknown as MovieAsset
  test('a shot put back plays to the out the cut gave it, within its take (minor 9)', () => {
    expect(putBackLength(a(5, 3))).toBe(3)
    expect(putBackLength(a(5))).toBe(5)
    expect(putBackLength(a(5, 8))).toBe(5)
  })
  test('the zoom goes low enough to fit a 10 minute film (minor 10)', () => {
    expect(clampZoom(1500 / 600)).toBe(2.5)
    expect(clampZoom(0.1)).toBe(1)
    expect(clampZoom(900)).toBe(400)
  })
})
