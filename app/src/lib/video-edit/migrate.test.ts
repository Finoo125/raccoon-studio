import { describe, expect, test } from 'vitest'
import { migrateProject } from './migrate'
import type { MovieProject } from '@/types/movie'

const asset = (id: string) => ({
  id, kind: 'video' as const, source: 'gallery' as const, path: `/out/${id}.mp4`, filename: `${id}.mp4`,
  durationSec: 10, width: 800, height: 544, hasAudio: true,
})
const clip = (id: string, startSec: number, len: number, extra: Record<string, unknown> = {}) => ({
  id, assetId: 'a', startSec, inSec: 0, outSec: len, volume: 1, ...extra,
})

/** A v1 document as Movie Maker saved it: no version, V1 + V2 + A1, crossfades as overlaps. */
function v1(tracks: { kind: 'video' | 'audio'; clips: ReturnType<typeof clip>[] }[], size = { width: 1280, height: 720 }) {
  return {
    id: 'p1', name: 'Old', createdAt: '2026-01-01T00:00:00Z', modifiedAt: '2026-01-01T00:00:00Z',
    settings: { ...size, fps: 24 },
    assets: [asset('a')],
    tracks: tracks.map((t, i) => ({ id: `t${i}`, ...t })),
  }
}

const videoStarts = (p: MovieProject) =>
  p.tracks.find((t) => t.kind === 'video')!.clips.map((c) => [c.id, c.startSec])

describe('migrateProject', () => {
  test('a v1 project becomes v2 with one video track', () => {
    const { project } = migrateProject(v1([{ kind: 'video', clips: [] }, { kind: 'video', clips: [] }, { kind: 'audio', clips: [] }]))
    expect(project.version).toBe(2)
    expect(project.tracks.filter((t) => t.kind === 'video')).toHaveLength(1)
  })

  test('v1 crossfadeWithPrevious becomes a fade transition', () => {
    const { project } = migrateProject(v1([
      { kind: 'video', clips: [clip('A', 0, 4), clip('B', 3.5, 4, { crossfadeWithPrevious: 0.5 })] },
    ]))
    const b = project.tracks[0].clips.find((c) => c.id === 'B')!
    expect(b.transitionIn).toEqual({ kind: 'fade', durationSec: 0.5 })
    expect(b.startSec).toBe(3.5)
    expect('crossfadeWithPrevious' in b).toBe(false)
  })

  test('v2-track clips fill gaps on the first track, the rest go to the end', () => {
    const { project, notices } = migrateProject(v1([
      { kind: 'video', clips: [clip('A', 0, 4), clip('B', 6, 4)] },
      { kind: 'video', clips: [clip('V2a', 4.2, 1.6), clip('V2b', 1, 2)] },
    ]))
    expect(videoStarts(project).map(([id]) => id)).toEqual(['A', 'V2a', 'B', 'V2b'])
    expect(notices).toHaveLength(1)
  })

  test('gaps on the video track are closed, order kept', () => {
    const { project } = migrateProject(v1([
      { kind: 'video', clips: [clip('B', 5, 4), clip('A', 0, 4), clip('C', 12, 4)] },
    ]))
    expect(videoStarts(project)).toEqual([['A', 0], ['B', 4], ['C', 8]])
  })

  test('a v1 audio track becomes a music track', () => {
    const { project } = migrateProject(v1([{ kind: 'video', clips: [] }, { kind: 'audio', clips: [clip('M', 2, 5)] }]))
    const audio = project.tracks.filter((t) => t.kind === 'audio')
    expect(audio).toHaveLength(1)
    expect(audio[0].role).toBe('music')
    expect(audio[0].clips[0].startSec).toBe(2)
  })

  test('shape is derived from the v1 size', () => {
    expect(migrateProject(v1([{ kind: 'video', clips: [] }])).project.settings.shape).toBe('16:9')
    expect(migrateProject(v1([{ kind: 'video', clips: [] }], { width: 1000, height: 1000 })).project.settings.shape).toBe('1:1')
    expect(migrateProject(v1([{ kind: 'video', clips: [] }], { width: 720, height: 1280 })).project.settings.shape).toBe('9:16')
  })

  test('a v2 project passes through unchanged', () => {
    const { project: once } = migrateProject(v1([{ kind: 'video', clips: [clip('A', 0, 4)] }]))
    const copy = JSON.parse(JSON.stringify(once))
    const { project, notices } = migrateProject(copy)
    expect(project).toEqual(once)
    expect(notices).toEqual([])
  })

  test('a Director-assembled v1 project migrates without notices', () => {
    const { project, notices } = migrateProject(v1([
      { kind: 'video', clips: [clip('A', 0, 4), clip('B', 4, 5), clip('C', 9, 4)] },
      { kind: 'video', clips: [] },
      { kind: 'audio', clips: [] },
    ]))
    expect(notices).toEqual([])
    expect(videoStarts(project)).toEqual([['A', 0], ['B', 4], ['C', 9]])
  })

  test('garbage is refused', () => {
    expect(() => migrateProject({ id: 'x' })).toThrow(/project/i)
  })

  // Review minor 2, re-graded: a v2 file from a bundle or the Director is input like any other.
  const v2 = (tracks: unknown[]) => ({ ...v1([]), version: 2, settings: { width: 1280, height: 720, fps: 24, shape: '16:9' }, tracks })

  test('a shared file cannot put text where ffmpeg reads a number (frame rate, shape, clip times)', () => {
    const ok = v2([{ id: 'v', kind: 'video', clips: [clip('A', 0, 4)] }])
    expect(migrateProject(ok).project.settings.fps).toBe(24)
    const evil = '24,drawtext=text=x[v];movie=/etc/passwd'
    expect(() => migrateProject({ ...ok, settings: { ...ok.settings, fps: evil } })).toThrow(/project/i)
    // A plain number outside the editor's rates (old Director projects, hand edits) snaps instead of locking the project out.
    expect(migrateProject({ ...ok, settings: { ...ok.settings, fps: 23.976 } }).project.settings.fps).toBe(24)
    expect(migrateProject({ ...ok, settings: { ...ok.settings, fps: 60 } }).project.settings.fps).toBe(36)
    expect(() => migrateProject({ ...ok, settings: { ...ok.settings, fps: NaN } })).toThrow(/project/i)
    expect(() => migrateProject({ ...ok, settings: { ...ok.settings, shape: '2:1' } })).toThrow(/shape/i)
    expect(() => migrateProject({ ...ok, settings: { ...ok.settings, width: '1280' } })).toThrow(/project/i)
    expect(() => migrateProject(v2([{ id: 'v', kind: 'video', clips: [clip('A', 0, 4, { inSec: evil })] }]))).toThrow(/project/i)
    expect(() => migrateProject({ ...v1([{ kind: 'video', clips: [] }]), settings: { width: 1280, height: 720, fps: evil } })).toThrow(/project/i)
  })

  test('a v2 project without exactly one video track is refused', () => {
    expect(() => migrateProject(v2([]))).toThrow(/project/i)
    expect(() => migrateProject(v2([{ id: 'a', kind: 'video', clips: [] }, { id: 'b', kind: 'video', clips: [] }]))).toThrow(/project/i)
  })

  test('a v2 project is laid out: transitions capped, starts on the frame grid', () => {
    const { project } = migrateProject(v2([{ id: 'v', kind: 'video', clips: [
      clip('A', 0.013, 4), clip('B', 0.1, 4, { transitionIn: { kind: 'fade', durationSec: 3.9 } }), clip('C', 0.2, 4, { transitionIn: { kind: 'fade', durationSec: 3.9 } }),
    ] }]))
    const [, b, c] = project.tracks[0].clips
    expect(b.transitionIn!.durationSec + c.transitionIn!.durationSec).toBeLessThanOrEqual(4 - 0.05)
    for (const x of project.tracks[0].clips) expect(Math.abs(x.startSec * 24 - Math.round(x.startSec * 24))).toBeLessThan(1e-9)
  })
})

describe('file versions (long-film round, item 6)', () => {
  test('a file from a newer Raccoon is refused, not read as v1', () => {
    const v2 = migrateProject(v1([{ kind: 'video', clips: [] }])).project
    expect(() => migrateProject({ ...v2, version: 3 })).toThrow(/newer/)
  })

  test('an unknown version is not a movie project', () => {
    const v2 = migrateProject(v1([{ kind: 'video', clips: [] }])).project
    expect(() => migrateProject({ ...v2, version: 'two' })).toThrow(/Not a movie project/)
  })

  test('a file with version 1 is read as v1', () => {
    expect(migrateProject({ ...v1([{ kind: 'video', clips: [] }]), version: 1 }).project.version).toBe(2)
  })
})

describe('a title from a shared file (B-38)', () => {
  const titled = (title: unknown, extra: Record<string, unknown> = {}) => ({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' }, assets: [asset('a')],
    tracks: [
      { id: 'v', kind: 'video', clips: [clip('A', 0, 4)] },
      { id: 't', kind: 'text', clips: [{ ...clip('T', 0, 3), assetId: '', linkedTo: 'A', title, ...extra }] },
    ],
  })
  const load = (title: unknown, extra?: Record<string, unknown>) => migrateProject(titled(title, extra)).project.tracks[1].clips[0]
  const good = { text: 'Hi', font: 'mono', size: 12, color: '#00ff88', edge: 'none', place: 'top' }

  test('a good title is not touched', () => {
    const full = { ...good, at: { x: 0.1, y: 0.2 }, box: { color: '#000000', opacity: 0.5 } }
    expect(load(full, { fadeInSec: 0.2, fadeOutSec: 0 })).toMatchObject({ title: full, fadeInSec: 0.2, fadeOutSec: 0 })
  })

  test('each field that is not one takes its default, the rest stays', () => {
    const bad = { ...good, size: '9:fontfile=/x', color: 'red;}', edge: 'glow', place: 'nowhere', font: 'constructor', at: { x: '0', y: 1 }, box: { color: 1, opacity: 'x' } }
    expect(load(bad, { fadeInSec: '1:st=0', fadeOutSec: -2 })).toMatchObject({
      title: { text: 'Hi', font: 'display', size: 9, color: '#ffffff', edge: 'shadow', place: 'bottom-left' }, fadeInSec: 0.5, fadeOutSec: 0.5,
    })
    expect(load(bad).title).not.toHaveProperty('at')
    expect(load(bad).title).not.toHaveProperty('box')
    for (const size of [null, 0, -3, 1e9]) expect(load({ ...good, size }).title!.size).toBe(9)
    expect(load('words').title).toMatchObject({ text: 'Title', size: 9 })
    expect(load({ ...good, text: 5 }).title!.text).toBe('Title')
  })

  test("a sound's fade that is no number still refuses the file", () => {
    const p = titled(good)
    p.tracks[0].clips[0] = { ...p.tracks[0].clips[0], fadeInSec: '1' } as never
    expect(() => migrateProject(p)).toThrow('Not a movie project')
  })
})
