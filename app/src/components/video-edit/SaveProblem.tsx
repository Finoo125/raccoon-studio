'use client'

import { useEditorStore } from './editor-store'
import { selectSaveConflict, selectSaveFailed, selectSaveGone } from './editor-selectors'

/**
 * Simple mode and the Colour workspace have no header: a save that failed, or one refused because another tab saved,
 * shows here as a bar (long-film round). Nothing when saves land.
 */
export default function SaveProblem() {
  const failed = useEditorStore(selectSaveFailed)
  const conflict = useEditorStore(selectSaveConflict)
  const gone = useEditorStore(selectSaveGone)
  if (!failed && !conflict) return null
  return (
    <div role="alert" className="flex shrink-0 items-center justify-center gap-2 border-b border-destructive/40 bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
      {conflict ? (
        <>
          Changed in another tab or window, not saved here.
          <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Reload</button>
        </>
      ) : gone ? 'This edit was removed (a quick edit goes a day after its last save), not saved' : 'Not saved, retrying…'}
    </div>
  )
}
