/**
 * Loudness as BS.1770 reads it (part 7, the meter's "LUFS now"): channels K-weighted (the preview's filters), their mean
 * squares summed (front left and right weigh 1). The export's integrated figure gates and averages a whole video; the
 * meter's short-term reading is the last 3 s, ungated, so the two only agree on steady sound.
 */
export function lufsFromMeanSquare([l, r]: [number, number]): number | null {
  const sum = l + r
  return sum > 0 ? -0.691 + 10 * Math.log10(sum) : null
}

/** Short-term loudness at `now`: the power mean of the blocks of the last `windowSec` seconds (`t` in seconds). */
export function shortTermLufs(blocks: { t: number; ms: [number, number] }[], now: number, windowSec = 3): number | null {
  const recent = blocks.filter((b) => b.t > now - windowSec && b.t <= now)
  if (recent.length === 0) return null
  const mean = (i: 0 | 1) => recent.reduce((s, b) => s + b.ms[i], 0) / recent.length
  return lufsFromMeanSquare([mean(0), mean(1)])
}
