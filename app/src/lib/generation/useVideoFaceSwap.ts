'use client'

import { useCallback, useState } from 'react'
import { useQueueStore } from '@/lib/comfyui/queue'
import { submitPrompt } from '@/lib/comfyui/submit'
import { awaitPromptOutputs } from '@/lib/comfyui/await-prompt'
import { comboOptions } from '@/lib/models/installed'
import {
  buildDetectFacesPrompt,
  isNoFaceError,
  buildVideoFaceSwapPrompt,
  MAX_SWAP_CHARACTERS,
  OCCLUSION_OFF,
  VIDEO_SWAP_NODE,
  type SwapCharacter,
  type VideoFaceSwapOptions,
  type VideoSource,
} from '@/lib/workflows/video-face-swap'
import type { VideoGenerationParams } from '@/types/video-workflow'

/** One face the detector found, ready to show as a thumbnail. */
export interface DetectedFace {
  /** Crop filename in ComfyUI's input dir — what goes back in as `reference_N`. */
  filename: string
  /** Proxy URL for the thumbnail. */
  url: string
}

/** What the swap node reports about itself, read once when the dialog opens. */
export interface SwapCapabilities {
  /** False when RaccoonSwapNodes failed to import — the feature cannot work. */
  available: boolean
  /** Installed swapper filenames, best-for-video first as the node orders them. */
  swapModels: string[]
  /** Installed occlusion segmenters, `OCCLUSION_OFF` excluded. */
  occluders: string[]
  /** Installed GPEN restorers, `off` excluded; null when the node has no `restore` input (ComfyUI not restarted since). */
  restorers: string[] | null
}

const DETECT_NODE_ID = 'det:detect'

/**
 * Queue the face check on an input/ picture and hand back its prompt id. Through `/api/video/detect-faces`, which
 * posts straight to ComfyUI at the front of the queue: the shared submit would unload H3 after an edit.
 */
export async function queueFaceCheck(image: string, namePrefix: string, opts: { maxFaces?: number; minScore?: number } = {}): Promise<string> {
  const res = await fetch('/api/video/detect-faces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image, namePrefix, ...opts }),
  })
  const out = (await res.json().catch(() => ({}))) as { prompt_id?: string; error?: string }
  if (!res.ok || !out.prompt_id) throw new Error(out.error ?? `Face check failed (${res.status})`)
  return out.prompt_id
}

function viewUrl(i: { filename: string; subfolder: string; type: string }): string {
  const q = new URLSearchParams({ filename: i.filename, subfolder: i.subfolder, type: i.type })
  return `/api/comfyui/view?${q}`
}

/**
 * What this install can actually do, read off `/object_info` for one swap node.
 *
 * The same doctrine as every other model probe here: never offer a control
 * that names a file which is not on disk. ComfyUI rejects the whole prompt at
 * validation rather than degrading, and the user sees a bare "Generation
 * failed" with no clue which of their choices caused it.
 */
export async function swapCapabilities(node: string = VIDEO_SWAP_NODE): Promise<SwapCapabilities> {
  const empty: SwapCapabilities = { available: false, swapModels: [], occluders: [], restorers: null }
  try {
    const res = await fetch(`/api/comfyui/object_info/${node}`, { cache: 'no-store' })
    if (!res.ok) return empty
    const data = await res.json()
    if (!data?.[node]) return empty
    return {
      available: true,
      swapModels: comboOptions(data, node, 'swap_model'),
      // The node lists `off` first and then whatever is installed, so the
      // occluder download is discoverable without a second endpoint.
      occluders: comboOptions(data, node, 'occlusion').filter((o) => o !== OCCLUSION_OFF),
      restorers: data[node].input?.optional?.restore ? comboOptions(data, node, 'restore').filter((o) => o !== 'off') : null,
    }
  } catch {
    return empty
  }
}

/**
 * Drives the video face-swap picker: probe, detect, queue.
 *
 * Detection goes through `/history` polling rather than the generation
 * websocket. It takes about a second and produces no gallery output, so putting
 * it in the queue would show the user a "render" that is really a UI lookup —
 * while the swap itself, which takes minutes and writes a clip, does go in the
 * queue where it can be watched and cancelled.
 */
export function useVideoFaceSwap() {
  const [busy, setBusy] = useState(false)
  const clientId = useQueueStore((s) => s.clientId)
  const addJob = useQueueStore((s) => s.addJob)

  /** The in-memory swap node's capabilities (the Gallery dialog, Edit's Person picture). */
  const probe = useCallback(() => swapCapabilities(VIDEO_SWAP_NODE), [])

  /**
   * Run the detector on one frame and hand back the crops it wrote.
   * `position` is the scrubber's `currentTime / duration`.
   */
  const detectFaces = useCallback(
    async (clip: VideoSource, position: number, namePrefix: string): Promise<DetectedFace[]> => {
      setBusy(true)
      try {
        const prompt = buildDetectFacesPrompt({ clip, position, namePrefix })
        const promptId = await submitPrompt({ prompt, client_id: clientId })
        const outputs = await awaitPromptOutputs(promptId, { timeoutMs: 60_000 })
        return (outputs[DETECT_NODE_ID]?.images ?? []).map((i) => ({
          filename: i.filename,
          url: viewUrl(i),
        }))
      } finally {
        setBusy(false)
      }
    },
    [clientId],
  )

  /** Is there a face in this input/ picture? Edit's Person picture, before the swap is offered. */
  const detectPictureFace = useCallback(
    async (file: string): Promise<boolean> => {
      const promptId = await queueFaceCheck(file, 'edit_face')
      try {
        // Queued at the front, but still behind the render ComfyUI is running —
        // an edit takes minutes — so wait as long as one can take.
        const outputs = await awaitPromptOutputs(promptId, { timeoutMs: 30 * 60_000 })
        return (outputs[DETECT_NODE_ID]?.images ?? []).length > 0
      } catch (e) {
        if (isNoFaceError(e)) return false
        throw e
      }
    },
    [],
  )

  /**
   * Every face in an input/ picture, as crops named `${namePrefix}_N` (Edit Video's Swap face: the player's frame).
   * Up to four, at the swap's own detector floor; a picture with no face is `[]`, not an error.
   */
  const detectFacesInPicture = useCallback(
    async (file: string, namePrefix: string): Promise<DetectedFace[]> => {
      // At the front, like detectPictureFace: a running swap can take minutes, so wait as long as one can take.
      const promptId = await queueFaceCheck(file, namePrefix, { maxFaces: MAX_SWAP_CHARACTERS, minScore: 0.4 })
      try {
        const outputs = await awaitPromptOutputs(promptId, { timeoutMs: 30 * 60_000 })
        return (outputs[DETECT_NODE_ID]?.images ?? []).map((i) => ({ filename: i.filename, url: viewUrl(i) }))
      } catch (e) {
        if (isNoFaceError(e)) return []
        throw e
      }
    },
    [],
  )

  /** Queue the swap. Returns the prompt id; the queue takes it from there. */
  const swapFaces = useCallback(
    async (clip: VideoSource, characters: SwapCharacter[], options: VideoFaceSwapOptions = {}) => {
      setBusy(true)
      try {
        const refs = { clip, characters, ...options }
        const promptId = await submitPrompt({
          prompt: buildVideoFaceSwapPrompt(refs),
          client_id: clientId,
        })
        const label = characters
          .map((c) => (c.faceModel ?? c.sourceImage ?? '').replace(/\.[a-z0-9]+$/i, ''))
          .filter(Boolean)
          .join(', ')
        // Registered as a video job so it lands in the queue and the gallery
        // rescan like any render. Its params are the swap refs rather than
        // render params: this is not a workflow the video registry knows, so
        // Rerun on it reports an unknown workflow instead of quietly rebuilding
        // something else. Re-running a swap means reopening the picker.
        addJob(
          promptId,
          'video-face-swap',
          'Face swap',
          label ? `Face swap — ${label}` : 'Face swap',
          refs as unknown as VideoGenerationParams,
          'video',
        )
        return promptId
      } finally {
        setBusy(false)
      }
    },
    [clientId, addJob],
  )

  return { busy, probe, detectFaces, detectPictureFace, detectFacesInPicture, swapFaces }
}
