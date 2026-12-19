'use client'

import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useQueueStore, isSeedHunt } from './queue'
import { useConnectionStore } from './connection'
import { ComfyUIWebSocket } from './websocket'
import { resolveOutputMedia, resolveInterimVideo } from './output-media'
import { useStudioStore } from '@/lib/generation/studio-store'
import type { WSMessage } from '@/types/comfyui'
import type { JobRecord } from '@/lib/queue/history'

/** Best-effort append of a terminal job to the persisted history file. */
function persistHistory(rec: JobRecord) {
  void fetch('/api/queue/history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(rec),
  }).catch(() => { /* history is best-effort — never blocks the UI */ })
}

function toRecord(job: ReturnType<typeof useQueueStore.getState>['jobs'][number]): JobRecord {
  return {
    id: job.id,
    promptId: job.promptId,
    kind: job.kind,
    workflowId: job.workflowId,
    workflowName: job.workflowName,
    prompt: job.prompt,
    generationParams: job.generationParams,
    status: job.status as JobRecord['status'],
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    outputImages: job.outputImages,
    outputVideos: job.outputVideos,
    error: job.error,
  }
}

/** One ComfyUI message for this client: moves its job through the queue store. */
export function onComfyMessage(msg: WSMessage) {
  const { updateJob } = useQueueStore.getState()
  const id = msg.data.prompt_id
  if (!id) return

  const job = useQueueStore.getState().jobs.find((j) => j.promptId === id)
  if (!job) return holdEarly(id, msg)
  // A user-cancelled job is terminal; ignore any late frames (e.g. the
  // execution_error that an interrupt triggers) so it stays 'cancelled'.
  if (job.status === 'cancelled') return

  // The socket is direct but the /prompt answer that adds the job comes through
  // the Next proxy, so execution_start often arrives first and finds no job
  // (2026-11-27: 50 ms early on every Edit render). Any later frame for a
  // pending job means it started.
  if (msg.type === 'execution_start' || job.status === 'pending') {
    updateJob(job.id, { status: 'running', startedAt: Date.now() })
  }
  if (msg.type === 'progress') {
    updateJob(job.id, { progress: msg.data.value ?? 0, maxProgress: msg.data.max ?? 0 })
  } else if (msg.type === 'executing') {
    if (msg.data.node !== null) {
      updateJob(job.id, { currentNode: msg.data.node ?? null })
    }
  } else if (msg.type === 'executed') {
    const { urls, isVideo, isAudio } = resolveOutputMedia(msg.data.output)
    // A workflow has several output nodes; only the one that produced media
    // for this job's kind matters. Ignore unrelated `executed` frames so a
    // video job's first-pass image preview node doesn't clobber the result.
    if (urls.length === 0) {
      // …except LTX's first-pass clip, which arrives here as a temp mp4
      // while the upscale pass still has minutes to run. Surface it so the
      // motion can be judged and the job cancelled before paying for it.
      const interim = job.kind === 'video' ? resolveInterimVideo(msg.data.output) : null
      if (!interim) return
      // A seed-hunt candidate stops after that first pass, so the temp clip
      // IS its result. Deliberately left as `temp`: candidates are throwaway,
      // which is what keeps them out of the gallery and out of history —
      // both live in the urls.length > 0 path below, which they never reach.
      if (isSeedHunt(job)) {
        const cur = useQueueStore.getState().jobs.find((j) => j.id === job.id)
        if (cur?.livePreview) URL.revokeObjectURL(cur.livePreview)
        updateJob(job.id, {
          status: 'done',
          outputVideos: [interim],
          progress: job.maxProgress,
          endedAt: Date.now(),
          livePreview: undefined,
        })
        return
      }
      updateJob(job.id, { previewVideo: interim })
      return
    }
    if ((job.kind === 'audio') !== isAudio) return
    if (job.kind === 'video' && !isVideo) return
    if (job.kind === 'image' && isVideo) return

    const currentJob = useQueueStore.getState().jobs.find((j) => j.promptId === id)
    if (currentJob?.livePreview) URL.revokeObjectURL(currentJob.livePreview)
    updateJob(job.id, {
      status: 'done',
      ...(isVideo ? { outputVideos: urls } : { outputImages: urls }),
      progress: job.maxProgress,
      endedAt: Date.now(),
      livePreview: undefined,
      previewVideo: undefined,
    })
    // An audio take is shown by Generate Audio's own takes list, never on a canvas.
    if (isVideo) {
      useStudioStore.getState().setActiveVideo(urls[0])
    } else if (!isAudio) {
      useStudioStore.getState().setActiveImage(urls[0])
    }
    const doneJob = useQueueStore.getState().jobs.find((j) => j.id === job.id)
    if (doneJob) persistHistory(toRecord(doneJob))
  } else if (msg.type === 'execution_error') {
    const currentJob = useQueueStore.getState().jobs.find((j) => j.promptId === id)
    if (currentJob?.livePreview) URL.revokeObjectURL(currentJob.livePreview)
    updateJob(job.id, {
      status: 'error',
      error: msg.data.exception_message,
      endedAt: Date.now(),
      livePreview: undefined,
      previewVideo: undefined,
    })
    const erroredJob = useQueueStore.getState().jobs.find((j) => j.id === job.id)
    if (erroredJob) persistHistory(toRecord(erroredJob))
    // Said out loud: the queue's one-word "error" was all a patron saw of a failed Continue (2.1).
    toast.error(`${job.workflowName} failed`, { id: job.id, description: msg.data.exception_message })
  }
}

/**
 * Frames for a prompt with no job yet. The socket is direct but the /prompt answer that adds the job comes through
 * the Next proxy, so a run ComfyUI serves from its cache (Regenerate with an unchanged seed) can start AND finish
 * before its job exists; dropped, those frames left the job 'pending' for good. Replayed when the job appears.
 * ponytail: the last 20 unclaimed prompts, 50 frames each (a submit that failed never claims its frames).
 */
const early = new Map<string, WSMessage[]>()
function holdEarly(id: string, msg: WSMessage) {
  early.set(id, [...(early.get(id) ?? []), msg].slice(-50))
  if (early.size > 20) early.delete(early.keys().next().value!)
}
useQueueStore.subscribe((s) => {
  if (!early.size) return
  for (const j of s.jobs) {
    const held = early.get(j.promptId)
    if (!held) continue
    early.delete(j.promptId)
    held.forEach(onComfyMessage)
  }
})

/**
 * A live preview frame. Sampler frames name their prompt (event 4); the LTX
 * video previewer's do not, so those go to the running job.
 */
export function onComfyPreview(blob: Blob, promptId?: string) {
  const { jobs, updateJob } = useQueueStore.getState()
  const job = promptId ? jobs.find((j) => j.promptId === promptId) : jobs.find((j) => j.status === 'running')
  if (!job || (job.status !== 'running' && job.status !== 'pending')) return
  if (job.livePreview) URL.revokeObjectURL(job.livePreview)
  updateJob(job.id, { livePreview: URL.createObjectURL(blob) })
}

export function useGenerationWebSocket() {
  const { clientId } = useQueueStore()
  const { wsBase } = useConnectionStore()
  const wsRef = useRef<ComfyUIWebSocket | null>(null)

  useEffect(() => {
    const ws = new ComfyUIWebSocket(clientId, wsBase)
    wsRef.current = ws
    ws.connect()
    const offMsg = ws.on(onComfyMessage)
    const offPreview = ws.onPreview(onComfyPreview)
    return () => {
      offMsg()
      offPreview()
      ws.disconnect()
    }
  }, [clientId, wsBase])
}
