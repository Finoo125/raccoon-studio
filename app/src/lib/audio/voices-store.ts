import fs from 'fs'
import path from 'path'
import { getDataDir } from '@/lib/system/paths'
import { readJson, writeJson } from '@/lib/system/json-store'
import type { Voice } from './voices'

/** Server-only: the saved voices, `<data dir>/voices.json`; portraits in `<data dir>/voices/<id>.jpg`. */
const FILE = 'voices.json'

export const portraitPath = (id: string) => path.join(getDataDir(), 'voices', `${id}.jpg`)

const all = (): Voice[] => readJson<Voice[]>(FILE, [])

export function listVoices(): Voice[] {
  return [...all()].sort((a, b) => b.createdAt - a.createdAt)
}

export function getVoice(id: string): Voice | null {
  return all().find((v) => v.id === id) ?? null
}

export function saveVoice(v: Voice): void {
  writeJson(FILE, [...all().filter((x) => x.id !== v.id), v])
}

export function updateVoice(id: string, patch: Partial<Pick<Voice, 'name' | 'portrait'>>): Voice | null {
  const v = getVoice(id)
  if (!v) return null
  const next = { ...v, ...patch }
  saveVoice(next)
  return next
}

/** Removes the record and its portrait; the caller removes the samples (they live in ComfyUI's input folder). */
export function deleteVoice(id: string): Voice | null {
  const v = getVoice(id)
  if (!v) return null
  writeJson(FILE, all().filter((x) => x.id !== id))
  fs.rmSync(portraitPath(id), { force: true })
  return v
}
