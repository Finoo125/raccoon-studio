'use client'

import { useEffect } from 'react'
import { ImageIcon } from 'lucide-react'
import { useQueueStore } from '@/lib/comfyui/queue'
import { useStudioStore } from '@/lib/generation/studio-store'
import { useRecentImagesStore, recentFor } from '@/lib/generation/recent-store'
import { presetNameById, type ImagePage } from '@/lib/workflows/preset-families'

/**
 * Right-side rail of the latest generated images, sourced from the on-disk
 * gallery so it persists across reloads and shows results from every session.
 * Always visible; clicking a thumbnail opens the inspector modal. Each picture
 * page shows its own pictures (recentFor); on Edit Image every tile names the
 * model that made it.
 */
export default function RecentRail({ page = 'image' }: { page?: ImagePage } = {}) {
  // Filtered after the selector: a selector returning a new array loops (zustand v5).
  const images = recentFor(useRecentImagesStore((s) => s.images), page)
  const loadedOnce = useRecentImagesStore((s) => s.loadedOnce)
  const refresh = useRecentImagesStore((s) => s.refresh)
  const inspectImageUrl = useStudioStore((s) => s.inspectImageUrl)
  const setInspectImage = useStudioStore((s) => s.setInspectImage)
  // Re-scan the gallery whenever a generation finishes so the new file shows up.
  const doneCount = useQueueStore((s) => s.jobs.filter((j) => j.status === 'done').length)

  useEffect(() => {
    void refresh(doneCount > 0)
  }, [doneCount, refresh])

  return (
    <aside className="w-96 shrink-0 border-l border-border bg-card/30 flex flex-col">
      <div className="px-4 py-3 border-b border-border/60 select-none">
        <span className="font-heading text-base font-semibold uppercase tracking-wider text-foreground">
          {page === 'edit' ? 'Recent edits' : 'Recent'}
        </span>
      </div>

      {images.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 px-4 text-center text-muted-foreground">
          <ImageIcon className="h-7 w-7 opacity-40" />
          <p className="text-xs">{!loadedOnce ? 'Loading…' : page === 'edit' ? 'No edits yet' : 'No images yet'}</p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3">
          {images.map((img) => {
            const made = page === 'edit' ? presetNameById(img.metadata.preset ?? '') : undefined
            return (
            <button
              key={img.id}
              onClick={() => setInspectImage(img.url)}
              className={`relative aspect-square w-full shrink-0 overflow-hidden rounded-lg transition-all duration-200 ${
                inspectImageUrl === img.url
                  ? 'ring-2 ring-primary shadow-[0_0_0_4px_color-mix(in_oklch,var(--primary)_18%,transparent)]'
                  : 'ring-1 ring-border hover:ring-primary/40'
              }`}
              title="Inspect image"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- local gallery image */}
              <img src={img.thumbnailUrl || img.url} alt="Recent generation" className="h-full w-full object-cover" />
              {made && (
                <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-medium text-white">
                  {made.family} {made.variant}
                </span>
              )}
            </button>
            )
          })}
        </div>
      )}
    </aside>
  )
}
