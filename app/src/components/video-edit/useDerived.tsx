'use client'

import { useEffect, useRef } from 'react'
import { projectNeeds, specKey } from '@/lib/video-edit/derive-spec'
import type { DeriveStatus } from '@/lib/video-edit/derive'
import { projectFromModel } from './editor-state'
import { useEditorGetState, useEditorStore } from './editor-store'
import { useEditorActions } from './editor-actions'
import { createDerivedPoller } from './derived-poller'

/**
 * Asks the server for the made files the project needs (spec §4.6: stabilised and slow-motion copies, reversed clips, a
 * retimed clip's sound) when that list has stopped changing, while one is being made, and again after a failure
 * (`derived-poller.ts`); their state goes to `session.derived`, which every plan in the editor reads.
 */
export function useDerived(): void {
  const model = useEditorStore((s) => s.editorModel)
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const needs = projectNeeds(projectFromModel(model))
  const key = needs.map(specKey).join('\n')
  const poller = useRef<ReturnType<typeof createDerivedPoller> | null>(null)

  useEffect(() => {
    const p = createDerivedPoller({
      ask: async (specs) => {
        const res = await fetch(`/api/movies/${getState().editorModel.projectId}/derive`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ specs }),
        }).catch(() => null)
        return res?.ok ? ((await res.json()) as { status: Record<string, DeriveStatus> }).status : null
      },
      // Only a change is stored: every new `files` object makes a new plan, which restarts playing sound and drops a
      // frame being drawn, and a file being made answers the same every second.
      store: (next) => { if (JSON.stringify(next) !== JSON.stringify(getState().session.derived)) actions.setDerived(next) },
    })
    poller.current = p
    return () => p.stop()
  }, [actions, getState])

  useEffect(() => { poller.current?.want(needs) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- `key` is `needs` as text
}

/** useDerived in a component of its own, so a document change re-renders nothing else. */
export function Derived(): null {
  useDerived()
  return null
}
