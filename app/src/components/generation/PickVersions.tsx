'use client'

import { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { versionsSettled, type VersionGroup } from '@/lib/generation/edit-versions'
import type { GenerationJob } from '@/lib/comfyui/queue'
import { domShortcut } from '@/lib/generation/canvas-keys'

const KEEP_ALL: Record<number, string> = { 2: 'Keep both', 3: 'Keep all three', 4: 'Keep all four' }

interface Props {
  group: VersionGroup
  /** The picture the versions were made from, shown while C is held. */
  compareUrl: string | null
  busy: boolean
  /** "Try N more" is being queued. */
  tryingMore: boolean
  onKeep(jobIds: string[], currentJobId: string): void
  onTryMore(): void
  onClose(): void
}

/** Edit Image's versions side by side; the one kept becomes the next History step (spec part 1). */
export default function PickVersions({ group, compareUrl, busy, tryingMore, onKeep, onTryMore, onClose }: Props) {
  const [at, setAt] = useState(0)
  const [comparing, setComparing] = useState(false)
  const n = group.jobs.length
  const done = group.jobs.filter((j) => j.status === 'done' && j.outputImages[0])
  const highlighted = group.jobs[Math.min(at, n - 1)]
  const canKeep = (j: GenerationJob) => !busy && j.status === 'done' && !!j.outputImages[0]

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

      <div className="grid min-h-0 flex-1 gap-4" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {group.jobs.map((job, i) => {
          const isAt = job === highlighted
          const src = isAt && comparing && compareUrl ? compareUrl : job.outputImages[0] ?? job.livePreview
          const pct = job.maxProgress > 0 ? Math.round((job.progress / job.maxProgress) * 100) : null
          return (
            <div key={job.id} className="flex min-h-0 flex-col gap-2">
              <button
                type="button"
                onClick={() => setAt(i)}
                aria-label={`Version ${i + 1}`}
                aria-pressed={isAt}
                className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-card/60 ${isAt ? 'ring-[3px] ring-primary shadow-[0_0_0_6px_color-mix(in_oklch,var(--primary)_18%,transparent)]' : 'ring-1 ring-border hover:ring-primary/40'}`}
              >
                {src ? (
                  // eslint-disable-next-line @next/next/no-img-element -- result or live preview
                  <img src={src} alt={`Version ${i + 1}`} className="h-full w-full object-contain" />
                ) : job.status === 'error' || job.status === 'cancelled' ? (
                  <span className="px-3 text-center text-xs text-destructive">{job.error ?? 'Cancelled'}</span>
                ) : (
                  <span className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin" />
                    {pct !== null ? `${pct}%` : 'Waiting'}
                  </span>
                )}
                <span className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-md text-xs font-extrabold ${isAt ? 'bg-primary text-primary-foreground' : 'bg-black/70 text-white'}`}>{i + 1}</span>
                {isAt && comparing && compareUrl && (
                  <span className="absolute right-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">Before</span>
                )}
              </button>
              <Button
                variant={isAt ? 'default' : 'outline'}
                className="h-9 font-semibold"
                disabled={!canKeep(job)}
                onClick={() => onKeep([job.id], job.id)}
              >
                {isAt && <Check className="h-4 w-4" />}
                {isAt ? 'Keep this' : 'Keep'}
              </Button>
            </div>
          )
        })}
      </div>

      <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card/90 px-3 py-2.5">
        <Button
          variant="outline"
          className="h-9"
          disabled={busy || tryingMore || !versionsSettled(group)}
          onClick={onTryMore}
        >
          Try {n} more
        </Button>
        <Button
          variant="outline"
          className="h-9"
          disabled={busy || done.length === 0}
          onClick={() => onKeep(done.map((j) => j.id), canKeep(highlighted) ? highlighted.id : done[done.length - 1].id)}
        >
          {KEEP_ALL[n] ?? 'Keep all'}
        </Button>
        {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        <span className="ml-auto text-xs text-muted-foreground">
          The one you keep becomes the next step in History. The others stay in Recent edits.
        </span>
      </div>
    </div>
  )
}
