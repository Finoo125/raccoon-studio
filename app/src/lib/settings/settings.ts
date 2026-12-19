import { readJson, writeJson } from '@/lib/system/json-store'

const FILE = 'settings.json'

export interface AppSettings {
  ollamaBaseUrl: string
  ollamaTimeoutMs: number
  ollamaNumCtx: number
  comfyuiBaseUrl: string
  /** Full path to the ffmpeg binary; empty = use `ffmpeg` from PATH. */
  ffmpegPath: string
  /**
   * Another ComfyUI install (or its `models/` folder) whose models this one
   * should also see, so they don't have to be downloaded twice. Empty = off.
   */
  sharedModelsDir: string
  /** AI servers the user added in the Prompt Helper's writer setup (llama.cpp and similar). */
  aiServers: { id: string; address: string; apiKey?: string }[]
  /** GPU turns (Film Studio writers 2026-12-07): free ComfyUI before a local writer loads, unload it before a render. */
  gpuTurns: boolean
}

const num = (v: string | undefined, d: number): number => {
  const n = Number(v)
  return v !== undefined && Number.isFinite(n) ? n : d
}

/** Per field: persisted value → env var → hard default. Re-reads the file each call. */
export function getSettings(): AppSettings {
  const file = readJson<Partial<AppSettings>>(FILE, {})
  return {
    ollamaBaseUrl: file.ollamaBaseUrl ?? process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
    ollamaTimeoutMs: file.ollamaTimeoutMs ?? num(process.env.OLLAMA_TIMEOUT_MS, 180000),
    ollamaNumCtx: file.ollamaNumCtx ?? num(process.env.OLLAMA_NUM_CTX, 8192),
    comfyuiBaseUrl: file.comfyuiBaseUrl ?? process.env.COMFYUI_BASE_URL ?? 'http://127.0.0.1:8188',
    ffmpegPath: file.ffmpegPath ?? process.env.FFMPEG_PATH ?? '',
    sharedModelsDir: file.sharedModelsDir ?? '',
    aiServers: Array.isArray(file.aiServers) ? file.aiServers : [],
    gpuTurns: file.gpuTurns ?? true,
  }
}

/** Merges `patch` over the persisted file (NOT over env-derived values) and saves. */
export function setSettings(patch: Partial<AppSettings>): AppSettings {
  const file = readJson<Partial<AppSettings>>(FILE, {})
  const merged = { ...file, ...patch }
  writeJson(FILE, merged)
  return getSettings()
}
