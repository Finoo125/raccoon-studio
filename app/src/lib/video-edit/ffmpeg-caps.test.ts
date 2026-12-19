import { expect, test } from 'vitest'
import { parseCaps } from './ffmpeg-caps'

const ENCODERS = ` V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)
 A....D aac                  AAC (Advanced Audio Coding)`
const FILTERS = ` .. vidstabdetect     V->V       Extract relative transformations, pass 1 of 2 for stabilization
 .. subtitles         V->V       Render text subtitles onto input video using the libass library.`

test('parseCaps reads the encoder and filter lists', () => {
  expect(parseCaps(ENCODERS, FILTERS)).toEqual({ nvenc: true, vidstab: true, libass: true })
})

test('a build without them reports false', () => {
  expect(parseCaps(' V....D libx264   x264', ' .. scale  V->V  Scale')).toEqual({ nvenc: false, vidstab: false, libass: false })
})
