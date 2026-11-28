import { describe, it, expect, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { familiesIn } from './model-families'

describe('familiesIn', () => {
  const old = process.env.COMFYUI_MODELS_DIR
  afterEach(() => { process.env.COMFYUI_MODELS_DIR = old })

  it('keys safetensors files by their forward-slash path in the folder; other files are skipped', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'families-'))
    fs.mkdirSync(path.join(dir, 'loras', 'sub'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'loras', 'sub', 'a.safetensors'), 'not a header')
    fs.writeFileSync(path.join(dir, 'loras', 'b.ckpt'), 'pickle')
    process.env.COMFYUI_MODELS_DIR = dir
    expect(familiesIn('loras')).toEqual({ 'sub/a.safetensors': null })
  })

  it('an unknown folder or no models dir answers nothing', () => {
    expect(familiesIn('../secrets')).toEqual({})
    delete process.env.COMFYUI_MODELS_DIR
    expect(familiesIn('loras')).toEqual({})
  })
})
