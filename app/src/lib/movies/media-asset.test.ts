import { afterAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { buildAsset } from './media-asset'

// Real files made by ffmpeg: what the preview places must be the size ffmpeg shows (review I3, I4).
const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-asset-'))
const ff = (...args: string[]) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { cwd: dir })
  if (r.status !== 0) throw new Error(String(r.stderr))
}
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe.skipIf(!HAS_FFMPEG)('buildAsset', () => {
  it('records a picture’s own size', async () => {
    ff('-f', 'lavfi', '-i', 'color=c=red:s=600x900', '-frames:v', '1', 'tall.png')
    const a = await buildAsset(path.join(dir, 'tall.png'), 'imported')
    expect([a?.kind, a?.width, a?.height]).toEqual(['image', 600, 900])
  })

  it('records a phone clip’s upright size', async () => {
    ff('-f', 'lavfi', '-i', 'testsrc=size=320x176:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', 'coded.mp4')
    ff('-display_rotation', '90', '-i', 'coded.mp4', '-c', 'copy', 'phone.mp4')
    const a = await buildAsset(path.join(dir, 'phone.mp4'), 'imported')
    expect([a?.width, a?.height]).toEqual([176, 320])
  })

  it('records a video’s frame rate (part 6: a slow part needs no made copy when the file has the frames)', async () => {
    ff('-f', 'lavfi', '-i', 'testsrc=size=320x176:rate=60:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', 'fast.mp4')
    expect((await buildAsset(path.join(dir, 'fast.mp4'), 'imported'))?.fps).toBe(60)
  })
})
