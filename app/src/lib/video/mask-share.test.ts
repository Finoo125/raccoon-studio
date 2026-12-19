import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const calls: string[][] = []
vi.mock('node:child_process', () => ({
  execFile: (_bin: string, args: string[], _o: unknown, cb: (e: null, out: Buffer) => void) => { calls.push(args); cb(null, Buffer.alloc(16 * 8)) },
}))
let local: string | null = null
vi.mock('./clip-root', () => ({ clipPath: () => local }))
vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy:8188' }))

const { sharesFromGray, maskShares } = await import('./mask-share')

describe('sharesFromGray', () => {
  it('is the marked share of each frame', () => {
    expect(sharesFromGray(new Uint8Array([255, 0, 0, 0, 0, 0, 0, 0]), 2, 2)).toEqual([0.25, 0])
  })
  it('counts a pixel as marked above the middle grey (encoding blurs the edge)', () => {
    expect(sharesFromGray(new Uint8Array([128, 127, 200, 10]), 2, 2)).toEqual([0.5])
  })
})

describe('maskShares', () => {
  beforeEach(() => { calls.length = 0 })
  it('reads the mask clip from disk where the app finds it', async () => {
    local = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mask-')), 'm.mkv')
    fs.writeFileSync(local, '')
    expect(await maskShares('edit-video-marks/m_00001.mkv [output]', 64, 32)).toEqual([0])
    expect(calls[0][calls[0].indexOf('-i') + 1]).toBe(local)
  })
  // Review 2026-11-29 #4: on a fixed 64×64 grid a 10×10 px mark never reached middle grey and read as lost on every
  // frame. A quarter of the render size keeps whole 4×4 cells inside any mark worth the name.
  it('reads the shares on a quarter of the render size', async () => {
    local = null
    await maskShares('edit-video-marks/m_00001.mkv [output]', 64, 32)
    expect(calls[0][calls[0].indexOf('-vf') + 1]).toBe('scale=16:8:flags=area')
  })
  // The wiki sandbox's output folder is not ComfyUI's: the follow's clip is only in ComfyUI's, so it is asked of ComfyUI.
  it("asks ComfyUI's /view for a mask clip that is not where the app looks", async () => {
    local = path.join(os.tmpdir(), 'no-such-dir', 'm.mkv')
    await maskShares('edit-video-marks/m_00001.mkv [output]', 64, 32)
    expect(calls[0][calls[0].indexOf('-i') + 1]).toBe('http://comfy:8188/view?filename=m_00001.mkv&subfolder=edit-video-marks&type=output')
  })
})
