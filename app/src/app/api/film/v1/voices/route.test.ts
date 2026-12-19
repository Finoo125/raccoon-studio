import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GET } from './route'
import { GET as sample } from './[id]/sample/route'
import { saveVoice } from '@/lib/audio/voices-store'
import { POST as prefill } from '../prefills/route'
import { takePrefill } from '@/lib/film/prefills'

let dir: string
const env = { data: process.env.RACCOON_DATA_DIR, comfy: process.env.COMFYUI_DIR }
const ID = '0f8b2c1e-3a4d-4e5f-8a9b-0c1d2e3f4a5b'
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-voices-'))
  process.env.RACCOON_DATA_DIR = dir
  saveVoice({ id: ID, name: 'Lena', how: 'described', description: 'warm, low', sample: 'voices/v.wav', h3Sample: 'voices/v-h3.wav', transcript: 'Hello', consent: false, createdAt: 5 })
})
afterEach(() => {
  for (const [k, v] of [['RACCOON_DATA_DIR', env.data], ['COMFYUI_DIR', env.comfy]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('Film API voices (Film Studio voices round)', () => {
  it('lists the voices without their files', async () => {
    expect(await (await GET()).json()).toEqual({ voices: [{ id: ID, name: 'Lena', how: 'described', createdAt: 5, description: 'warm, low', transcript: 'Hello' }] })
  })

  it('serves a voice’s sample; one that is not there is a 404', async () => {
    process.env.COMFYUI_DIR = dir
    fs.mkdirSync(path.join(dir, 'input', 'voices'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'input', 'voices', 'v.wav'), 'RIFF')
    const ok = await sample(new Request('http://x'), { params: Promise.resolve({ id: ID }) })
    expect([ok.status, ok.headers.get('Content-Type'), await ok.text()]).toEqual([200, 'audio/wav', 'RIFF'])
    const res = await sample(new Request('http://x'), { params: Promise.resolve({ id: '1f8b2c1e-3a4d-4e5f-8a9b-0c1d2e3f4a5b' }) })
    expect(res.status).toBe(404)
    expect((await sample(new Request('http://x'), { params: Promise.resolve({ id: '../x' }) })).status).toBe(404)
  })

  it('a prefill with a voice carries its H3 sample; an unknown voice is refused', async () => {
    const body = (voice: string) => new Request('http://x', { method: 'POST', body: JSON.stringify({ prompt: 'She speaks', durationSeconds: 8, orientation: 'landscape', references: [], voice }) })
    const res = await prefill(body(ID))
    expect(res.status).toBe(201)
    expect(takePrefill((await res.json()).id)).toMatchObject({ voice: ID, voiceSample: 'voices/v-h3.wav' })
    expect((await prefill(body('1f8b2c1e-3a4d-4e5f-8a9b-0c1d2e3f4a5b'))).status).toBe(400)
  })
})
