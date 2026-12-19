import { describe, expect, test } from 'vitest'
import { beatTimes, detectBeats } from './beats'

const RATE = 11025

/** A seeded noise source, so a failing run can be repeated. */
function noise(seed: number) {
  let s = seed
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 1073741824 - 1 }
}

/** `sec` seconds of 5 ms noise clicks every 60/bpm s from `first`, over a noise floor of amplitude `floor`. */
function clicks(bpm: number, sec: number, first: number, floor = 0) {
  const x = new Float32Array(sec * RATE)
  const rnd = noise(7)
  for (let i = 0; i < x.length; i++) x[i] = floor * rnd()
  const truth: number[] = []
  for (let t = first; t < sec - 0.01; t += 60 / bpm) {
    truth.push(t)
    const a = Math.round(t * RATE)
    for (let i = a; i < a + 0.005 * RATE && i < x.length; i++) x[i] += 0.8 * rnd()
  }
  return { x, truth }
}

/** The mean distance from each true click (past the first two seconds) to the nearest beat. */
const error = (beats: number[], truth: number[]) => {
  const d = truth.filter((t) => t > 2).map((t) => Math.min(...beats.map((b) => Math.abs(b - t))))
  return d.reduce((a, b) => a + b, 0) / d.length
}

describe('detectBeats', () => {
  test('120 BPM clicks give beats 0.5 s apart, within 20 ms of the clicks', () => {
    const { x, truth } = clicks(120, 20, 0.25)
    const beats = detectBeats(x, RATE)
    // Beats land on whole hops (11.6 ms), so single gaps alternate; their mean is the tempo.
    const gap = (beats[beats.length - 1] - beats[0]) / (beats.length - 1)
    const err = error(beats, truth)
    console.log(`[beats] 120 BPM: ${beats.length} beats, mean gap ${gap.toFixed(4)} s, mean error ${(err * 1000).toFixed(1)} ms`)
    expect(Math.abs(gap - 0.5)).toBeLessThan(0.005)
    expect(err).toBeLessThan(0.02)
    expect(Math.abs(beats.length - truth.length)).toBeLessThanOrEqual(2)
  })

  test('90 BPM clicks under noise at −20 dB still lock', () => {
    const { x, truth } = clicks(90, 20, 0.4, 0.08)
    const beats = detectBeats(x, RATE)
    const err = error(beats, truth)
    console.log(`[beats] 90 BPM under noise: ${beats.length} beats, mean error ${(err * 1000).toFixed(1)} ms`)
    expect(err).toBeLessThan(0.02)
    expect(Math.abs(beats.length - truth.length)).toBeLessThanOrEqual(2)
  })

  test('a 26-minute file does not overflow the stack', { timeout: 30_000 }, () => {
    const rnd = noise(3)
    const x = Float32Array.from({ length: 26 * 60 * RATE }, () => 0.01 * rnd())
    const t0 = performance.now()
    expect(() => detectBeats(x, RATE)).not.toThrow()
    console.log(`[beats] 26 min of noise: ${((performance.now() - t0) / 1000).toFixed(1)} s`)
  })

  test('silence and a steady tone give no beats', () => {
    expect(detectBeats(new Float32Array(10 * RATE), RATE)).toEqual([])
    const tone = Float32Array.from({ length: 10 * RATE }, (_v, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE))
    expect(detectBeats(tone, RATE)).toEqual([])
  })
})

describe('beatTimes', () => {
  test('beatTimes maps media time to the timeline and keeps the clip\'s range', () => {
    const clip = { id: 'M', assetId: 'm', startSec: 10, inSec: 4, outSec: 6, volume: 1 }
    expect(beatTimes(clip, [3.5, 4, 4.5, 5.5, 6, 7])).toEqual([10, 10.5, 11.5])
  })
})
