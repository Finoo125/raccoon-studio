'use client'

import { Fragment, useState } from 'react'
import { ChevronRight, Redo2, Undo2, ImageOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useEditHistory } from '@/lib/generation/edit-history'
import { inputViewUrl } from '@/lib/generation/upload'

/**
 * Edit Image's History: every kept step of the picture being edited, oldest
 * first. Clicking a step makes it picture 1 again; undo/redo walk the list.
 * Thumbnails are the step files themselves (ComfyUI's input folder has no thumbs).
 */
export default function EditHistoryStrip() {
  const history = useEditHistory((s) => s.history)
  const back = useEditHistory((s) => s.back)
  const forward = useEditHistory((s) => s.forward)
  const goTo = useEditHistory((s) => s.goTo)
  const [broken, setBroken] = useState<string[]>([])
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
          return (
            <Fragment key={step.id}>
              {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" aria-hidden />}
              <button
                type="button"
                aria-current={current ? 'step' : undefined}
                title={step.label}
                onClick={() => goTo(step.id)}
                className={`flex w-[92px] shrink-0 flex-col items-center gap-1 text-[11px] leading-tight ${current ? 'font-bold text-primary' : 'font-semibold text-muted-foreground hover:text-foreground'}`}
              >
                {broken.includes(step.file) ? (
                  <span className="flex h-[76px] w-[52px] items-center justify-center rounded-md border border-dashed border-border" title="This picture is no longer in ComfyUI's input folder">
                    <ImageOff className="h-4 w-4" />
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- ComfyUI input file
                  <img
                    src={inputViewUrl(step.file)}
                    alt=""
                    loading="lazy"
                    onError={() => setBroken((b) => [...b, step.file])}
                    className={`h-[76px] w-[52px] rounded-md object-cover ${current ? 'ring-2 ring-primary' : 'ring-1 ring-border'}`}
                  />
                )}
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
