'use client'

import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { canvasToMaskBlob, hasPaintedPixels } from '@/lib/generation/mask'
import { contextBox, markCoversAll, maskBounds, maskToPaint, maskUndoKey, MASK_PAINT } from '@/lib/generation/mask-area'
import { keyLike, modalOpen } from '@/lib/generation/canvas-keys'
import { useEditMask } from '@/lib/generation/edit-mask-store'
import { inputViewUrl } from '@/lib/generation/upload'
import type { SelectPoint } from '@/lib/workflows/edit-select'

export type MaskTool = 'move' | 'brush' | 'eraser' | 'lasso' | 'rect' | 'select'

const PAINT = `rgb(${MASK_PAINT.join(',')})`
// ponytail: undo snapshots are whole ImageData copies, capped by memory — ~20 on a 1 MP picture, 3 on 24 MP.
// Diff-based undo if big pictures need more steps.
const SNAPSHOT_BUDGET = 200 * 1024 * 1024

interface Props {
  /** Picture 1's ComfyUI input file (what Click to select sends). */
  image: string
  width: number
  height: number
  tool: MaskTool
  /** Brush size in picture pixels. */
  brush: number
  /** Space is held: the stage pans, the layer lets the pointer through. */
  passThrough: boolean
  /** Out of sight (C held, Pick a version, a live preview): kept mounted so the mark survives, but Ctrl+Z leaves it alone. */
  hidden: boolean
}

type P = { x: number; y: number }

/**
 * The mark on Edit Image's canvas (spec part 2): a canvas at picture 1's natural
 * size inside the zoomed stage. Brush, Eraser, Lasso, Rectangle and Click to
 * select paint into it; Shift adds, Alt takes away. Click to select is a session:
 * every click re-sends all its points to SAM 3 (one click picks the whole object,
 * Alt-clicks narrow it — measured 2026-11-24) and the answer replaces the last one.
 * Keyed on the picture by its parent, so a new picture starts with no mark.
 */
export default function MaskLayer({ image, width, height, tool, brush, passThrough, hidden }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const undo = useRef<ImageData[]>([])
  const redo = useRef<ImageData[]>([])
  const drag = useRef<{ erase: boolean; start: P; last: P; path: P[] } | null>(null)
  const session = useRef<{ base: ImageData; points: SelectPoint[] } | null>(null)
  const cap = Math.max(3, Math.min(20, Math.floor(SNAPSHOT_BUDGET / (width * height * 4))))

  const ctx = () => canvasRef.current!.getContext('2d', { willReadFrequently: true })!
  const pixels = () => ctx().getImageData(0, 0, width, height)
  const refreshMarked = () => useEditMask.getState().set({ marked: hasPaintedPixels(pixels().data) })
  const snapshot = () => {
    undo.current.push(pixels())
    if (undo.current.length > cap) undo.current.shift()
    redo.current = []
  }
  const toPoint = (e: React.PointerEvent): P => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * height }
  }
  const paintMode = (c: CanvasRenderingContext2D, erase: boolean) => {
    c.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
    c.strokeStyle = PAINT
    c.fillStyle = PAINT
  }
  const dab = (from: P, to: P, erase: boolean) => {
    const c = ctx()
    paintMode(c, erase)
    c.lineWidth = brush
    c.lineCap = 'round'
    c.lineJoin = 'round'
    c.beginPath()
    c.moveTo(from.x, from.y)
    c.lineTo(to.x + (from.x === to.x && from.y === to.y ? 0.01 : 0), to.y)
    c.stroke()
  }
  /** A white-on-black mask picture (SAM's answer, a job's mask file) painted over the layer as the brush colour. */
  const paintMaskImage = (img: HTMLImageElement) => {
    const tmp = document.createElement('canvas')
    tmp.width = width
    tmp.height = height
    const t = tmp.getContext('2d')!
    t.drawImage(img, 0, 0, width, height)
    const d = t.getImageData(0, 0, width, height)
    d.data.set(maskToPaint(d.data))
    t.putImageData(d, 0, 0)
    const c = ctx()
    c.globalCompositeOperation = 'source-over'
    c.drawImage(tmp, 0, 0)
  }
  const preview = (draw?: (c: CanvasRenderingContext2D) => void) => {
    const c = previewRef.current!.getContext('2d')!
    c.clearRect(0, 0, width, height)
    if (!draw) return
    c.strokeStyle = '#ffffff'
    c.lineWidth = Math.max(2, width / 400)
    c.setLineDash([c.lineWidth * 4, c.lineWidth * 3])
    draw(c)
  }

  async function select(p: P, add: boolean, remove: boolean) {
    if (useEditMask.getState().selecting) return
    let s = session.current
    if ((!add && !remove) || !s) {
      if (remove) return void toast('Click an object first, then Alt-click the parts to leave out')
      snapshot()
      s = { base: pixels(), points: [] }
      session.current = s
    }
    s.points.push({ x: Math.round(p.x), y: Math.round(p.y), positive: !remove })
    useEditMask.getState().set({ selecting: true })
    try {
      const res = await fetch('/api/edit/select', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image, points: s.points }),
      })
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
      if (res.status === 409) {
        useEditMask.getState().set({ samReady: false })
        throw new Error('it needs SAM 3.1 — download it from the toolbar above')
      }
      if (!res.ok || !body.url) throw new Error(body.error ?? `HTTP ${res.status}`)
      const img = new Image()
      img.src = body.url
      await img.decode()
      // A new picture unmounted this layer meanwhile (the ref is then null), or a newer selection started.
      if (!canvasRef.current || session.current !== s) return
      ctx().putImageData(s.base, 0, 0)
      paintMaskImage(img)
      refreshMarked()
    } catch (e) {
      if (!canvasRef.current) return // the picture changed: nothing failed that matters
      s.points.pop()
      if (s.points.length === 0) {
        // A failed first click changed nothing: no undo step for it, and the next click starts afresh.
        undo.current.pop()
        session.current = null
      }
      toast.error(`Click to select failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      useEditMask.getState().set({ selecting: false })
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (passThrough || tool === 'move' || e.button !== 0) return
    e.preventDefault() // Chrome cancels a hand-rolled drag ~8 px in otherwise
    e.stopPropagation()
    const p = toPoint(e)
    if (tool === 'select') return void select(p, e.shiftKey, e.altKey)
    session.current = null
    e.currentTarget.setPointerCapture(e.pointerId)
    snapshot()
    const erase = tool === 'eraser' || e.altKey
    drag.current = { erase, start: p, last: p, path: [p] }
    if (tool === 'brush' || tool === 'eraser') dab(p, p, erase)
  }
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d) return
    const p = toPoint(e)
    if (tool === 'brush' || tool === 'eraser') {
      dab(d.last, p, d.erase)
    } else if (tool === 'lasso') {
      d.path.push(p)
      preview((c) => { c.beginPath(); d.path.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y))); c.stroke() })
    } else if (tool === 'rect') {
      preview((c) => c.strokeRect(d.start.x, d.start.y, p.x - d.start.x, p.y - d.start.y))
    }
    d.last = p
  }
  const onPointerUp = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    preview()
    const c = ctx()
    paintMode(c, d.erase)
    if (tool === 'lasso' && d.path.length > 2) {
      c.beginPath()
      d.path.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)))
      c.closePath()
      c.fill()
    } else if (tool === 'rect') {
      c.fillRect(d.start.x, d.start.y, d.last.x - d.start.x, d.last.y - d.start.y)
    }
    refreshMarked()
  }

  // Register with the toolbar and the form; a new picture remounts this layer with no mark.
  useEffect(() => {
    const store = useEditMask.getState()
    store.set({
      marked: false,
      layer: {
        async exportMask() {
          const data = pixels().data
          if (markCoversAll(data)) return 'all'
          const bounds = maskBounds(data, width, height)
          if (!bounds) return null
          return { blob: await canvasToMaskBlob(canvasRef.current!), box: contextBox(bounds, { w: width, h: height }) }
        },
        invert() {
          session.current = null
          snapshot()
          const d = pixels()
          for (let i = 0; i < d.data.length; i += 4) {
            d.data[i] = MASK_PAINT[0]
            d.data[i + 1] = MASK_PAINT[1]
            d.data[i + 2] = MASK_PAINT[2]
            d.data[i + 3] = d.data[i + 3] > 0 ? 0 : 255
          }
          ctx().putImageData(d, 0, 0)
          refreshMarked()
        },
        clear() {
          session.current = null
          snapshot()
          ctx().clearRect(0, 0, width, height)
          useEditMask.getState().set({ marked: false })
        },
      },
    })
    return () => useEditMask.getState().set({ layer: null, marked: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layer's size is fixed for its life (keyed on the picture)
  }, [])

  // Regenerate / Recent's reuse of an area edit: its mask comes back on the picture it was made on (spec part 2).
  const restore = useEditMask((st) => st.restore)
  useEffect(() => {
    if (!restore || restore.image !== image) return
    useEditMask.getState().set({ restore: null })
    const img = new Image()
    img.src = inputViewUrl(restore.mask)
    img.decode().then(() => {
      if (!canvasRef.current) return
      session.current = null
      snapshot()
      ctx().clearRect(0, 0, width, height)
      paintMaskImage(img)
      refreshMarked()
    }, () => toast.error('The marked area of that edit is gone — mark it again'))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layer's size is fixed for its life (keyed on the picture)
  }, [restore, image])

  // Ctrl/Cmd+Z undoes a mask change, Ctrl/Cmd+Shift+Z or +Y redoes it, while a marking tool is picked.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tool === 'move' || hidden) return
      const k = maskUndoKey(keyLike(e), modalOpen())
      if (!k) return
      const from = k === 'undo' ? undo.current : redo.current
      const to = k === 'undo' ? redo.current : undo.current
      const prev = from.pop()
      if (!prev) return
      e.preventDefault()
      session.current = null
      to.push(pixels())
      ctx().putImageData(prev, 0, 0)
      refreshMarked()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const live = tool !== 'move' && !passThrough
  return (
    <>
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        aria-label="Marked area"
        className="absolute inset-0 h-full w-full"
        style={{ opacity: hidden ? 0 : 0.55, pointerEvents: live ? 'auto' : 'none', cursor: live ? 'crosshair' : undefined, touchAction: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      <canvas ref={previewRef} width={width} height={height} className="pointer-events-none absolute inset-0 h-full w-full" />
    </>
  )
}
