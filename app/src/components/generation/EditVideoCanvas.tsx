'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Columns2, Copy, Download, FastForward, Loader2, Pencil, Route, RotateCcw, Scissors, SlidersHorizontal, VideoOff } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { frameEditHref } from '@/lib/workflows/generate-link'
import OpenInVideoEditing from '@/components/video-edit/OpenInVideoEditing'
import PutBack from '@/components/video-edit/PutBack'
import { useAddonLock } from '@/lib/addons/useAddonLock'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { v4 as uuidv4 } from 'uuid'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { GuideInvite } from '@/components/GuideLink'
import { useQueueStore } from '@/lib/comfyui/queue'
import { useStudioStore } from '@/lib/generation/studio-store'
import { useRecentVideosStore } from '@/lib/generation/recent-videos-store'
import { useContinueVideo, canContinue } from '@/lib/generation/useContinueVideo'
import { useEditVideoHistory, currentStep, parentStep } from '@/lib/generation/edit-history'
import { autoKeepJob, isVersionJob, jobOutput, latestGroup, pickOpen, tryMoreRequest } from '@/lib/generation/edit-versions'
import { clipPlayUrl, clipSourceFromUrl, clipThumbUrl, editSourceRef } from '@/lib/video/edit-source'
import { videoEditTaskById, videoEditTaskOf, videoStepLabel } from '@/lib/workflows/video-edit-tasks'
import { domShortcut } from '@/lib/generation/canvas-keys'
import { formatEta } from '@/lib/generation/eta'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { useVideoForm } from './video-form-context'
import ClipPlayer from './ClipPlayer'
import PickVideoVersions from './PickVideoVersions'
import EditHistoryStrip, { stepThumbClass } from './EditHistoryStrip'
import MarkToolbar, { MARK_KEY_TOOLS, useSamCheck } from './MarkToolbar'
import EditVideoMarkStage from './EditVideoMarkStage'
import MarkOverlay, { MarkStrip } from './MarkOverlay'
import KeptStrip from './KeptStrip'
import ToolDownload from './ToolDownload'
import type { MaskTool } from './MaskLayer'
import { useEditMask } from '@/lib/generation/edit-mask-store'
import { useEditVideoMarks, trackFresh } from '@/lib/generation/edit-video-marks-store'
import { frameAt, keyFromExport, keysSignature, MAX_MARK_KEYS, type MarkTrack } from '@/lib/video/edit-marks'
import { SAM3_FILE } from '@/lib/workflows/edit-select'
import { parseSwapReport, reportFileOf, swapTweakParams, type SwapReport } from '@/lib/workflows/video-face-swap'
import { h3EditFrames, h3EditSize } from '@/lib/workflows/minimax-h3'
import { inputViewUrl, uploadImageBlob } from '@/lib/generation/upload'
import { setPlayerClock } from '@/lib/video/edit-player'

/** A full-white mask (every pixel marked) of the render size. */
const whiteMask = (w: number, h: number) => new Promise<Blob>((resolve, reject) => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  c.toBlob((b) => (b ? resolve(b) : reject(new Error('no mask'))), 'image/png')
})

/** True when the blob holds the same bytes as the file at `url` (a binary mask PNG re-exports byte for byte). */
async function sameBytes(blob: Blob, url: string): Promise<boolean> {
  const theirs = await fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)
  if (!theirs) return false
  const a = new Uint8Array(await blob.arrayBuffer())
  const b = new Uint8Array(theirs)
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** A step's playable URL; a path the app would refuse (never one of ours) plays nothing. */
const urlOf = (file: string | undefined): string | null => {
  if (!file) return null
  try {
    return clipPlayUrl(file)
  } catch {
    return null
  }
}

const thumbOf = (file: string): string | null => {
  try {
    return clipThumbUrl(file)
  } catch {
    return null
  }
}

/** A job's caption in the History. A swap job's params are its faces, with no words of their own. */
const labelOf = (params: unknown): string => {
  const p = params as VideoGenerationParams
  return videoStepLabel({ ...p, prompt: p.prompt ?? '' })
}

/**
 * Edit Video's canvas (spec 2026-11-28, Part 1). It shows the History's current
 * step, which IS the clip to edit: a kept result becomes the next step. Before /
 * After compares it with the step it came from; several versions open Pick a
 * version in the player's place.
 */
export default function EditVideoCanvas() {
  const history = useEditVideoHistory((s) => s.history)
  const dismissed = useEditVideoHistory((s) => s.dismissed)
  const tryingMore = useEditVideoHistory((s) => s.tryMore !== null)
  const jobs = useQueueStore((s) => s.jobs)
  const setPrefill = useStudioStore((s) => s.setPrefill)
  const recentVideos = useRecentVideosStore((s) => s.videos)
  const continueVideo = useContinueVideo()
  const { clipError, setClipError, task, cutRange, setCutRange, renderParams } = useVideoForm()

  useEffect(() => useEditVideoHistory.getState().hydrate(), [])

  const step = currentStep(history)
  const parent = step ? parentStep(history, step) : undefined
  const stepUrl = urlOf(step?.file)
  // A parent whose file is gone counts as none: nothing to compare with.
  const [goneParent, setGoneParent] = useState<string | null>(null)
  const parentFileUrl = urlOf(parent?.file)
  const parentUrl = parentFileUrl !== goneParent ? parentFileUrl : null
  const stepJob = step?.jobId ? jobs.find((j) => j.id === step.jobId) : undefined
  const stepParams = stepJob?.generationParams as VideoGenerationParams | undefined
  // A tool's step (Cut, Upscale, Smoother motion, Swap face) has no seed to roll again.
  const stepIsTool = !!stepParams && !!videoEditTaskById(videoEditTaskOf(stepParams)).tool

  // The swap node's report beside a swap step's clip (a few KB), fetched once per step and keyed by its file so a later
  // step never shows another's strip. A missing or unreadable report is no strip; a step whose job record has aged out
  // of the history is tried too (a 404 is no strip).
  const swapFile = (stepParams ? videoEditTaskOf(stepParams) === 'swap-face' : !!step?.file?.endsWith(' [output]')) ? (step?.file ?? null) : null
  const [report, setReport] = useState<{ file: string; report: SwapReport } | null>(null)
  useEffect(() => {
    if (!swapFile) return
    let stale = false
    const { filename, subfolder } = reportFileOf(swapFile)
    fetch('/api/comfyui/view?' + new URLSearchParams({ filename, subfolder, type: 'output' }))
      .then((r) => (r.ok ? r.json() : null))
      .then((json: unknown) => { const parsed = parseSwapReport(json); if (!stale && parsed) setReport({ file: swapFile, report: parsed }) })
      .catch(() => {})
    return () => { stale = true }
  }, [swapFile])
  const keptReport = swapFile && report?.file === swapFile ? report.report : null

  // ── Versions ────────────────────────────────────────────────────────────────
  // Edit Video's own groups only: Edit Image's jobs carry the same stamps.
  const group = latestGroup(jobs, 'video')
  const picking = pickOpen(group, history, dismissed)
  const runningJob = jobs.find((j) => j.status === 'running' && isVersionJob(j, 'video')) ?? jobs.find((j) => j.status === 'pending' && isVersionJob(j, 'video'))
  const live = !picking ? runningJob?.livePreview : undefined

  // ── Mark an area (spec 2026-11-29) ──────────────────────────────────────────
  // The keys belong to the clip on the canvas: a new step starts with no mark.
  const stepFile = step?.file ?? null
  useEffect(() => useEditVideoMarks.getState().setClip(stepFile), [stepFile])
  const playerRef = useRef<HTMLVideoElement | null>(null)
  // Swap face's Find faces reads the player's time from the panel.
  useEffect(() => {
    setPlayerClock(() => playerRef.current?.currentTime ?? null)
    return () => setPlayerClock(null)
  }, [])
  const [tool, setTool] = useState<MaskTool>('move')
  const [brush, setBrush] = useState(48)
  const [spaceHeld, setSpaceHeld] = useState(false)
  // The frame being marked, keyed on its clip so another step closes it without an effect. In the marks store, so
  // Generate knows a frame is open (its strokes are no key yet).
  const markAt = useEditVideoMarks((s) => s.open)
  const setMarkAt = (open: { file: string; frame: number } | null) => useEditVideoMarks.getState().set({ open })
  // The still grabbed for a frame with no key yet (a key brings its own).
  const [grabbed, setGrabbed] = useState<{ file: string; frame: number; image: string } | null>(null)
  const keys = useEditVideoMarks((s) => s.keys)
  const track = useEditVideoMarks((s) => s.track)
  const followOn = useEditVideoMarks((s) => s.follow)
  const following = useEditVideoMarks((s) => s.following)
  const markSize = h3EditSize(renderParams)
  const fresh = useEditVideoMarks((s) => trackFresh(s, markSize))
  // Follow an edited frame (spec 2026-11-30 part 3): frame 0 at the render size, to Edit Image, which stamps it with
  // this clip and offers "Use in Edit Video" back. Always frame 0: the task pins the first frame. Taken by ffmpeg on the
  // server (`/api/video/first-frame`), never from the player: the browser decodes an H3 clip's colours differently
  // from the render's loader, and the colour match compares the two (final review #2).
  const router = useRouter()
  const [grabbingFrame, setGrabbingFrame] = useState(false)
  const editFirstFrame = async () => {
    const clip = renderParams.editSource
    if (!markSize || !clip) return
    setGrabbingFrame(true)
    try {
      const res = await fetch('/api/video/first-frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...editSourceRef(clip), width: markSize.w, height: markSize.h }),
      })
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`)
      const name = await uploadImageBlob(await res.blob(), `edit-frame-${uuidv4()}.png`)
      router.push(frameEditHref(inputViewUrl(name), clip))
    } catch (e) {
      toast.error(`Could not take the first frame: ${e instanceof Error ? e.message : String(e)}`)
      setGrabbingFrame(false)
    }
  }
  const [samMissing, setSamMissing] = useState(false)
  const grow = useEditVideoMarks((s) => s.grow)
  const soft = useEditVideoMarks((s) => s.soft)
  const markFrames = h3EditFrames(renderParams.editSourceFrames ?? Number.NaN) ?? 0
  const markFrame = markAt && markAt.file === stepFile ? markAt.frame : null
  const marking = markFrame !== null
  const openStill = markFrame === null ? null
    : keys.find((k) => k.frame === markFrame)?.image
      ?? (grabbed && grabbed.file === stepFile && grabbed.frame === markFrame ? grabbed.image : null)
  useSamCheck(tool)

  /**
   * The open frame's mark becomes its key (an unchanged mark keeps its key, and so its follow). The key is for the
   * clip the frame was opened on: the store drops it if the History moved while the mask uploaded.
   */
  const saveOpenKey = async () => {
    if (markFrame === null || !openStill || !markSize) return
    const clip = stepFile
    const out = await useEditMask.getState().layer?.exportMask()
    if (out === undefined) return
    const marks = useEditVideoMarks.getState()
    if (out === null) { marks.removeKey(markFrame, clip); return }
    const existing = marks.keys.find((k) => k.frame === markFrame)
    if (!existing && marks.keys.length >= MAX_MARK_KEYS) {
      toast.error(`Up to ${MAX_MARK_KEYS} marked frames: clear one first`)
      return
    }
    const blob = out === 'all' ? await whiteMask(markSize.w, markSize.h) : out.blob
    if (existing && existing.image === openStill && await sameBytes(blob, inputViewUrl(existing.mask))) return
    const key = keyFromExport(markFrame, openStill, await uploadImageBlob(blob, `edit-mask-${uuidv4()}.png`))
    if (key) useEditVideoMarks.getState().putKey(key, clip)
  }
  // The player could not show the clip. Gone from disk (the probe answers 404) blocks the page; a file the browser
  // cannot decode (an HEVC phone clip, an .avi) can still be cut or edited, so it only says so.
  const [unplayable, setUnplayable] = useState<string | null>(null)
  // A clip the browser cannot decode gets a light H.264 viewing copy, per file: undefined = none asked, null = being
  // made, a URL = ready. A copy that fails (or does not play either) falls back to `unplayable`.
  const [copies, setCopies] = useState<Record<string, string | null>>({})
  const askCopy = (file: string, onFail: () => void) => {
    setCopies((c) => ({ ...c, [file]: null }))
    void fetch('/api/video/view-copy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editSourceRef(file)) })
      .then((r) => (r.ok ? (r.json() as Promise<{ url?: string }>) : null))
      .then((data) => {
        if (!data?.url) throw new Error('no copy')
        const url = data.url
        setCopies((c) => ({ ...c, [file]: url }))
      })
      .catch(() => {
        setCopies((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== file)))
        onFail()
      })
  }
  const stepCopy = step ? copies[step.file] : undefined
  const parentCopy = parent ? copies[parent.file] : undefined
  const canMark = !!stepUrl && !!step && !!markSize && markFrames > 0 && clipError !== 'gone'
  // A mark tool needs a frame to show: not under Pick a version or the live preview, nor on a clip the browser
  // cannot play (no frame could be taken, and the stage would wait on "Taking frame N…").
  const markable = canMark && !picking && !live && unplayable !== stepFile && stepCopy !== null

  /**
   * Follow it: the open frame is saved and closed first, then the follow job runs on the keys as they are now. Closed
   * before, not after: a follow takes a minute, and a frame opened meanwhile is the user's next mark, not this one.
   */
  const followMark = async () => {
    if (marking) await leaveMark()
    const marks = useEditVideoMarks.getState()
    if (!markSize || !stepFile) return
    if (!marks.keys.length) { toast.error('Mark something on the clip first'); return }
    const signature = keysSignature(marks.keys, marks.follow, stepFile, markSize)
    marks.set({ following: true })
    try {
      const res = await fetch('/api/edit-video/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clip: stepFile, width: markSize.w, height: markSize.h, frames: markFrames, keys: marks.keys, follow: marks.follow, signature }),
      })
      const data = await res.json().catch(() => ({})) as { track?: MarkTrack; error?: string; missing?: string }
      if (res.status === 409 && data.missing === 'sam3') { setSamMissing(true); return }
      if (!res.ok || !data.track) { toast.error(data.error ?? `Follow it failed (HTTP ${res.status})`); return }
      // A follow that comes back after the clip changed belongs to nobody.
      if (useEditVideoMarks.getState().clip === stepFile) useEditVideoMarks.getState().setTrack(data.track)
    } catch (e) {
      toast.error(`Follow it failed: ${(e as Error).message}`)
    } finally {
      useEditVideoMarks.getState().set({ following: false })
    }
  }
  const openFrame = async (frame: number, nextTool: MaskTool) => {
    if (!step) return
    if (marking) await saveOpenKey()
    playerRef.current?.pause()
    setTool(nextTool)
    setMarkAt({ file: step.file, frame })
  }
  const leaveMark = async () => {
    await saveOpenKey()
    setTool('move')
    setMarkAt(null)
  }
  const pickTool = (t: MaskTool) => {
    if (t === 'move') { if (marking) void leaveMark(); else setTool('move'); return }
    if (!markable) return
    if (marking) { setTool(t); return }
    void openFrame(frameAt(playerRef.current?.currentTime ?? 0, markFrames), t)
  }

  // Marked area picked with nothing marked opens mark mode, as a mark tool does (spec 2026-11-29, The canvas).
  const markAsk = useEditVideoMarks((s) => s.markAsk)
  useEffect(() => {
    if (!markAsk) return
    useEditVideoMarks.getState().set({ markAsk: false })
    // eslint-disable-next-line react-hooks/set-state-in-effect -- following the marks store, as the form does
    if (!marking) pickTool('brush')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per ask
  }, [markAsk])

  // Mark keys, as on Edit Image: B E L M S pick a tool, H or Escape go back to the player, [ ] size the brush,
  // Space (held) pans while marking. Never while typing (domShortcut).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (picking || !domShortcut(e)) return
      if (e.key === ' ' && marking) { e.preventDefault(); setSpaceHeld(true) }
      else if (e.key === 'Escape' && marking) pickTool('move')
      else if (e.key === '[' && marking) setBrush((b) => Math.max(4, b - 8))
      else if (e.key === ']' && marking) setBrush((b) => Math.min(256, b + 8))
      else {
        const t = MARK_KEY_TOOLS[e.key.toLowerCase()]
        if (t) pickTool(t)
      }
    }
    const up = (e: KeyboardEvent) => { if (e.key === ' ') setSpaceHeld(false) }
    const blur = () => setSpaceHeld(false)
    document.addEventListener('keydown', down)
    document.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', down)
      document.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  })


  // A finished clip is read in place from the output folder: nothing is copied or uploaded.
  const keepJobs = (ids: string[], currentJobId: string) => {
    if (!group) return
    const entries = group.jobs.flatMap((j) => {
      const out = ids.includes(j.id) ? jobOutput(j) : undefined
      const file = out ? clipSourceFromUrl(out) : null
      return file ? [{ jobId: j.id, file, label: labelOf(j.generationParams) }] : []
    })
    useEditVideoHistory.getState().keep(entries, group.from, currentJobId)
  }
  // One version becomes the next step by itself, once.
  const auto = autoKeepJob(group, history)
  const autoId = auto?.id
  const autoOut = auto ? jobOutput(auto) : undefined
  const autoLabel = auto ? labelOf(auto.generationParams) : ''
  const autoFrom = group?.from
  const autoKept = useRef(new Set<string>())
  useEffect(() => {
    if (!autoId || !autoOut || !autoFrom || autoKept.current.has(autoId)) return
    const file = clipSourceFromUrl(autoOut)
    if (!file) return
    autoKept.current.add(autoId)
    useEditVideoHistory.getState().keep([{ jobId: autoId, file, label: autoLabel }], autoFrom, autoId)
  }, [autoId, autoOut, autoLabel, autoFrom])

  const playerFailed = (file: string) => {
    // The copy itself failed to play: nothing more to try.
    if (copies[file]) { setUnplayable(file); return }
    void fetch('/api/video/probe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editSourceRef(file)) })
      .then((r) => (r.status === 404 ? setClipError(file, 'gone') : askCopy(file, () => setUnplayable(file))))
      .catch(() => setUnplayable(file))
  }

  // ── Before / After ──────────────────────────────────────────────────────────
  const [compareOn, setCompareOn] = useState<string | null>(null) // the step id Before / After is on for
  const [split, setSplit] = useState(50)
  const [holdC, setHoldC] = useState(false)
  const [hovered, setHovered] = useState(false)
  const comparing = !!parentUrl && compareOn === step?.id

  // Hold C: Before alone. Never while typing (domShortcut), so a "c" in the words box is just a letter.
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'c' && domShortcut(e)) setHoldC(true) }
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'c') setHoldC(false) }
    const blur = () => setHoldC(false) // a C released in another window never sends its keyup here
    document.addEventListener('keydown', down)
    document.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', down)
      document.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  // ── The clip's own actions ──────────────────────────────────────────────────
  const stepRef = step ? editSourceRef(step.file) : null
  const stepName = stepRef?.filename ?? ''
  // Open in Video Editing (board "Ways in"): a clip in ComfyUI's output folder (an upload in its input folder is not).
  const outputPath = stepRef?.type === 'output' ? [stepRef.subfolder, stepRef.filename].filter(Boolean).join('/') : null
  const videoEditing = !useAddonLock(VIDEO_EDITING_UNLOCK).locked
  // Edit with AI's way back: a result (not the clip it started from) of a History that came from Video Editing.
  const roundTrip = useEditVideoHistory((s) => s.history.videoEditing)
  // Continue needs the clip as the Gallery knows it (its folder and model); Recent has it a moment after a render.
  const galleryClip = stepRef?.type === 'output'
    ? recentVideos.find((v) => v.filename === stepRef.filename && (v.subfolder ?? '').replace(/\\/g, '/') === stepRef.subfolder)
    : undefined
  const download = () => {
    if (!stepUrl) return
    const a = document.createElement('a')
    a.href = stepUrl
    a.download = stepName || `raccoon-studio-${Date.now()}.mp4`
    a.click()
  }
  const copySeed = () => {
    if (!stepParams) return
    void navigator.clipboard.writeText(String(stepParams.seed))
    toast.success('Seed copied')
  }
  const swapTweak = stepParams ? swapTweakParams(stepParams) : null
  const tweak = () => {
    if (!stepJob || !swapTweak) return
    setPrefill({ workflowId: stepJob.workflowId, params: swapTweak })
    toast.success('Swap settings loaded — change them and press Generate')
  }
  // Another take of this edit: the same settings on a new seed (the same seed would come out of ComfyUI's cache).
  const regenerate = () => {
    if (!stepJob || !stepParams) return
    setPrefill({ workflowId: stepJob.workflowId, params: { ...stepParams, seed: -1 } })
    toast.success('Settings loaded with a fresh seed — hit Generate')
  }

  // A clock that ticks while a job runs, so the ETA counts down between steps.
  const isRunning = runningJob != null
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isRunning) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [isRunning])
  const progress = runningJob && runningJob.maxProgress > 0 ? (runningJob.progress / runningJob.maxProgress) * 100 : null
  const eta = runningJob ? formatEta(runningJob.progress, runningJob.maxProgress, runningJob.startedAt, now) : null

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* A size container: on a narrow canvas Before / After drops its words and the step's label shrinks first, so the
          row wraps only when the tools themselves no longer fit. */}
      <div role="toolbar" aria-label="Canvas tools" className="@container flex min-h-[52px] shrink-0 flex-wrap items-center gap-2.5 border-b border-border bg-card px-3 py-2">
        <MarkToolbar
          tool={tool} onTool={pickTool} brush={brush} onBrush={setBrush} disabled={!markable}
          grow={grow} onGrow={(n) => useEditVideoMarks.getState().set({ grow: n })}
          soft={soft} onSoft={(n) => useEditVideoMarks.getState().set({ soft: n })}
        />
        {canMark && (
          <>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="On: SAM 3.1 follows the mark through the clip. Off: the mark stays where it was drawn (a wall, a sign, the sky).">
              <input type="checkbox" className="accent-primary" checked={followOn} onChange={(e) => useEditVideoMarks.getState().set({ follow: e.target.checked })} />
              Follow
            </label>
            <Button
              className="h-8 gap-1.5 px-2.5 text-xs"
              variant={keys.length && !fresh ? 'default' : 'outline'}
              disabled={!keys.length && !marking || following}
              title={followOn ? 'Follow the mark through the clip and show it over the player' : 'Hold the mark where it was drawn and show it over the player'}
              onClick={() => void followMark()}
            >
              {following ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Route className="h-3.5 w-3.5" />}
              {following ? 'Following…' : 'Follow it'}
            </Button>
            {samMissing && <ToolDownload file={SAM3_FILE} name="SAM 3.1" why="Follow it needs SAM 3.1:" onReady={() => setSamMissing(false)} />}
          </>
        )}
        <span className="min-w-0 flex-1 basis-0 truncate text-xs text-muted-foreground">{step ? step.label : 'No clip yet'}</span>
        {/* Not while marking: it cannot compare then, and the mark tools need the room. */}
        <div className={`ml-auto items-center gap-2 ${marking ? 'hidden' : 'flex'}`}>
          {task.firstFrame && step && markSize && !live && !picking && (
            <Button
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              disabled={grabbingFrame}
              title="Open the clip's first frame on Edit Image; Use in Edit Video brings the edit back here"
              onClick={() => void editFirstFrame()}
            >
              {grabbingFrame ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pencil className="h-3.5 w-3.5" />}
              Edit the first frame
            </Button>
          )}
          <Button
            variant={comparing ? 'default' : 'outline'}
            className="h-8 gap-1.5 text-xs"
            aria-pressed={comparing}
            aria-label="Before / After"
            disabled={!parentUrl || !!live || picking}
            title={parentUrl ? 'Before / After: compare with the step this came from (hold C for Before alone)' : 'Nothing to compare with yet: this is the clip you started from'}
            onClick={() => setCompareOn(comparing ? null : step?.id ?? null)}
          >
            <Columns2 className="h-3.5 w-3.5" /> <span className="hidden @[34rem]:inline">Before / After</span>
          </Button>
        </div>
      </div>

      {picking && group && (
        <PickVideoVersions
          key={group.id}
          group={group}
          compareUrl={urlOf(group.from)}
          tryingMore={tryingMore}
          onKeep={keepJobs}
          onTryMore={() => useEditVideoHistory.getState().requestTryMore(tryMoreRequest(group))}
          onClose={() => useEditVideoHistory.getState().dismiss(group.id)}
        />
      )}
      <div
        className={`canvas-board relative min-h-0 flex-1 overflow-hidden bg-background ${picking ? 'hidden' : ''}`}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {live ? (
          <div className="flex h-full items-center justify-center p-6">
            {/* eslint-disable-next-line @next/next/no-img-element -- live sampling preview */}
            <img src={live} alt="Live preview" className="max-h-full max-w-full rounded-xl object-contain" />
          </div>
        ) : stepUrl && step && clipError === 'gone' ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <VideoOff className="h-7 w-7 opacity-60" />
            This clip is no longer in the Gallery.
            <span className="text-xs">Pick another step in History, or add a clip on the left.</span>
          </div>
        ) : stepUrl && step && stepCopy === null ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin opacity-60" />
            Making a playable copy…
            <span className="text-xs">This clip needs a lighter copy to play here. Cutting and editing still use the original.</span>
          </div>
        ) : stepUrl && step && unplayable === step.file ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
            <VideoOff className="h-7 w-7 opacity-60" />
            This clip cannot be played in the browser.
            <span className="text-xs">You can still cut it or edit it: the result will play.</span>
          </div>
        ) : stepUrl && step && !picking ? (
          <ClipPlayer
            // A new clip is a new player: its length, position and Cut handles start from this clip, not the last one.
            key={stepCopy || stepUrl}
            src={stepCopy || stepUrl}
            beforeSrc={parentUrl && parentCopy !== null ? parentCopy || parentUrl : null}
            startInParent={step.startInParent}
            compare={comparing}
            holdBefore={holdC && !!parentUrl}
            split={split}
            onSplit={setSplit}
            cut={task.id === 'cut' ? cutRange : undefined}
            onCut={setCutRange}
            onError={() => playerFailed(step.file)}
            onBeforeError={() => {
              if (!parent || parentCopy) setGoneParent(parentFileUrl)
              else askCopy(parent.file, () => setGoneParent(parentFileUrl))
            }}
            playerRef={playerRef}
            keyboard={!marking}
            marks={keys.map((k) => k.frame)}
            onMark={(f) => void openFrame(f, tool === 'move' ? 'brush' : tool)}
            overlay={track ? <MarkOverlay player={playerRef} track={track} stale={!fresh} hidden={comparing || holdC || marking} /> : undefined}
            below={track ? <MarkStrip shares={track.shares} frames={renderParams.editSourceFrames ?? 0} stale={!fresh} /> : keptReport ? <KeptStrip report={keptReport} faces={stepParams?.editSwapFaces?.faces} /> : undefined}
          />
        ) : !runningJob && !picking && (
          <div className="relative z-10 flex h-full flex-col items-center justify-center gap-5 px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
              <Scissors className="h-7 w-7 text-primary" />
            </div>
            <div className="space-y-2">
              <h2 className="font-heading text-3xl font-semibold tracking-tight text-foreground">Pick a clip to edit</h2>
              <p className="text-sm text-muted-foreground">Add a clip on the left or pick one from Recent, then say what to change.</p>
            </div>
            <GuideInvite slug="edit-video" />
          </div>
        )}

        {/* Mark mode: the paused frame as a still over the player; kept mounted (hidden) under a live preview. */}
        {marking && markSize && (
          <EditVideoMarkStage
            key={`${stepFile}#${markFrame}`}
            player={playerRef}
            frame={markFrame}
            still={openStill}
            width={markSize.w}
            height={markSize.h}
            tool={tool}
            brush={brush}
            spaceHeld={spaceHeld}
            hidden={!!live || picking}
            onGrabbed={(image) => stepFile && setGrabbed({ file: stepFile, frame: markFrame, image })}
          />
        )}
        {marking && !live && !picking && (
          <div className="absolute left-3 top-3 z-20 flex items-center gap-2 rounded-full border border-primary/60 bg-card/90 py-1 pl-3 pr-1 text-xs font-semibold">
            <span className="h-2 w-2 rounded-full bg-primary" />
            Marking frame {markFrame} ({((markFrame + 0.5) / 24).toFixed(1)} s)
            <Button size="sm" variant="ghost" className="h-6 gap-1 rounded-full px-2 text-xs" title="Back to the player (H or Escape)" onClick={() => void leaveMark()}>
              <Check className="h-3.5 w-3.5" /> Done
            </Button>
          </div>
        )}

        {hovered && stepUrl && step && !live && !marking && clipError !== 'gone' && (
          <div className="absolute right-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap justify-end gap-1.5">
            {galleryClip && canContinue(galleryClip) && (
              <Button size="sm" className="h-8 gap-1.5 font-semibold" title="Continue this clip: render the next few seconds from where it ends (on Generate Video)" onClick={() => continueVideo(galleryClip)}>
                <FastForward className="h-4 w-4" /> Continue
              </Button>
            )}
            {stepJob && swapTweak && (
              <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Tweak: this swap's faces and settings back in the panel, on the clip it started from" aria-label="Tweak" onClick={tweak}>
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </Button>
            )}
            {stepJob && !stepIsTool && (
              <>
                <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Copy seed" aria-label="Copy seed" onClick={copySeed}>
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Regenerate: this edit again on a new seed" aria-label="Regenerate" onClick={regenerate}>
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
            {videoEditing && outputPath && (
              roundTrip && step.parentId
                ? <PutBack handle={roundTrip} path={outputPath} />
                : <OpenInVideoEditing paths={[outputPath]} title="Open this clip in Video Editing" />
            )}
            <Button size="icon" variant="secondary" className="h-8 w-8 bg-background/80 backdrop-blur-sm" title="Download" aria-label="Download" onClick={download}>
              <Download className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}

        {runningJob && (
          <div className="absolute bottom-0 left-0 right-0 z-30 border-t border-action/25 bg-card/85 px-4 py-2 backdrop-blur-md">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 font-medium text-action">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action" />
                {runningJob.maxProgress > 0 ? 'Rendering' : 'Queued…'}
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

      {/* A step's thumbnail is its clip's first frame, read from disk like the player's clip. */}
      <EditHistoryStrip
        history={history}
        onBack={() => useEditVideoHistory.getState().back()}
        onForward={() => useEditVideoHistory.getState().forward()}
        onGoTo={(id) => useEditVideoHistory.getState().goTo(id)}
        goneTitle="This clip is no longer in the Gallery"
        thumb={(s, { current, onBroken }) => {
          // A gallery clip has a JPEG thumbnail; only an upload shows its first frame from the file. Fifty <video>
          // elements would use up the browser's six connections per host.
          const jpeg = thumbOf(s.file)
          const url = urlOf(s.file)
          // eslint-disable-next-line @next/next/no-img-element -- the Gallery's own thumbnail
          if (jpeg) return <img src={jpeg} alt="" loading="lazy" onError={onBroken} className={stepThumbClass(current)} />
          return url
            ? <video src={`${url}#t=0.1`} muted playsInline preload="metadata" onError={onBroken} className={stepThumbClass(current)} />
            : <span className={stepThumbClass(current)} />
        }}
      />
    </div>
  )
}
