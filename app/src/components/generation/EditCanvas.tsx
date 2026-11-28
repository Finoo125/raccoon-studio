'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Brush, Columns2, Copy, Download, Eraser, Film, FlipHorizontal2, Hand, ImageOff, Lasso, Loader2, Maximize2, Minus, MousePointerClick, Pencil, Plus, RotateCcw, SquareDashed, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { GuideInvite } from '@/components/GuideLink'
import { useQueueStore } from '@/lib/comfyui/queue'
import { useStudioStore } from '@/lib/generation/studio-store'
import { useEditHistory, currentStep, parentStep } from '@/lib/generation/edit-history'
import { latestGroup, autoKeepJob, pickOpen, stepLabel, tryMoreRequest } from '@/lib/generation/edit-versions'
import { beforeBox, fitView, pan, wheelFactor, zoomAt, zoomCentered, ZOOM_STEP, type View } from '@/lib/generation/canvas-view'
import { inputViewUrl, uploadImageFromUrl } from '@/lib/generation/upload'
import { editUploadName } from '@/lib/workflows/qwen21'
import { domShortcut } from '@/lib/generation/canvas-keys'
import { formatEta } from '@/lib/generation/eta'
import { useSendToVideo } from '@/lib/generation/useSendToVideo'
import SendToVideoDialog from './SendToVideoDialog'
import EditHistoryStrip from './EditHistoryStrip'
import PickVersions from './PickVersions'
import MaskLayer, { type MaskTool } from './MaskLayer'
import { useEditMask } from '@/lib/generation/edit-mask-store'
import { samCheckpoint, SAM3_FILE } from '@/lib/workflows/edit-select'
import { EDIT_GROW_CHOICES, EDIT_SOFT_CHOICES } from '@/lib/workflows/edit-area'
import ToolDownload from './ToolDownload'
import type { GenerationParams } from '@/types/workflow'
import type { Pad } from '@/lib/workflows/edit-tasks'

const isEditJob = (j: { generationParams: unknown }) => Boolean((j.generationParams as GenerationParams).editGroup)

const TOOLS: { id: MaskTool; label: string; Icon: typeof Hand }[] = [
  { id: 'move', label: 'Move and zoom (H)', Icon: Hand },
  { id: 'brush', label: 'Brush: paint what should change (B)', Icon: Brush },
  { id: 'eraser', label: 'Eraser (E)', Icon: Eraser },
  { id: 'lasso', label: 'Lasso: draw round it (L)', Icon: Lasso },
  { id: 'rect', label: 'Rectangle (M)', Icon: SquareDashed },
  { id: 'select', label: 'Click to select: click an object, Alt-click what to leave out (S)', Icon: MousePointerClick },
]
const KEY_TOOLS: Record<string, MaskTool> = { h: 'move', b: 'brush', e: 'eraser', l: 'lasso', m: 'rect', s: 'select' }

/**
 * Edit Image's canvas (spec 2026-11-24 part 1): the History's current step —
 * which is picture 1 — on a stage you can zoom and pan, Before/After against the
 * step it came from, Pick a version for 2–4 versions, and the History strip.
 * Generate Image keeps StudioCanvas.
 */
export default function EditCanvas() {
  const history = useEditHistory((s) => s.history)
  const dismissed = useEditHistory((s) => s.dismissed)
  const jobs = useQueueStore((s) => s.jobs)
  const setPrefill = useStudioStore((s) => s.setPrefill)
  const { sendToVideo, busy: videoBusy } = useSendToVideo()

  useEffect(() => useEditHistory.getState().hydrate(), [])

  const step = currentStep(history)
  const parent = step ? parentStep(history, step) : undefined
  const stepUrl = step ? inputViewUrl(step.file) : null
  // A parent whose file is gone from ComfyUI's input folder counts as none: nothing to compare with.
  const [goneParent, setGoneParent] = useState<string | null>(null)
  const parentFileUrl = parent ? inputViewUrl(parent.file) : null
  const parentUrl = parentFileUrl !== goneParent ? parentFileUrl : null
  const stepJob = step?.jobId ? jobs.find((j) => j.id === step.jobId) : undefined

  const group = latestGroup(jobs)
  const picking = pickOpen(group, history, dismissed)
  const tryingMore = useEditHistory((s) => s.tryMore !== null)
  const runningJob = jobs.find((j) => j.status === 'running' && isEditJob(j)) ?? jobs.find((j) => j.status === 'pending' && isEditJob(j))

  // ── Keeping versions ────────────────────────────────────────────────────────
  const [keeping, setKeeping] = useState(false)
  const keep = useCallback(async (chosen: { jobId: string; url: string; label: string; pad?: Pad }[], from: string, currentJobId: string) => {
    setKeeping(true)
    try {
      const entries = []
      for (const c of chosen) entries.push({ jobId: c.jobId, label: c.label, pad: c.pad, file: await uploadImageFromUrl(c.url, editUploadName()) })
      useEditHistory.getState().keep(entries, from, currentJobId)
    } catch (e) {
      toast.error(`Keeping failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setKeeping(false)
    }
  }, [])
  const keepJobs = (ids: string[], currentJobId: string) => {
    if (!group) return
    const chosen = group.jobs
      .filter((j) => ids.includes(j.id) && j.outputImages[0])
      .map((j) => ({ jobId: j.id, url: j.outputImages[0], label: stepLabel(j.generationParams as GenerationParams), pad: (j.generationParams as GenerationParams).editPad }))
    void keep(chosen, group.from, currentJobId)
  }

  // One version becomes the next step by itself, once.
  const auto = autoKeepJob(group, history)
  const autoId = auto?.id
  const autoUrl = auto?.outputImages[0]
  const autoLabel = auto ? stepLabel(auto.generationParams as GenerationParams) : ''
  const autoPad = (auto?.generationParams as GenerationParams | undefined)?.editPad
  const autoFrom = group?.from
  const autoKept = useRef(new Set<string>())
  useEffect(() => {
    if (!autoId || !autoUrl || !autoFrom || autoKept.current.has(autoId)) return
    autoKept.current.add(autoId)
    void keep([{ jobId: autoId, url: autoUrl, label: autoLabel, pad: autoPad }], autoFrom, autoId)
  }, [autoId, autoUrl, autoLabel, autoPad, autoFrom, keep])

  // ── Stage: zoom and pan ─────────────────────────────────────────────────────
  const stageRef = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [picking])
  // Keyed on the picture, so a new step starts fitted without an effect.
  const [natural, setNatural] = useState<{ url: string; w: number; h: number } | null>(null)
  const [zoom, setZoom] = useState<{ url: string; view: View } | null>(null)
  const size = natural && natural.url === stepUrl ? natural : null
  // Expand / New shape: Before sits where picture 1 sits inside the result, never stretched over it (3b review #2).
  const [parentNatural, setParentNatural] = useState<{ url: string; w: number; h: number } | null>(null)
  const stepPad = step?.pad ?? (stepJob?.generationParams as GenerationParams | undefined)?.editPad
  const box = stepPad && parentNatural && parentNatural.url === parentUrl ? beforeBox(stepPad, parentNatural) : null
  const beforeImg = parentUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- ComfyUI input file
    <img
      src={parentUrl}
      alt="Before"
      draggable={false}
      onLoad={(e) => setParentNatural({ url: parentUrl, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
      onError={() => {
        setGoneParent(parentUrl)
        toast.error("The step this came from is no longer in ComfyUI's input folder: nothing to compare with.")
      }}
      className={`absolute select-none ${box ? '' : 'inset-0 h-full w-full object-fill'} ${stepPad && !box ? 'invisible' : ''}`}
      style={box ? { left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` } : undefined}
    />
  ) : null
  const view: View | null = size && stage.w > 0
    ? zoom?.url === stepUrl ? zoom.view : fitView(size, stage)
    : null
  const setView = (v: View) => stepUrl && setZoom({ url: stepUrl, view: v })
  const [broken, setBroken] = useState<string | null>(null)

  const [tool, setTool] = useState<MaskTool>('move')
  const [brush, setBrush] = useState(48)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const marked = useEditMask((s) => s.marked)
  const selecting = useEditMask((s) => s.selecting)
  const samReady = useEditMask((s) => s.samReady)
  const grow = useEditMask((s) => s.grow)
  const soft = useEditMask((s) => s.soft)
  const setMask = useEditMask((s) => s.set)
  const samArrived = useCallback(() => useEditMask.getState().set({ samReady: true }), [])
  // Click to select needs a SAM 3 checkpoint in ComfyUI: asked each time the tool is picked, so a
  // ComfyUI still starting (unreadable list = unknown, not missing) never leaves it marked missing.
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
  const [compareOn, setCompareOn] = useState<string | null>(null) // the step id Before/After is on for
  const [split, setSplit] = useState(50)
  const [holdC, setHoldC] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const comparing = !!parentUrl && compareOn === step?.id

  useEffect(() => {
    const el = stageRef.current
    if (!el || !size || !stepUrl || stage.w === 0) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const at = { x: e.clientX - r.left, y: e.clientY - r.top }
      // From the latest view: a trackpad sends several wheel events per frame, and each would start from the same render.
      setZoom((z) => ({ url: stepUrl, view: zoomAt(z?.url === stepUrl ? z.view : fitView(size, stage), wheelFactor(e.deltaY), at) }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (picking || !domShortcut(e)) return
      if (e.key === ' ') { e.preventDefault(); setSpaceHeld(true) }
      else if (e.key.toLowerCase() === 'c') setHoldC(true)
      else if (e.key === '[') setBrush((b) => Math.max(4, b - 8))
      else if (e.key === ']') setBrush((b) => Math.min(256, b + 8))
      else {
        const picked = KEY_TOOLS[e.key.toLowerCase()]
        if (picked) setTool(picked)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') setSpaceHeld(false)
      else if (e.key.toLowerCase() === 'c') setHoldC(false)
    }
    // A key released in another window never sends its keyup here.
    const blur = () => { setSpaceHeld(false); setHoldC(false) }
    document.addEventListener('keydown', down)
    document.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', down)
      document.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [picking])

  const [drag, setDrag] = useState<{ x: number; y: number; view: View } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if (!view || !(tool === 'move' || spaceHeld) || e.button !== 0) return
    e.preventDefault() // Chrome cancels a hand-rolled drag ~8 px in otherwise
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ x: e.clientX, y: e.clientY, view })
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (drag) setView(pan(drag.view, e.clientX - drag.x, e.clientY - drag.y))
  }
  const endDrag = () => setDrag(null)

  // ── Actions ─────────────────────────────────────────────────────────────────
  const download = () => {
    if (!stepUrl) return
    const a = document.createElement('a')
    a.href = stepUrl
    a.download = `raccoon-studio-${Date.now()}.png`
    a.click()
  }
  const copySeed = () => {
    if (!stepJob) return
    void navigator.clipboard.writeText(String(stepJob.generationParams.seed))
    toast.success('Seed copied')
  }
  const regenerate = () => {
    if (!stepJob) return
    setPrefill({ workflowId: stepJob.workflowId, params: stepJob.generationParams })
    toast.success('Params loaded — hit Generate')
  }

  // A clock that ticks while a job runs, so the ETA counts down between steps (state keeps render pure).
  const isRunning = runningJob != null
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isRunning) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [isRunning])
  const progress = runningJob && runningJob.maxProgress > 0 ? (runningJob.progress / runningJob.maxProgress) * 100 : null
  const eta = runningJob ? formatEta(runningJob.progress, runningJob.maxProgress, runningJob.startedAt, now) : null
  const live = !picking ? runningJob?.livePreview : undefined
  const iconBtn = 'h-8 w-8'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div role="toolbar" aria-label="Canvas tools" className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-2.5 border-b border-border bg-card px-3 py-2">
        <div className="flex gap-0.5 rounded-lg border border-border bg-background p-0.5">
          {TOOLS.map(({ id, label, Icon }) => {
            return (
              <Button
                key={id}
                variant={tool === id ? 'default' : 'ghost'}
                size="icon"
                className={iconBtn}
                aria-pressed={tool === id}
                aria-label={label}
                title={label}
                disabled={!stepUrl}
                onClick={() => setTool(id)}
              >
                <Icon className="h-4 w-4" />
              </Button>
            )
          })}
        </div>
        {tool === 'select' && samReady === false && (
          <ToolDownload file={SAM3_FILE} name="SAM 3.1" why="Click to select needs SAM 3.1:" onReady={samArrived} />
        )}
        {(tool === 'brush' || tool === 'eraser') && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Size
            <input type="range" min={4} max={256} value={brush} onChange={(e) => setBrush(Number(e.target.value))} className="w-20 accent-primary" aria-label="Brush size" />
            <span className="w-7 font-mono text-foreground">{brush}</span>
          </label>
        )}
        {tool !== 'move' && (
          <>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Grows the marked area before it is redrawn">
              Grow
              <select value={grow} onChange={(e) => setMask({ grow: Number(e.target.value) })} className="h-7 rounded-md border border-border bg-background px-1 text-xs text-foreground">
                {EDIT_GROW_CHOICES.map((n) => <option key={n} value={n}>{n} px</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="How softly the new area blends into the picture">
              Soft edge
              <select value={soft} onChange={(e) => setMask({ soft: Number(e.target.value) })} className="h-7 rounded-md border border-border bg-background px-1 text-xs text-foreground">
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
        <div className="ml-auto flex items-center gap-2">
          {parentUrl && !picking && (
            <Button
              variant={comparing ? 'default' : 'outline'}
              className="h-8 gap-1.5 text-xs"
              aria-pressed={comparing}
              title="Before / After: compare with the step this came from (hold C to flip)"
              onClick={() => setCompareOn(comparing ? null : step?.id ?? null)}
            >
              <Columns2 className="h-3.5 w-3.5" /> Before / After
            </Button>
          )}
          <div className="flex items-center overflow-hidden rounded-lg border border-border">
            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-none" aria-label="Zoom out" disabled={!view} onClick={() => view && setView(zoomCentered(view, view.scale / ZOOM_STEP, stage))}>
              <Minus className="h-3.5 w-3.5" />
            </Button>
            <button
              type="button"
              className="w-14 text-center font-mono text-xs tabular-nums text-foreground"
              title="Show real pixels (100%)"
              disabled={!view}
              onClick={() => view && setView(zoomCentered(view, 1, stage))}
            >
              {view ? `${Math.round(view.scale * 100)}%` : '—'}
            </button>
            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-none" aria-label="Zoom in" disabled={!view} onClick={() => view && setView(zoomCentered(view, view.scale * ZOOM_STEP, stage))}>
              <Plus className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" className="h-8 rounded-none border-l border-border px-2.5 text-xs" disabled={!view} onClick={() => setZoom(null)}>
              Fit
            </Button>
          </div>
          <Button variant="outline" size="icon" className={iconBtn} aria-label="Fullscreen" title="Fullscreen" disabled={!stepUrl} onClick={() => setFullscreen(true)}>
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* The stage stays mounted under Pick a version and the live preview, so the mark (and its undo) survives them. */}
      {picking && group && (
        <PickVersions
          key={group.id}
          group={group}
          compareUrl={group.from ? inputViewUrl(group.from) : null}
          busy={keeping}
          tryingMore={tryingMore}
          onKeep={keepJobs}
          onTryMore={() => useEditHistory.getState().requestTryMore(tryMoreRequest(group))}
          onClose={() => useEditHistory.getState().dismiss(group.id)}
        />
      )}
        <div
          ref={stageRef}
          className={`canvas-board relative min-h-0 flex-1 overflow-hidden bg-background ${picking ? 'hidden' : ''} ${view && (tool === 'move' || spaceHeld) ? (drag ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          {live && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-background p-6">
              {/* eslint-disable-next-line @next/next/no-img-element -- live sampling preview */}
              <img src={live} alt="Live preview" className="max-h-full max-w-full rounded-xl object-contain" />
            </div>
          )}
          {stepUrl && broken === stepUrl ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
              <ImageOff className="h-7 w-7 opacity-60" />
              This picture is no longer in ComfyUI&apos;s input folder.
              <span className="text-xs">Pick another step in History, or add the picture again on the left.</span>
            </div>
          ) : stepUrl ? (
            <div
              className="absolute left-0 top-0 origin-top-left"
              style={view && size ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, width: size.w, height: size.h } : { visibility: 'hidden' }}
            >
              {comparing && beforeImg}
              {/* eslint-disable-next-line @next/next/no-img-element -- ComfyUI input file */}
              <img
                src={stepUrl}
                alt={step?.label ?? 'Picture to edit'}
                draggable={false}
                className="relative block select-none shadow-2xl"
                style={{
                  maxWidth: 'none',
                  ...(comparing ? { clipPath: `inset(0 0 0 ${split}%)` } : {}),
                  ...(holdC && parentUrl ? { opacity: 0 } : {}),
                }}
                onLoad={(e) => setNatural({ url: stepUrl, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                onError={() => setBroken(stepUrl)}
              />
              {size && step && (
                <MaskLayer key={stepUrl} image={step.file} width={size.w} height={size.h} tool={tool} brush={brush} passThrough={spaceHeld} hidden={holdC || picking || !!live} />
              )}
              {holdC && beforeImg}
            </div>
          ) : !runningJob && (
            <div className="relative z-10 flex h-full flex-col items-center justify-center gap-5 px-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
                <Pencil className="h-7 w-7 text-primary" />
              </div>
              <div className="space-y-2">
                <h2 className="font-heading text-3xl font-semibold tracking-tight text-foreground">Change a picture you have</h2>
                <p className="text-sm text-muted-foreground">Add the picture to edit on the left, then say what to change.</p>
              </div>
              <GuideInvite slug="edit-image" />
            </div>
          )}

          {comparing && !live && (
            <>
              <span className="pointer-events-none absolute left-3 top-3 rounded-md bg-black/65 px-2 py-0.5 text-xs font-semibold text-white">Before</span>
              <span className="pointer-events-none absolute right-3 top-3 rounded-md bg-black/65 px-2 py-0.5 text-xs font-semibold text-white">After</span>
              <input
                type="range"
                min={0}
                max={100}
                value={split}
                aria-label="Before / After split"
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => setSplit(Number(e.target.value))}
                className="absolute inset-x-6 bottom-14 accent-primary"
              />
            </>
          )}

          {stepUrl && !live && (
            <div className="pointer-events-none absolute bottom-3 left-3 flex gap-3.5 rounded-lg border border-border bg-card/90 px-3 py-1.5 text-[11.5px] text-muted-foreground">
              <span><b className="text-foreground">B</b> brush</span>
              <span><b className="text-foreground">L</b> lasso</span>
              <span><b className="text-foreground">S</b> select</span>
              <span><b className="text-foreground">Alt</b> take away</span>
              <span><b className="text-foreground">Space</b> drag</span>
              <span><b className="text-foreground">Scroll</b> zoom</span>
              <span><b className="text-foreground">Ctrl Z</b> undo</span>
              {parentUrl && <span><b className="text-foreground">C</b> compare</span>}
            </div>
          )}

          {stepUrl && !live && (marked || selecting) && (
            <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full border border-primary/60 bg-card/90 py-1 pl-3 pr-1 text-xs font-semibold" onPointerDown={(e) => e.stopPropagation()}>
              {selecting ? <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> : <span className="h-2 w-2 rounded-full bg-primary" />}
              {selecting ? 'Selecting…' : 'Marked area'}
              {marked && !selecting && (
                <button type="button" aria-label="Clear the marked area" className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground" onClick={() => useEditMask.getState().layer?.clear()}>
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          {hovered && stepUrl && !live && (
            <div className="absolute right-3 top-3 flex gap-1.5" onPointerDown={(e) => e.stopPropagation()}>
              <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Send to Generate Videos" disabled={videoBusy} onClick={() => setSendOpen(true)}>
                {videoBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Film className="h-3.5 w-3.5" />}
              </Button>
              <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Download" onClick={download}>
                <Download className="h-3.5 w-3.5" />
              </Button>
              {stepJob && (
                <>
                  <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Copy seed" onClick={copySeed}>
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Regenerate with same params" onClick={regenerate}>
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
            </div>
          )}
          <SendToVideoDialog
            open={sendOpen}
            onOpenChange={setSendOpen}
            onPick={(target) => {
              setSendOpen(false)
              if (stepUrl) void sendToVideo(stepUrl, undefined, target)
            }}
          />

          {runningJob && (
            <div className="absolute bottom-0 left-0 right-0 z-30 border-t border-action/25 bg-card/85 px-4 py-2 backdrop-blur-md">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium text-action">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action" />
                  {runningJob.maxProgress > 0 ? 'Generating' : 'Queued…'}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {runningJob.maxProgress > 0
                    ? `${Math.round(progress ?? 0)}%${eta ? ` · ${eta}` : ''} · ${runningJob.progress}/${runningJob.maxProgress} steps`
                    : runningJob.workflowName}
                </span>
              </div>
              <Progress value={progress ?? 0} className="[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:bg-action" />
            </div>
          )}
        </div>

      <EditHistoryStrip />

      {fullscreen && stepUrl && (
        <div className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/95" onClick={() => setFullscreen(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ComfyUI input file */}
          <img src={stepUrl} alt="Fullscreen" className="max-h-full max-w-full object-contain" />
        </div>
      )}
    </div>
  )
}
