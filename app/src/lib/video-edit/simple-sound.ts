import type { MovieClip, MovieProject, MovieTrack } from '@/types/movie'
import { fitToVideo, withSoundTrack } from './timeline'

/**
 * Simple's sound (board "Simple"): the clips' own sound, music under the clips, or only music. The three are track
 * mutes on the same project Advanced edits, so switching back and forth loses nothing (the music file stays).
 */
export type SimpleSoundMode = 'own' | 'under' | 'only'

const isMusic = (t: MovieTrack) => t.kind === 'audio' && t.role === 'music'
const setMuted = (t: MovieTrack, muted: boolean): MovieTrack => {
  if (!!t.muted === muted) return t
  if (muted) return { ...t, muted: true }
  const { muted: _m, ...rest } = t // eslint-disable-line @typescript-eslint/no-unused-vars
  return rest
}

export function simpleSoundMode(p: MovieProject): SimpleSoundMode {
  if (p.tracks.some((t) => t.kind === 'video' && t.muted)) return 'only'
  return p.tracks.some((t) => isMusic(t) && !t.muted && t.clips.length > 0) ? 'under' : 'own'
}

/** Only music silences the clips' own sound wherever it is: on the video track, and detached on the Clip sound track. */
export function withSimpleSoundMode(p: MovieProject, mode: SimpleSoundMode): MovieProject {
  const clipSound = (t: MovieTrack) => t.kind === 'video' || (t.kind === 'audio' && t.role === 'clip-sound')
  return {
    ...p,
    tracks: p.tracks.map((t) => (clipSound(t) ? setMuted(t, mode === 'only') : isMusic(t) ? setMuted(t, mode === 'own') : t)),
  }
}

/**
 * Simple's "Choose music" / "Change": every music clip gives way to one clip of this file from the start, fitted to the
 * video (cut at its end, fading out), at the old music's level (or half) and with its ducking settings.
 */
export function setMusic(p: MovieProject, assetId: string, newId: () => string): MovieProject {
  const old = p.tracks.filter(isMusic).flatMap((t) => t.clips)[0]
  const { project, trackId } = withSoundTrack(p, 'music', newId)
  const asset = project.assets.find((a) => a.id === assetId)
  const clip: MovieClip = {
    id: newId(), assetId, startSec: 0, inSec: 0, outSec: asset?.durationSec ?? 0, volume: old?.volume ?? 0.5,
    ...(old?.ducking ? { ducking: old.ducking } : {}),
  }
  const placed = { ...project, tracks: project.tracks.map((t) => (!isMusic(t) ? t : { ...t, clips: t.id === trackId ? [clip] : [] })) }
  return fitToVideo(placed, clip.id) ?? placed
}
