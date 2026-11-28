'use client'

import { Suspense, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { motion } from 'framer-motion'
import GenerationForm from './GenerationForm'
import StudioCanvas from './StudioCanvas'
import EditCanvas from './EditCanvas'
import RecentRail from './RecentRail'
import GenerateInspector from './GenerateInspector'
import type { ImagePage } from '@/lib/workflows/preset-families'

/**
 * Generate Image and Edit Image: one layout, one form (`page` picks the presets
 * and the saved session), canvas in the middle, Recent on the right.
 */
export default function ImageStudio({ page }: { page: ImagePage }) {
  const [panelOpen, setPanelOpen] = useState(true)
  // Both pages, the same broad panel and rail (owner 2026-11-27: Edit Image's narrow ones left the middle empty).
  const panelWidth = '37.5rem'

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex flex-1 overflow-hidden">
        {/* Collapsing hides the panel instead of unmounting it: the Edit form keeps picture 1 in step with the
            History, so it must stay alive while the History moves (review, 2026-11-24). */}
        <motion.aside
          initial={false}
          animate={{ width: panelOpen ? panelWidth : '0rem', opacity: panelOpen ? 1 : 0 }}
          transition={{ duration: 0.15, ease: 'easeInOut' }}
          inert={!panelOpen}
          aria-hidden={!panelOpen}
          className={`bg-card overflow-hidden shrink-0 ${panelOpen ? 'border-r border-border' : ''}`}
        >
          <div className="h-full overflow-y-auto px-5 pt-5" style={{ width: panelWidth }}>
            <Suspense fallback={null}>
              <GenerationForm page={page} />
            </Suspense>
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
          {/* Grip dots */}
          <span className="absolute bottom-3 flex flex-col gap-0.5 opacity-40 group-hover:opacity-70 transition-opacity">
            <span className="h-0.5 w-0.5 rounded-full bg-current" />
            <span className="h-0.5 w-0.5 rounded-full bg-current" />
            <span className="h-0.5 w-0.5 rounded-full bg-current" />
          </span>
        </button>

        {/* Canvas */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {page === 'edit' ? <EditCanvas /> : <StudioCanvas guide="generate-image" page={page} />}
        </div>

        {/* Recent images rail */}
        <RecentRail page={page} />
      </div>

      {/* Inspector modal (opens when a rail thumbnail is clicked) */}
      <GenerateInspector page={page} />
    </div>
  )
}
