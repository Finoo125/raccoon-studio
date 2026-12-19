'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import VideoGenerationForm from '@/components/generation/VideoGenerationForm'
import VideoCanvas from '@/components/generation/VideoCanvas'
import RecentVideoRail from '@/components/generation/RecentVideoRail'
import VideoInspector from '@/components/generation/VideoInspector'
import DirectorLayout from '@/components/generation/director/DirectorLayout'
import { VideoFormProvider, useVideoForm } from '@/components/generation/video-form-context'
import { useStudioStore } from '@/lib/generation/studio-store'
import { VIDEO_PAGE_PATH } from '@/lib/workflows/video-page'

export default function GenerateVideosPage() {
  return (
    <VideoFormProvider>
      <Stage />
      <EditMovedNotice />
      {/* Inspector modal (opens when a rail thumbnail is clicked) */}
      <VideoInspector />
    </VideoFormProvider>
  )
}

/** A session last saved in Edit opens here as Text → Video without its words: says so, and takes them to Edit Video. */
function EditMovedNotice() {
  const { leftEdit } = useVideoForm()
  const setPrefill = useStudioStore((s) => s.setPrefill)
  const router = useRouter()
  useEffect(() => {
    if (!leftEdit) return
    toast('Editing a clip has its own page now', {
      id: 'edit-moved',
      description: 'Your last session here was an edit. Its words are not used as a prompt for a new video.',
      duration: 15_000,
      action: {
        label: 'Open Edit Video',
        onClick: () => {
          if (leftEdit.prompt.trim()) setPrefill({ workflowId: 'minimax-h3', params: { mode: 'edit', videoModel: 'minimax-h3', ...leftEdit } })
          router.push(VIDEO_PAGE_PATH.edit)
        },
      },
    })
  }, [leftEdit, router, setPrefill])
  return null
}

/**
 * Director gets its own whole-window layout rather than a panel bolted to this
 * one — a timeline, a monitor and an inspector want the shape of an editor, not
 * a form. Text→Video and Image→Video keep the two-column page below.
 */
function Stage() {
  const { params, simple } = useVideoForm()
  // Director is Advanced-only: a session left in it shows Simple's classic page (spec §3).
  return params.mode === 'director' && !simple ? <DirectorLayout /> : <ClassicLayout />
}

function ClassicLayout() {
  const [panelOpen, setPanelOpen] = useState(true)

  return (
    <div className="flex flex-1 overflow-hidden h-full">
      {/* Left controls panel */}
      <AnimatePresence initial={false}>
        {panelOpen && (
          <motion.aside
            key="panel"
            initial={{ width: '0rem', opacity: 0 }}
            animate={{ width: '37.5rem', opacity: 1 }}
            exit={{ width: '0rem', opacity: 0 }}
            transition={{ duration: 0.15, ease: 'easeInOut' }}
            className="border-r border-border bg-card overflow-hidden shrink-0"
          >
            <div className="w-[37.5rem] h-full overflow-y-auto px-5 pt-5">
              <VideoGenerationForm />
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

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
        {/* Grip dots */}
        <span className="absolute bottom-3 flex flex-col gap-0.5 opacity-40 group-hover:opacity-70 transition-opacity">
          <span className="h-0.5 w-0.5 rounded-full bg-current" />
          <span className="h-0.5 w-0.5 rounded-full bg-current" />
          <span className="h-0.5 w-0.5 rounded-full bg-current" />
        </span>
      </button>

      {/* Canvas */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <VideoCanvas guide="generate-video" />
      </div>

      {/* Recent videos rail */}
      <RecentVideoRail />
    </div>
  )
}
