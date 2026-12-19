import { describe, expect, test } from 'vitest'
import type { MovieProject, MovieTrack } from '@/types/movie'
import { relayoutVideo } from './timeline'
import { setMusic, simpleSoundMode, withSimpleSoundMode } from './simple-sound'

const ids = () => { let n = 0; return () => `N${++n}` }
function proj(music: MovieTrack['clips'] = []): MovieProject {
  return relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [
      { id: 'a', kind: 'video', source: 'gallery', path: '/a.mp4', filename: 'a.mp4', durationSec: 10, hasAudio: true },
      { id: 's', kind: 'audio', source: 'imported', path: '/s.mp3', filename: 's.mp3', durationSec: 32, hasAudio: true },
      { id: 't', kind: 'audio', source: 'imported', path: '/t.mp3', filename: 't.mp3', durationSec: 5, hasAudio: true },
    ],
    tracks: [
      { id: 'v', kind: 'video', clips: [0, 1, 2].map((i) => ({ id: `c${i}`, assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1 })) },
      { id: 'cs', kind: 'audio', role: 'clip-sound', clips: [] },
      ...(music.length ? [{ id: 'm', kind: 'audio' as const, role: 'music' as const, clips: music }] : []),
    ],
  })
}
const track = (p: MovieProject, kind: 'video' | 'music') => p.tracks.find((t) => (kind === 'video' ? t.kind === 'video' : t.role === 'music'))

describe("Simple's sound", () => {
  test('the three choices round-trip through the track mutes', () => {
    const p = proj([{ id: 'M', assetId: 's', startSec: 0, inSec: 0, outSec: 12, volume: 0.45 }])
    expect(simpleSoundMode(p)).toBe('under')
    for (const mode of ['own', 'only', 'under'] as const) expect(simpleSoundMode(withSimpleSoundMode(p, mode))).toBe(mode)
    expect(simpleSoundMode(proj())).toBe('own')
  })

  test('only music mutes the video track and keeps the file', () => {
    const p = withSimpleSoundMode(proj([{ id: 'M', assetId: 's', startSec: 0, inSec: 0, outSec: 12, volume: 1 }]), 'only')
    expect([track(p, 'video')?.muted, track(p, 'music')?.muted, track(p, 'music')?.clips.length]).toEqual([true, undefined, 1])
    const own = withSimpleSoundMode(p, 'own')
    expect([track(own, 'video')?.muted, track(own, 'music')?.muted, track(own, 'music')?.clips.length]).toEqual([undefined, true, 1])
  })

  test('only music also silences a sound on the Clip sound track, and the others bring it back', () => {
    const p = proj([{ id: 'M', assetId: 's', startSec: 0, inSec: 0, outSec: 12, volume: 1 }])
    const only = withSimpleSoundMode(p, 'only')
    expect(only.tracks.find((t) => t.role === 'clip-sound')?.muted).toBe(true)
    expect(simpleSoundMode(only)).toBe('only')
    expect(withSimpleSoundMode(only, 'under').tracks.find((t) => t.role === 'clip-sound')?.muted).toBeUndefined()
    expect(withSimpleSoundMode(only, 'own').tracks.find((t) => t.role === 'clip-sound')?.muted).toBeUndefined()
  })

  test('setMusic gives one music clip fitted to the video', () => {
    const p = setMusic(proj(), 's', ids())
    expect(track(p, 'music')?.clips).toEqual([{ id: 'N2', assetId: 's', startSec: 0, inSec: 0, outSec: 12, volume: 0.5, fadeOutSec: 1.5 }])
  })

  test("setMusic keeps the old music's level and its ducking, and replaces every music clip", () => {
    const ducking = { on: true, listensTo: ['voice' as const], reduceDb: 9 }
    const p = setMusic(proj([
      { id: 'M', assetId: 's', startSec: 0, inSec: 0, outSec: 12, volume: 0.3, ducking },
      { id: 'M2', assetId: 's', startSec: 12, inSec: 0, outSec: 4, volume: 1 },
    ]), 't', ids())
    expect(track(p, 'music')?.clips).toEqual([{ id: 'N1', assetId: 't', startSec: 0, inSec: 0, outSec: 5, volume: 0.3, ducking, fadeOutSec: 1.5 }])
  })
})
