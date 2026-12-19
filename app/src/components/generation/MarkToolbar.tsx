'use client'

import { useCallback, useEffect } from 'react'
import { Brush, Eraser, FlipHorizontal2, Hand, Lasso, MousePointerClick, SquareDashed, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useEditMask } from '@/lib/generation/edit-mask-store'
import { samCheckpoint, SAM3_FILE } from '@/lib/workflows/edit-select'
import { EDIT_GROW_CHOICES, EDIT_SOFT_CHOICES } from '@/lib/workflows/edit-area'
import ToolDownload from './ToolDownload'
import type { MaskTool } from './MaskLayer'

export const MARK_TOOLS: { id: MaskTool; label: string; Icon: typeof Hand }[] = [
  { id: 'move', label: 'Move and zoom (H)', Icon: Hand },
  { id: 'brush', label: 'Brush: paint what should change (B)', Icon: Brush },
  { id: 'eraser', label: 'Eraser (E)', Icon: Eraser },
  { id: 'lasso', label: 'Lasso: draw round it (L)', Icon: Lasso },
  { id: 'rect', label: 'Rectangle (M)', Icon: SquareDashed },
  { id: 'select', label: 'Click to select: click an object, Alt-click what to leave out (S)', Icon: MousePointerClick },
]
export const MARK_KEY_TOOLS: Record<string, MaskTool> = { h: 'move', b: 'brush', e: 'eraser', l: 'lasso', m: 'rect', s: 'select' }

/**
 * Click to select needs a SAM 3 checkpoint in ComfyUI: asked each time the tool is picked, so a ComfyUI still
 * starting (unreadable list = unknown, not missing) never leaves it marked missing.
 */
export function useSamCheck(tool: MaskTool) {
  useEffect(() => {
    if (tool !== 'select') return
    let gone = false
    void fetch('/api/comfyui/object_info/CheckpointLoaderSimple')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        const list = d?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0]
        if (!gone) useEditMask.getState().set({ samReady: Array.isArray(list) ? samCheckpoint(list) !== null : null })
      })
      .catch(() => { if (!gone) useEditMask.getState().set({ samReady: null }) })
    return () => { gone = true }
  }, [tool])
}

/**
 * The mark tools (Edit Image's canvas, Edit Video's mark stage): tool buttons, SAM 3.1's download in place, brush
 * size, Grow, Soft edge, Invert and Clear on the live mask layer (`useEditMask`). Grow and Soft edge belong to the
 * page, so they come in as props.
 */
export default function MarkToolbar({ tool, onTool, brush, onBrush, disabled, grow, onGrow, soft, onSoft }: {
  tool: MaskTool
  onTool: (t: MaskTool) => void
  brush: number
  onBrush: (n: number) => void
  disabled: boolean
  grow: number
  onGrow: (n: number) => void
  soft: number
  onSoft: (n: number) => void
}) {
  const marked = useEditMask((s) => s.marked)
  const samReady = useEditMask((s) => s.samReady)
  const samArrived = useCallback(() => useEditMask.getState().set({ samReady: true }), [])
  return (
    <>
      <div className="flex gap-0.5 rounded-lg border border-border bg-background p-0.5">
        {MARK_TOOLS.map(({ id, label, Icon }) => (
          <Button
            key={id}
            variant={tool === id ? 'default' : 'ghost'}
            size="icon"
            className="h-8 w-8"
            aria-pressed={tool === id}
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={() => onTool(id)}
          >
            <Icon className="h-4 w-4" />
          </Button>
        ))}
      </div>
      {tool === 'select' && samReady === false && (
        <ToolDownload file={SAM3_FILE} name="SAM 3.1" why="Click to select needs SAM 3.1:" onReady={samArrived} />
      )}
      {(tool === 'brush' || tool === 'eraser') && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Size
          <input type="range" min={4} max={256} value={brush} onChange={(e) => onBrush(Number(e.target.value))} className="w-20 accent-primary" aria-label="Brush size" />
          <span className="w-7 font-mono text-foreground">{brush}</span>
        </label>
      )}
      {tool !== 'move' && (
        <>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Grows the marked area before it is redrawn">
            Grow
            <select value={grow} onChange={(e) => onGrow(Number(e.target.value))} className="h-7 rounded-md border border-border bg-background px-1 text-xs text-foreground">
              {EDIT_GROW_CHOICES.map((n) => <option key={n} value={n}>{n} px</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="How softly the new area blends into the picture">
            Soft edge
            <select value={soft} onChange={(e) => onSoft(Number(e.target.value))} className="h-7 rounded-md border border-border bg-background px-1 text-xs text-foreground">
              {EDIT_SOFT_CHOICES.map((n) => <option key={n} value={n}>{n} px</option>)}
            </select>
          </label>
          <Button variant="outline" className="h-8 gap-1.5 px-2.5 text-xs" title="Mark everything that is not marked" onClick={() => useEditMask.getState().layer?.invert()}>
            <FlipHorizontal2 className="h-3.5 w-3.5" /> Invert
          </Button>
          <Button variant="outline" className="h-8 gap-1.5 px-2.5 text-xs" disabled={!marked} onClick={() => useEditMask.getState().layer?.clear()}>
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </Button>
        </>
      )}
    </>
  )
}
