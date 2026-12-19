'use client'

import { useEffect, useState } from 'react'
import { projectFromModel } from './editor-state'
import { useEditorStoreApi, type EditorStore } from './editor-store'
import { useEditorActions } from './editor-actions'
import { Saver, type PutResult } from './saver'

/** The open editor's Saver, for the export (which saves through it: `Saver.exclusive`). */
const savers = new WeakMap<EditorStore, Saver>()
export const saverOf = (store: EditorStore): Saver | null => savers.get(store) ?? null

/** A save's answer as the Saver reads it (`modifiedAt` from the saved project). */
export async function putAnswer(res: Response): Promise<PutResult> {
  if (!res.ok) return { ok: false, status: res.status }
  const data = (await res.json().catch(() => null)) as { project?: { modifiedAt?: string }; modifiedAt?: string } | null
  const at = data?.project?.modifiedAt ?? data?.modifiedAt
  return at ? { ok: true, modifiedAt: at } : { ok: false, status: 0 }
}

/**
 * Autosave (long-film round): every model change goes to the Saver (2 s pause, one save at a time, retried, a stale tab
 * refused). Hiding or leaving the page saves at once (keepalive when the body is small enough); while edits are not on
 * disk the browser asks before the page closes. Returns `flush` (the hand-off saves right after it lands).
 */
export function useAutosave(): { flush: () => Promise<void> } {
  const api = useEditorStoreApi()
  const actions = useEditorActions()
  const [saver] = useState(() => new Saver({
    body: (model, base) => JSON.stringify({ project: projectFromModel(model), base }),
    send: (body, keepalive) => fetch(`/api/movies/${api.getState().editorModel.projectId}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive,
    }).then(putAnswer),
    base: () => api.getState().projectSync.base,
    onSaved: (model, at) => actions.markSaved(model, at),
    onState: (s) => actions.setSaveState(s),
  }))

  useEffect(() => {
    savers.set(api, saver)
    let last = api.getState().editorModel
    const unsubscribe = api.subscribe((state) => {
      if (state.editorModel === last) return
      last = state.editorModel
      saver.change(state.editorModel)
    })
    const hide = () => { if (document.visibilityState === 'hidden') void saver.flush({ keepalive: true }) }
    const pagehide = () => void saver.flush({ keepalive: true })
    // Unsaved edits: ask before leaving, and save now, while the question is up. A long film's project is past the
    // ~64 KB a keepalive request may carry, so the save on pagehide alone is cancelled by the unload (long-film round).
    const beforeunload = (e: BeforeUnloadEvent) => {
      if (!saver.pending) return
      e.preventDefault()
      void saver.flush({ keepalive: true })
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', pagehide)
    window.addEventListener('beforeunload', beforeunload)
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', pagehide)
      window.removeEventListener('beforeunload', beforeunload)
      void saver.flush({ keepalive: true })
      savers.delete(api)
    }
  }, [api, saver])

  return { flush: () => saver.flush() }
}
