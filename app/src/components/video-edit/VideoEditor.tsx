'use client'

import { useEffect, useState } from 'react'
import { useHandoff } from './useHandoff'
import { toast } from 'sonner'
import type { MovieProject } from '@/types/movie'
import Timeline from './timeline/Timeline'
import ExportDialog from './ExportDialog'
import ExportProjectDialog from '@/components/movie/ExportProjectDialog'
import { EditorStoreProvider, useEditorStore } from './editor-store'
import { useEditorActions } from './editor-actions'
import { selectProjectName } from './editor-selectors'
import { useEditorKeyboard } from './useEditorKeyboard'
import { useAutosave } from './useAutosave'
import { RecorderProvider } from './useVoiceRecorder'
import { Ducking } from './useDucking'
import { FacePaths } from './useFacePaths'
import { Derived } from './useDerived'
import EditorHeader from './EditorHeader'
import SaveProblem from './SaveProblem'
import MediaPanel from './MediaPanel'
import ProgramMonitor from './ProgramMonitor'
import Inspector from './Inspector'
import SimplePanel from './simple/SimplePanel'
import Storyboard from './simple/Storyboard'
import ClipToolbar from './simple/ClipToolbar'
import ColourWorkspace from './colour/ColourWorkspace'
import FilmLayout from './film/FilmLayout'
import { isEmbedded } from '@/lib/embed'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useUiMode } from '@/lib/ui-mode'
import { setOpenVideoMode } from '@/components/media-mode'
import { FolderPlus, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** Video Editing, Advanced layout (board "Advanced · the whole editor"). */
export default function VideoEditor({ project, notices = [], quick = false }: { project: MovieProject; notices?: string[]; quick?: boolean }) {
  // The Media bar shows whether this is a quick edit or a project.
  useEffect(() => {
    setOpenVideoMode(quick ? 'quick' : 'projects')
    return () => setOpenVideoMode(null)
  }, [quick])
  return (
    <EditorStoreProvider project={project}>
      <RecorderProvider>
        <div className="flex h-full flex-col">
          {quick && <QuickStrip projectId={project.id} />}
          <div className="min-h-0 flex-1"><Shell notices={notices} /></div>
        </div>
        <Ducking />
        <FacePaths />
        <Derived />
      </RecorderProvider>
    </EditorStoreProvider>
  )
}

/** A quick edit (owner 2026-12-02) is temporary: said plainly, with the one way to keep it. */
function QuickStrip({ projectId }: { projectId: string }) {
  const [kept, setKept] = useState(false)
  if (kept) return null
  const keep = async () => {
    const res = await fetch(`/api/movies/${projectId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keep: true }) }).catch(() => null)
    if (!res?.ok) { toast.error('Could not keep this edit'); return }
    setKept(true)
    setOpenVideoMode('projects')
    toast.success('Kept as a project: you’ll find it under Projects')
  }
  return (
    <div className="flex shrink-0 items-center justify-center gap-3 border-b border-primary/30 bg-primary/10 px-4 py-1.5 text-sm">
      <Zap className="h-4 w-4 text-primary" />
      <span><b>Quick edit</b> · not kept. Export your video, or keep the edit to come back to it later.</span>
      <Button size="sm" variant="outline" onClick={() => void keep()}><FolderPlus data-icon="inline-start" />Keep as project</Button>
    </div>
  )
}

function Shell({ notices }: { notices: string[] }) {
  const mode = useUiMode()
  // Film Studio's frame (`?embed=film`): its light editor, not Simple / Advanced (light editor spec §4.4).
  const [film] = useState(isEmbedded)
  useEditorKeyboard(mode === 'simple' && !film, film)
  const { flush } = useAutosave()
  const projectId = useEditorStore((s) => s.editorModel.projectId)
  useHandoff(projectId, flush)
  const name = useEditorStore(selectProjectName)
  const [exportOpen, setExportOpen] = useState(false)
  const [fileOpen, setFileOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const view = useEditorStore((s) => s.session.view)
  const actions = useEditorActions()
  // Simple has no Colour workspace: switching to it (here or on another screen) leaves Colour, so neither Advanced
  // later nor Simple's monitor (its Before/After) comes back to it (review #27).
  useEffect(() => { if (mode === 'simple' || film) actions.setView('edit') }, [mode, film, actions])

  useEffect(() => {
    for (const n of notices) toast.info(n)
  }, [notices])

  const dialogs = (
    <>
      <ExportDialog projectId={projectId} open={exportOpen} onOpenChange={setExportOpen} />
      <ExportProjectDialog projectId={projectId} projectName={name} open={fileOpen} onOpenChange={setFileOpen} />
    </>
  )

  if (film) return <FilmLayout projectId={projectId} flush={flush} />

  // Simple (board "Simple"): the same project, a few big choices, the clips as cards. Nothing it can't edit is hidden.
  if (mode === 'simple') {
    return (
      <div className="flex h-full overflow-hidden">
        <aside aria-label="Video settings" className="w-[460px] shrink-0 border-r border-border bg-card/40">
          <SimplePanel onMake={() => setExportOpen(true)} />
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">
          <SaveProblem />
          <div className="relative min-h-0 flex-1"><ProgramMonitor /><ClipToolbar /></div>
          <Storyboard onAdd={() => setAddOpen(true)} />
        </main>
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogContent className="sm:max-w-[360px]">
            <DialogHeader><DialogTitle>Add clips</DialogTitle></DialogHeader>
            <div className="h-[520px]"><MediaPanel projectId={projectId} /></div>
          </DialogContent>
        </Dialog>
        {dialogs}
      </div>
    )
  }

  // The Colour workspace (board "Colour"): a full-width view of the same editor, not a page.
  if (view === 'colour') {
    return (
      <div className="flex h-full flex-col overflow-hidden">
        <SaveProblem />
        <ColourWorkspace />
        {dialogs}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <EditorHeader onExport={() => setExportOpen(true)} onSaveFile={() => setFileOpen(true)} />
      <div className="flex min-h-0 flex-1">
        <aside aria-label="Media" className="w-[300px] shrink-0 overflow-hidden border-r border-border bg-card/40">
          <MediaPanel projectId={projectId} />
        </aside>
        <main className="min-w-0 flex-1"><ProgramMonitor tools /></main>
        <aside aria-label="Selected clip" className="w-[380px] shrink-0 overflow-hidden border-l border-border bg-card/40">
          <Inspector />
        </aside>
      </div>
      <section aria-label="Timeline" className="h-[18rem] shrink-0 overflow-hidden border-t border-border bg-card/40">
        <Timeline projectId={projectId} />
      </section>
      {dialogs}
    </div>
  )
}
