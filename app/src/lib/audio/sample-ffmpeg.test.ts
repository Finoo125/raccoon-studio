import { describe, expect, it } from 'vitest'
import { portraitArgs, sampleArgs } from './sample-ffmpeg'

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

describe('sampleArgs', () => {
  it('cuts the stretch and makes H3 stereo 32 kHz', () => {
    const a = sampleArgs('in.mp4', 'out.wav', 2, 9.5, { rate: 32000, channels: 2 })
    expect(a.join(' ')).toContain('-ac 2 -ar 32000')
    expect(after(a, '-ss')).toBe('2')
    expect(after(a, '-to')).toBe('9.5')
    expect(a.indexOf('-ss')).toBeLessThan(a.indexOf('-i'))
    expect(a.at(-1)).toBe('out.wav')
    expect(a).toContain('-vn')
  })
  it('makes the clone sample 48 kHz mono', () => {
    expect(sampleArgs('in.wav', 'o.wav', 0, 8, { rate: 48000, channels: 1 }).join(' ')).toContain('-ac 1 -ar 48000')
  })
  it('never keeps more than 30 s', () => {
    expect(after(sampleArgs('in.wav', 'o.wav', 5, 100, { rate: 48000, channels: 1 }), '-to')).toBe('35')
  })
})

describe('portraitArgs', () => {
  it('takes one frame at the moment, square-ish and small', () => {
    const a = portraitArgs('clip.mp4', 'p.jpg', 3.25)
    expect(after(a, '-ss')).toBe('3.25')
    expect(after(a, '-frames:v')).toBe('1')
    expect(a.at(-1)).toBe('p.jpg')
  })
})
