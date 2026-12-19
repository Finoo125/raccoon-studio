import { describe, expect, test, vi } from 'vitest'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { applyHandoff } from './handoff-apply'

const asset = (id: string): MovieAsset => ({ id, kind: 'video', source: 'gallery', path: `/o/${id}.mp4`, filename: `${id}.mp4`, durationSec: 4, hasAudio: true })
function deps(clip?: Partial<MovieClip>, face: { error: string; missing?: string } | null = null) {
  return {
    importAsset: vi.fn(async (p: string) => asset(p.replace(/\W/g, ''))),
    addClips: vi.fn(() => true),
    putBack: vi.fn(() => !!clip),
    clipOf: vi.fn(() => (clip ? ({ id: 'A', assetId: 'x', startSec: 0, inSec: 0, outSec: 4, volume: 1, ...clip } as MovieClip) : undefined)),
    findFace: vi.fn(async () => face),
    discard: vi.fn(async () => {}),
  }
}

describe('a way in that fails (part 6)', () => {
  test('a new project whose clips all fail to import is deleted and the user is told', async () => {
    const d = deps()
    d.importAsset.mockImplementation(async (p: string) => { throw new Error(`${p} could not be added`) })
    const out = await applyHandoff({ add: ['a.mp4', 'b.mp4'], fresh: true }, d)
    expect(d.discard).toHaveBeenCalledTimes(1)
    expect(d.addClips).not.toHaveBeenCalled()
    expect(out.errors).toEqual(['a.mp4 could not be added', 'b.mp4 could not be added', 'Nothing could be added, so the new project was not kept'])
  })

  test('the clips that import are added; an existing project is never deleted', async () => {
    const d = deps()
    d.importAsset.mockImplementation(async (p: string) => { if (p === 'bad') throw new Error('bad could not be added'); return asset(p) })
    const out = await applyHandoff({ add: ['a', 'bad'] }, d)
    expect(d.addClips).toHaveBeenCalledWith([asset('a')])
    expect(out.errors).toEqual(['bad could not be added'])
    d.importAsset.mockImplementation(async () => { throw new Error('x could not be added') })
    await applyHandoff({ add: ['x'] }, d)
    expect(d.discard).not.toHaveBeenCalled()
  })
})

describe('applyHandoff', () => {
  test('clips handed over are imported in order and added once', async () => {
    const d = deps()
    await applyHandoff({ add: ['a', 'b'] }, d)
    expect(d.importAsset.mock.calls.map((c) => c[0])).toEqual(['a', 'b'])
    expect(d.addClips).toHaveBeenCalledTimes(1)
  })

  test('Put back finds a followed face again (final review #3)', async () => {
    const d = deps({ frame: { mode: 'fill', followFace: {} } })
    const out = await applyHandoff({ replace: { clipId: 'A', path: 'video/r.mp4' } }, d)
    expect(d.putBack).toHaveBeenCalled()
    expect(d.findFace).toHaveBeenCalledWith('A')
    expect(out.errors).toEqual([])
    expect(out.notices).toContain('The edited clip is back in place')
  })

  test('without SAM 3.1 it says so; a clip without Follow the face looks for nothing', async () => {
    const sam = deps({ frame: { mode: 'fill', followFace: {} } }, { error: 'Follow the face needs SAM 3.1', missing: 'sam' })
    expect((await applyHandoff({ replace: { clipId: 'A', path: 'r' } }, sam)).errors[0]).toMatch(/SAM 3\.1/)
    const plain = deps({ frame: { mode: 'fit' } })
    await applyHandoff({ replace: { clipId: 'A', path: 'r' } }, plain)
    expect(plain.findFace).not.toHaveBeenCalled()
  })

  test('a clip that is gone is not put back and nothing is looked for', async () => {
    const d = deps()
    const out = await applyHandoff({ replace: { clipId: 'A', path: 'r' } }, d)
    expect(out.errors[0]).toMatch(/no longer in the project/)
    expect(d.findFace).not.toHaveBeenCalled()
  })
})

describe('a quick edit from disk (2026-12-02)', () => {
  test('its uploaded file is added as is, before any path, with nothing imported again', async () => {
    const d = deps()
    await applyHandoff({ assets: [asset('up')], add: ['b'], fresh: true }, d)
    expect(d.importAsset).toHaveBeenCalledTimes(1)
    expect(d.addClips).toHaveBeenCalledWith([asset('up'), asset('b')])
    expect(d.discard).not.toHaveBeenCalled()
  })
})
