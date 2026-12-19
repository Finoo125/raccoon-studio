'use client'

import { useState, type ReactElement } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { toast } from 'sonner'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { cn } from '@/lib/utils'
import { useEditorGetState } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { useEditWithAi } from '../EditWithAi'
import { menuSelection, splitsHere } from './clip-menu'

const LOCK_MESSAGE = 'A locked track is in the way: unlock it first'

/**
 * A clip's right-click menu on the timeline (part 7, D6): a clip outside the selection is selected alone as the menu
 * opens, one inside keeps it (split and delete act on the selection), and each item is the editor action its key runs. `children` is the clip's own element: the menu
 * renders it as its trigger, so no wrapper changes the clip's absolute placement.
 */
export default function ClipMenu({ clip, asset, kind, locked, children }: {
  clip: MovieClip; asset?: MovieAsset; kind: 'video' | 'sound' | 'title'; locked: boolean; children: ReactElement
}) {
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const ai = useEditWithAi(clip)
  const video = kind === 'video'
  const first = video && getState().editorModel.tracks.find((t) => t.kind === 'video')?.clips[0]?.id === clip.id
  /** Run an edit; a refusal by a lock says so. */
  const run = (edit: () => boolean) => { if (!edit() && actions.refusedByLock()) toast.info(LOCK_MESSAGE) }
  // Read when the menu opens (not on every playhead move): Split needs the playhead inside this clip.
  const [here, setHere] = useState(true)
  const items: { label: string; keys?: string; show: boolean; off?: boolean; act: () => void }[] = [
    { label: here ? 'Split' : 'Split · move the playhead onto the clip', keys: 'S', show: true, off: !here, act: () => run(actions.split) },
    { label: 'Duplicate', keys: 'Ctrl+D', show: video, act: () => run(() => actions.duplicate(clip.id)) },
    { label: 'Detach sound', keys: 'D', show: video && !!asset?.hasAudio && !clip.detached, act: () => run(() => actions.detachSound(clip.id)) },
    { label: 'Add crossfade', show: video && !first, act: () => run(() => actions.setTransition(clip.id, { kind: 'fade', durationSec: 0.5 })) },
    { label: 'Edit with AI', show: video && asset?.kind === 'video', act: () => void ai.go() },
    { label: 'Delete', keys: 'Del', show: true, act: () => run(actions.rippleDeleteSelection) },
  ]
  return (
    <ContextMenu.Root onOpenChange={(open) => {
      if (!open) return
      const { session, editorModel } = getState()
      actions.selectClips(menuSelection(session.selectedClipIds, clip.id))
      setHere(splitsHere(clip, session.playheadSec, editorModel.settings.fps))
    }}>
      <ContextMenu.Trigger render={children} />
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="isolate z-50">
          <ContextMenu.Popup className="min-w-44 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden">
            {locked && <div className="px-2.5 py-1.5 text-xs text-muted-foreground">This track is locked</div>}
            {items.filter((x) => x.show).map((x) => (
              <ContextMenu.Item key={x.label} disabled={locked || x.off} onClick={x.act}
                className={cn('flex cursor-default items-center justify-between gap-6 rounded-md px-2.5 py-1.5 text-xs outline-none data-highlighted:bg-muted data-disabled:opacity-40')}>
                {x.label}
                {x.keys && <span className="font-mono text-[10.5px] text-muted-foreground">{x.keys}</span>}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
