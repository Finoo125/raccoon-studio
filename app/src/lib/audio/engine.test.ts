import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { VOXCPM2_FILES, voiceEngineState } from './engine'

const loader = (dirs: string[]) => ({
  RaccoonVoxCPMLoader: { input: { required: { model_dir: [dirs] } }, output: ['VOXCPM'] },
})

describe('voiceEngineState', () => {
  it('is unknown while ComfyUI does not answer (never shown as missing)', () => {
    expect(voiceEngineState(null)).toBe('unknown')
    expect(voiceEngineState(undefined)).toBe('unknown')
  })
  it('names a missing pack when ComfyUI answers without the voice nodes', () => {
    expect(voiceEngineState({})).toBe('no-pack')
  })
  it('names a missing model when the loader lists no VoxCPM2', () => {
    expect(voiceEngineState(loader([]))).toBe('no-model')
    expect(voiceEngineState(loader(['VoxCPM1.5']))).toBe('no-model')
  })
  it('is ready with VoxCPM2 listed', () => {
    expect(voiceEngineState(loader(['VoxCPM2']))).toBe('ready')
  })
})

describe('VOXCPM2_FILES', () => {
  it('downloads the six files the loader needs into models/voxcpm/VoxCPM2', () => {
    expect(VOXCPM2_FILES.map((f) => f.name).sort()).toEqual([
      'audiovae.pth', 'config.json', 'model.safetensors', 'special_tokens_map.json', 'tokenizer.json', 'tokenizer_config.json',
    ])
    for (const f of VOXCPM2_FILES) {
      expect(f.folder).toBe('voxcpm/VoxCPM2')
      expect(f.url).toBe(`https://huggingface.co/openbmb/VoxCPM2/resolve/main/${f.name}`)
    }
    expect(Math.round(VOXCPM2_FILES.reduce((s, f) => s + f.sizeMb, 0) / 100) / 10).toBe(5)
  })
  // The loader lists the folder only once every one of its MODEL_FILES is there: the same six, or a half
  // download would read as installed (or a whole one as missing).
  it('matches MODEL_FILES of the loader node', () => {
    const py = readFileSync(join(process.cwd(), '..', 'comfyui/vendor-custom-nodes/RaccoonAudioNodes/voxcpm_nodes.py'), 'utf8')
    const tuple = /MODEL_FILES = \(([^)]*)\)/.exec(py)![1]
    expect([...tuple.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(VOXCPM2_FILES.map((f) => f.name).sort())
  })
})
