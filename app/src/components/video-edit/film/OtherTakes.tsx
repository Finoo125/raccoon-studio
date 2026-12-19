'use client'

import { useState } from 'react'
import { ChevronDown, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { otherTakes } from '@/lib/video-edit/film-cut'
import { useLeave } from './film-ui'
import { useEditorStore } from '../editor-store'
import { projectFromModel } from '../editor-state'
import { useEditorActions } from '../editor-actions'

/** Other takes ▾ (spec §4.4): the shot's takes, the one in the cut marked; a pick plays it here, its trim kept. */
export default function OtherTakes({ clipId }: { clipId: string }) {
  const [open, setOpen] = useState(false)
  const leave = useLeave()
  const model = useEditorStore((s) => s.editorModel)
  const actions = useEditorActions()
  const clip = model.tracks.find((t) => t.kind === 'video')?.clips.find((c) => c.id === clipId)
  const takes = otherTakes(projectFromModel(model), clipId)
  const node = takes[0]?.shot?.node
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" disabled={!node} />}>Other takes<ChevronDown data-icon="inline-end" /></PopoverTrigger>
      <PopoverContent className="w-[260px] p-1" aria-label="Other takes">
        {takes.map((t) => {
          const inCut = t.id === clip?.assetId
          return (
            <button key={t.id} type="button" disabled={inCut || t.offline}
              onClick={() => { actions.swapTake(clipId, t.id); setOpen(false) }}
              className={cn('flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted disabled:hover:bg-transparent', inCut && 'text-primary', t.offline && 'opacity-40')}>
              <span>take {t.shot!.take} · {t.durationSec.toFixed(2)} s{t.offline ? ' · missing' : ''}</span>
              {inCut && <span className="text-[10.5px]">in the cut</span>}
            </button>
          )
        })}
        <div className="my-1 h-px bg-border" />
        <button type="button" onClick={() => node && leave({ film: 'shot', node, map: false })}
          className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted">
          Make another take<ExternalLink className="size-3" />
        </button>
      </PopoverContent>
    </Popover>
  )
}
