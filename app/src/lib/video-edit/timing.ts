import type { ClipSpeed, CurvePreset, MovieClip, SpeedPoint } from '@/types/movie'

/**
 * Where a video clip's output frames come from (spec §4.4). A clip is cut into constant-speed segments: same speed is
 * one, a speed curve one every CUT_SEC of output, and a freeze is a segment of speed 0. Both renderers read these
 * segments through the plan, so the preview and the export pick the same frames.
 *
 * Positions are "playback positions" u: media seconds from the first frame the clip shows, in the order it shows them
 * (a reversed clip starts at its trim's end). A curve's `at` is u as a fraction of the trim.
 */

export const MIN_RATE_CONSTANT = 0.25
export const MAX_RATE = 4
export const MIN_RATE_CURVE = 0.1
export const FREEZE_SEC = 2
/** A curve plays as constant-speed pieces of this much output (FCP's retime bar). */
const CUT_SEC = 0.25

/** Read off the board's drawings (decisions table of plan part 4). */
export const CURVE_PRESETS: Record<CurvePreset, SpeedPoint[]> = {
  montage: [{ at: 0, rate: 0.5 }, { at: 0.35, rate: 3 }, { at: 0.7, rate: 0.3 }, { at: 1, rate: 2.5 }],
  hero: [{ at: 0, rate: 1 }, { at: 0.35, rate: 0.25 }, { at: 0.65, rate: 0.25 }, { at: 1, rate: 2 }],
  bullet: [{ at: 0, rate: 3 }, { at: 0.45, rate: 0.1 }, { at: 0.55, rate: 0.1 }, { at: 1, rate: 3 }],
  'ramp-up': [{ at: 0, rate: 0.25 }, { at: 1, rate: 4 }],
  'ramp-down': [{ at: 0, rate: 4 }, { at: 1, rate: 0.25 }],
  'by-hand': [{ at: 0, rate: 1 }, { at: 1, rate: 1 }],
}

export interface Segment {
  /** Clip-relative output frames. */
  startFrame: number
  frames: number
  /** Playback position at the segment's start. */
  u0: number
  /** Playback seconds per output second; 0 = a freeze. */
  rate: number
}

export const mediaLength = (c: MovieClip): number => c.outSec - c.inSec
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export const playbackToMedia = (c: MovieClip, u: number): number => (c.speed?.reverse ? c.outSec - u : c.inSec + u)

/** The freezes whose frame is inside the trim, as playback positions, in playback order. */
function freezesIn(c: MovieClip): { u: number; d: number }[] {
  const out: { u: number; d: number }[] = []
  for (const f of c.freezes ?? []) {
    if (f.durationSec <= 0 || f.atSec < c.inSec - 1e-9 || f.atSec >= c.outSec - 1e-9) continue
    out.push({ u: Math.max(0, c.speed?.reverse ? c.outSec - f.atSec : f.atSec - c.inSec), d: f.durationSec })
  }
  return out.sort((a, b) => a.u - b.u)
}

export function isRetimed(c: MovieClip): boolean {
  const s = c.speed
  return (!!s && (s.rate !== 1 || !!s.curve || !!s.reverse)) || freezesIn(c).length > 0
}

/** The speed at a fraction of the trim (playback order): the curve's, linear in log2(rate), or the same speed. */
export function rateAt(c: MovieClip, at: number): number {
  const s = c.speed
  if (!s) return 1
  if (!s.curve) return clamp(s.rate, MIN_RATE_CONSTANT, MAX_RATE)
  const pts = s.curve.points
  const r = (v: number) => clamp(v, MIN_RATE_CURVE, MAX_RATE)
  if (at <= pts[0].at) return r(pts[0].rate)
  for (let i = 1; i < pts.length; i++) {
    if (at > pts[i].at) continue
    const a = pts[i - 1], b = pts[i]
    const f = b.at > a.at ? (at - a.at) / (b.at - a.at) : 1
    return r(2 ** (Math.log2(r(a.rate)) + f * (Math.log2(r(b.rate)) - Math.log2(r(a.rate)))))
  }
  return r(pts[pts.length - 1].rate)
}

type Piece = { u0: number; u1: number; t0: number; t1: number; hold: boolean }

/** The clip in playback order as pieces of motion and freezes, with exact output times (seconds). */
function pieces(c: MovieClip): Piece[] {
  const L = mediaLength(c)
  const out: Piece[] = []
  let u = 0
  let t = 0
  const curve = !!c.speed?.curve
  const move = (to: number) => {
    if (to <= u) return
    if (!curve) {
      const dt = (to - u) / rateAt(c, 0)
      out.push({ u0: u, u1: to, t0: t, t1: t + dt, hold: false })
      u = to
      t += dt
      return
    }
    // Integrate du / rate in small steps; close a piece whenever it holds CUT_SEC of output.
    const steps = Math.max(8, Math.ceil((to - u) * 96))
    const du = (to - u) / steps
    let start = u, startT = t
    for (let k = 0; k < steps; k++) {
      let rem = du
      const rate = rateAt(c, (u + du / 2) / L)
      while (rem > 1e-12) {
        const room = (CUT_SEC - (t - startT)) * rate
        if (room <= rem) {
          u += room; t += room / rate; rem -= room
          out.push({ u0: start, u1: u, t0: startT, t1: t, hold: false })
          start = u; startT = t
        } else {
          u += rem; t += rem / rate; rem = 0
        }
      }
    }
    u = to
    if (u - start > 1e-9) out.push({ u0: start, u1: u, t0: startT, t1: t, hold: false })
  }
  for (const f of freezesIn(c)) {
    move(f.u)
    out.push({ u0: f.u, u1: f.u, t0: t, t1: t + f.d, hold: true })
    t += f.d
  }
  move(L)
  return out
}

/** Seconds the clip's motion lasts (its timeline length without freezes): media length × mean of 1 / speed. */
export function motionLength(c: MovieClip): number {
  return pieces(c).reduce((t, p) => (p.hold ? t : t + p.t1 - p.t0), 0)
}

/** Seconds on the timeline, before rounding to frames. */
export function retimedLength(c: MovieClip): number {
  const p = pieces(c)
  return p.length ? p[p.length - 1].t1 : 0
}

/**
 * The clip's output frames as constant-speed segments. Frame boundaries are the pieces' output times rounded, so the
 * segments add up to round(retimedLength · fps) (at least 1). A piece that rounds to no frames gives its media to its
 * neighbour; a freeze that does is dropped.
 */
export function clipSegments(c: MovieClip, fps: number): Segment[] {
  if (!isRetimed(c)) return [{ startFrame: 0, frames: Math.max(1, Math.round(mediaLength(c) * fps)), u0: 0, rate: 1 }]
  type Out = { startFrame: number; frames: number; u0: number; u1: number; hold: boolean }
  const out: Out[] = []
  let carry: number | null = null // the start of motion that got no frames
  for (const p of pieces(c)) {
    const f0 = Math.round(p.t0 * fps)
    const frames = Math.round(p.t1 * fps) - f0
    if (p.hold) {
      if (frames > 0) out.push({ startFrame: f0, frames, u0: p.u0, u1: p.u0, hold: true })
      continue
    }
    const u0: number = carry ?? p.u0
    carry = frames === 0 ? u0 : null
    if (frames > 0) out.push({ startFrame: f0, frames, u0, u1: p.u1, hold: false })
  }
  if (carry !== null) {
    // Motion at the very end got no frames: the last motion segment takes it.
    const prev = [...out].reverse().find((s) => !s.hold)
    if (prev) prev.u1 = mediaLength(c)
  }
  if (out.length === 0) out.push({ startFrame: 0, frames: 1, u0: 0, u1: mediaLength(c), hold: false })
  return out.map((s) => ({ startFrame: s.startFrame, frames: s.frames, u0: s.u0, rate: s.hold ? 0 : (s.u1 - s.u0) / (s.frames / fps) }))
}

/** Output frames of the clip on the timeline. */
export const timelineFrames = (c: MovieClip, fps: number): number => clipSegments(c, fps).reduce((n, s) => n + s.frames, 0)

/** The media time shown `tSec` into the clip's output (a freeze shows its frame's time). */
export function outputToMedia(c: MovieClip, tSec: number, fps: number): number {
  const segs = clipSegments(c, fps)
  const f = tSec * fps
  const s = segs.find((x) => f < x.startFrame + x.frames) ?? segs[segs.length - 1]
  return playbackToMedia(c, s.u0 + ((f - s.startFrame) / fps) * s.rate)
}

/** Seconds into the clip's output where a media time is first shown; null outside the trim. */
export function mediaToOutput(c: MovieClip, mediaSec: number, fps: number): number | null {
  const u = c.speed?.reverse ? c.outSec - mediaSec : mediaSec - c.inSec
  if (u < -1e-9 || u > mediaLength(c) + 1e-9) return null
  const segs = clipSegments(c, fps).filter((s) => s.rate > 0)
  const s = segs.find((x) => u <= x.u0 + (x.frames / fps) * x.rate + 1e-9) ?? segs[segs.length - 1]
  if (!s) return 0
  return (s.startFrame + ((Math.max(u, s.u0) - s.u0) / s.rate) * fps) / fps
}

/** Each half's speed after a split at a fraction of the trim (playback order): its part of the curve, re-spread. */
export function splitSpeed(c: MovieClip, at: number): [ClipSpeed | undefined, ClipSpeed | undefined] {
  const s = c.speed
  if (!s) return [undefined, undefined]
  if (!s.curve) return [{ ...s }, { ...s }]
  const r = rateAt(c, at)
  const pts = s.curve.points
  const left = [...pts.filter((p) => p.at < at).map((p) => ({ at: p.at / at, rate: p.rate })), { at: 1, rate: r }]
  const right = [{ at: 0, rate: r }, ...pts.filter((p) => p.at > at).map((p) => ({ at: (p.at - at) / (1 - at), rate: p.rate }))]
  return [{ ...s, curve: { preset: 'by-hand', points: left } }, { ...s, curve: { preset: 'by-hand', points: right } }]
}
