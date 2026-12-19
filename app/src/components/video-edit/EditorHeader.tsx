'use client'

import Link from 'next/link'
import { ArrowLeft, Download, Redo2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import SimpleAdvancedSwitch from '@/components/SimpleAdvancedSwitch'
import { MediaControls } from '@/components/MediaBar'
import { cn } from '@/lib/utils'
import type { ProjectShape } from '@/types/movie'
import { useEditorStore } from './editor-store'
import { selectCanRedo, selectCanUndo, selectDirty, selectProjectName, selectSaveConflict, selectSaveFailed, selectSaveGone, selectSaving, selectSettings } from './editor-selectors'
import { useEditorActions } from './editor-actions'

/** Each shape's button shows its frame drawn to scale (the app's aspect-button idiom). */
const SHAPES: { shape: ProjectShape; w: number; h: number }[] = [
  { shape: '16:9', w: 18, h: 10 }, { shape: '9:16', w: 8, h: 14 }, { shape: '1:1', w: 12, h: 12 }, { shape: '4:5', w: 11, h: 14 },
]

export default function EditorHeader({ onExport, onSaveFile }: { onExport: () => void; onSaveFile: () => void }) {
  const name = useEditorStore(selectProjectName)
  const settings = useEditorStore(selectSettings)
  const dirty = useEditorStore(selectDirty)
  const saving = useEditorStore(selectSaving)
  const failed = useEditorStore(selectSaveFailed)
  const conflict = useEditorStore(selectSaveConflict)
  const gone = useEditorStore(selectSaveGone)
  const canUndo = useEditorStore(selectCanUndo)
  const canRedo = useEditorStore(selectCanRedo)
  const actions = useEditorActions()

  return (
    <div className="flex h-12 shrink-0 items-center gap-3.5 border-b border-border bg-card/40 px-3.5">
      <Button variant="outline" size="icon" nativeButton={false} render={<Link href="/video-editing" />} aria-label="All projects">
        <ArrowLeft />
      </Button>
      <div className="flex min-w-0 items-baseline gap-2.5">
        <span className="truncate font-heading text-[17px] font-bold italic uppercase">{name}</span>
        {conflict ? (
          <span className="flex items-center gap-1.5 text-xs text-destructive" role="alert">
            Changed in another tab or window, not saved here.
            <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Reload</button>
          </span>
        ) : (
          <span className={cn('text-xs', failed ? 'text-destructive' : 'text-muted-foreground')} role={failed ? 'alert' : undefined}>
            {saving ? 'Saving…' : gone ? 'This edit was removed, not saved' : failed ? 'Not saved, retrying…' : dirty ? 'Unsaved' : 'Saved'}
          </span>
        )}
      </div>
      <SimpleAdvancedSwitch />
      <span className="h-6 w-px bg-border" />
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground" role="group" aria-label="Shape">
        <span>Shape</span>
        {SHAPES.map(({ shape, w, h }) => {
          const on = settings.shape === shape
          return (
            <button key={shape} type="button" aria-pressed={on} onClick={() => actions.setShape(shape)}
              className={cn('flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold',
                on ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground')}>
              <span className="rounded-[2px] border-[1.5px] border-current" style={{ width: w, height: h }} />{shape}
            </button>
          )
        })}
        <span className="ml-1 whitespace-nowrap font-mono text-[11.5px]">{settings.width}×{settings.height} · {settings.fps} fps</span>
      </div>
      <div className="flex-1" />
      <MediaControls current="video" compact />
      <div className="flex-1" />
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" disabled={!canUndo} onClick={actions.undo} aria-label="Undo"><Undo2 /></Button>
        <Button variant="outline" size="icon" disabled={!canRedo} onClick={actions.redo} aria-label="Redo"><Redo2 /></Button>
        <Button variant="outline" onClick={onSaveFile} title="Save the project as a file, to share or keep">Save project</Button>
        <Button onClick={onExport}><Download data-icon="inline-start" />Export video</Button>
      </div>
    </div>
  )
}
