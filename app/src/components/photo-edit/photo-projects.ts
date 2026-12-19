'use client'

import { useEffect } from 'react'
import { usePhotoEditStore, type Origin } from '@/lib/photo-edit/store'
import { renderToCanvas } from '@/lib/photo-edit/pipeline'
import type { PhotoProject } from '@/lib/photo-edit/projects'

const API = '/api/photo-edit/projects'

/** A new photo project holding this picture (its bytes are copied in); resolves to its id. */
export async function createPhotoProject(picture: Blob, origin: Origin): Promise<string> {
  const fd = new FormData()
  fd.append('file', picture, origin.filename)
  fd.append('origin', JSON.stringify(origin))
  const res = await fetch(API, { method: 'POST', body: fd })
  const data = (await res.json().catch(() => ({}))) as { project?: { id: string }; error?: string }
  if (!res.ok || !data.project) throw new Error(data.error ?? 'Could not make the project')
  return data.project.id
}

/** Loads a project's picture and edit into the editor. Returns a cancel for effect cleanup (StrictMode's double mount). */
export function openPhotoProject(id: string, onError: (e: unknown) => void): () => void {
  let cancelled = false
  void (async () => {
    try {
      const res = await fetch(`${API}/${id}`, { cache: 'no-store' })
      if (!res.ok) throw new Error('This project could not be found')
      const { project } = (await res.json()) as { project: PhotoProject }
      const pic = await fetch(`${API}/${id}/file`, { cache: 'no-store' })
      if (!pic.ok) throw new Error('This project’s picture is missing')
      const bmp = await createImageBitmap(await pic.blob())
      if (cancelled) { bmp.close(); return }
      usePhotoEditStore.getState().openProject(bmp, project.origin, { id, name: project.name }, project.editState)
    } catch (e) {
      if (!cancelled) onError(e)
    }
  })()
  return () => { cancelled = true }
}

/** A small JPEG of the edited result for the Projects list, rendered from a downscaled source (fast; grain and
 *  sharpening read a little differently at that size, which a thumbnail can live with). */
async function thumbOf(source: ImageBitmap, edit: PhotoProject['editState']): Promise<string> {
  const small = await createImageBitmap(source, { resizeWidth: Math.min(480, source.width), resizeQuality: 'medium' })
  try {
    const canvas = document.createElement('canvas')
    renderToCanvas(small, edit!, canvas)
    return canvas.toDataURL('image/jpeg', 0.8)
  } finally {
    small.close()
  }
}

const SAVE_DELAY_MS = 800

type SaveStatus = 'saved' | 'failed'

/**
 * Photo projects' save queue (review 2026-12-06): one save in flight at a time, only the newest edit of each project
 * is sent (edits made meanwhile replace the waiting one), a failed save is kept and retried with a growing pause, and
 * `saved` is reported only when nothing newer for that project waits. Copied down from video-edit's `Saver`, which is
 * tied to its EditorModel/409 base check; this needs none of that.
 */
export function photoSaveQueue(
  onStatus: (id: string, status: SaveStatus) => void,
  { delayMs = SAVE_DELAY_MS, retryMs = (n: number) => Math.min(30_000, 2000 * 2 ** n) } = {},
) {
  const waiting = new Map<string, () => Promise<boolean>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | null = null
  let attempt = 0

  async function loop() {
    for (const [id, save] of waiting) {
      waiting.delete(id)
      const ok = await save().catch(() => false)
      if (ok) {
        attempt = 0
        if (!waiting.has(id)) onStatus(id, 'saved')
        continue
      }
      if (!waiting.has(id)) waiting.set(id, save)
      onStatus(id, 'failed')
      timer = setTimeout(() => void run(), retryMs(attempt++))
      return
    }
  }
  const run = (): Promise<void> => (running ??= loop().finally(() => { running = null }))

  return {
    /** The project's newest state to save, after the pause. */
    change(id: string, save: () => Promise<boolean>) {
      waiting.set(id, save)
      clearTimeout(timer)
      timer = setTimeout(() => void run(), delayMs)
    },
    /** Save what waits now (a running save finishes first; what waits goes after it). */
    flush(): Promise<void> {
      clearTimeout(timer)
      return running ? running.then(run) : run()
    },
  }
}

/**
 * Saves the open project's edit (and its thumbnail) 0.8 s after the last change, and at once when the editor closes.
 * ponytail: a tab closed inside those 0.8 s loses that last change; a `pagehide` beacon would need the body under 64 KB.
 */
export function usePhotoProjectAutosave() {
  useEffect(() => {
    const queue = photoSaveQueue((id, status) => {
      if (usePhotoEditStore.getState().project?.id === id) usePhotoEditStore.getState().setProjectSave(status)
    })
    const unsub = usePhotoEditStore.subscribe((s, prev) => {
      if (!s.project || !s.source) return
      // A project just opened (or a different one): nothing changed yet; the previous one's edit is saved now.
      if (s.project !== prev.project) { void queue.flush(); return }
      if (s.editState === prev.editState) return
      const { id } = s.project
      const { source, editState } = s
      s.setProjectSave('saving')
      queue.change(id, async () => {
        const thumb = await thumbOf(source, editState).catch(() => undefined)
        const res = await fetch(`${API}/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ editState, thumb }) })
        return res.ok
      })
    })
    // The queue outlives the editor: a failed save keeps retrying after it closes.
    return () => { unsub(); void queue.flush() }
  }, [])
}
