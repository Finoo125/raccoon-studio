import type { VolumePoint } from '@/types/movie'

/**
 * A sound's volume line as both renderers read it (spec §4.7): seconds from the sound's start → absolute gain. Before
 * the first point the line holds its gain, after the last its gain; an empty line is the clip's `volume` throughout.
 */
export type PlanLine = { t: number; gain: number }[]

/** The line at a time. */
export function gainAt(line: PlanLine, volume: number, t: number): number {
  if (line.length === 0) return volume
  if (t <= line[0].t) return line[0].gain
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]
    const b = line[i]
    if (t <= b.t) return b.t === a.t ? b.gain : a.gain + ((b.gain - a.gain) * (t - a.t)) / (b.t - a.t)
  }
  return line[line.length - 1].gain
}

/**
 * A clip's volume points (media time) as its line: the points inside the clip, moved to start at 0, with the line's
 * values at both ends, so a renderer never needs points outside the clip.
 */
export function planLine(points: VolumePoint[] | undefined, srcInSec: number, lenSec: number): PlanLine {
  if (!points || points.length === 0) return []
  const media = points.map((p) => ({ t: p.atSec - srcInSec, gain: p.gain })).sort((a, b) => a.t - b.t)
  const inside = media.filter((p) => p.t > 0 && p.t < lenSec)
  return [{ t: 0, gain: gainAt(media, 1, 0) }, ...inside, { t: lenSec, gain: gainAt(media, 1, lenSec) }]
}

const num = (x: number) => String(Number(x.toFixed(6)))

/**
 * The line as one ffmpeg expression in `t` (or another variable, `n` for a followed fill's frames): the first gain plus
 * each segment's slope times how far into it `t` is, `slope·(clip(t,tᵢ,tᵢ₊₁)−tᵢ)`. Flat, so a long ducked song does not
 * nest hundreds of `if`s.
 */
export function lineExpr(line: PlanLine, t = 't'): string {
  let expr = num(line[0]?.gain ?? 1)
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]
    const b = line[i]
    if (b.gain === a.gain) continue
    if (b.t <= a.t) { expr += `${b.gain < a.gain ? '-' : '+'}${num(Math.abs(b.gain - a.gain))}*gte(${t},${num(a.t)})`; continue } // a step
    const slope = (b.gain - a.gain) / (b.t - a.t)
    expr += `${slope < 0 ? '-' : '+'}${num(Math.abs(slope))}*(clip(${t},${num(a.t)},${num(b.t)})-${num(a.t)})`
  }
  return expr
}

export const toDb =(gain: number): number => (gain <= 0 ? -Infinity : 20 * Math.log10(gain))
export const fromDb = (db: number): number => 10 ** (db / 20)

/** The line moved with the clip's Volume: every gain times to / from. */
export function scaleLine(points: VolumePoint[], from: number, to: number): VolumePoint[] {
  const k = from > 0 ? to / from : 0
  return points.map((p) => ({ ...p, gain: from > 0 ? p.gain * k : to }))
}
