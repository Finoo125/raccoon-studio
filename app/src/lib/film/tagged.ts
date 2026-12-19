import { renderStatus, type HistoryEntry } from '@/lib/comfyui/history-status'
import { COMFY_READ_TIMEOUT_MS } from './installed'
import { filmDeps, type FilmDeps } from './jobs'

/**
 * What one render sent from Film Studio's prefilled frame is doing (design 2026-12-03 §5.2). The frame tags each render
 * in ComfyUI's `extra_data.film` (`lib/embed.ts` `filmExtra`), so this works after the panel has closed.
 */
export interface TaggedRender {
  prefill: string
  promptId: string
  state: 'waiting' | 'running' | 'done' | 'failed'
  /** Waiting: its place among all of ComfyUI's waiting prompts, 1 = next. */
  position?: number
  /** Running: when Raccoon first saw it running (ms). */
  runningSince?: number
  /** Raccoon's own estimate when the render was sent (seconds). */
  estimateS?: number
  /** Sent by Film Studio's render card (`filmExtra` `batch`): Film Studio takes it in as a take by itself. */
  batch?: true
  /** Done: the first video it saved, under ComfyUI's output folder. */
  video?: { filename: string; subfolder: string }
  error?: string
}

/** Prefill ids the call accepts (Film API prefills mint 32 hex). */
export const PREFILL_ID = /^[0-9a-f]{32}$/
export const MAX_TAGGED_IDS = 50
/** How far back ComfyUI's history is read. */
const HISTORY_ITEMS = 300
const VIDEO = /\.(mp4|webm|mov|mkv)$/i

type QueueItem = [number, string, unknown, { film?: { prefill?: unknown; estimateS?: unknown; batch?: unknown } }?]

type History = Record<string, HistoryEntry & { prompt?: unknown }>
/** A history read is reused while ComfyUI's queue holds the same prompts, at most this long (Film Studio polls every 3 s). */
const HISTORY_REUSE_MS = 30_000

// On globalThis: every route bundle sees the same first sighting; a Raccoon restart starts the clock again.
const g = globalThis as { filmRunningSince?: Map<string, number>; filmTaggedHistory?: { key: string; at: number; history: History } }
const runningSince = () => (g.filmRunningSince ??= new Map())

function tagOf(item: unknown, wanted: Set<string>): { prefill: string; estimateS?: number; batch?: true } | null {
  const film = Array.isArray(item) ? (item as QueueItem)[3]?.film : undefined
  if (!film || typeof film.prefill !== 'string' || !wanted.has(film.prefill)) return null
  return { prefill: film.prefill, ...(typeof film.estimateS === 'number' ? { estimateS: film.estimateS } : {}), ...(film.batch === true ? { batch: true as const } : {}) }
}

async function getJson<T>(d: FilmDeps, p: string): Promise<T> {
  const res = await d.fetcher(`${d.base}${p}`, { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`ComfyUI ${p} answered ${res.status}`)
  return (await res.json()) as T
}

/** Every render tagged with one of `ids`, newest first. Throws when ComfyUI cannot be read. */
export async function taggedRenders(ids: string[], d: FilmDeps = filmDeps(), now = Date.now()): Promise<TaggedRender[]> {
  const wanted = new Set(ids)
  const q = await getJson<{ queue_running?: unknown[]; queue_pending?: unknown[] }>(d, '/queue')
  // The history (300 prompts with their graphs) only changes when a prompt leaves the queue: while the queue holds the
  // same prompts, the last read stands (for at most 30 s).
  const key = `${d.base}|${[...(q.queue_running ?? []), ...(q.queue_pending ?? [])].map((i) => (i as QueueItem)[1]).sort().join(',')}`
  const kept = g.filmTaggedHistory
  const history = kept && kept.key === key && now - kept.at < HISTORY_REUSE_MS ? kept.history
    : await getJson<History>(d, `/history?max_items=${HISTORY_ITEMS}`)
  if (history !== kept?.history) g.filmTaggedHistory = { key, at: now, history }
  const out: TaggedRender[] = []

  const pending = [...(q.queue_pending ?? [])].sort((a, b) => Number((a as QueueItem)[0]) - Number((b as QueueItem)[0]))
  pending.forEach((item, i) => {
    const tag = tagOf(item, wanted)
    if (tag) out.push({ ...tag, promptId: (item as QueueItem)[1], state: 'waiting', position: i + 1 })
  })
  out.reverse() // the last sent first

  const seen = runningSince()
  const running = new Set<string>()
  for (const item of q.queue_running ?? []) {
    const promptId = (item as QueueItem)[1]
    running.add(promptId)
    if (!seen.has(promptId)) seen.set(promptId, now)
    const tag = tagOf(item, wanted)
    if (tag) out.unshift({ ...tag, promptId, state: 'running', runningSince: seen.get(promptId)! })
  }
  for (const id of seen.keys()) if (!running.has(id)) seen.delete(id)

  for (const [promptId, entry] of Object.entries(history).reverse()) {
    const tag = tagOf(entry.prompt, wanted)
    if (!tag) continue
    if (entry.status?.messages?.some(([m]) => m === 'execution_interrupted')) {
      out.push({ ...tag, promptId, state: 'failed', error: 'Cancelled in Raccoon or ComfyUI' })
      continue
    }
    const s = renderStatus(entry, false)
    if (s.status === 'error') out.push({ ...tag, promptId, state: 'failed', error: s.error ?? 'ComfyUI reported an error' })
    else if (s.status === 'done') {
      const file = s.files.find((f) => VIDEO.test(f))
      const cut = file ? file.lastIndexOf('/') : -1
      out.push({ ...tag, promptId, state: 'done', ...(file ? { video: { filename: file.slice(cut + 1), subfolder: cut < 0 ? '' : file.slice(0, cut) } } : {}) })
    }
  }
  return out
}
