import { ComfyUIWebSocket } from '@/lib/comfyui/websocket'
import type { WSMessage } from '@/types/comfyui'

/** The ComfyUI client id every film job is submitted under; ComfyUI sends its progress only to it. */
export const FILM_CLIENT_ID = 'raccoon-film'

/**
 * Live state of film renders: step progress per prompt. In memory only (a restart loses a few
 * seconds of progress, nothing else), on globalThis so every route bundle
 * shares one socket and one map.
 */
interface FilmLive {
  socket: ComfyUIWebSocket | null
  base: string
  progress: Map<string, { value: number; max: number }>
  /** Told when ComfyUI is done with a prompt (its history written): a job's next step goes on without a poll. */
  onEnd?: (promptId: string) => void
}
const store = globalThis as typeof globalThis & { __raccoonFilmLive?: FilmLive }
const live = (): FilmLive =>
  (store.__raccoonFilmLive ??= { socket: null, base: '', progress: new Map() })

/** A prompt is over (done, failed or interrupted): its progress goes. */
function end(promptId: string): void {
  const s = live()
  s.progress.delete(promptId)
}

const ENDINGS = new Set(['execution_error', 'execution_interrupted', 'execution_success'])

export function onFilmMessage(msg: WSMessage): void {
  const id = msg.data?.prompt_id
  if (!id) return
  if (msg.type === 'progress' && typeof msg.data.value === 'number' && typeof msg.data.max === 'number') {
    live().progress.set(id, { value: msg.data.value, max: msg.data.max })
  } else if ((msg.type === 'executing' && msg.data.node === null) || ENDINGS.has(msg.type as string)) {
    end(id)
    // ComfyUI says "executing nothing" once the prompt's history is stored, whatever its outcome.
    const told = live().onEnd
    if (told && msg.type === 'executing') setTimeout(() => told(id), 0)
  }
}

/** One listener for prompts ComfyUI is done with (the last one set wins: every route bundle sets the same). */
export function setFilmPromptEnd(fn: (promptId: string) => void): void {
  live().onEnd = fn
}

export const filmProgress = (promptId: string) => live().progress.get(promptId)

/** Opens (once) the film client's socket to ComfyUI at `base`; reconnects itself, re-opens on a new base. */
export function ensureFilmSocket(base: string): void {
  const s = live()
  if (s.socket && s.base === base) return
  s.socket?.disconnect()
  const ws = new ComfyUIWebSocket(FILM_CLIENT_ID, `${base.replace(/^http/, 'ws')}/ws`)
  ws.on(onFilmMessage)
  ws.connect()
  s.socket = ws
  s.base = base
}
