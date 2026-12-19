import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deleteVoice, getVoice, listVoices, saveVoice, updateVoice } from './voices-store'
import type { Voice } from './voices'

let dir: string
const before = process.env.RACCOON_DATA_DIR

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voices-'))
  process.env.RACCOON_DATA_DIR = dir
})
afterEach(() => {
  if (before === undefined) delete process.env.RACCOON_DATA_DIR
  else process.env.RACCOON_DATA_DIR = before
  fs.rmSync(dir, { recursive: true, force: true })
})

const voice = (id: string, createdAt: number): Voice => ({
  id, name: `V ${id}`, how: 'described', description: 'An old man', sample: `voices/${id}.wav`,
  h3Sample: `voices/${id}-h3.wav`, transcript: 'Hello.', consent: false, createdAt,
})

describe('the voices store', () => {
  it('round-trips voices, newest first', () => {
    saveVoice(voice('a', 1))
    saveVoice(voice('b', 2))
    expect(listVoices().map((v) => v.id)).toEqual(['b', 'a'])
    expect(getVoice('a')?.description).toBe('An old man')
  })

  it('renames a voice', () => {
    saveVoice(voice('a', 1))
    expect(updateVoice('a', { name: 'Mara' })?.name).toBe('Mara')
    expect(getVoice('a')?.name).toBe('Mara')
    expect(updateVoice('zz', { name: 'x' })).toBeNull()
  })

  it('deletes a voice and its portrait', () => {
    saveVoice({ ...voice('a', 1), portrait: true })
    fs.mkdirSync(path.join(dir, 'voices'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'voices', 'a.jpg'), 'x')
    expect(deleteVoice('a')?.id).toBe('a')
    expect(listVoices()).toEqual([])
    expect(fs.existsSync(path.join(dir, 'voices', 'a.jpg'))).toBe(false)
    expect(deleteVoice('a')).toBeNull()
  })
})
