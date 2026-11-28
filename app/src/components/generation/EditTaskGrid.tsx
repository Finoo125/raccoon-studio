'use client'

import { useState, type ReactNode } from 'react'
import {
  CloudRain, Crop, Eraser, Expand, Image, LayoutGrid, Maximize, Palette, Pencil, RectangleHorizontal, Replace, Rotate3d, ScanFace, Scissors, Shirt, Sparkles, Sun, Type,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EDIT_TASKS, type EditModelId, type EditTask, type EditTaskId } from '@/lib/workflows/edit-tasks'
import { BIREFNET_FILE } from '@/lib/workflows/picture-tools'
import ToolDownload from './ToolDownload'

const ICONS: Record<EditTaskId, typeof Pencil> = {
  change: Pencil, outfit: Shirt, 'face-closeup': ScanFace, sheet: LayoutGrid, bfs: Replace, 'smooth-skin': Sparkles,
  'new-background': Image, relight: Sun, weather: CloudRain, angle: Rotate3d, framing: Crop, 'colour-palette': Palette,
  'remove-object': Eraser, 'cut-out': Scissors, 'remove-text': Type, upscale: Maximize, expand: Expand, 'new-shape': RectangleHorizontal,
}
const GROUPS: { id: EditTask['group']; label: string }[] = [
  { id: 'person', label: 'Person' }, { id: 'scene', label: 'Scene' }, { id: 'cleanup', label: 'Clean up' }, { id: 'size', label: 'Size' },
]
const NO_BFS = 'Head swap needs the BFS head-swap LoRA: get it on the Models page (Qwen-Image 2.1 extras)'

/**
 * Edit Image's "What to do" (spec part 3, mockup Tasks): one button per task in four groups. A task
 * the picked edit model does not offer is greyed but stays focusable: a click or tap writes the
 * reason under its group (a tooltip never shows on touch or keyboard). `children` (the lit task's own
 * settings, e.g. the head swap's LoRA build) opens under its group.
 */
export default function EditTaskGrid({ model, task, onPick, bfsReady, cutOutReady, onToolReady, children }: {
  model: EditModelId
  task: EditTaskId
  onPick(id: EditTaskId): void
  /** A BFS head-swap LoRA is listed. */
  bfsReady: boolean
  cutOutReady: boolean
  onToolReady(): void
  children?: ReactNode
}) {
  const why = (t: EditTask): string | null => {
    const offer = t.offers[model]
    if (offer !== true) return offer
    return t.id === 'bfs' && !bfsReady ? NO_BFS : null
  }
  const [explain, setExplain] = useState<EditTaskId | null>(null)
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Each task writes its own instruction. Add words to steer it.</p>
      {GROUPS.map((g) => {
        const tasks = EDIT_TASKS.filter((t) => t.group === g.id)
        const explained = tasks.find((t) => t.id === explain)
        const reason = explained && why(explained)
        return (
          <div key={g.id} className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g.label}</p>
            <div className="grid grid-cols-3 gap-1.5">
              {tasks.map((t) => {
                const Icon = ICONS[t.id]
                const off = why(t)
                const blocked = off !== null && task !== t.id
                return (
                  <Button
                    key={t.id}
                    variant={task === t.id ? 'default' : 'outline'}
                    aria-pressed={task === t.id}
                    aria-disabled={blocked || undefined}
                    title={off ?? t.hint}
                    className="h-auto min-w-0 flex-col gap-1 px-1 py-1.5 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                    onClick={() => {
                      setExplain(blocked ? t.id : null)
                      if (!blocked) onPick(t.id)
                    }}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="whitespace-normal text-center text-xs font-semibold leading-tight">{t.label}</span>
                  </Button>
                )
              })}
            </div>
            {/* The head-swap LoRA line below already says it. */}
            {reason && reason !== NO_BFS && <p role="status" className="text-xs text-muted-foreground">{explained.label}: {reason}.</p>}
            {g.id === 'person' && model === 'qwen21-edit' && !bfsReady && <p className="text-xs text-muted-foreground">{NO_BFS}.</p>}
            {g.id === 'cleanup' && !cutOutReady && (
              <ToolDownload file={BIREFNET_FILE} name="BiRefNet" why="Cut out needs BiRefNet:" onReady={onToolReady} />
            )}
            {tasks.some((t) => t.id === task) && children}
          </div>
        )
      })}
    </div>
  )
}
