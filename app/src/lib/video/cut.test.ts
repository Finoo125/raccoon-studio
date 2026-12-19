import { describe, it, expect } from 'vitest'
import { buildCutArgs, cutLength, cutOutputName } from './cut'

describe('Cut', () => {
  it('keeps a length an edit renders in full', () => {
    expect(cutLength(230)).toBe(226); expect(cutLength(1000)).toBe(362); expect(cutLength(4)).toBeNull()
  })
  it('re-encodes the part at 24 fps, even-sized, sound kept', () => {
    expect(buildCutArgs('http://c/view?x', 3.5, 226, 'out.mp4')).toEqual([
      '-y', '-ss', '3.500', '-i', 'http://c/view?x', '-frames:v', '226', '-t', '9.416667', '-r', '24',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '14', '-preset', 'medium', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', 'out.mp4'])
    expect(buildCutArgs('u', 0, 226, 'o').includes('-noautorotate')).toBe(false)   // a phone clip comes out upright
  })
  it('lands in the Edit Video tools folder', () => {
    expect(cutOutputName(new Date(2026, 10, 28, 9, 5, 7, 42))).toEqual({ subfolder: 'video/EditVideo/2026-11-28', filename: '090507-Cut_042.mp4' })
  })
})
