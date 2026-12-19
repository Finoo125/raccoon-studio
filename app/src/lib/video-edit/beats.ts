import type { MovieClip } from '@/types/movie'

/**
 * Beats of a sound file (spec §4.7: "onset detection … cached on the asset; with Show beats on they are snap
 * targets"). Not every onset (a busy song is a wall of them) but an even grid that follows them: spectral-flux onset
 * strength, a tempo from its autocorrelation, then Ellis' dynamic-programming beat tracker (2007), which lets each beat
 * move to the onset near it at a cost for straying from the tempo.
 */

/** 46 ms windows, 11.6 ms hops at 11025 Hz: 93 ms windows put the beats 12–30 ms early. */
const N = 512
const HOP = 128
/** How much a beat may stray from the tempo (Ellis' α). */
const TIGHTNESS = 100

/** The FFT's twiddle factors, once: computing them per butterfly held the server 2.1 s for a 10-minute song. */
const COS = Float64Array.from({ length: N / 2 }, (_v, k) => Math.cos((-2 * Math.PI * k) / N))
const SIN = Float64Array.from({ length: N / 2 }, (_v, k) => Math.sin((-2 * Math.PI * k) / N))

/** In-place radix-2 FFT of length N (re, im). */
function fft(re: Float64Array, im: Float64Array) {
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const step = N / len
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = COS[k * step], wi = SIN[k * step]
        const a = i + k, b = a + len / 2
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr; im[b] = im[a] - xi
        re[a] += xr; im[a] += xi
      }
    }
  }
}

/** Spectral flux per hop: how much the log spectrum rose since the hop before, summed over its bins. */
function flux(x: Float32Array): Float64Array {
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1)
  const out = new Float64Array(frames)
  const win = Float64Array.from({ length: N }, (_v, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
  const re = new Float64Array(N), im = new Float64Array(N)
  let prev = new Float64Array(N / 2)
  let cur = new Float64Array(N / 2)
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = x[f * HOP + i] * win[i]; im[i] = 0 }
    fft(re, im)
    let sum = 0
    for (let k = 1; k < N / 2; k++) {
      cur[k] = Math.log1p(1000 * Math.hypot(re[k], im[k]))
      if (f > 0) sum += Math.max(0, cur[k] - prev[k])
    }
    out[f] = sum
    ;[prev, cur] = [cur, prev]
  }
  return out
}

export function detectBeats(samples: Float32Array, rate: number): number[] {
  const raw = flux(samples)
  const fr = rate / HOP // hops a second
  // Onset strength: the flux above its 1 s moving mean, in units of its own spread.
  const half = Math.round(fr / 2)
  const o = new Float64Array(raw.length)
  let run = 0
  const pre = new Float64Array(raw.length + 1)
  for (let i = 0; i < raw.length; i++) { run += raw[i]; pre[i + 1] = run }
  for (let i = 0; i < raw.length; i++) {
    const a = Math.max(0, i - half), b = Math.min(raw.length, i + half + 1)
    o[i] = Math.max(0, raw[i] - (pre[b] - pre[a]) / (b - a))
  }
  const mean = o.reduce((s, v) => s + v, 0) / Math.max(1, o.length)
  const sd = Math.sqrt(o.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, o.length))
  // A steady sound changes its spectrum by a hair from hop to hop (its phase against the window): no onsets at all.
  // Measured peaks: clicks 1685, clicks under noise 298, a steady tone 1.3; a rise of 0.05 a bin is the line.
  let peak = 0
  for (const v of o) if (v > peak) peak = v // a loop: Math.max(...o) overflowed the stack on 25 minutes of sound
  if (!(sd > 1e-9) || peak < 0.05 * (N / 2)) return []
  for (let i = 0; i < o.length; i++) o[i] /= sd

  // Tempo: the period (60–180 BPM) whose autocorrelation, weighted toward 120 BPM, is strongest.
  const ac = (lag: number) => { let s = 0; for (let i = lag; i < o.length; i++) s += o[i] * o[i - lag]; return s }
  const minLag = Math.floor((fr * 60) / 180), maxLag = Math.ceil((fr * 60) / 60)
  let best = -1, bestScore = -Infinity
  const acs = new Map<number, number>()
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) acs.set(lag, ac(lag))
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (fr * 60) / lag
    const score = acs.get(lag)! * Math.exp(-0.5 * Math.log2(bpm / 120) ** 2)
    if (score > bestScore) { bestScore = score; best = lag }
  }
  // No pulse at all (silence after a single onset, a steady tone): no beats.
  if (best < 0 || acs.get(best)! < 0.1 * ac(0)) return []
  const [l, c, r] = [acs.get(best - 1)!, acs.get(best)!, acs.get(best + 1)!]
  const p = best + (l - r) / (2 * (l - 2 * c + r) || 1) // the period, refined between whole hops

  // Beats: the best chain of onsets about one period apart.
  const score = new Float64Array(o.length)
  const back = new Int32Array(o.length).fill(-1)
  for (let t = 0; t < o.length; t++) {
    let top = 0
    for (let tau = Math.max(0, Math.floor(t - 2 * p)); tau <= t - Math.round(p / 2); tau++) {
      const v = score[tau] - TIGHTNESS * Math.log((t - tau) / p) ** 2
      if (back[t] < 0 || v > top) { top = v; back[t] = tau }
    }
    score[t] = o[t] + (back[t] >= 0 ? top : 0)
  }
  let t = -1
  for (let i = Math.max(0, Math.floor(o.length - p)); i < o.length; i++) if (t < 0 || score[i] > score[t]) t = i
  const frames: number[] = []
  for (; t >= 0; t = back[t]) frames.push(t)
  // A hop's time: 70 % into its window, where a sharp onset makes the log flux jump. At the window's centre the beats
  // came 6–14 ms early (clicks over silence and over noise); here they land within ±5 ms.
  return frames.reverse().map((f) => Number(((f * HOP + 0.7 * N) / rate).toFixed(4)))
}

/** A clip's beats on the timeline (its file's beats inside its trim). */
export function beatTimes(clip: MovieClip, beats: number[]): number[] {
  return beats.filter((b) => b >= clip.inSec && b < clip.outSec).map((b) => clip.startSec + (b - clip.inSec))
}
