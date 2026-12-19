'use client'

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Redo2, Undo2, ImageOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { branchedFrom, type EditHistory, type EditStep } from '@/lib/generation/edit-history'

/** The box a step's thumbnail fills, ringed when it is the current step. */
export const stepThumbClass = (current: boolean) => `h-[76px] w-[52px] rounded-md object-cover ${current ? 'ring-2 ring-primary' : 'ring-1 ring-border'}`

/**
 * The History of Edit Image and Edit Video: every kept step of what is being edited, oldest
 * first. Clicking a step makes it the thing to edit again; undo/redo walk the list. Each page
 * hands over its own store and how a step's thumbnail is drawn (a picture, a clip's frame).
 */
export default function EditHistoryStrip({ history, onBack: back, onForward: forward, onGoTo: goTo, thumb, goneTitle }: {
  history: EditHistory
  onBack(): void
  onForward(): void
  onGoTo(id: string): void
  /** The step's thumbnail; it calls `onBroken` when its file cannot be shown. */
  thumb(step: EditStep, state: { current: boolean; onBroken(): void }): ReactNode
  /** What a step whose file is gone says. */
  goneTitle: string
}) {
  const [broken, setBroken] = useState<string[]>([])
  // A kept step lands at the end, out of sight in a long History.
  const currentRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { void currentRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [history.currentId]) // braces: Chrome returns a Promise, which React would call as a clean-up
  if (history.steps.length === 0) return null
  const at = history.steps.findIndex((s) => s.id === history.currentId)

  return (
    <div aria-label="History" className="flex h-[118px] shrink-0 items-center gap-4 border-t border-border bg-card px-4">
      <div className="flex w-24 shrink-0 flex-col gap-2">
        <span className="font-heading text-xs font-bold uppercase tracking-[0.1em] text-muted-foreground">History</span>
        <div className="flex gap-1.5">
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Undo: the step before" title="The step before" disabled={at <= 0} onClick={back}>
            <Undo2 className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Redo: the step after" title="The step after" disabled={at < 0 || at >= history.steps.length - 1} onClick={forward}>
            <Redo2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1">
        {history.steps.map((step, i) => {
          const current = step.id === history.currentId
          const branch = branchedFrom(history, i)
          return (
            <Fragment key={step.id}>
              {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" aria-hidden />}
              <button
                ref={current ? currentRef : undefined}
                type="button"
                aria-current={current ? 'step' : undefined}
                title={branch ? `${step.label} (made ${branch})` : step.label}
                onClick={() => goTo(step.id)}
                className={`relative flex w-[92px] shrink-0 flex-col items-center gap-1 text-[11px] leading-tight ${current ? 'font-bold text-primary' : 'font-semibold text-muted-foreground hover:text-foreground'}`}
              >
                {broken.includes(step.file) ? (
                  <span className="flex h-[76px] w-[52px] items-center justify-center rounded-md border border-dashed border-border" title={goneTitle}>
                    <ImageOff className="h-4 w-4" />
                  </span>
                ) : thumb(step, { current, onBroken: () => setBroken((b) => [...b, step.file]) })}
                {branch && <span className="absolute top-[58px] max-w-full truncate rounded bg-black/75 px-1 text-[10px] font-semibold text-white">{branch}</span>}
                <span className="line-clamp-1 w-full text-center">{i === 0 ? step.label : `${i} · ${step.label}`}</span>
              </button>
            </Fragment>
          )
        })}
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" aria-hidden />
        <div className="flex w-[92px] shrink-0 flex-col items-center gap-1 text-[11px] font-semibold text-muted-foreground/70">
          <span className="flex h-[76px] w-[52px] items-center justify-center rounded-md border border-dashed border-border text-sm">{history.steps.length}</span>
          Next edit
        </div>
      </div>

      <p className="hidden max-w-[190px] text-xs leading-snug text-muted-foreground xl:block">
        Click a step to go back to it. Editing from an older step keeps the later ones.
      </p>
    </div>
  )
}
