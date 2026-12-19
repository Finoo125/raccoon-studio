/** A waveform's bars: the loudest |sample| in each of `bars` equal stretches, 0..1. */
export function peaksOf(samples: Float32Array, bars: number): number[] {
  const out = new Array<number>(bars).fill(0)
  for (let b = 0; b < bars; b++) {
    const from = Math.floor((b * samples.length) / bars)
    const to = Math.floor(((b + 1) * samples.length) / bars)
    let max = 0
    for (let i = from; i < to; i++) max = Math.max(max, Math.abs(samples[i]))
    out[b] = Math.min(1, max)
  }
  return out
}
