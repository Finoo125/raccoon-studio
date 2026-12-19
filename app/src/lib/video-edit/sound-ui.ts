import { fromDb, toDb } from './sound'

/**
 * The volume line on the timeline (board "Sound"): height is linear in dB, from +6 dB at the top of a lane to −30 dB
 * (and anything quieter) at its bottom, so 0 dB sits a sixth of the way down.
 */
const TOP_DB = 6
const BOTTOM_DB = -30

export function gainToY(gain: number, h: number): number {
  const db = Math.max(BOTTOM_DB, Math.min(TOP_DB, toDb(gain)))
  return ((TOP_DB - db) / (TOP_DB - BOTTOM_DB)) * h
}

export function yToGain(y: number, h: number): number {
  const db = TOP_DB - (Math.max(0, Math.min(h, y)) / h) * (TOP_DB - BOTTOM_DB)
  return fromDb(db)
}

/**
 * A waveform's bars as one SVG path (one unit wide each, 0.7 drawn, centred in a lane `height` tall with 3 units of
 * margin): one element however long the sound, where a rect per bar drew up to 24,000 of them.
 */
export function waveformPath(peaks: number[], height: number): string {
  let d = ''
  for (let i = 0; i < peaks.length; i++) {
    const h = Math.max(1, (peaks[i] / 255) * (height - 6))
    d += `M${+(i + 0.15).toFixed(2)} ${+((height - h) / 2).toFixed(2)}h0.7v${+h.toFixed(2)}h-0.7z`
  }
  return d
}

/** The index of the drawn point under the pointer, or null. */
export function pointAt(points: { x: number; y: number }[], x: number, y: number, radius = 6): number | null {
  let best: number | null = null
  let bestD = radius * radius
  points.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2
    if (d <= bestD) { best = i; bestD = d }
  })
  return best
}

/**
 * The bars of a waveform a clip shows: its trim in the file's peaks, at the peaks' own rate (a long file gets fewer
 * peaks a second, since the route caps their count).
 */
export function peakRange(peaks: number, durationSec: number, inSec: number, outSec: number): [number, number] {
  const rate = durationSec > 0 ? peaks / durationSec : 0
  return [Math.max(0, Math.floor(inSec * rate)), Math.min(peaks, Math.ceil(outSec * rate))]
}
