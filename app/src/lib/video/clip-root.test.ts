import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { clipPath, resolveClip } from './clip-root'

vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://127.0.0.1:8188/' }) }))

const saved = { ...process.env }
beforeEach(() => {
  process.env.COMFYUI_OUTPUT_DIR = path.resolve('/comfy/output')
  delete process.env.COMFYUI_DIR
})
afterEach(() => { process.env = { ...saved } })

describe('clipPath', () => {
  it('finds a gallery clip under the output folder and an upload under ComfyUI\'s input folder', () => {
    expect(clipPath('output', 'video/MinimaxH3/2026-11-28', 'a.mp4')).toBe(path.resolve('/comfy/output/video/MinimaxH3/2026-11-28/a.mp4'))
    expect(clipPath('input', '', 'phone.mp4')).toBe(path.resolve('/comfy/input/phone.mp4'))
  })

  it('refuses a path that climbs out of its folder', () => {
    expect(clipPath('output', '..', 'secret.mp4')).toBeNull()
    expect(clipPath('output', 'video', '../../input/x.mp4')).toBeNull()
    expect(clipPath('input', '../output', 'x.mp4')).toBeNull()
  })

  it('is null when the folders are not configured', () => {
    delete process.env.COMFYUI_OUTPUT_DIR
    delete process.env.COMFYUI_MODELS_DIR
    expect(clipPath('output', 'video', 'a.mp4')).toBeNull()
    expect(clipPath('input', '', 'a.mp4')).toBeNull()
  })
})

describe('resolveClip (the first-frame, frame and view-copy routes)', () => {
  const usage = 'Need { filename, subfolder?, type: input|output }'

  it('refuses a `..` in any segment of subfolder or filename, either separator, before touching the disk', () => {
    for (const body of [
      { filename: 'x.mp4', subfolder: '..', type: 'output' },
      { filename: '../x.mp4', type: 'input' },
      { filename: 'x.mp4', subfolder: 'video\\..\\..', type: 'output' },
      { filename: '..\\secret.mp4', subfolder: 'video', type: 'input' },
    ]) expect(resolveClip(body, usage)).toEqual({ error: usage, status: 400 })
  })

  it('refuses a body without a filename or a known type', () => {
    expect(resolveClip(null, usage)).toEqual({ error: usage, status: 400 })
    expect(resolveClip({ filename: 'x.mp4', type: 'temp' }, usage)).toEqual({ error: usage, status: 400 })
    expect(resolveClip({ filename: 'x.mp4', subfolder: 3, type: 'output' }, usage)).toEqual({ error: usage, status: 400 })
  })

  it('reads a clip on this disk itself, says 404 for a Gallery clip that is gone, and asks /view when the folder is unknown', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-root-'))
    try {
      process.env.COMFYUI_OUTPUT_DIR = root
      fs.mkdirSync(path.join(root, 'video'))
      fs.writeFileSync(path.join(root, 'video', 'a.mp4'), 'x')
      const here = path.join(root, 'video', 'a.mp4')
      expect(resolveClip({ filename: 'a.mp4', subfolder: 'video', type: 'output' }, usage))
        .toEqual({ ref: { filename: 'a.mp4', subfolder: 'video', type: 'output' }, file: here, input: here })
      expect(resolveClip({ filename: 'b.mp4', subfolder: 'video', type: 'output' }, usage))
        .toEqual({ error: 'This clip is gone from the Gallery.', status: 404 })
      delete process.env.COMFYUI_OUTPUT_DIR
      expect(resolveClip({ filename: 'b.mp4', type: 'output' }, usage)).toEqual({
        ref: { filename: 'b.mp4', subfolder: '', type: 'output' }, file: null,
        input: 'http://127.0.0.1:8188/view?filename=b.mp4&subfolder=&type=output',
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
