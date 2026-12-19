import type { MovieAsset, MovieClip, MovieProject } from '@/types/movie'
import { clipSegments, isRetimed, MIN_RATE_CURVE } from './timing'
import { videoTrack } from './timeline'

/**
 * Made files (spec §4.6): what cannot run live is made once on the server (`derive.ts`) and both renderers read the
 * same file. A spec names a file by what it is made from; this module is client-safe (the editor asks for them).
 *
 * - stabilise: the whole source file, steadied (vidstab).
 * - dense: the file at a higher frame rate for slow parts, blended by ffmpeg (the whole file: it streams) or
 *   interpolated by RIFE (the whole seconds around the trim, `window`: ComfyUI holds every frame in memory); it keeps the
 *   source's timeline (from the window's start), so a trim inside those seconds never makes it again.
 * - reverse: the trimmed range, backwards (it starts at playback position 0).
 * - sound: a retimed clip's sound at its speed, its freezes silent: exactly the clip's output length.
 */
export type DeriveInput = { path: string } | DeriveSpec
export type DeriveSpec =
  | { kind: 'stabilise'; input: DeriveInput }
  | { kind: 'dense'; input: DeriveInput; how: 'blend' | 'rife'; fps: number; window?: { inSec: number; outSec: number } }
  | { kind: 'reverse'; input: DeriveInput; inSec: number; outSec: number }
  | { kind: 'sound'; path: string; inSec: number; outSec: number; reverse: boolean; keepPitch: boolean; fps: number
      segments: { frames: number; u0: number; rate: number }[] }

/** specKey → the made file's path. */
export type DerivedFiles = Record<string, string>

/** The highest dense rate: RIFE's own limit. */
const MAX_DENSE_FPS = 240

const sorted = (v: unknown): unknown => (Array.isArray(v)
  ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v)

/** A spec as text, the same whatever order its keys came in. */
export const specKey = (s: DeriveSpec): string => JSON.stringify(sorted(s))

/** The slowest speed a clip plays at (a curve's slowest point; curves interpolate between points). */
function slowest(c: MovieClip): number {
  const s = c.speed
  if (!s) return 1
  return s.curve ? Math.max(MIN_RATE_CURVE, Math.min(...s.curve.points.map((p) => p.rate))) : s.rate
}

export function clipNeeds(c: MovieClip, a: MovieAsset, fps: number): { picture: DeriveSpec | null; sound: DeriveSpec | null } {
  if (a.kind !== 'video') return { picture: null, sound: null }
  let input: DeriveInput = { path: a.path }
  if (c.frame?.stabilise) input = { kind: 'stabilise', input }
  // Reverse before the dense copy: `reverse` holds every frame of its range in memory, and a 96 fps copy reversed
  // would need ~1.4 GB for 5 s of 1080p. A reversed clip's dense copy is then of its trim only.
  if (c.speed?.reverse) input = { kind: 'reverse', input, inSec: c.inSec, outSec: c.outSec }
  const slow = c.speed?.slow
  const want = Math.min(Math.ceil(1 / slowest(c) - 1e-9), Math.floor(MAX_DENSE_FPS / fps))
  // A file that already has the frames (a 60 fps phone clip at 0.5x in a 24 fps project) needs no copy: one at 48 fps
  // would have fewer frames than the file.
  const hasFrames = !!a.fps && a.fps >= fps * want - 1e-6
  if ((slow === 'blend' || slow === 'rife') && slowest(c) < 1 && !hasFrames) {
    // RIFE reads whole seconds around the trim (a reversed input is the trim already). A long or large one is made in
    // chunks (derive.ts), so its rate is the one the clip asks for (part 7; it used to be capped for memory).
    const window = slow === 'rife' && !c.speed?.reverse
      ? { inSec: Math.floor(c.inSec), outSec: Math.min(Math.ceil(c.outSec - 1e-9), a.durationSec > 0 ? a.durationSec : Infinity) }
      : undefined
    input = { kind: 'dense', input, how: slow, fps: fps * want, ...(window ? { window } : {}) }
  }
  const sound: DeriveSpec | null = isRetimed(c) && a.hasAudio && !c.muted
    ? {
        kind: 'sound', path: a.path, inSec: c.inSec, outSec: c.outSec, reverse: !!c.speed?.reverse, keepPitch: c.speed?.keepPitch !== false, fps,
        segments: clipSegments(c, fps).map(({ frames, u0, rate }) => ({ frames, u0, rate })),
      }
    : null
  return { picture: 'kind' in input ? input : null, sound }
}

/** Every made file a project's video track needs at an fps (the export's may differ from the project's), once each. */
export function projectNeeds(p: MovieProject, fps = p.settings.fps): DeriveSpec[] {
  const vt = videoTrack(p)
  const out = new Map<string, DeriveSpec>()
  for (const c of vt.clips) {
    const a = p.assets.find((x) => x.id === c.assetId)
    if (!a || a.offline) continue
    const { picture, sound } = clipNeeds(c, a, fps)
    if (picture) out.set(specKey(picture), picture)
    if (sound && !vt.muted) out.set(specKey(sound), sound)
  }
  return [...out.values()]
}
