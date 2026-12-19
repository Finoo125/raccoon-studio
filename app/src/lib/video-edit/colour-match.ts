import type { ClipGrade } from '@/types/movie'

/**
 * Colour match between clips (spec §4.1): fit the target's per-channel mean and spread to the reference's, as
 * `gain · v + offset` in 0..255, stored in the target's grade so it bakes into the same table (before the look).
 */

type RGB = [number, number, number]
export interface ChannelStats { mean: RGB; std: RGB }

/** Mean and standard deviation of each channel of packed RGB bytes. */
export function channelStats(rgb: Uint8Array): ChannelStats {
  const sum = [0, 0, 0], sq = [0, 0, 0]
  const n = rgb.length / 3
  for (let i = 0; i < rgb.length; i += 3) for (let c = 0; c < 3; c++) { sum[c] += rgb[i + c]; sq[c] += rgb[i + c] * rgb[i + c] }
  const mean = sum.map((s) => s / n) as RGB
  return { mean, std: sq.map((s, c) => Math.sqrt(Math.max(0, s / n - mean[c] * mean[c]))) as RGB }
}

const r4 = (x: number) => Number(x.toFixed(4))

/**
 * The transform that gives `tgt` the reference's mean and spread per channel. The gain stays within 0.5..2 (a clip is
 * evened out, not repainted); a flat target channel is only shifted.
 */
export function fitMatch(ref: ChannelStats, tgt: ChannelStats): NonNullable<ClipGrade['match']> {
  const gain = [0, 1, 2].map((c) => (tgt.std[c] < 1e-6 ? 1 : Math.min(2, Math.max(0.5, ref.std[c] / tgt.std[c])))) as RGB
  const offset = [0, 1, 2].map((c) => ref.mean[c] - gain[c] * tgt.mean[c]) as RGB
  return { gain: gain.map(r4) as RGB, offset: offset.map(r4) as RGB }
}
