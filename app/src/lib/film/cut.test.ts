import { describe, expect, test } from 'vitest'
import type { MovieAsset, MovieProject } from '@/types/movie'
import { relayoutVideo, setTitle, splitAt, textTrack, trimEdge, videoTrack } from '@/lib/video-edit/timeline'
import { trayShots } from '@/lib/video-edit/film-cut'
import { DEFAULT_TITLE } from '@/lib/video-edit/title'
import { checkCutRequest, cutFiles, makeCut, updateCut, type CutRequest, type CutShot } from './cut'

const LEN: Record<string, number> = {}
let n = 0
/** A take's asset as the route would probe it: 5 s unless the test says otherwise. */
const assetOf = (file: string): MovieAsset => ({
  id: `as${++n}`, kind: 'video', source: 'gallery', path: `/out/${file}`, filename: file.split('/').pop()!,
  durationSec: LEN[file] ?? 5, width: 1280, height: 720, hasAudio: true,
})
const empty = (): MovieProject => ({
  version: 2, id: 'p', name: 'x', createdAt: '', modifiedAt: '', settings: { width: 1280, height: 720, fps: 24, shape: '16:9' }, assets: [],
  tracks: [{ id: 'v', kind: 'video', clips: [] }, { id: 's', kind: 'audio', role: 'clip-sound', clips: [] }],
})
const shot = (node: string, index: number, takes: string[], picked = takes[0], more: Partial<CutShot> = {}): CutShot => ({
  node, name: `Shot ${node}`, index, picked, takes: takes.map((id) => ({ id, file: `video/H3/${id}.mp4` })), ...more,
})
const req = (shots: CutShot[], shape: CutRequest['shape'] = '16:9'): CutRequest => ({ name: 'The Lighthouse Keeper', shape, shots })
/** The video track as `<take id>` per clip, from the clip's asset path. */
const order = (p: MovieProject) => videoTrack(p).clips.map((c) => p.assets.find((a) => a.id === c.assetId)!.path.replace(/^.*\/(\w+)\.mp4$/, '$1'))
const clipOf = (p: MovieProject, take: string) => videoTrack(p).clips.find((c) => p.assets.find((a) => a.id === c.assetId)!.path.endsWith(`/${take}.mp4`))!

describe('updateCut: takes that changed under the cut (review findings 1 and 2)', () => {
  test('a take Raccoon lost, uploaded again: its asset points at the new file, keeps its id, and its clip fits the new length', () => {
    const p = makeCut(empty(), req([shot('A', 1, ['a1']), shot('B', 2, ['b1'])]), assetOf)
    const id = p.assets.find((a) => a.shot?.id === 'a1')!.id
    LEN['film/uploads/u1.mp4'] = 3
    const u = updateCut(p, req([{ ...shot('A', 1, ['a1']), takes: [{ id: 'a1', file: 'film/uploads/u1.mp4' }] }, shot('B', 2, ['b1'])]), assetOf)
    const a = u.assets.find((x) => x.shot?.id === 'a1')!
    expect([a.id, a.path, a.durationSec]).toEqual([id, '/out/film/uploads/u1.mp4', 3])
    expect(videoTrack(u).clips[0]).toMatchObject({ assetId: id, outSec: 3 })
  })
  test('the picked take deleted on the map and another picked: the clip moves to it, the gone take is no longer picked', () => {
    const p = makeCut(empty(), req([shot('A', 1, ['a1', 'a2'], 'a1')]), assetOf)
    const u = updateCut(p, req([shot('A', 1, ['a2'], 'a2')]), assetOf)
    expect(order(u)).toEqual(['a2'])
    expect(u.assets.find((a) => a.shot?.id === 'a1')!.shot).toMatchObject({ picked: false, gone: true })
  })
})

describe('light editor minors', () => {
  test('a shot that left the path and comes back is cut in again (minor 8)', () => {
    const p = makeCut(empty(), req([shot('A', 1, ['a1']), shot('B', 2, ['b1'])]), assetOf)
    const left = updateCut(p, req([shot('A', 1, ['a1'])]), assetOf)
    expect(order(left)).toEqual(['a1'])
    expect(order(updateCut(left, req([shot('A', 1, ['a1']), shot('B', 2, ['b1'])]), assetOf))).toEqual(['a1', 'b1'])
  })
  test('a shot off the path keeps its pick: the tray shows the take that was cut (minor 9)', () => {
    const p = makeCut(empty(), req([shot('A', 1, ['a1']), shot('B', 2, ['b1', 'b2'], 'b2')]), assetOf)
    expect(trayShots(updateCut(p, req([shot('A', 1, ['a1'])]), assetOf)).map((a) => a.shot!.id)).toEqual(['b2'])
  })
  test('the out the cut set fits a take shorter than the hand-off (minor 12)', () => {
    const p = makeCut(empty(), req([shot('A', 1, ['a1'], 'a1', { outSec: 8 })]), assetOf)
    expect(p.assets[0].shot!.autoOut).toBe(5)
  })
})

describe('sound dips at joins (story-map joins §6)', () => {
  const dip = { soundIn: 0.15, soundOut: 0.15 }
  test('makeCut gives the picked clip the shot\'s sound fades and remembers them on the shot', () => {
    const p = makeCut(empty(), req([shot('A', 1, ['a1'], 'a1', { soundOut: 0.15 }), shot('B', 2, ['b1'], 'b1', { soundIn: 0.15 })]), assetOf)
    expect(clipOf(p, 'a1')).toMatchObject({ fadeOutSec: 0.15 })
    expect(clipOf(p, 'a1').fadeInSec).toBeUndefined()
    expect(clipOf(p, 'b1')).toMatchObject({ fadeInSec: 0.15 })
    expect(p.assets.find((a) => a.shot?.id === 'b1')!.shot).toMatchObject({ soundIn: 0.15 })
  })
  test('updateCut moves a fade the cut set, and keeps one the patron set', () => {
    let p = makeCut(empty(), req([shot('A', 1, ['a1'], 'a1', dip), shot('B', 2, ['b1'], 'b1', dip)]), assetOf)
    const b = clipOf(p, 'b1').id
    p = { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === b ? { ...c, fadeOutSec: 0.8 } : c)) })) }
    p = updateCut(p, req([shot('A', 1, ['a1']), shot('B', 2, ['b1'], 'b1', { soundIn: 0.3, soundOut: 0.15 })]), assetOf)
    expect(clipOf(p, 'a1').fadeInSec).toBeUndefined()
    expect(clipOf(p, 'a1').fadeOutSec).toBeUndefined()
    expect(clipOf(p, 'b1')).toMatchObject({ fadeInSec: 0.3, fadeOutSec: 0.8 })
  })
  test('a new shot on the path comes in with its fades', () => {
    const p = updateCut(makeCut(empty(), req([shot('A', 1, ['a1'])]), assetOf), req([shot('A', 1, ['a1']), shot('B', 2, ['b1'], 'b1', dip)]), assetOf)
    expect(clipOf(p, 'b1')).toMatchObject({ fadeInSec: 0.15, fadeOutSec: 0.15 })
  })
  test('checkCutRequest refuses a fade outside 0–1 s', () => {
    for (const soundIn of [0, 2, 'a']) expect(typeof checkCutRequest(req([shot('A', 1, ['a1'], 'a1', { soundIn } as never)]))).toBe('string')
    expect(typeof checkCutRequest(req([shot('A', 1, ['a1'], 'a1', { soundOut: 1.5 })]))).toBe('string')
    expect(typeof checkCutRequest(req([shot('A', 1, ['a1'], 'a1', dip)]))).toBe('object')
  })
})

describe('checkCutRequest', () => {
  test('refuses what is not a cut, and a file outside the output folder', () => {
    expect(typeof checkCutRequest({})).toBe('string')
    expect(typeof checkCutRequest(req([{ ...shot('A', 1, ['a1']), takes: [{ id: 'a1', file: '../secret.mp4' }] }]))).toBe('string')
    expect(typeof checkCutRequest(req([shot('A', 1, ['a1'], 'a1', { color: 'pink' })]))).toBe('string')
  })
  test('accepts a two-shot cut', () => {
    const ok = checkCutRequest(req([shot('A', 1, ['a1', 'a2']), shot('B', 2, ['b1'], 'b1', { chapter: 'Arrival', color: 'blue', after: 'A', outSec: 2 })]))
    expect(typeof ok).toBe('object')
    expect(cutFiles(ok as CutRequest)).toEqual(['video/H3/a1.mp4', 'video/H3/a2.mp4', 'video/H3/b1.mp4'])
  })
})

describe('makeCut', () => {
  test('one clip per shot on its picked take, cut at the hand-off; every take an asset that knows its shot', () => {
    const p = makeCut(empty(), req([shot('A', 1, ['a1', 'a2'], 'a2', { outSec: 3.5 }), shot('B', 2, ['b1'])], '9:16'), assetOf)
    expect(order(p)).toEqual(['a2', 'b1'])
    expect(clipOf(p, 'a2')).toMatchObject({ inSec: 0, outSec: 3.5 })
    expect(p.assets).toHaveLength(3)
    expect(p.assets.find((a) => a.path.endsWith('a2.mp4'))!.shot).toMatchObject({ node: 'A', id: 'a2', take: 2, takes: 2, picked: true, autoOut: 3.5, index: 1 })
    expect(p.settings).toEqual({ width: 720, height: 1280, fps: 24, shape: '9:16' })
    expect(p.name).toBe('The Lighthouse Keeper')
  })
})

describe('updateCut (spec §4.5)', () => {
  const base = () => makeCut(empty(), req([shot('A', 1, ['a1'], 'a1', { outSec: 3.5 }), shot('B', 2, ['b1']), shot('C', 3, ['c1'])]), assetOf)

  test('a new pick swaps the take and keeps the trim, clamped to the new take', () => {
    LEN['video/H3/b2.mp4'] = 3
    let p = base()
    const b = clipOf(p, 'b1')
    p = trimEdge(trimEdge(p, b.id, 'start', 1, 5)!, b.id, 'end', -1, 5)!
    p = updateCut(p, req([shot('A', 1, ['a1'], 'a1', { outSec: 3.5 }), shot('B', 2, ['b1', 'b2'], 'b2'), shot('C', 3, ['c1'])]), assetOf)
    expect(order(p)).toEqual(['a1', 'b2', 'c1'])
    expect(clipOf(p, 'b2')).toMatchObject({ inSec: 1, outSec: 3 })
    expect(p.assets.find((a) => a.path.endsWith('b1.mp4'))!.shot!.picked).toBe(false)
  })

  test('a new shot goes after its path neighbour', () => {
    const p = updateCut(base(), req([shot('A', 1, ['a1']), shot('B', 2, ['b1']), shot('D', 3, ['d1']), shot('C', 4, ['c1'])]), assetOf)
    expect(order(p)).toEqual(['a1', 'b1', 'd1', 'c1'])
    expect(p.assets.find((a) => a.path.endsWith('c1.mp4'))!.shot!.index).toBe(4)
  })

  test('a shot that left the path goes off the track, its assets kept', () => {
    const p = updateCut(base(), req([shot('A', 1, ['a1']), shot('C', 2, ['c1'])]), assetOf)
    expect(order(p)).toEqual(['a1', 'c1'])
    const b = p.assets.find((a) => a.path.endsWith('b1.mp4'))!
    expect(b.shot!.index).toBeUndefined()
  })

  test("the patron's order wins over the map's", () => {
    let p = base()
    const t = videoTrack(p)
    p = relayoutVideo({ ...p, tracks: p.tracks.map((x) => (x === t ? { ...x, clips: [t.clips[2], t.clips[0], t.clips[1]] } : x)) })
    p = updateCut(p, req([shot('A', 1, ['a1'], 'a1', { outSec: 3.5 }), shot('B', 2, ['b1']), shot('C', 3, ['c1'])]), assetOf)
    expect(order(p)).toEqual(['c1', 'a1', 'b1'])
  })

  test('an automatic out follows the hand-off; one the patron trimmed does not', () => {
    let p = updateCut(base(), req([shot('A', 1, ['a1'], 'a1', { outSec: 4 }), shot('B', 2, ['b1']), shot('C', 3, ['c1'])]), assetOf)
    expect(clipOf(p, 'a1').outSec).toBe(4)
    p = trimEdge(p, clipOf(p, 'a1').id, 'end', -1, 5)!
    p = updateCut(p, req([shot('A', 1, ['a1'], 'a1', { outSec: 4.5 }), shot('B', 2, ['b1']), shot('C', 3, ['c1'])]), assetOf)
    expect(clipOf(p, 'a1').outSec).toBe(3)
  })

  test('both halves of a cut shot follow a new pick', () => {
    let p = base()
    p = splitAt(p, 1, () => 'half')!
    p = updateCut(p, req([shot('A', 1, ['a1', 'a2'], 'a2', { outSec: 3.5 }), shot('B', 2, ['b1']), shot('C', 3, ['c1'])]), assetOf)
    expect(order(p)).toEqual(['a2', 'a2', 'b1', 'c1'])
  })
})

describe('trims (Film Studio cut round)', () => {
  test('an out that is not on a frame still follows the map', () => {
    let p = makeCut(empty(), req([shot('A', 1, ['a1'], 'a1', { outSec: 3.4567 }), shot('B', 2, ['b1'])]), assetOf)
    p = updateCut(p, req([shot('A', 1, ['a1'], 'a1', { outSec: 4.25 }), shot('B', 2, ['b1'])]), assetOf)
    expect(clipOf(p, 'a1').outSec).toBe(4.25)
  })
  test('a take whose length is not whole frames: its whole-take out follows a new trim', () => {
    LEN['video/H3/f1.mp4'] = 5.03
    let p = makeCut(empty(), req([shot('F', 1, ['f1'])]), assetOf)
    p = updateCut(p, req([shot('F', 1, ['f1'], 'f1', { outSec: 4 })]), assetOf)
    expect(clipOf(p, 'f1').outSec).toBe(4)
  })
  test('the clip starts at the trim’s in; an update moves an in the cut set, not one the patron set, and a cleared trim starts at 0', () => {
    let p = makeCut(empty(), req([shot('A', 1, ['a1'], 'a1', { inSec: 0.8, outSec: 4.5 }), shot('B', 2, ['b1'], 'b1', { inSec: 1 })]), assetOf)
    expect(clipOf(p, 'a1').inSec).toBe(19 / 24)
    expect(p.assets.find((a) => a.shot?.id === 'a1')!.shot).toMatchObject({ autoIn: 0.8, autoOut: 4.5 })
    p = trimEdge(p, clipOf(p, 'b1').id, 'start', 0.5, 5)!
    p = updateCut(p, req([shot('A', 1, ['a1'], 'a1', { inSec: 1.2, outSec: 4.5 }), shot('B', 2, ['b1'], 'b1', { inSec: 0.4 })]), assetOf)
    expect(clipOf(p, 'a1').inSec).toBe(29 / 24)
    expect(clipOf(p, 'b1').inSec).toBe(1.5)
    p = updateCut(p, req([shot('A', 1, ['a1'], 'a1', { outSec: 4.5 }), shot('B', 2, ['b1'])]), assetOf)
    expect(clipOf(p, 'a1').inSec).toBe(0)
  })
  test('checkCutRequest refuses an in at or past the out', () => {
    expect(typeof checkCutRequest(req([shot('A', 1, ['a1'], 'a1', { inSec: 2, outSec: 2 })]))).toBe('string')
    expect(typeof checkCutRequest(req([shot('A', 1, ['a1'], 'a1', { inSec: -1 })]))).toBe('string')
    expect(typeof checkCutRequest(req([shot('A', 1, ['a1'], 'a1', { inSec: 0.8, outSec: 4 })]))).toBe('object')
  })
})

describe('titles (Film Studio cut round)', () => {
  const two = () => [shot('A', 1, ['a1'], 'a1', { outSec: 4 }), shot('B', 2, ['b1'])]
  const texts = (p: MovieProject) => textTrack(p)!.clips.map((c) => c.title!.text)

  test('makeCut puts a title on its shot’s first clip, linked to it, with the title look and fades', () => {
    const p = makeCut(empty(), { ...req(two()), titles: [{ node: 'B', text: 'Ten years later', atSec: 0.5, lengthSec: 3, place: 'top' }] }, assetOf)
    expect(textTrack(p)!.clips).toEqual([expect.objectContaining({
      startSec: 4.5, inSec: 0, outSec: 3, linkedTo: clipOf(p, 'b1').id, fadeInSec: 0.5, fadeOutSec: 0.5,
      title: { ...DEFAULT_TITLE, text: 'Ten years later', place: 'top' },
    })])
  })

  test('updateCut with titles replaces the ones it set and leaves the patron’s; without titles it leaves them all', () => {
    let p = makeCut(empty(), { ...req(two()), titles: [{ node: 'A', text: 'One', atSec: 0, lengthSec: 2 }, { node: 'B', text: 'Two', atSec: 1, lengthSec: 2 }] }, assetOf)
    p = setTitle(p, textTrack(p)!.clips.find((c) => c.title!.text === 'Two')!.id, { text: 'Two!' })!
    p = updateCut(p, req(two()), assetOf)
    expect(texts(p)).toEqual(['One', 'Two!'])
    p = updateCut(p, { ...req(two()), titles: [{ node: 'A', text: 'Uno', atSec: 0, lengthSec: 2 }] }, assetOf)
    expect(texts(p)).toEqual(['Uno', 'Two!'])
    expect(textTrack(p)!.clips[1].filmTitle).toBeUndefined()
  })

  test('a title the patron changed stands for the one asked for: sent again it is not placed twice (review 1)', () => {
    const asked = [{ node: 'A', text: 'One', atSec: 0, lengthSec: 2 }, { node: 'B', text: 'Two', atSec: 1, lengthSec: 2 }]
    let p = makeCut(empty(), { ...req(two()), titles: asked }, assetOf)
    const one = textTrack(p)!.clips.find((c) => c.title!.text === 'One')!
    p = setTitle(p, one.id, { size: 14 })!
    p = { ...p, tracks: p.tracks.map((t) => (t.kind === 'text' ? { ...t, clips: t.clips.map((c) => (c.title!.text === 'Two' ? { ...c, startSec: c.startSec + 0.5 } : c)) } : t)) }
    p = updateCut(p, { ...req(two()), titles: [...asked, { node: 'B', text: 'Three', atSec: 0, lengthSec: 1 }] }, assetOf)
    expect(textTrack(p)!.clips.map((c) => [c.title!.text, c.title!.size, c.startSec])).toEqual([['One', 14, 0], ['Three', DEFAULT_TITLE.size, 4], ['Two', DEFAULT_TITLE.size, 5.5]])
    // No longer asked for: the untouched one goes, the patron's stays as theirs.
    p = updateCut(p, { ...req(two()), titles: [] }, assetOf)
    expect(textTrack(p)!.clips.map((c) => [c.title!.text, !!c.filmTitle])).toEqual([['One', false], ['Two', false]])
  })

  test('a title moves with its clip, and still counts as the cut’s', () => {
    let p = makeCut(empty(), { ...req(two()), titles: [{ node: 'B', text: 'Two', atSec: 1, lengthSec: 2 }] }, assetOf)
    const t = videoTrack(p)
    p = relayoutVideo({ ...p, tracks: p.tracks.map((x) => (x === t ? { ...x, clips: [t.clips[1], t.clips[0]] } : x)) }, p)
    expect(textTrack(p)!.clips[0].startSec).toBe(1)
    p = updateCut(p, { ...req(two()), titles: [{ node: 'B', text: 'Deux', atSec: 1, lengthSec: 2 }] }, assetOf)
    expect(textTrack(p)!.clips.map((c) => [c.title!.text, c.startSec])).toEqual([['Deux', 1]])
  })

  test('checkCutRequest takes titles on shots of the cut only', () => {
    const t = (x: object) => checkCutRequest({ ...req([shot('A', 1, ['a1'])]), titles: [{ node: 'A', text: 'Hi', atSec: 0, lengthSec: 2, ...x }] })
    expect(typeof t({ place: 'bottom', size: 12, font: 'mono' })).toBe('object')
    for (const bad of [{ node: 'Z' }, { text: ' ' }, { lengthSec: 0 }, { atSec: -1 }, { place: 'centre' }, { size: 40 }, { font: 'comic' }]) expect(typeof t(bad)).toBe('string')
  })
})
