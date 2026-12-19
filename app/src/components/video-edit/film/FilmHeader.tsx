'use client'

import { ArrowLeft, Download, ExternalLink, Redo2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { clipLength } from '@/lib/video-edit/timeline'
import { useEditorStore } from '../editor-store'
import { selectCanRedo, selectCanUndo, selectDirty, selectProjectName, selectSaveConflict, selectSaveFailed, selectSaving, selectSettings } from '../editor-selectors'
import { useEditorActions } from '../editor-actions'
import { clock } from './film-ui'

/** The light editor's header (spec §4.4): Back to film, the name, Undo / Redo, length · shape · fps, Open in Raccoon, Export. */
export default function FilmHeader({ projectId, onBack, onExport }: { projectId: string; onBack: () => void; onExport: () => void }) {
  const name = useEditorStore(selectProjectName)
  const settings = useEditorStore(selectSettings)
  const canUndo = useEditorStore(selectCanUndo)
  const canRedo = useEditorStore(selectCanRedo)
  const dirty = useEditorStore(selectDirty)
  const saving = useEditorStore(selectSaving)
  const failed = useEditorStore(selectSaveFailed)
  const conflict = useEditorStore(selectSaveConflict)
  const length = useEditorStore((s) => {
    const v = s.editorModel.tracks.find((t) => t.kind === 'video')?.clips ?? []
    const last = v[v.length - 1]
    return last ? last.startSec + clipLength(last, s.editorModel.settings.fps) : 0
  })
  const actions = useEditorActions()
  return (
    <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-card/40 px-3.5">
      <Button variant="outline" onClick={onBack}><ArrowLeft data-icon="inline-start" />Back to film</Button>
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="truncate font-heading text-[17px] font-bold italic uppercase">{name}</span>
        <span className="shrink-0 text-sm text-muted-foreground">· Rough cut</span>
        <span className={cn('shrink-0 text-xs', failed || conflict ? 'text-destructive' : 'text-muted-foreground')} role={failed || conflict ? 'alert' : undefined}>
          {conflict ? 'Changed in another window, not saved here' : saving ? 'Saving…' : failed ? 'Not saved, retrying…' : dirty ? 'Unsaved' : 'Saved'}
        </span>
      </div>
      <div className="flex-1" />
      <Button variant="outline" size="icon" disabled={!canUndo} onClick={actions.undo} aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)"><Undo2 /></Button>
      <Button variant="outline" size="icon" disabled={!canRedo} onClick={actions.redo} aria-label="Redo (Ctrl+Y)" title="Redo (Ctrl+Y)"><Redo2 /></Button>
      <span className="whitespace-nowrap font-mono text-[11.5px] text-muted-foreground">{clock(length)} · {settings.shape} · {settings.fps} fps</span>
      <Button variant="outline" onClick={() => window.open(`/video-editing/${projectId}`, '_blank', 'noopener')}
        title="The same project in Raccoon's full editor: music, voice, titles, colour">
        Open in Raccoon<ExternalLink data-icon="inline-end" />
      </Button>
      <Button onClick={onExport}><Download data-icon="inline-start" />Export</Button>
    </div>
  )
}
