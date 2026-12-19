'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { motion } from 'framer-motion'
import EditVideoForm from './EditVideoForm'
import EditVideoCanvas from './EditVideoCanvas'
import RecentVideoRail from './RecentVideoRail'
import VideoInspector from './VideoInspector'
import { VideoFormProvider, useVideoForm } from './video-form-context'
import { useQueueStore } from '@/lib/comfyui/queue'
import { useEditVideoHistory } from '@/lib/generation/edit-history'
import { editClipAction } from '@/lib/generation/edit-video-jobs'
import { clipOutputPath } from '@/lib/generation/useContinueVideo'
import { clipSourceFromUrl } from '@/lib/video/edit-source'
import { videoStepLabel } from '@/lib/workflows/video-edit-tasks'
import type { GalleryImage } from '@/types/gallery'
import type { VideoGenerationParams } from '@/types/video-workflow'

/**
 * Edit Video: Generate Video's shell (panel, canvas, Recent) around the same
 * video form. The panel is hidden when collapsed, never unmounted: the form
 * keeps the clip to edit in step with the History, so it must stay alive.
 */
export default function EditVideoStudio() {
  const [panelOpen, setPanelOpen] = useState(true)
  const panelWidth = '37.5rem'

  return (
    <VideoFormProvider page="edit">
      <div className="flex flex-1 overflow-hidden h-full">
        <motion.aside
          initial={false}
          animate={{ width: panelOpen ? panelWidth : '0rem', opacity: panelOpen ? 1 : 0 }}
          transition={{ duration: 0.15, ease: 'easeInOut' }}
          inert={!panelOpen}
          aria-hidden={!panelOpen}
          className={`bg-card overflow-hidden shrink-0 ${panelOpen ? 'border-r border-border' : ''}`}
        >
          <div className="h-full overflow-y-auto px-5 pt-5" style={{ width: panelWidth }}>
            <EditVideoForm />
          </div>
        </motion.aside>

        {/* Panel toggle — full-height divider rail with grip */}
        <button
          className="group relative w-6 shrink-0 flex flex-col items-center justify-center gap-3 border-r border-border bg-card/40 hover:bg-muted/60 transition-colors"
          onClick={() => setPanelOpen((v) => !v)}
          title={panelOpen ? 'Hide controls' : 'Show controls'}
          aria-label={panelOpen ? 'Hide controls' : 'Show controls'}
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors group-hover:text-primary">
            {panelOpen ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </span>
          {!panelOpen && (
            <span className="[writing-mode:vertical-rl] rotate-180 text-[10px] font-medium uppercase tracking-[0.15em] text-muted-foreground transition-colors group-hover:text-foreground">
              Controls
            </span>
          )}
          <span className="absolute bottom-3 flex flex-col gap-0.5 opacity-40 group-hover:opacity-70 transition-opacity">
            <span className="h-0.5 w-0.5 rounded-full bg-current" />
            <span className="h-0.5 w-0.5 rounded-full bg-current" />
            <span className="h-0.5 w-0.5 rounded-full bg-current" />
          </span>
        </button>

        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <EditVideoCanvas />
        </div>

        {/* Every recent clip, not only edits: on this page Recent is also where you pick what to edit. */}
        <RecentVideoRail />
      </div>
      <EditInspector />
    </VideoFormProvider>
  )
}

/** Recent's inspector with **Edit this clip** (spec 2026-11-28): the clip becomes the clip to edit. */
function EditInspector() {
  const { setParams } = useVideoForm()
  const jobs = useQueueStore((s) => s.jobs)

  const edit = (video: GalleryImage) => {
    const source = `${clipOutputPath(video)} [output]`
    // The job that made this clip says which step it came from (an unkept version of this History).
    const job = jobs.find((j) => j.kind === 'video' && j.outputVideos?.some((u) => clipSourceFromUrl(u) === source))
    const made = job?.generationParams as VideoGenerationParams | undefined
    const store = useEditVideoHistory.getState()
    const action = editClipAction(store.history, source, made?.editFrom)
    if (action.kind === 'continue' && made) {
      store.continueWith(source, videoStepLabel({ ...made, prompt: made.prompt ?? '' }), action.from)
      return
    }
    // Any other clip: the form's sync starts a new History, or goes to the step that already holds it.
    setParams((p) => ({
      ...p, editSource: source, editSourceWidth: undefined, editSourceHeight: undefined, editSourceFrames: undefined,
      editSourceHasAudio: undefined, editSourceFps: undefined, editFirstFrame: undefined,
    }))
  }

  return <VideoInspector onEdit={edit} />
}
