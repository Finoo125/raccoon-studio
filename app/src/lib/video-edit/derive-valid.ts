import { isMovieMediaPath } from '@/lib/movies/projects'
import type { DeriveSpec } from './derive-spec'

/**
 * A segment's rate is its media over whole output frames, so it goes past the 4× a user can set: a 4× clip of 121 frames
 * has a 4.03 segment and Ramp up reaches 7.7 at 30 fps (review #1, which refused every made file of such a project).
 */
const MAX_SEGMENT_RATE = 64

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
const media = (v: unknown): v is string => typeof v === 'string' && v.length < 1024 && isMovieMediaPath(v)

/** A made-file spec the editor may ask for (server only): one of the four kinds, its files inside the projects or ComfyUI's output folder. */
export function validDeriveSpec(v: unknown, depth = 0): v is DeriveSpec {
  if (!v || typeof v !== 'object' || depth > 3) return false
  const s = v as Record<string, unknown>
  const input = (i: unknown) => !!i && typeof i === 'object' && ('path' in i ? media((i as { path: unknown }).path) : validDeriveSpec(i, depth + 1))
  switch (s.kind) {
    case 'stabilise': return input(s.input)
    case 'dense': {
      const w = s.window as { inSec?: unknown; outSec?: unknown } | undefined
      const windowOk = w === undefined || (!!w && num(w.inSec, 0, 1e5) && num(w.outSec, 0, 1e5) && (w.inSec as number) < (w.outSec as number))
      return (s.how === 'blend' || s.how === 'rife') && num(s.fps, 1, 240) && windowOk && input(s.input)
    }
    case 'reverse': return num(s.inSec, 0, 1e5) && num(s.outSec, 0, 1e5) && (s.inSec as number) < (s.outSec as number) && input(s.input)
    case 'sound':
      return media(s.path) && num(s.inSec, 0, 1e5) && num(s.outSec, 0, 1e5) && typeof s.reverse === 'boolean' && typeof s.keepPitch === 'boolean'
        && num(s.fps, 1, 240) && Array.isArray(s.segments) && s.segments.length > 0 && s.segments.length <= 2000
        && s.segments.every((g: { frames?: unknown; u0?: unknown; rate?: unknown }) => Number.isInteger(g?.frames) && num(g.frames, 1, 1e6) && num(g.u0, 0, 1e5) && num(g.rate, 0, MAX_SEGMENT_RATE))
    default: return false
  }
}
