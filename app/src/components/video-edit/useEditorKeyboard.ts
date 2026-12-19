'use client'

import { useEffect, useRef } from 'react'
import { clipLength } from '@/lib/video-edit/timeline'
import { useEditorGetState } from './editor-store'
import { useEditorActions } from './editor-actions'
import { ADD_MUSIC_EVENT } from './timeline/Timeline'
import { useRecorder } from './useVoiceRecorder'
import { keyStaysInControl, type KeyTarget } from './key-target'
import { cutNear } from '@/lib/video-edit/film-cut'
import { projectFromModel } from './editor-state'

/**
 * The editor's keys (board "Split, transitions, speed"): S split, B blade, V select, Shift+Delete ripple delete,
 * D detach sound, M add music, R record voice (again: stop), I / O marks, Ctrl+T crossfade on the nearest cut, Ctrl+D duplicate, [ ] trim to the playhead,
 * Space play, Ctrl+Z / Ctrl+Shift+Z undo / redo. J K L and ← → live with the preview (ProgramMonitor). `simple`: M and R
 * are Advanced's (Simple has no Music or Voice track to put them on). `film` (Film Studio's light editor, spec §4.4): only
 * Space, S, Del, [ ], undo / redo, and ↑ ↓ for the previous / next cut; nothing that adds titles, music, voice or transitions.
 */
export function useEditorKeyboard(simple = false, film = false): void {
  const getState = useEditorGetState()
  const actions = useEditorActions()
  const recorder = useRecorder()
  const rec = useRef(recorder)
  const inSimple = useRef(simple)
  const inFilm = useRef(film)
  useEffect(() => { rec.current = recorder; inSimple.current = simple; inFilm.current = film })

  useEffect(() => {
    /** The clip a key acts on: the selected one, else the video clip under the playhead. */
    const target = () => {
      const { session, editorModel } = getState()
      const id = session.selectedClipIds[0]
      if (id) return editorModel.tracks.flatMap((t) => t.clips).find((c) => c.id === id) ?? null
      const video = editorModel.tracks.find((t) => t.kind === 'video')?.clips ?? []
      return [...video].reverse().find((c) => c.startSec <= session.playheadSec && session.playheadSec < c.startSec + clipLength(c, editorModel.settings.fps)) ?? null
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (keyStaysInControl(e.target as KeyTarget | null, e.ctrlKey || e.metaKey)) return
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      const run = (fn: () => unknown) => { e.preventDefault(); fn() }
      // The Colour workspace hides the timeline: only undo, redo and play act there (Delete with a strip clip focused
      // used to ripple-delete it).
      if (getState().session.view === 'colour' && !(ctrl && (k === 'z' || k === 'y')) && e.key !== ' ') return
      if (inFilm.current) {
        if (ctrl && k === 'z') run(e.shiftKey ? actions.redo : actions.undo)
        else if (ctrl && k === 'y') run(actions.redo)
        else if (ctrl || e.altKey) return
        else if (e.key === ' ') run(() => actions.setIsPlaying(!getState().session.isPlaying))
        else if (k === 's') run(actions.split)
        else if (e.key === 'Delete' || e.key === 'Backspace') run(actions.rippleDeleteSelection)
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') run(() => {
          const { editorModel, session } = getState()
          actions.setPlayhead(cutNear(projectFromModel(editorModel), session.playheadSec, e.key === 'ArrowUp' ? -1 : 1))
        })
        else if (e.key === '[' || e.key === ']') run(() => {
          const c = target()
          if (c) actions.trimTo(c.id, e.key === '[' ? 'start' : 'end', getState().session.playheadSec)
        })
        return
      }
      if (ctrl && k === 'z') run(e.shiftKey ? actions.redo : actions.undo)
      else if (ctrl && k === 'y') run(actions.redo)
      else if (ctrl && k === 't') run(actions.crossfadeNearestCut)
      else if (ctrl && k === 'd') run(() => { const c = target(); if (c) actions.duplicate(c.id) })
      else if (ctrl || e.altKey) return
      else if (e.key === ' ') run(() => actions.setIsPlaying(!getState().session.isPlaying))
      else if (k === 's') run(actions.split)
      else if (k === 'b') run(() => actions.setTool('blade'))
      else if (k === 'v') run(() => actions.setTool('select'))
      else if (k === 'i') run(() => actions.setMark('in'))
      else if (k === 'o') run(() => actions.setMark('out'))
      else if (k === 'd') run(() => { const c = target(); if (c) actions.detachSound(c.id) })
      else if (k === 't') run(() => actions.addTitle())
      else if ((k === 'm' || k === 'r') && inSimple.current) return
      else if (k === 'm') run(() => window.dispatchEvent(new Event(ADD_MUSIC_EVENT)))
      else if (k === 'r') run(() => (rec.current.state === 'recording' ? rec.current.stop() : rec.current.start()))
      else if (e.key === 'Delete' || e.key === 'Backspace') run(actions.rippleDeleteSelection)
      else if (e.key === '[' || e.key === ']') run(() => {
        const c = target()
        if (c) actions.trimTo(c.id, e.key === '[' ? 'start' : 'end', getState().session.playheadSec)
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [actions, getState])
}
