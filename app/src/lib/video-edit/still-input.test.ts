import { describe, expect, test } from 'vitest'
import { stillInput } from './still-input'

describe('a picture as a still input (part 7)', () => {
  test('a picture loops one frame for the clip, as before', () => {
    expect(stillInput('/o/a.png', 24, 2)).toEqual({ args: ['-loop', '1', '-framerate', '24', '-t', '2', '-i', '/o/a.png'], filter: '' })
  })

  test("a GIF is read as it is and its first frame held (ffmpeg's GIF reader has no -loop: Results #30)", () => {
    expect(stillInput('/o/a.GIF', 24, 2)).toEqual({ args: ['-i', '/o/a.GIF'], filter: 'trim=end_frame=1,loop=loop=-1:size=1:start=0,setpts=N/24/TB,' })
  })
})
