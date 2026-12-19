import { describe, expect, test } from 'vitest'
import type { MovieClip, MovieProject, MovieTrack } from '@/types/movie'
import {
  MIN_CLIP_SEC, clipAtTime, detachSound, duplicateClip, maxTransitionSec, moveClipToIndex, relayoutVideo, rippleDelete,
  fitToVideo, replaceSound, restoreOwnSound, rollCut, setTransition, setTransitionEverywhere, slipClip, soundClipsOf, soundSourceOf,
  splitAt, trimEdge, videoTrack, withSoundTrack, setSpeed, addFreeze, removeFreeze, setFreezeLength, clipLength, freezeLengthFrom,
  addTitle, isTitle, placeTitle, setTitle,
} from './timeline'
import { DEFAULT_TITLE, TITLE_FADE_SEC, TITLE_SEC } from './title'
import { migrateProject } from './migrate'
import { projectNeeds } from './derive-spec'
import { buildPlan } from './plan'
import { mediaToOutput } from './timing'

const FPS = 24
const ASSET_SEC = 10

/** Video clips A, B, C… of the given lengths (each trimmed 0..len of a 10 s asset), laid out with stale starts. */
function proj(lengths: number[], extraTracks: MovieTrack[] = []): MovieProject {
  const clips: MovieClip[] = lengths.map((len, i) => ({
    id: String.fromCharCode(65 + i), assetId: 'a', startSec: 99, inSec: 0, outSec: len, volume: 1,
  }))
  return relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: FPS, shape: '16:9' },
    assets: [{ id: 'a', kind: 'video', source: 'gallery', path: '/a.mp4', filename: 'a.mp4', durationSec: ASSET_SEC, hasAudio: true }],
    tracks: [{ id: 'v', kind: 'video', clips }, ...extraTracks],
  })
}
const starts = (p: MovieProject | null) => videoTrack(p!).clips.map((c) => [c.id, c.startSec])
const clip = (p: MovieProject | null, id: string) => p!.tracks.flatMap((t) => t.clips).find((c) => c.id === id)!
const fade = (durationSec: number) => ({ kind: 'fade' as const, durationSec })
const ids = () => { let n = 0; return () => `N${++n}` }

describe('gapless video track', () => {
  test('relayout makes the video track gapless', () => {
    expect(starts(proj([4, 4, 4]))).toEqual([['A', 0], ['B', 4], ['C', 8]])
  })

  test('a transition overlaps: later clips move left by its length', () => {
    expect(starts(setTransition(proj([4, 4, 4]), 'B', fade(0.5)))).toEqual([['A', 0], ['B', 3.5], ['C', 7.5]])
  })

  test('caps transitions around a short middle clip', () => {
    let p = proj([4, 0.6, 4])
    p = setTransition(p, 'B', fade(1))!
    p = setTransition(p, 'C', fade(1))!
    const tb = clip(p, 'B').transitionIn!.durationSec
    const tc = clip(p, 'C').transitionIn!.durationSec
    expect(tb).toBeLessThanOrEqual(0.6 - MIN_CLIP_SEC)
    expect(0.6 - tb - tc).toBeGreaterThanOrEqual(MIN_CLIP_SEC - 1e-9)
    expect(maxTransitionSec(p, 'B')).toBeLessThanOrEqual(0.6 - MIN_CLIP_SEC)
  })

  test('a 1 s fade beside a 0.25 s fade on a 2 s clip keeps its 1 s', () => {
    let p = proj([4, 2, 4])
    p = setTransition(p, 'B', fade(0.25))!
    p = setTransition(p, 'C', fade(1))!
    expect(clip(p, 'B').transitionIn).toEqual(fade(0.25))
    expect(clip(p, 'C').transitionIn).toEqual(fade(1))
  })

  test("two joints that want more than a clip's spare share it in proportion to what they asked", () => {
    // B is 24 frames, 22 to spare: B's joint wants 24, C's 12 → 14 and 7 (floored).
    let p = proj([4, 1, 4])
    p = setTransition(p, 'B', fade(1))!
    p = setTransition(p, 'C', fade(0.5))!
    expect(clip(p, 'B').transitionIn).toEqual({ kind: 'fade', durationSec: 14 / FPS, wantSec: 1 })
    expect(clip(p, 'C').transitionIn).toEqual({ kind: 'fade', durationSec: 7 / FPS, wantSec: 0.5 })
  })

  test('trimming a clip down shortens its fade, trimming it back restores the length asked for', () => {
    let p = setTransition(proj([4, 4, 4]), 'B', fade(1))!
    p = trimEdge(p, 'B', 'end', -3.5, ASSET_SEC)!
    expect(clip(p, 'B').transitionIn).toEqual({ kind: 'fade', durationSec: 10 / FPS, wantSec: 1 })
    p = trimEdge(p, 'B', 'end', 3.5, ASSET_SEC)!
    expect(clip(p, 'B').transitionIn).toEqual(fade(1))
  })

  test('maxTransitionSec leaves the other joint the length it plays', () => {
    // B: 48 frames, 46 to spare; C's fade plays 12 of them.
    const p = setTransition(proj([4, 2, 4]), 'C', fade(0.5))!
    expect(maxTransitionSec(p, 'B')).toBe(34 / FPS)
  })

  test('maxTransitionSec still offers half a clip when its other joint takes the rest (final review #5)', () => {
    // B: 2 s, 46 frames to spare; C's 2 s fade plays 46 of them. The joint into B may still ask for half (23 frames),
    // which the layout then shares in proportion: never a maximum of 0.
    const p = setTransition(proj([4, 2, 4]), 'C', fade(2))!
    expect(maxTransitionSec(p, 'B')).toBe(23 / FPS)
    const q = setTransition(p, 'B', fade(23 / FPS))!
    expect(clip(q, 'B').transitionIn!.durationSec).toBeGreaterThan(0)
  })

  test('a new transition drops what an old one asked for', () => {
    let p = setTransition(proj([4, 1, 4]), 'B', fade(1))!
    p = setTransition(p, 'C', fade(0.5))!
    p = setTransition(p, 'B', fade(0.25))!
    expect(clip(p, 'B').transitionIn).toEqual(fade(0.25))
  })

  test("Freeze this frame works on a slow clip's last frame and a reversed clip's first shown frame", () => {
    // 0.5x: the last frame on screen shows media just before 4 s, which snaps to the trim's end.
    const slow = setSpeed(proj([4]), 'A', { rate: 0.5 })!
    const f1 = addFreeze(slow, 'A', 4 - 0.5 / FPS / 2)
    expect(clip(f1, 'A').freezes).toEqual([{ atSec: 95 / FPS, durationSec: 2 }])
    // Played backwards, the first frame on screen is the trim's end.
    const back = setSpeed(proj([4]), 'A', { rate: 1, reverse: true })!
    expect(clip(addFreeze(back, 'A', 4), 'A').freezes).toEqual([{ atSec: 95 / FPS, durationSec: 2 }])
  })

  test('an emptied or unreadable freeze length field changes nothing (part 7 review: it applied 0.5 s)', () => {
    expect(freezeLengthFrom('')).toBeNull()
    expect(freezeLengthFrom('  ')).toBeNull()
    expect(freezeLengthFrom('abc')).toBeNull()
    expect(freezeLengthFrom('1.25')).toBe(1.25)
    expect(freezeLengthFrom('0')).toBe(0) // a number: setFreezeLength keeps it to 0.5 s
  })

  test("setFreezeLength snaps to the frame grid and keeps 0.5–10 s (part 7)", () => {
    const p = addFreeze(proj([4]), 'A', 1)!
    expect(clip(setFreezeLength(p, 'A', 0, 3.51), 'A').freezes).toEqual([{ atSec: 1, durationSec: 3.5 }])
    expect(clip(setFreezeLength(p, 'A', 0, 20), 'A').freezes![0].durationSec).toBe(10)
    expect(clip(setFreezeLength(p, 'A', 0, 0.1), 'A').freezes![0].durationSec).toBe(0.5)
    expect(setFreezeLength(p, 'A', 3, 1)).toBeNull()
  })

  test('a longer freeze lengthens the clip and moves what follows (part 7)', () => {
    const p = addFreeze(proj([4, 4]), 'A', 1)!
    expect(clip(p, 'B').startSec).toBe(6)
    expect(clip(setFreezeLength(p, 'A', 0, 3.5), 'B').startSec).toBe(7.5)
  })

  test('the first clip never takes a transition', () => {
    expect(setTransition(proj([4, 4]), 'A', fade(0.5))).toBeNull()
    expect(maxTransitionSec(proj([4, 4]), 'A')).toBe(0)
  })

  test('trimming the end of A ripples B and C', () => {
    expect(starts(trimEdge(proj([4, 4, 4]), 'A', 'end', -1, ASSET_SEC))).toEqual([['A', 0], ['B', 3], ['C', 7]])
  })

  test('trim cannot pass the media or MIN_CLIP_SEC', () => {
    const longer = trimEdge(proj([4, 4]), 'A', 'end', 50, ASSET_SEC)!
    expect(clip(longer, 'A').outSec).toBe(ASSET_SEC)
    const shorter = trimEdge(proj([4, 4]), 'A', 'start', 50, ASSET_SEC)!
    const len = clip(shorter, 'A').outSec - clip(shorter, 'A').inSec
    expect(len).toBeGreaterThanOrEqual(MIN_CLIP_SEC)
    expect(len).toBeLessThan(MIN_CLIP_SEC + 1 / FPS)
    expect(trimEdge(proj([4, 4]), 'A', 'start', -1, ASSET_SEC)).toBeNull() // already at 0
  })

  test('roll moves the cut, total length unchanged', () => {
    const p = rollCut({ ...proj([4, 4]), tracks: proj([4, 4]).tracks.map((t) => ({ ...t, clips: t.clips.map((c) => c.id === 'B' ? { ...c, inSec: 2, outSec: 6 } : c) })) }, 'A', 1, () => ASSET_SEC)!
    expect(clip(p, 'A').outSec).toBe(5)
    expect(clip(p, 'B').inSec).toBe(3)
    expect(starts(p)).toEqual([['A', 0], ['B', 5]])
    expect(clip(p, 'B').startSec + clip(p, 'B').outSec - clip(p, 'B').inSec).toBe(8)
  })

  test('slip changes in/out, not position or length', () => {
    const p = slipClip(proj([4, 4]), 'B', 2, ASSET_SEC)!
    expect([clip(p, 'B').inSec, clip(p, 'B').outSec, clip(p, 'B').startSec]).toEqual([2, 6, 4])
    expect(clip(slipClip(proj([4, 4]), 'B', 20, ASSET_SEC), 'B').outSec).toBe(ASSET_SEC)
  })

  test('split at 6 s splits B; the right half has no transitionIn', () => {
    const p = splitAt(setTransition(proj([4, 4, 4]), 'B', fade(0.5))!, 6, ids())!
    expect(videoTrack(p).clips.map((c) => c.id)).toEqual(['A', 'B', 'N1', 'C'])
    expect(clip(p, 'B').transitionIn).toEqual(fade(0.5))
    expect(clip(p, 'N1').transitionIn).toBeUndefined()
    expect(clip(p, 'N1').inSec).toBe(clip(p, 'B').outSec)
    expect(starts(p).at(-1)).toEqual(['C', 7.5])
  })

  test('ripple delete closes the gap and drops the deleted clip’s transition', () => {
    const p = rippleDelete(setTransition(proj([4, 4, 4]), 'B', fade(0.5))!, ['B'])!
    expect(starts(p)).toEqual([['A', 0], ['C', 4]])
    expect(clip(p, 'C').transitionIn).toBeUndefined()
  })

  test('moving C before A reorders and relayouts', () => {
    const p = moveClipToIndex(proj([4, 3, 2]), 'C', 0)!
    expect(starts(p)).toEqual([['C', 0], ['A', 2], ['B', 6]])
    expect(clip(p, 'C').transitionIn).toBeUndefined()
  })

  test('a detached sound clip follows its video clip when it moves', () => {
    let p = detachSound(proj([4, 4, 4]), 'B', ids())!
    expect(clip(p, 'B').detached).toBe(true)
    const sound = p.tracks.find((t) => t.role === 'clip-sound')!.clips[0]
    expect([sound.linkedTo, sound.startSec]).toEqual(['B', 4])
    p = trimEdge(p, 'A', 'end', -1, ASSET_SEC)!
    expect(clip(p, sound.id).startSec).toBe(3)
    expect(detachSound(p, 'B', ids())).toBeNull()
  })

  test('detaching keeps a muted clip muted and copies its volume line', () => {
    const points = [{ atSec: 1, gain: 0.5 }]
    const base = proj([4, 4])
    const muted = { ...base, tracks: base.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === 'B' ? { ...c, muted: true, volumePoints: points } : c)) })) }
    const p = detachSound(muted, 'B', ids())!
    const sound = p.tracks.find((t) => t.role === 'clip-sound')!.clips[0]
    expect([sound.muted, sound.volumePoints]).toEqual([true, points])
  })

  test('withSoundTrack makes a Music track once, after Clip sound', () => {
    const base = proj([4], [{ id: 'cs', kind: 'audio', role: 'clip-sound', clips: [] }])
    const { project, trackId } = withSoundTrack(base, 'music', ids())
    expect(project.tracks.map((t) => t.role ?? t.kind)).toEqual(['video', 'clip-sound', 'music'])
    const again = withSoundTrack(project, 'music', ids())
    expect([again.trackId, again.project]).toEqual([trackId, project])
  })

  test('a voice track goes after Music; Music goes before an existing Voice', () => {
    let p = withSoundTrack(proj([4]), 'voice', ids()).project
    p = withSoundTrack(p, 'music', ids()).project
    p = withSoundTrack(p, 'clip-sound', ids()).project
    expect(p.tracks.map((t) => t.role ?? t.kind)).toEqual(['video', 'clip-sound', 'music', 'voice'])
  })

  test('a split keeps the line on both halves', () => {
    const points = [{ atSec: 1, gain: 0.5 }, { atSec: 3, gain: 1 }]
    const base = proj([4])
    const lined = { ...base, tracks: base.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, volumePoints: points })) })) }
    const p = splitAt(lined, 2, ids())!
    expect(videoTrack(p).clips.map((c) => c.volumePoints)).toEqual([points, points])
  })

  describe('a detached sound stays in sync with its picture (review I2)', () => {
    // In sync = the media second heard is the one shown: start − in is the same for picture and sound.
    const origin = (c: MovieClip) => c.startSec - c.inSec
    const end = (c: MovieClip) => c.startSec + c.outSec - c.inSec
    const sounds = (p: MovieProject | null, of: string) => p!.tracks.find((t) => t.role === 'clip-sound')!.clips.filter((c) => c.linkedTo === of)
    /** A, B, C of 4 s each; B shows media 2–6 s and its sound is detached. */
    const detachedB = () => detachSound(slipClip(proj([4, 4, 4]), 'B', 2, ASSET_SEC)!, 'B', ids())!
    const inSync = (p: MovieProject | null, id: string) => {
      const [s] = sounds(p, id)
      expect([origin(s), s.startSec, end(s)]).toEqual([origin(clip(p, id)), clip(p, id).startSec, end(clip(p, id))])
    }

    test('after a start trim, an end trim, a slip and a roll', () => {
      inSync(trimEdge(detachedB(), 'B', 'start', 1, ASSET_SEC), 'B')
      inSync(trimEdge(detachedB(), 'B', 'end', -1, ASSET_SEC), 'B')
      inSync(slipClip(detachedB(), 'B', 1, ASSET_SEC), 'B')
      inSync(rollCut(detachedB(), 'A', 1, () => ASSET_SEC), 'B')
      inSync(rollCut(detachedB(), 'B', 1, () => ASSET_SEC), 'B')
    })

    test('a sound that starts early (a J-cut) keeps its lead through a trim', () => {
      let p = detachedB()
      const s = sounds(p, 'B')[0]
      p = { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === s.id ? { ...c, startSec: 3.5, inSec: 1.5 } : c)) })) }
      p = trimEdge(p, 'B', 'start', 1, ASSET_SEC)!
      const after = sounds(p, 'B')[0]
      expect(after.startSec).toBe(clip(p, 'B').startSec - 0.5)
      expect(origin(after)).toBe(origin(clip(p, 'B')))
    })

    test('a split splits the sound, and deleting the left half keeps the right half’s sound', () => {
      const p = splitAt(detachedB(), 6, ids())!
      const right = videoTrack(p).clips[2]
      inSync(p, 'B')
      inSync(p, right.id)
      const q = rippleDelete(p, ['B'])!
      inSync(q, right.id)
    })

    test('a duplicate gets its own copy of the sound', () => {
      const p = duplicateClip(detachedB(), 'B', ids())!
      const copy = videoTrack(p).clips[2]
      expect(copy.id).not.toBe('B')
      inSync(p, 'B')
      inSync(p, copy.id)
    })
  })

  test('music and voice clips do not move', () => {
    const music: MovieTrack = { id: 'm', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 'a', startSec: 5, inSec: 0, outSec: 3, volume: 1 }] }
    const p = trimEdge(proj([4, 4], [music]), 'A', 'end', -2, ASSET_SEC)!
    expect(clip(p, 'M').startSec).toBe(5)
  })

  test('every result is on the frame grid', () => {
    const p = trimEdge(proj([4, 4, 4]), 'A', 'end', -0.013, ASSET_SEC)
    const frameAligned = (s: number) => Math.abs(s * FPS - Math.round(s * FPS)) < 1e-6
    if (p) for (const c of videoTrack(p).clips) {
      expect(frameAligned(c.startSec)).toBe(true)
      expect(frameAligned(c.outSec - c.inSec)).toBe(true)
    }
    const q = setTransition(proj([4, 4]), 'B', fade(0.33))!
    expect(frameAligned(clip(q, 'B').transitionIn!.durationSec)).toBe(true)
  })

  test('setTransitionEverywhere sets every joint and caps each', () => {
    const p = setTransitionEverywhere(proj([4, 0.5, 4]), fade(1))
    expect(clip(p, 'A').transitionIn).toBeUndefined()
    expect(clip(p, 'B').transitionIn!.durationSec).toBeLessThan(0.5)
    expect(clip(p, 'C').transitionIn).toBeDefined()
    expect(videoTrack(setTransitionEverywhere(p, null)).clips.every((c) => !c.transitionIn)).toBe(true)
  })

  test('clipAtTime prefers the incoming clip inside a transition', () => {
    const p = setTransition(proj([4, 4]), 'B', fade(1))!
    expect(clipAtTime(p, 3.5)!.id).toBe('B')
    expect(clipAtTime(p, 1)!.id).toBe('A')
    expect(clipAtTime(p, 100)).toBeNull()
  })
})

describe('where a sound comes from (part 3)', () => {
  /** A, B, C of 4 s each, plus a 6 s song, a 2 s take, a clip without sound, and a 10 s clip with sound. */
  const sounds = (extra: MovieTrack[] = []): MovieProject => {
    const p = proj([4, 4, 4], extra)
    return {
      ...p,
      assets: [...p.assets,
        { id: 'song', kind: 'audio', source: 'imported', path: '/song.mp3', filename: 'song.mp3', durationSec: 6, hasAudio: true },
        { id: 'take', kind: 'audio', source: 'recorded', path: '/1-voice.wav', filename: '1-voice.wav', durationSec: 2, hasAudio: true },
        { id: 'mute', kind: 'video', source: 'gallery', path: '/mute.mp4', filename: 'mute.mp4', durationSec: 5, hasAudio: false },
        { id: 'other', kind: 'video', source: 'gallery', path: '/other.mp4', filename: 'other.mp4', durationSec: 10, hasAudio: true },
      ],
    }
  }
  const linked = (p: MovieProject | null, id: string) => p!.tracks.filter((t) => t.role === 'clip-sound').flatMap((t) => t.clips).filter((c) => c.linkedTo === id)

  test("replacing a video clip's sound puts the file on the clip-sound track, linked, and silences its own", () => {
    const p = replaceSound(sounds(), 'B', 'song', ids())!
    expect(clip(p, 'B').detached).toBe(true)
    expect(linked(p, 'B').map((c) => [c.assetId, c.startSec, c.inSec, c.outSec])).toEqual([['song', 4, 0, 4]])
    const plan = buildPlan(p)
    expect(plan.audio.some((a) => a.clipId === 'B')).toBe(false)
    expect(plan.audio.filter((a) => a.role === 'clip-sound').map((a) => a.assetPath)).toEqual(['/song.mp3'])
    expect(soundSourceOf(p, 'B')).toBe('file')
  })

  test('the replacement follows its clip when an earlier clip is trimmed, and its end follows a trim of its clip', () => {
    let p = replaceSound(sounds(), 'B', 'song', ids())!
    p = trimEdge(p, 'A', 'end', -1, ASSET_SEC)!
    expect(linked(p, 'B').map((c) => [c.startSec, c.inSec, c.outSec])).toEqual([[3, 0, 4]])
    p = trimEdge(p, 'B', 'end', -1, ASSET_SEC)!
    expect(linked(p, 'B').map((c) => [c.startSec, c.inSec, c.outSec])).toEqual([[3, 0, 3]])
    // A clip showing media 2–6 s: its replacement starts at 0 of its own file, so its end is not the picture's.
    let q = replaceSound(slipClip(sounds(), 'B', 2, ASSET_SEC)!, 'B', 'song', ids())!
    q = trimEdge(q, 'B', 'end', -1, ASSET_SEC)!
    expect(linked(q, 'B').map((c) => [c.startSec, c.inSec, c.outSec])).toEqual([[4, 0, 3]])
  })

  test('a replacement longer than its clip is cut to it; a shorter one leaves silence after it', () => {
    expect(linked(replaceSound(sounds(), 'B', 'other', ids()), 'B')[0].outSec).toBe(4)
    expect(linked(replaceSound(sounds(), 'B', 'take', ids()), 'B')[0].outSec).toBe(2)
  })

  test("own sound again removes the replacement and plays the clip's sound", () => {
    const p = restoreOwnSound(replaceSound(sounds(), 'B', 'song', ids())!, 'B')!
    expect(linked(p, 'B')).toEqual([])
    expect(clip(p, 'B').detached).toBeUndefined()
    expect(buildPlan(p).audio.some((a) => a.clipId === 'B' && a.role === 'clip')).toBe(true)
    expect(restoreOwnSound(p, 'B')).toBeNull()
    // A detached own sound is the clip's own: it stays.
    const d = detachSound(sounds(), 'B', ids())!
    expect(restoreOwnSound(d, 'B')).toBeNull()
  })

  test('a detached clip whose sound was deleted gets its own sound back', () => {
    const d = detachSound(sounds(), 'B', ids())!
    const gone = rippleDelete(d, [linked(d, 'B')[0].id])!
    expect(clip(gone, 'B').detached).toBe(true) // silent now: its sound was deleted
    const back = restoreOwnSound(gone, 'B')!
    expect(clip(back, 'B').detached).toBeUndefined()
    expect(buildPlan(back).audio.some((a) => a.clipId === 'B' && a.role === 'clip')).toBe(true)
  })

  test("replacing a sound clip's file keeps its place and drops its line", () => {
    const music: MovieTrack = { id: 'm', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 'other', startSec: 2, inSec: 3, outSec: 8, volume: 0.5, volumePoints: [{ atSec: 4, gain: 0.2 }] }] }
    const p = replaceSound(sounds([music]), 'M', 'song', ids())!
    expect(clip(p, 'M')).toEqual({ id: 'M', assetId: 'song', startSec: 2, inSec: 0, outSec: 5, volume: 0.5 })
    expect(soundSourceOf(p, 'M')).toBe('file')
  })

  test('a file without sound is refused', () => {
    expect(replaceSound(sounds(), 'B', 'mute', ids())).toBeNull()
  })

  test('soundSourceOf names all four', () => {
    const base = sounds()
    expect(soundSourceOf(base, 'B')).toBe('own')
    expect(soundSourceOf(detachSound(base, 'B', ids())!, 'B')).toBe('own')
    expect(soundSourceOf(replaceSound(base, 'B', 'other', ids())!, 'B')).toBe('clip')
    expect(soundSourceOf(replaceSound(base, 'B', 'take', ids())!, 'B')).toBe('mic')
    const d = detachSound(base, 'B', ids())!
    expect(soundSourceOf(d, linked(d, 'B')[0].id)).toBe('own')
  })

  test('only clips with sound are offered', () => {
    const p = sounds()
    const withMute = { ...p, tracks: p.tracks.map((t) => (t.kind === 'video' ? { ...t, clips: [...t.clips, { id: 'D', assetId: 'mute', startSec: 0, inSec: 0, outSec: 2, volume: 1 }] } : t)) }
    expect(soundClipsOf(relayoutVideo(withMute)).map((c) => c.id)).toEqual(['A', 'B', 'C'])
  })

  test('fit to the video cuts at the last frame and fades out 1.5 s', () => {
    const music: MovieTrack = { id: 'm', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 'other', startSec: 5, inSec: 0, outSec: 10, volume: 1 }] }
    const p = fitToVideo(sounds([music]), 'M')!
    expect(clip(p, 'M')).toMatchObject({ startSec: 5, inSec: 0, outSec: 7, fadeOutSec: 1.5 })
  })

  test('fit to the video on music already shorter only fades', () => {
    const music: MovieTrack = { id: 'm', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 'song', startSec: 1, inSec: 0, outSec: 6, volume: 1, fadeOutSec: 2 }] }
    const p = fitToVideo(sounds([music]), 'M')
    expect(p).toBeNull() // already fits and already fades longer than 1.5 s
    const short: MovieTrack = { ...music, clips: [{ ...music.clips[0], fadeOutSec: 0.5 }] }
    expect(clip(fitToVideo(sounds([short]), 'M'), 'M')).toMatchObject({ outSec: 6, fadeOutSec: 1.5 })
  })
})

describe('retimed clips (part 4)', () => {
  const sped = (lengths: number[], id: string, speed: Parameters<typeof setSpeed>[2]) => setSpeed(proj(lengths), id, speed)!

  test('a 2× clip lasts half its media on the timeline', () => {
    const p = sped([6, 4], 'A', { rate: 2 })
    expect(clipLength(clip(p, 'A'), FPS)).toBe(3)
    expect(starts(p)).toEqual([['A', 0], ['B', 3]])
  })

  test('the same speed as recorded removes the speed', () => {
    const p = setSpeed(sped([6], 'A', { rate: 2 }), 'A', { rate: 1 })!
    expect(clip(p, 'A').speed).toBeUndefined()
  })

  test('trimming the end of a 2× clip by 1 s of timeline takes 2 s of media', () => {
    const p = trimEdge(sped([6], 'A', { rate: 2 }), 'A', 'end', -1, ASSET_SEC)!
    expect(clip(p, 'A').outSec).toBe(4)
    expect(clipLength(clip(p, 'A'), FPS)).toBe(2)
  })

  test('trimming the start of a reversed clip takes media from its end', () => {
    const p = trimEdge(sped([6], 'A', { rate: 1, reverse: true }), 'A', 'start', 1, ASSET_SEC)!
    expect([clip(p, 'A').inSec, clip(p, 'A').outSec]).toEqual([0, 5])
  })

  test('splitting a 2× clip cuts the media under the playhead', () => {
    const p = splitAt(sped([6], 'A', { rate: 2 }), 1.5, ids())!
    expect([clip(p, 'A').inSec, clip(p, 'A').outSec]).toEqual([0, 3])
    expect([clip(p, 'N1').inSec, clip(p, 'N1').outSec, clip(p, 'N1').speed?.rate]).toEqual([3, 6, 2])
    expect(starts(p)).toEqual([['A', 0], ['N1', 1.5]])
  })

  test('a reversed clip splits into its later media first', () => {
    const p = splitAt(sped([6], 'A', { rate: 2, reverse: true }), 1.5, ids())!
    expect([clip(p, 'A').inSec, clip(p, 'A').outSec]).toEqual([3, 6])
    expect([clip(p, 'N1').inSec, clip(p, 'N1').outSec]).toEqual([0, 3])
    expect(clip(p, 'N1').speed?.reverse).toBe(true)
  })

  test('splitting a curve keeps each half its part of the curve', () => {
    const p0 = sped([4], 'A', { rate: 1, curve: { preset: 'ramp-up', points: [{ at: 0, rate: 0.25 }, { at: 1, rate: 4 }] } })
    const at = mediaToOutput(clip(p0, 'A'), 2, FPS)!
    const p = splitAt(p0, at, ids())!
    const l = clip(p, 'A').speed!.curve!.points, r = clip(p, 'N1').speed!.curve!.points
    expect(l[l.length - 1].rate).toBeCloseTo(r[0].rate, 6)
    expect(r[0].rate).toBeCloseTo(1, 1)
  })

  test('a freeze goes with the half that holds it', () => {
    const p0 = addFreeze(proj([6]), 'A', 4)!
    expect(clipLength(clip(p0, 'A'), FPS)).toBe(8)
    const p = splitAt(p0, 2, ids())!
    expect(clip(p, 'A').freezes ?? []).toEqual([])
    expect(clip(p, 'N1').freezes).toEqual([{ atSec: 4, durationSec: 2 }])
  })

  test('a freeze is removed by its index', () => {
    const p = removeFreeze(addFreeze(proj([6]), 'A', 4)!, 'A', 0)!
    expect(clip(p, 'A').freezes).toBeUndefined()
    expect(clipLength(clip(p, 'A'), FPS)).toBe(6)
  })

  test('a retimed clip cannot detach or replace its sound', () => {
    const p = sped([6], 'A', { rate: 2 })
    expect(detachSound(p, 'A', ids())).toBeNull()
    expect(replaceSound(p, 'A', 'a', ids())).toBeNull()
  })

  test('a detached clip cannot change speed or freeze', () => {
    const p = detachSound(proj([6]), 'A', ids())!
    expect(setSpeed(p, 'A', { rate: 2 })).toBeNull()
    expect(addFreeze(p, 'A', 2)).toBeNull()
  })

  test('a picture takes no speed and no freeze', () => {
    const p = { ...proj([4]), assets: [{ id: 'a', kind: 'image' as const, source: 'gallery' as const, path: '/a.png', filename: 'a.png', durationSec: 0, hasAudio: false }] }
    expect(setSpeed(p, 'A', { rate: 2 })).toBeNull()
    expect(addFreeze(p, 'A', 1)).toBeNull()
  })

  test('ripple delete after a retimed clip closes the gap at its new length', () => {
    const p = rippleDelete(sped([4, 4, 4], 'A', { rate: 2 }), ['B'])!
    expect(starts(p)).toEqual([['A', 0], ['C', 2]])
  })

  test('a transition into a 2× clip is capped by its new length', () => {
    const p = setTransition(sped([4, 0.6], 'B', { rate: 2 }), 'B', fade(1))!
    expect(clip(p, 'B').transitionIn!.durationSec).toBeLessThanOrEqual(0.3 - MIN_CLIP_SEC + 1e-9)
  })
})

describe('retimed edges (final review #2, #3)', () => {
  const hero = { rate: 1, curve: { preset: 'hero' as const, points: [{ at: 0, rate: 1 }, { at: 0.35, rate: 0.25 }, { at: 0.65, rate: 0.25 }, { at: 1, rate: 2 }] } }
  const frames = (p: MovieProject | null, id: string) => Math.round(clipLength(clip(p, id), FPS) * FPS)

  test('trimming the end of a curve clip by 1 s of timeline adds 1 s', () => {
    const p = setSpeed(proj([4]), 'A', hero)!
    const before = frames(p, 'A')
    expect(frames(trimEdge(p, 'A', 'end', 1, ASSET_SEC), 'A')).toBe(before + 24)
    expect(frames(trimEdge(p, 'A', 'end', -1, ASSET_SEC), 'A')).toBe(before - 24)
    expect(frames(trimEdge(p, 'A', 'start', 1, ASSET_SEC), 'A')).toBe(before - 24)
  })

  test('rolling a cut into a curve clip keeps the video length', () => {
    const p = setSpeed(proj([4, 4]), 'A', hero)!
    const end = (q: MovieProject | null) => Math.round((clip(q, 'B').startSec + clipLength(clip(q, 'B'), FPS)) * FPS)
    expect(end(rollCut(p, 'A', 0.5, () => ASSET_SEC))).toBe(end(p))
  })

  test('a 0.5x clip splits on the playhead frame, and the video keeps its length', () => {
    const p = setSpeed(proj([2]), 'A', { rate: 0.5 })!
    const total = frames(p, 'A')
    const wrong: number[] = []
    for (let f = 3; f < total - 3; f++) {
      const q = splitAt(p, f / FPS, ids())!
      if (frames(q, 'A') !== f || frames(q, 'A') + frames(q, 'N1') !== total) wrong.push(f)
    }
    expect(wrong).toEqual([])
  })

  test('a 0.25x clip split near its start keeps each half its own media', () => {
    const q = splitAt(setSpeed(proj([2]), 'A', { rate: 0.25 })!, 3 / FPS, ids())!
    expect(clip(q, 'A').outSec).toBeCloseTo(clip(q, 'N1').inSec, 9)
    expect(frames(q, 'A')).toBe(3)
  })

  test('a curve split near its start gives both halves a whole curve', () => {
    const p = setSpeed(proj([4]), 'A', { rate: 1, curve: { preset: 'by-hand', points: [{ at: 0, rate: 0.1 }, { at: 1, rate: 1 }] } })!
    const q = splitAt(p, 3 / FPS, ids())!
    for (const id of ['A', 'N1']) {
      const pts = clip(q, id).speed!.curve!.points
      expect(pts.length).toBeGreaterThanOrEqual(2)
      expect([pts[0].at, pts[pts.length - 1].at]).toEqual([0, 1])
    }
  })

  test('a split inside a freeze is refused', () => {
    const p = addFreeze(proj([4]), 'A', 1)!
    expect(splitAt(p, 2, ids())).toBeNull()
  })
})

describe('titles', () => {
  const text = (p: MovieProject | null) => p!.tracks.find((t) => t.kind === 'text')
  const add = (p: MovieProject, at: number, id = ids()) => addTitle(p, at, FPS, id)

  test('the first title makes the text track, above the video track', () => {
    const { project, clipId } = add(proj([4, 4, 4]), 5)!
    expect(project.tracks.map((t) => t.kind)).toEqual(['text', 'video'])
    expect(clip(project, clipId)).toEqual({
      id: clipId, assetId: '', startSec: 5, inSec: 0, outSec: TITLE_SEC, volume: 1,
      fadeInSec: TITLE_FADE_SEC, fadeOutSec: TITLE_FADE_SEC, title: DEFAULT_TITLE, linkedTo: 'B',
    })
    expect(isTitle(clip(project, clipId))).toBe(true)
    expect(isTitle(clip(project, 'A'))).toBe(false)
  })

  test('a title near the end is as long as the video left; past the end there is none', () => {
    const { project, clipId } = add(proj([4, 4, 4]), 11)!
    expect(clip(project, clipId).outSec).toBe(1)
    expect(add(proj([4, 4, 4]), 12)).toBeNull()
  })

  test('a second title goes on the same text track', () => {
    const one = add(proj([4, 4]), 1)!
    const two = addTitle(one.project, 5, FPS, ids())!
    expect(two.project.tracks.filter((t) => t.kind === 'text')).toHaveLength(1)
    expect(text(two.project)!.clips).toHaveLength(2)
  })

  test('a title follows its clip, goes with it and is copied with it', () => {
    const { project, clipId } = add(proj([4, 4, 4]), 5)!
    const shorter = trimEdge(project, 'A', 'end', -1, ASSET_SEC)
    expect(clip(shorter, clipId).startSec).toBe(4)
    expect(text(rippleDelete(project, ['B']))!.clips).toHaveLength(0)
    expect(text(duplicateClip(project, 'B', ids()))!.clips).toHaveLength(2)
  })

  test('a split hands a title after the cut to the right half', () => {
    const { project, clipId } = add(proj([8, 4]), 3)!
    const out = splitAt(project, 2, () => 'R')!
    expect(clip(out, clipId).linkedTo).toBe('R')
    const before = add(proj([8, 4]), 1)!
    expect(clip(splitAt(before.project, 2, () => 'R'), before.clipId).linkedTo).toBe('A')
  })

  test('placing a title links it to the clip under its new start', () => {
    const { project, clipId } = add(proj([4, 4, 4]), 1)!
    const moved = placeTitle(project, clipId, 9)!
    expect(clip(moved, clipId)).toMatchObject({ startSec: 9, linkedTo: 'C', outSec: TITLE_SEC })
    expect(clip(placeTitle(project, clipId, 2, 1.5), clipId)).toMatchObject({ startSec: 2, outSec: 1.5 })
  })

  test('setTitle changes the style and keeps the rest', () => {
    const { project, clipId } = add(proj([4]), 0)!
    expect(clip(setTitle(project, clipId, { text: 'THE LAST ROOFTOP', edge: 'outline' }), clipId).title)
      .toEqual({ ...DEFAULT_TITLE, text: 'THE LAST ROOFTOP', edge: 'outline' })
    expect(setTitle(project, 'A', { text: 'x' })).toBeNull()
  })

  test('a project with a title reads back and needs no made files for it', () => {
    const { project } = add(proj([4, 4]), 1)!
    expect(migrateProject(JSON.parse(JSON.stringify(project))).project.tracks.map((t) => t.kind)).toEqual(['text', 'video'])
    expect(projectNeeds(project)).toEqual([])
  })
})
