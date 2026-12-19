import { useQueueStore } from './queue'
import { onComfyMessage } from './useGenerationWebSocket'
import type { WSMessage } from '@/types/comfyui'

/** How often running jobs are checked against ComfyUI, and how many checks in a row must miss one before it is ended. */
export const CHECK_MS = 5000
export const MISSES = 3

export const STOPPED = 'ComfyUI stopped during this job. Start it and try again.'

type Queue = { queue_running?: [number, string][]; queue_pending?: [number, string][] }
type Entry = { status?: { status_str?: string; messages?: [string, { exception_message?: string }][] }; outputs?: Record<string, WSMessage['data']['output']> }

const misses = new Map<string, number>()

/** A JSON answer; null when Raccoon answers that ComfyUI does not. Throws when Raccoon itself cannot be reached. */
const getJson = async (url: string): Promise<unknown> => {
  const res = await fetch(url, { cache: 'no-store' })
  return res.ok ? res.json() : null
}

/**
 * One check of every waiting or rendering job. ComfyUI forgets its queue when it stops (a crash, Stop, a restart), and
 * nothing tells the page: the job sat at its last progress for good (2.2 release test, B-49). A job ComfyUI does not know
 * any more, or a ComfyUI that does not answer, `MISSES` checks in a row ends it with `STOPPED`. One that finished while
 * the socket was away is in ComfyUI's history: its frames are played as the socket would have sent them.
 */
export async function checkJobs(): Promise<void> {
  const active = useQueueStore.getState().jobs.filter((j) => j.status === 'pending' || j.status === 'running')
  for (const id of misses.keys()) if (!active.some((j) => j.promptId === id)) misses.delete(id)
  if (!active.length) return

  // The queue before the history: a job that finishes in between is then found in the history.
  let q: Queue | null
  try {
    q = (await getJson('/api/comfyui/queue')) as Queue | null
  } catch {
    return // Raccoon is restarting: that says nothing about ComfyUI
  }
  const queued = q && new Set([...(q.queue_running ?? []), ...(q.queue_pending ?? [])].map((item) => item[1]))

  for (const { promptId } of active) {
    if (queued?.has(promptId)) { misses.delete(promptId); continue }
    if (queued) {
      const entry = await getJson(`/api/comfyui/history/${promptId}`).then((h) => (h as Record<string, Entry> | null)?.[promptId], () => undefined)
      if (entry) {
        for (const [node, output] of Object.entries(entry.outputs ?? {})) {
          onComfyMessage({ type: 'executed', data: { prompt_id: promptId, node, output } } as WSMessage)
        }
        if (entry.status?.status_str === 'error') {
          const why = entry.status.messages?.find(([m]) => m === 'execution_error')?.[1].exception_message
          onComfyMessage({ type: 'execution_error', data: { prompt_id: promptId, exception_message: why ?? 'The job was stopped in ComfyUI' } } as WSMessage)
        }
      }
    }
    const job = useQueueStore.getState().jobs.find((j) => j.promptId === promptId)
    if (!job || (job.status !== 'pending' && job.status !== 'running')) { misses.delete(promptId); continue }
    const n = (misses.get(promptId) ?? 0) + 1
    misses.set(promptId, n)
    if (n < MISSES) continue
    misses.delete(promptId)
    onComfyMessage({ type: 'execution_error', data: { prompt_id: promptId, exception_message: STOPPED } } as WSMessage)
  }
}
