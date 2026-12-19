import { describe, it, expect } from 'vitest'
import { buildFirstFrameArgs, buildFrameAtArgs, firstFrameSizeOk } from './first-frame'

// Final review #2 (2026-11-30): "Edit the first frame" took the frame from Edge's player, which decodes an untagged H3
// clip as BT.709, while ComfyUI's VideoHelperSuite (and every measured frame) decodes it as BT.601: up to ~7 dE on reds,
// enough to put unedited areas into the colour match's key. ffmpeg on the server decodes as the render's loader does.
describe('the first frame for Follow an edited frame', () => {
  it('is frame 0, filled and centre-cropped to the render size as the loader crops, as a PNG on stdout', () => {
    expect(buildFirstFrameArgs('C:/out/video/walk.mp4', 608, 1056)).toEqual([
      '-v', 'error', '-i', 'C:/out/video/walk.mp4',
      // in_color_matrix=bt601: the loader (OpenCV) ignores a BT.709 tag; ffmpeg's auto honoured it, 8.66 mean / 43 max
      // off VideoHelperSuite's frame 0 on a tagged clip, 0.0 with the matrix forced (Plan 2 re-review #3, 2026-12-01).
      '-vf', 'scale=608:1056:force_original_aspect_ratio=increase:in_color_matrix=bt601,crop=608:1056',
      '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-',
    ])
  })
  it('decodes with BT.601 whatever the tag (as OpenCV in the loader), and leaves the rotation to ffmpeg (a phone clip upright)', () => {
    const args = buildFirstFrameArgs('u', 608, 1056).join(' ')
    expect(args).toContain('in_color_matrix=bt601')
    expect(args).not.toMatch(/colorspace|colormatrix|-noautorotate/)
  })
  it('takes one frame at a time with the decoder the swap uses', () => {
    expect(buildFrameAtArgs('in.mp4', 12.5)).toEqual(['-v', 'error', '-ss', '12.500', '-i', 'in.mp4', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
    expect(buildFrameAtArgs('in.mp4', -1)[3]).toBe('0.000')
  })
  it('takes render sizes only', () => {
    expect(firstFrameSizeOk(608, 1056)).toBe(true)
    expect(firstFrameSizeOk(0, 1056)).toBe(false)
    expect(firstFrameSizeOk(608.5, 1056)).toBe(false)
    expect(firstFrameSizeOk(608, 8192)).toBe(false)
  })
})
