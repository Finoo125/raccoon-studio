import type { MovieProject, MovieTrack, Transition } from '@/types/movie'
import { soundSourceOf, startTitle, videoTrack } from './timeline'
import { DEFAULT_TITLE } from './title'
import { gradeBeyondLook } from './grade'

/**
 * Simple never hides an edit (spec §7): what Simple cannot change, it lists as a chip so the user sees it still
 * renders. Part 1's Simple sets one transition for every joint, so a joint that differs is one of these, as are a
 * detached or replaced sound, a clip's fades, colour beyond a look and a match, and a locked track. Since part 3
 * Simple sets a clip's level and mute (the toolbar's Volume), the music (one clip, its level and ducking), the Video and
 * Music tracks' mutes (its three sound choices) and Online loudness; a volume line, a voice, several music clips, hiss
 * and hum, another loudness and a muted Voice or Clip sound track are Advanced's.
 */
const LOUDNESS_NAME = { online: 'Online', podcast: 'Podcast', tv: 'TV' } as const

const key = (t: Transition | undefined) => (t ? `${t.kind}|${t.durationSec}` : 'none')

/** The transition most joints use (Simple's "Between clips"); null when most are straight cuts. */
export function commonTransition(p: MovieProject): Transition | null {
  const joints = videoTrack(p).clips.slice(1)
  const counts = new Map<string, { n: number; t: Transition | null }>()
  for (const c of joints) {
    const k = key(c.transitionIn)
    const e = counts.get(k) ?? { n: 0, t: c.transitionIn ?? null }
    counts.set(k, { ...e, n: e.n + 1 })
  }
  let best: { n: number; t: Transition | null } = { n: 0, t: null }
  for (const e of counts.values()) if (e.n > best.n) best = e
  return best.t
}

const TRACK_NAME = (t: MovieTrack) =>
  t.kind === 'video' ? 'Video track' : t.role === 'clip-sound' ? 'Clip sound track' : t.role === 'voice' ? 'Voice track' : t.kind === 'text' ? 'Text track' : 'Music track'

export function advancedOnly(p: MovieProject): { clipId: string | null; label: string }[] {
  const out: { clipId: string | null; label: string }[] = []
  const common = key(commonTransition(p) ?? undefined)
  videoTrack(p).clips.forEach((c, i) => {
    if (i > 0 && key(c.transitionIn) !== common) out.push({ clipId: c.id, label: 'Own transition · set in Advanced' })
    if (c.detached) {
      out.push({ clipId: c.id, label: soundSourceOf(p, c.id) === 'own' ? 'Sound on its own track · set in Advanced' : 'Sound from another file · set in Advanced' })
    }
    // The sound dip a Film Studio cut set at a join (story-map joins §6) is the film's own, not a patron's fade.
    const shot = p.assets.find((x) => x.id === c.assetId)?.shot
    const own = (now: number | undefined, set: number | undefined) => !!now && Math.abs(now - (set ?? 0)) > 1e-6
    if (!c.muted && (own(c.fadeInSec, shot?.soundIn) || own(c.fadeOutSec, shot?.soundOut))) out.push({ clipId: c.id, label: 'Sound fades · set in Advanced' })
    // Simple sets the same speed, backwards, turns, mirror, Fit / Fill and the followed face (part 4); not these.
    if (c.speed?.curve) out.push({ clipId: c.id, label: 'Speed curve · set in Advanced' })
    if (c.freezes?.length) out.push({ clipId: c.id, label: 'Frozen frames · set in Advanced' })
    if (c.speed?.slow === 'blend' || c.speed?.slow === 'rife') out.push({ clipId: c.id, label: `Slow parts: ${c.speed.slow === 'blend' ? 'Blend' : 'Smooth (RIFE)'} · set in Advanced` })
    if (c.speed?.keepPitch === false) out.push({ clipId: c.id, label: 'Pitch not kept · set in Advanced' })
    if (c.frame?.mode === 'crop') out.push({ clipId: c.id, label: 'Cropped by hand · set in Advanced' })
    if (c.frame?.stabilise) out.push({ clipId: c.id, label: 'Stabilised · set in Advanced' })
    if (gradeBeyondLook(c.grade)) out.push({ clipId: c.id, label: 'Colour settings · set in Advanced' })
  })
  const line = (c: MovieTrack['clips'][0]) => c.volumePoints?.some((x) => !x.duck)
  for (const c of videoTrack(p).clips) if (line(c)) out.push({ clipId: c.id, label: 'Volume line · set in Advanced' })
  for (const t of p.tracks) if (t.kind === 'audio') for (const c of t.clips) if (line(c)) out.push({ clipId: c.id, label: 'Volume line · set in Advanced' })
  const of = (role: string) => p.tracks.filter((t) => t.kind === 'audio' && t.role === role).flatMap((t) => t.clips)
  for (const c of of('music')) {
    if (c.muted) out.push({ clipId: c.id, label: 'Music muted · set in Advanced' })
    const d = c.ducking
    // Simple's switch is the default: both sources, 12 dB.
    if (d?.on && (d.reduceDb !== 12 || d.listensTo.length !== 2)) out.push({ clipId: c.id, label: 'Quieter when people talk: its own settings · set in Advanced' })
  }
  for (const c of of('clip-sound')) if (!c.linkedTo) out.push({ clipId: c.id, label: 'Sound clip on the Clip sound track · set in Advanced' })
  if (of('music').length > 1) out.push({ clipId: null, label: 'Several music clips · set in Advanced' })
  if (of('voice').length > 0) out.push({ clipId: null, label: 'Voice · set in Advanced' })
  if (p.sound?.denoise) out.push({ clipId: null, label: 'Remove hiss and hum · set in Advanced' })
  if (p.sound?.loudness && p.sound.loudness !== 'online') out.push({ clipId: null, label: `Loudness: ${LOUDNESS_NAME[p.sound.loudness]} · set in Advanced` })
  // Simple sets one title at the start, in the default look (part 5).
  const first = startTitle(p)
  const more = p.tracks.filter((t) => t.kind === 'text').flatMap((t) => t.clips).filter((c) => c.title && c !== first).length
  if (more) out.push({ clipId: null, label: `${more} more title${more > 1 ? 's' : ''} · set in Advanced` })
  if (first?.title && (['font', 'size', 'color', 'edge', 'place'] as const).some((k) => first.title![k] !== DEFAULT_TITLE[k])) {
    out.push({ clipId: null, label: 'Title style · set in Advanced' })
  }
  for (const t of p.tracks) {
    // Simple's three sound choices are the Video and Music tracks' mutes (and, under Only music, the Clip sound
    // track's): those show there.
    const onlyMusic = p.tracks.some((x) => x.kind === 'video' && x.muted)
    const simpleMute = t.kind === 'video' || (t.kind === 'audio' && (t.role === 'music' || (t.role === 'clip-sound' && onlyMusic)))
    const what = [t.muted && !simpleMute && 'muted', t.hidden && 'hidden', t.locked && 'locked'].filter(Boolean).join(' and ')
    if (what) out.push({ clipId: null, label: `${TRACK_NAME(t)} ${what} · set in Advanced` })
  }
  return out
}
