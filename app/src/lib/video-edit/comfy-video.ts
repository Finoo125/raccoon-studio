import { guardedPost } from '@/lib/ai-writers/gpu-turn'
import fs from 'fs'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { clipPath } from '@/lib/video/clip-root'

/**
 * Video Editing's ComfyUI jobs that make one video file (Smooth slow motion, export finishing): the graph goes straight
 * to ComfyUI's queue (never `postPrompt`, which would flush its models), the server waits for it, and the file it saved
 * is copied to `out` (read from disk, else through `/view`) and removed from ComfyUI's output. A cancel or a timeout
 * takes the job back: out of the queue while it waits, interrupted by its id while it runs (no other render is hit).
 */
export interface ComfyVideoRun {
  /** What the job makes, for its messages ("Smooth slow motion took too long in ComfyUI"). */
  what: string
  timeoutMs: number
  signal?: AbortSignal
  pollMs?: number
}

type Saved = { filename: string; subfolder?: string; type?: string }
type History = Record<string, {
  status?: { completed?: boolean; status_str?: string; messages?: [string, { exception_message?: string }][] }
  outputs?: Record<string, { images?: Saved[]; gifs?: Saved[] }>
}>

async function takeBack(base: string, id: string) {
  const post = (p: string, body: unknown) =>
    fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  await post('/queue', { delete: [id] })
  await post('/interrupt', { prompt_id: id })
}

/** How long one question to ComfyUI may take, how many unanswered polls mean it is gone, how often the queue is asked. */
const ASK_TIMEOUT_MS = 10_000
const GONE_AFTER = 30
const QUEUE_CHECK_EVERY = 10

/** Whether ComfyUI still holds the job (running or waiting); unknown (no answer) counts as held. */
async function stillQueued(base: string, id: string): Promise<boolean> {
  const q = (await fetch(`${base}/queue`, { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) }).then((r) => r.json()).catch(() => null)) as
    { queue_running?: unknown[][]; queue_pending?: unknown[][] } | null
  if (!q) return true
  return [...(q.queue_running ?? []), ...(q.queue_pending ?? [])].some((item) => item[1] === id)
}

/** Whether ComfyUI answers now (an export asks before it starts work that needs it). */
export async function comfyReachable(timeoutMs = 3000): Promise<boolean> {
  try {
    return (await fetch(`${getComfyUIBase()}/system_stats`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })).ok
  } catch {
    return false
  }
}

export async function runComfyVideo(prompt: ComfyUIPrompt, out: string, run: ComfyVideoRun): Promise<void> {
  const base = getComfyUIBase()
  const res = await guardedPost(`${base}/prompt`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }),
  }).catch(() => null)
  if (!res?.ok) throw new Error(res ? `ComfyUI refused ${run.what.toLowerCase()}: ${(await res.text()).slice(0, 300)}` : `${run.what} needs ComfyUI running`)
  const { prompt_id: id } = (await res.json()) as { prompt_id: string }
  const until = Date.now() + run.timeoutMs
  /** Polls in a row ComfyUI did not answer, and polls without a history entry (long-film round). */
  let silent = 0
  let unseen = 0
  for (;;) {
    if (run.signal?.aborted) {
      await takeBack(base, id)
      throw new Error(`${run.what} was cancelled`)
    }
    if (Date.now() > until) {
      await takeBack(base, id)
      throw new Error(`${run.what} took too long in ComfyUI`)
    }
    await new Promise((r) => setTimeout(r, run.pollMs ?? 1000))
    const h = (await fetch(`${base}/history/${id}`, { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) }).then((r) => r.json()).catch(() => null)) as History | null
    // A ComfyUI that stopped (killed for memory, closed) never answers again: fail in about half a minute, not 30.
    if (!h) {
      if (++silent >= GONE_AFTER) throw new Error(`${run.what} stopped: ComfyUI no longer answers`)
      continue
    }
    silent = 0
    const entry = h[id]
    if (!entry?.status) {
      // A restarted ComfyUI forgot the job: it is in neither its queue nor its history.
      if (++unseen % QUEUE_CHECK_EVERY === 0 && !(await stillQueued(base, id))) throw new Error(`${run.what} stopped: ComfyUI lost the job (was it restarted?)`)
      continue
    }
    if (entry.status.status_str === 'error') {
      const why = entry.status.messages?.find(([k]) => k === 'execution_error')?.[1].exception_message
      throw new Error(`${run.what} failed in ComfyUI${why ? `: ${why.trim()}` : ''}`)
    }
    if (!entry.status.completed) continue
    // What the graph saved: a loader (core LoadVideo) reports its own input too, as type 'input' — never take (or delete) that.
    const saved = Object.values(entry.outputs ?? {}).flatMap((o) => [...(o.images ?? []), ...(o.gifs ?? [])]).find((x) => (x.type ?? 'output') === 'output')
    if (!saved) throw new Error(`${run.what} saved nothing in ComfyUI`)
    const local = clipPath('output', saved.subfolder ?? '', saved.filename)
    if (local && fs.existsSync(local)) {
      fs.copyFileSync(local, out)
      fs.rmSync(local, { force: true })
    } else {
      const v = await fetch(`${base}/view?${new URLSearchParams({ filename: saved.filename, subfolder: saved.subfolder ?? '', type: saved.type ?? 'output' })}`)
      if (!v.ok) throw new Error(`${run.what} could not be read from ComfyUI`)
      fs.writeFileSync(out, Buffer.from(await v.arrayBuffer()))
    }
    return
  }
}
