'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { jobOutput, versionColumns, versionsSettled, type VersionGroup } from '@/lib/generation/edit-versions'
import type { GenerationJob } from '@/lib/comfyui/queue'
import { domShortcut } from '@/lib/generation/canvas-keys'
import { clipPlayUrl, clipSourceFromUrl } from '@/lib/video/edit-source'
import type { VideoGenerationParams } from '@/types/video-workflow'

const KEEP_ALL: Record<number, string> = { 2: 'Keep both', 3: 'Keep all three', 4: 'Keep all four' }

/** A finished version's clip, played from disk (never through ComfyUI's /view: see `serveVideoFile`). */
const playUrl = (job: GenerationJob): string | null => {
  const out = jobOutput(job)
  const source = out ? clipSourceFromUrl(out) : null
  return source ? clipPlayUrl(source) : null
}

interface Props {
  group: VersionGroup
  /** The clip the versions were made from, shown while C is held. */
  compareUrl: string | null
  /** "Try N more" is being queued. */
  tryingMore: boolean
  onKeep(jobIds: string[], currentJobId: string): void
  onTryMore(): void
  onClose(): void
}

/**
 * Edit Video's versions side by side (spec 2026-11-28; Edit Image's `PickVersions` for clips): they
 * play together without sound, and the one kept becomes the next History step.
 */
export default function PickVideoVersions({ group, compareUrl, tryingMore, onKeep, onTryMore, onClose }: Props) {
  const [at, setAt] = useState(0)
  const [comparing, setComparing] = useState(false)
  const n = group.jobs.length
  const done = group.jobs.filter((j) => j.status === 'done' && playUrl(j))
  const highlighted = group.jobs[Math.min(at, n - 1)]
  // An edit keeps its clip's shape, so the cards have it from the start.
  const made = group.jobs[0]?.generationParams as VideoGenerationParams | undefined
  const aspect = made?.editSourceWidth && made.editSourceHeight ? made.editSourceWidth / made.editSourceHeight : 9 / 16
  const canKeep = (j: GenerationJob) => j.status === 'done' && !!playUrl(j)

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!domShortcut(e)) return
      if (e.key === 'ArrowRight') setAt((i) => Math.min(n - 1, i + 1))
      else if (e.key === 'ArrowLeft') setAt((i) => Math.max(0, i - 1))
      else if (e.key === 'Escape') onClose()
      else if (e.key === 'Enter' && canKeep(highlighted)) onKeep([highlighted.id], highlighted.id)
      else if (e.key.toLowerCase() === 'c') setComparing(true)
      else return
      e.preventDefault()
    }
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'c') setComparing(false) }
    const blur = () => setComparing(false) // a C released in another window never sends its keyup here
    document.addEventListener('keydown', down)
    document.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', down)
      document.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  })

  // One clock for all tiles: the first playing clip leads, the others are pulled back into step
  // (a version that finished later, a loop that restarted a frame apart).
  const tiles = useRef(new Map<string, HTMLVideoElement>())
  const lead = () => {
    const [master, ...rest] = [...tiles.current.values()].filter((v) => v.readyState >= 2)
    if (!master) return
    for (const v of rest) {
      if (Math.abs(v.currentTime - master.currentTime) > 0.15) v.currentTime = master.currentTime
      if (v.paused) void v.play().catch(() => {})
    }
  }

  return (
    <div className="canvas-board flex min-h-0 flex-1 flex-col gap-4 bg-background px-8 py-5">
      <div className="flex items-center gap-3">
        <span className="font-heading text-sm font-bold uppercase tracking-[0.1em] text-primary">{n} versions</span>
        <span className="min-w-0 truncate text-sm text-muted-foreground">“{group.jobs[0]?.prompt}”</span>
        <span className="ml-auto flex shrink-0 gap-3 text-xs text-muted-foreground">
          <span><b className="text-foreground">← →</b> flip</span>
          <span><b className="text-foreground">Enter</b> keep</span>
          <span><b className="text-foreground">Hold C</b> compare</span>
          <span><b className="text-foreground">Esc</b> close</span>
        </span>
      </div>

      <div className="grid min-h-0 flex-1 gap-4" style={{ gridTemplateColumns: `repeat(${versionColumns(n, aspect)}, minmax(0, 1fr))`, gridAutoRows: 'minmax(0, 1fr)' }}>
        {group.jobs.map((job, i) => {
          const isAt = job === highlighted
          const before = isAt && comparing && compareUrl
          const src = before ? compareUrl : playUrl(job)
          const pct = job.maxProgress > 0 ? Math.round((job.progress / job.maxProgress) * 100) : null
          return (
            // The card is as large as its cell allows in the clip's shape, with Keep (h-9 + gap-2) right under it.
            <div key={job.id} className="flex min-h-0 items-center justify-center [container-type:size]">
              <div className="flex flex-col gap-2" style={{ width: `min(100cqw, calc((100cqh - 2.75rem) * ${aspect}))` }}>
                <button
                  type="button"
                  onClick={() => setAt(i)}
                  aria-label={`Version ${i + 1}`}
                  aria-pressed={isAt}
                  style={{ aspectRatio: aspect }}
                  className={`relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-card/60 ${isAt ? 'ring-[3px] ring-primary shadow-[0_0_0_6px_color-mix(in_oklch,var(--primary)_18%,transparent)]' : 'ring-1 ring-border hover:ring-primary/40'}`}
                >
                  {src ? (
                    <video
                      // The clip, not the job: Before swaps the source without leaving a stale element in the clock.
                      key={src}
                      ref={(el) => {
                        if (el && !before) tiles.current.set(job.id, el)
                        else tiles.current.delete(job.id)
                      }}
                      src={src}
                      muted
                      loop
                      autoPlay
                      playsInline
                      aria-label={before ? 'Before' : `Version ${i + 1}`}
                      onTimeUpdate={lead}
                      className="h-full w-full object-contain"
                    />
                  ) : job.livePreview ? (
                    // eslint-disable-next-line @next/next/no-img-element -- live sampling preview
                    <img src={job.livePreview} alt={`Version ${i + 1}, rendering`} className="h-full w-full object-contain" />
                  ) : job.status === 'error' || job.status === 'cancelled' ? (
                    <span className="px-3 text-center text-xs text-destructive">{job.error ?? 'Cancelled'}</span>
                  ) : (
                    <span className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      {pct !== null ? `${pct}%` : 'Waiting'}
                    </span>
                  )}
                  <span className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-md text-xs font-extrabold ${isAt ? 'bg-primary text-primary-foreground' : 'bg-black/70 text-white'}`}>{i + 1}</span>
                  {before && <span className="absolute right-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">Before</span>}
                </button>
                <Button variant={isAt ? 'default' : 'outline'} className="h-9 font-semibold" disabled={!canKeep(job)} onClick={() => onKeep([job.id], job.id)}>
                  {isAt && <Check className="h-4 w-4" />}
                  {isAt ? 'Keep this' : 'Keep'}
                </Button>
              </div>
            </div>
          )
        })}
      </div>

      <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card/90 px-3 py-2.5">
        <Button variant="outline" className="h-9" disabled={tryingMore || !versionsSettled(group)} onClick={onTryMore}>
          Try {n} more
        </Button>
        <Button
          variant="outline"
          className="h-9"
          disabled={done.length === 0}
          onClick={() => onKeep(done.map((j) => j.id), canKeep(highlighted) ? highlighted.id : done[done.length - 1].id)}
        >
          {KEEP_ALL[n] ?? 'Keep all'}
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">
          The one you keep becomes the next step in History. The others stay in Recent.
        </span>
      </div>
    </div>
  )
}
