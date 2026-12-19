'use client'

import { useState, type ReactNode } from 'react'
import { Activity, CloudRain, Eraser, Frame, Image, Maximize, Music, Paintbrush, Palette, Pencil, PersonStanding, Replace, ScanFace, Scissors, Shirt, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { VIDEO_EDIT_TASKS, type VideoEditTask, type VideoEditTaskId } from '@/lib/workflows/video-edit-tasks'

const ICONS: Record<VideoEditTaskId, typeof Pencil> = {
  change: Pencil, outfit: Shirt, 'swap-head': Replace, 'swap-face': ScanFace, 'swap-person': PersonStanding, 'follow-frame': Frame, 'new-sound': Music,
  'new-background': Image, weather: CloudRain, relight: Sun, 'colour-look': Palette, restyle: Paintbrush,
  remove: Eraser, cut: Scissors, upscale: Maximize, smoother: Activity,
}
const GROUPS: { id: VideoEditTask['group']; label: string }[] = [
  { id: 'person', label: 'Person' }, { id: 'scene', label: 'Scene' }, { id: 'cleanup', label: 'Clean up' }, { id: 'sound', label: 'Sound' },
  { id: 'size', label: 'Size' },
]

/**
 * Edit Video's "What to do" (spec 2026-11-28, on the pattern of Edit Image's grid): one button per
 * task in four groups. A task that cannot run now is greyed but stays focusable: a click, tap or
 * key press writes the reason under its group (a tooltip never shows on touch or keyboard).
 * `notes` stands under a group's row: a download in place, the consent line.
 */
export default function VideoEditTaskGrid({ task, onPick, reasonFor, notes }: {
  task: VideoEditTaskId
  onPick(id: VideoEditTaskId): void
  /** Why this task cannot be picked now, or null. */
  reasonFor(t: VideoEditTask): string | null
  notes?: Partial<Record<VideoEditTask['group'], ReactNode>>
}) {
  const [explain, setExplain] = useState<VideoEditTaskId | null>(null)
  return (
    <div className="space-y-3" role="group" aria-label="What to do">
      <p className="text-xs text-muted-foreground">Each task writes its own instruction. Add words to steer it.</p>
      {GROUPS.map((g) => {
        const tasks = VIDEO_EDIT_TASKS.filter((t) => t.group === g.id)
        if (tasks.length === 0) return null
        const explained = tasks.find((t) => t.id === explain)
        const reason = explained && reasonFor(explained)
        return (
          <div key={g.id} className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g.label}</p>
            {/* One row per group, its tasks sharing the width: no ragged second row. */}
            <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${tasks.length}, minmax(0, 1fr))` }}>
              {tasks.map((t) => {
                const Icon = ICONS[t.id]
                const off = reasonFor(t)
                const blocked = off !== null && task !== t.id
                return (
                  <Button
                    key={t.id}
                    variant={task === t.id ? 'default' : 'outline'}
                    aria-pressed={task === t.id}
                    aria-disabled={blocked || undefined}
                    data-task={t.id}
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
            {reason && <p role="status" className="text-xs text-muted-foreground">{explained.label}: {reason}{/[.!?]$/.test(reason) ? '' : '.'}</p>}
            {notes?.[g.id]}
          </div>
        )
      })}
    </div>
  )
}
