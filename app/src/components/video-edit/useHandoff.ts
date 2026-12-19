'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { takeHandoff } from '@/lib/video-edit/handoff'
import { useEditorActions } from './editor-actions'
import { useEditorGetState } from './editor-store'
import { importAsset } from './ways-in'
import { applyHandoff } from './handoff-apply'

/**
 * The open editor takes what a way in handed over (once: `takeHandoff` removes it) and makes the change itself: clips
 * at the end of the timeline (one undo step); Put back (`replace`, Edit with AI) replaces a clip's media (one undo step)
 * and looks for its followed face again. The result is saved at once (`flush`): the hand-off is gone from
 * sessionStorage, so a reload before the 2 s autosave would otherwise keep neither.
 */
export function useHandoff(projectId: string, flush: () => Promise<void>) {
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const router = useRouter()
  useEffect(() => {
    const h = takeHandoff(projectId)
    if (!h) return
    void applyHandoff(h, {
      importAsset: (p) => importAsset(projectId, p),
      addClips: actions.addClips,
      putBack: actions.putBack,
      clipOf: (id) => getState().editorModel.tracks.flatMap((t) => t.clips).find((c) => c.id === id),
      findFace: actions.findFace,
      discard: async () => {
        await fetch(`/api/movies/${projectId}`, { method: 'DELETE' }).catch(() => null)
        router.push('/video-editing')
      },
    }).then(
      ({ notices, errors }) => { notices.forEach((n) => toast.success(n)); errors.forEach((e) => toast.error(e)) },
      (e: unknown) => toast.error(e instanceof Error ? e.message : String(e)),
    ).finally(() => void flush())
    // Taken once, on the editor's first render for this project.
  }, [projectId]) // eslint-disable-line react-hooks/exhaustive-deps
}
