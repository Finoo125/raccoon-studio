'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { pictureSize } from '@/lib/generation/upload'
import {
  CAMERA_AVOID, CAMERA_DEFAULT, EXPAND_BY, NEW_SHAPES, RELIGHT_DEFAULT, editPad, type EditModelId, type EditTaskId,
} from '@/lib/workflows/edit-tasks'
import type { GenerationParams } from '@/types/workflow'
import CameraControl from './CameraControl'
import RelightControl from './RelightControl'

type Set = <K extends keyof GenerationParams>(key: K, value: GenerationParams[K]) => void

/** Picture 1's size, read when New shape is lit (to grey the shape it already has); undefined until known. */
function usePictureSize(name: string | undefined, active: boolean) {
  const [size, setSize] = useState<{ name: string; w: number; h: number }>()
  useEffect(() => {
    if (!active || !name) return
    let live = true
    pictureSize(name).then((s) => live && setSize({ name, ...s })).catch(() => {})
    return () => { live = false }
  }, [name, active])
  return size && size.name === name ? size : undefined
}

/**
 * The lit task's own settings under its group in the "What to do" grid (plan 3b; mockup Tasks / CameraAngle):
 * Expand's amount, New shape's shapes, Relight's sun and Camera angle's dial. Nothing for other tasks.
 */
export default function EditTaskSettings({ task, model, params, set }: { task: EditTaskId; model: EditModelId; params: GenerationParams; set: Set }) {
  const picture = params.qwenReferences?.[0]
  const size = usePictureSize(picture, task === 'new-shape')
  if (task === 'expand') {
    const by = params.expandBy ?? 25
    return (
      <div className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">How much, on every side</p>
        <div className="grid grid-cols-3 gap-1.5">
          {EXPAND_BY.map((n) => (
            <Button key={n} variant={by === n ? 'default' : 'outline'} aria-pressed={by === n} className="h-8 text-xs" onClick={() => set('expandBy', n)}>
              {n} %
            </Button>
          ))}
        </div>
      </div>
    )
  }
  if (task === 'new-shape') {
    const cur = params.newShape ?? '16:9'
    return (
      <div className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">New shape</p>
        {/* As Generate's aspect row: one equal button each, the frame drawn to scale. */}
        <div className="grid grid-cols-5 gap-1.5">
          {NEW_SHAPES.map((s) => {
            const [a, b] = s.split(':').map(Number)
            const scale = 18 / Math.max(a, b)
            const same = size !== undefined && !editPad({ editTask: 'new-shape', newShape: s }, size)
            return (
              <Button
                key={s}
                variant={cur === s ? 'default' : 'outline'}
                aria-pressed={cur === s}
                disabled={same && cur !== s}
                title={same ? 'The picture already has this shape' : `Pad to ${s}`}
                className="h-auto min-w-0 flex-col gap-1 px-1 py-1.5"
                onClick={() => set('newShape', s)}
              >
                <span className="flex h-[18px] items-center">
                  <span className="rounded-[3px] border-[1.5px] border-current" style={{ width: Math.round(a * scale), height: Math.round(b * scale) }} />
                </span>
                <span className="text-xs font-semibold">{s}</span>
              </Button>
            )
          })}
        </div>
      </div>
    )
  }
  if (task === 'relight') {
    return <RelightControl value={params.editRelight ?? RELIGHT_DEFAULT} onChange={(v) => set('editRelight', v)} picture={picture} />
  }
  if (task === 'angle') {
    return <CameraControl value={params.editCamera ?? CAMERA_DEFAULT} onChange={(v) => set('editCamera', v)} picture={picture} avoid={CAMERA_AVOID[model]} />
  }
  return null
}
