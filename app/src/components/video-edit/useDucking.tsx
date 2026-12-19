'use client'

import { useEffect } from 'react'
import type { VolumePoint } from '@/types/movie'
import { buildPlan } from '@/lib/video-edit/plan'
import { duckInputs, duckPoints, duckSignature, speechRegions } from '@/lib/video-edit/ducking'
import { useEditorGetState, useEditorStore } from './editor-store'
import { useEditorActions } from './editor-actions'
import { projectFromModel } from './editor-state'
import { fetchOnce } from './fetch-once'

// The envelope of each file, fetched once per page (a failed fetch is asked again).
const envelopeOf = (path: string) =>
  fetchOnce(`/api/movies/media/peaks?path=${encodeURIComponent(path)}&what=envelope`, (d: { envelope: number[] }) => d.envelope)

/**
 * Keeps every ducking music clip's dips in step with what it listens to (spec §4.7: "on change … the music's ducking
 * points are generated"): 300 ms after the last change, the listened sounds are measured and the points applied, as no
 * undo step of their own. Turning ducking off takes its points away.
 */
export function useDucking(): void {
  const model = useEditorStore((s) => s.editorModel)
  // A retimed clip's sound is a made file: ducking hears it once it is made.
  const files = useEditorStore((s) => s.session.derived.files)
  const signature = duckSignature(projectFromModel(model), files)
  const getState = useEditorGetState()
  const actions = useEditorActions()

  useEffect(() => {
    if (!signature) return
    let live = true
    const timer = setTimeout(async () => {
      const project = projectFromModel(getState().editorModel)
      const plan = buildPlan(project, undefined, getState().session.derived.files)
      const music = project.tracks.filter((t) => t.kind === 'audio' && t.role === 'music' && !t.locked).flatMap((t) => t.clips)
      const out: Record<string, VolumePoint[]> = {}
      for (const c of music) {
        if (!c.ducking && !c.volumePoints?.some((p) => p.duck)) continue
        const on = c.ducking?.on && c.ducking.listensTo.length > 0
        const inputs = on ? duckInputs(plan, c.ducking!.listensTo) : []
        let sounds
        try {
          sounds = await Promise.all(inputs.map(async (audio) => ({ audio, fps: plan.fps, env: await envelopeOf(audio.assetPath) })))
        } catch {
          continue // a sound could not be measured now: this clip keeps its dips until the next change
        }
        out[c.id] = (duckPoints(c, on ? speechRegions(sounds) : [], c.ducking?.reduceDb ?? 12) ?? []).filter((p) => p.duck)
      }
      if (live && duckSignature(projectFromModel(getState().editorModel), getState().session.derived.files) === signature) actions.applyDucking(out)
    }, 300)
    return () => { live = false; clearTimeout(timer) }
  }, [signature, getState, actions])
}

/** useDucking in a component of its own, so a document change re-renders nothing else. */
export function Ducking(): null {
  useDucking()
  return null
}
