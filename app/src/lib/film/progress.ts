import { ComfyUIWebSocket } from '@/lib/comfyui/websocket'
import type { WSMessage } from '@/types/comfyui'

/** The ComfyUI client id every film job is submitted under; ComfyUI sends progress and previews only to it. */
export const FILM_CLIENT_ID = 'raccoon-film'

/**
 * Live state of film renders: step progress per prompt and the latest preview
 * frame of the one ComfyUI is running. In memory only (a restart loses a few
 * seconds of progress, nothing else), on globalThis so every route bundle
 * shares one socket and one map.
 */
interface FilmLive {
  socket: ComfyUIWebSocket | null
  base: string
  current: string | null
  progress: Map<string, { value: number; max: number }>
  previews: Map<string, Blob>
}
const store = globalThis as typeof globalThis & { __raccoonFilmLive?: FilmLive }
const live = (): FilmLive =>
  (store.__raccoonFilmLive ??= { socket: null, base: '', current: null, progress: new Map(), previews: new Map() })

/** A prompt is over (done, failed or interrupted): its progress and preview go. */
function end(promptId: string): void {
  const s = live()
  s.progress.delete(promptId)
  s.previews.delete(promptId)
  if (s.current === promptId) s.current = null
}

const ENDINGS = new Set(['execution_error', 'execution_interrupted', 'execution_success'])

export function onFilmMessage(msg: WSMessage): void {
  const id = msg.data?.prompt_id
  if (!id) return
  const s = live()
  if (msg.type === 'progress' && typeof msg.data.value === 'number' && typeof msg.data.max === 'number') {
    s.progress.set(id, { value: msg.data.value, max: msg.data.max })
  } else if (msg.type === 'executing') {
    if (msg.data.node === null) end(id)
    else s.current = id
  } else if (ENDINGS.has(msg.type as string)) {
    end(id)
  }
}

/** ComfyUI renders one prompt at a time, so a preview frame belongs to the film prompt now executing. */
export function onFilmPreview(blob: Blob): void {
  const s = live()
  if (s.current) s.previews.set(s.current, blob)
}

export const filmProgress = (promptId: string) => live().progress.get(promptId)
export const filmPreview = (promptId: string) => live().previews.get(promptId)

/** Opens (once) the film client's socket to ComfyUI at `base`; reconnects itself, re-opens on a new base. */
export function ensureFilmSocket(base: string): void {
  const s = live()
  if (s.socket && s.base === base) return
  s.socket?.disconnect()
  const ws = new ComfyUIWebSocket(FILM_CLIENT_ID, `${base.replace(/^http/, 'ws')}/ws`)
  ws.on(onFilmMessage)
  ws.onPreview(onFilmPreview)
  ws.connect()
  s.socket = ws
  s.base = base
}
