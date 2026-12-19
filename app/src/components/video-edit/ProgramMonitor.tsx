'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize, Pause, Play, Repeat, SkipBack, SkipForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { buildPlan, layersAt } from '@/lib/video-edit/plan'
import { scopeBox } from '@/lib/video-edit/scopes'
import { approxReasons } from '@/lib/video-edit/approx'
import CropOverlay from './frame/CropOverlay'
import TitleOverlay from './text/TitleOverlay'
import Scopes from './colour/Scopes'
import { useScopes, type PixelReader } from './colour/useScopes'
import { useEditorStore } from './editor-store'
import { selectAssets, selectSettings, selectTracks } from './editor-selectors'
import { useEditorActions } from './editor-actions'
import { projectFromModel } from './editor-state'
import { NO_WEBCODECS, usePreview } from './engine/usePreview'

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

function timecode(frame: number, fps: number) {
  const sec = frame / fps
  const m = Math.floor(sec / 60)
  return `${String(m).padStart(2, '0')}:${(sec - m * 60).toFixed(2).padStart(5, '0')}`
}

/**
 * The preview of the whole video, frame exact (board "Advanced", centre). `tools` adds the monitor's own Before / After
 * and Scopes (the Advanced layout); `readRef` gets the preview's pixel reader (the Colour workspace's scopes).
 */
export default function ProgramMonitor({ readRef, tools = false, label }: { readRef?: { current: PixelReader | null }; tools?: boolean; label?: string } = {}) {
  const settings = useEditorStore(selectSettings)
  const assets = useEditorStore(selectAssets)
  const tracks = useEditorStore(selectTracks)
  const isPlaying = useEditorStore((s) => s.session.isPlaying)
  const playhead = useEditorStore((s) => s.session.playheadSec)
  const quality = useEditorStore((s) => s.session.previewQuality)
  const safeArea = useEditorStore((s) => s.session.showSafeArea)
  const projectId = useEditorStore((s) => s.editorModel.projectId)
  const sound = useEditorStore((s) => s.editorModel.sound)
  const derived = useEditorStore((s) => s.session.derived)
  const cropping = useEditorStore((s) => s.session.cropping)
  const actions = useEditorActions()
  const plan = useMemo(() => {
    // Crop by hand: the clip shows whole (fit), its window drawn over it (CropOverlay).
    const shown = cropping
      ? tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === cropping && c.frame ? { ...c, frame: { ...c.frame, mode: 'fit' as const, followFace: undefined } } : c)) }))
      : tracks
    return buildPlan(projectFromModel({ projectId, name: '', createdAt: '', settings, assets, tracks: shown, sound }), undefined, derived.files)
  }, [projectId, settings, assets, tracks, sound, derived.files, cropping])
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [loop, setLoop] = useState(false)
  const [ends, setEnds] = useState(0)
  // An error that paused playback only drops the play flag: never Loop's start-over (final review #5).
  const preview = usePreview(plan, canvas, quality, () => setEnds((n) => n + 1), () => actions.setIsPlaying(false))
  const { play, pause, seek, step, shuttle, frame, setSplit } = preview
  // The split shows only where something can turn it off: the Advanced monitor's tools or the Colour workspace.
  const inColour = useEditorStore((s) => s.session.view === 'colour')
  const storedSplit = useEditorStore((s) => s.session.split)
  const split = tools || inColour ? storedSplit : null
  const checkFrame = useEditorStore((s) => s.session.checkFrame)
  // Check this frame shows its export only for the frame it was made of.
  useEffect(() => { if (checkFrame && checkFrame.frame !== frame) actions.setCheckFrame(null) }, [frame, checkFrame]) // eslint-disable-line react-hooks/exhaustive-deps -- actions are stable
  useEffect(() => { setSplit(split) }, [split]) // eslint-disable-line react-hooks/exhaustive-deps -- the engine call, not its identity
  useEffect(() => { if (readRef) readRef.current = preview.readPixels })
  const [scopesOn, setScopesOn] = useState(false)
  const ownRead = useRef<PixelReader | null>(null)
  useEffect(() => { ownRead.current = preview.readPixels })
  const frameBoxRef = useRef<HTMLDivElement>(null)
  /** Drag the Before/After line. */
  const dragSplit = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const r = frameBoxRef.current?.getBoundingClientRect()
      if (r) actions.setSplit((ev.clientX - r.left) / r.width)
    }
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  // Playback ran off the end: start over when looping, else the play flag drops.
  useEffect(() => {
    if (ends === 0) return
    if (loop) { seek(0); play() } else actions.setIsPlaying(false)
  }, [ends]) // eslint-disable-line react-hooks/exhaustive-deps -- reacts to the end event only

  // The store's play flag is the request (Space, the button); act on its changes only.
  const lastRequest = useRef(isPlaying)
  useEffect(() => {
    if (lastRequest.current === isPlaying) return
    lastRequest.current = isPlaying
    if (isPlaying) play()
    else pause()
  }, [isPlaying, play, pause])

  // The preview's frame and the timeline's playhead follow each other.
  const fps = settings.fps
  useEffect(() => {
    if (Math.round(playhead * fps) !== frame) actions.setPlayhead(frame / fps)
  }, [frame]) // eslint-disable-line react-hooks/exhaustive-deps -- only the preview moving updates the playhead here
  useEffect(() => {
    const f = Math.round(playhead * fps)
    if (f !== frame) seek(f)
  }, [playhead]) // eslint-disable-line react-hooks/exhaustive-deps -- only a playhead moved elsewhere seeks here

  // J K L shuttle and one-frame steps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      const k = e.key.toLowerCase()
      // The key drives the engine itself; marking the request keeps the play-flag effect from calling play() on top.
      const request = (playing: boolean) => { lastRequest.current = playing; actions.setIsPlaying(playing) }
      if (k === 'l') { shuttle(isPlaying ? 2 : 1); request(true) }
      else if (k === 'j') { shuttle(-1); request(true) }
      else if (k === 'k') { shuttle(0); request(false) }
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shuttle, step, actions, isPlaying])

  const at = layersAt(plan, frame)
  // The scopes read the picture of the clip on screen, never its bars.
  const box = scopeBox(plan, frame)
  const scopes = useScopes(ownRead, box, split, plan.width, tools && scopesOn)
  const missing = at.a && !at.a.v.assetPath ? at.a.v.name : null
  // The "≈" mark (spec §4.8): what this preview shows close to, not exactly as, the export.
  const approx = [
    ...(preview.approxColour ? ['Exact colours are still being prepared'] : []), ...approxReasons(plan),
    ...Object.values(derived.failed).map((e) => `Could not be made: ${e}`),
  ]
  const total = Math.max(0, plan.durationFrames - 1)

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2.5 border-b border-border bg-card/40 px-3">
        <span className="font-heading text-xs font-bold tracking-widest text-muted-foreground">PROGRAM</span>
        <span className="truncate text-xs text-muted-foreground">{label ?? (at.a ? `${at.a.v.name}${at.b ? ` → ${at.b.v.name}` : ''}` : 'Nothing at the playhead')}</span>
        {approx.length > 0 && (
          <span role="status" title={approx.join('\n')} aria-label={`Close, not exact: ${approx.join('; ')}`} className="rounded-md border border-border px-1.5 text-xs font-bold text-primary">≈</span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {tools && (
            <>
              <Button variant="outline" size="xs" aria-pressed={split !== null} onClick={() => actions.setSplit(split === null ? 0.5 : null)}>Before / After</Button>
              <Button variant="outline" size="xs" aria-pressed={scopesOn} onClick={() => setScopesOn((x) => !x)}>Scopes</Button>
            </>
          )}
          <Button variant="outline" size="xs" aria-pressed={safeArea} onClick={actions.toggleSafeArea}>Safe area</Button>
        </div>
      </div>

      <div ref={stage} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#0b0d11] p-6">
        <div ref={frameBoxRef} className="relative max-h-full max-w-full shadow-2xl" style={{ aspectRatio: `${plan.width} / ${plan.height}`, height: '100%' }}>
          <canvas ref={canvas} className="block size-full bg-black" aria-label="Preview of the video" />
          {split !== null && (
            <>
              {checkFrame && <img src={checkFrame.url} alt="This frame as the export renders it" className="pointer-events-none absolute inset-0 size-full" style={{ clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }} />}
              <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-1.5 text-[11px] font-bold text-white">{checkFrame ? 'Export' : 'Before'}</span>
              <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/70 px-1.5 text-[11px] font-bold text-white">After</span>
              <div role="slider" aria-label="Before and after" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split * 100)} tabIndex={0}
                onPointerDown={dragSplit}
                onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.stopPropagation(); actions.setSplit(split + (e.key === 'ArrowLeft' ? -0.02 : 0.02)) } }}
                className="absolute inset-y-0 w-4 -translate-x-1/2 cursor-ew-resize" style={{ left: `${split * 100}%` }}>
                <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white/90" />
                <span className="absolute left-1/2 top-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[11px] font-bold text-black">⇔</span>
              </div>
            </>
          )}
          {safeArea && <div className="pointer-events-none absolute inset-[5%] border border-dashed border-white/30" />}
          {cropping ? <CropOverlay clipId={cropping} /> : <TitleOverlay />}
          {missing && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-sm text-destructive">
              The file of “{missing}” is missing
            </div>
          )}
          {preview.error && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-destructive">
              {preview.error === NO_WEBCODECS ? NO_WEBCODECS : <>The preview can&apos;t run in this browser ({preview.error}). Use Chrome or Edge.</>}
            </div>
          )}
          {!preview.error && preview.drawError && (
            <div className="absolute inset-x-0 bottom-0 bg-black/75 px-3 py-1.5 text-center text-xs text-destructive">
              {preview.drawError}
            </div>
          )}
        </div>
      </div>

      {tools && scopesOn && <div className="shrink-0 border-t border-border bg-card/40 p-3"><Scopes data={scopes} /></div>}

      <div className="flex h-12 shrink-0 items-center gap-2.5 border-t border-border bg-card/40 px-3">
        <Button variant="ghost" size="icon-sm" aria-label="Go to start" onClick={() => seek(0)}><SkipBack /></Button>
        <Button size="icon" className="rounded-full" aria-label={isPlaying ? 'Pause (Space)' : 'Play (Space)'} onClick={() => actions.setIsPlaying(!isPlaying)}>
          {isPlaying ? <Pause /> : <Play />}
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Go to end" onClick={() => seek(total)}><SkipForward /></Button>
        <span className="font-mono text-[13px]">{timecode(frame, fps)}</span>
        <span className="font-mono text-[13px] text-muted-foreground">/ {timecode(plan.durationFrames, fps)}</span>
        <span className="hidden text-[11px] text-muted-foreground xl:inline"><b className="text-foreground/80">J K L</b> shuttle · <b className="text-foreground/80">← →</b> one frame</span>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex overflow-hidden rounded-md border border-border text-[11px] font-semibold" role="group" aria-label="Preview quality">
            {(['full', 'half'] as const).map((q) => (
              <button key={q} type="button" aria-pressed={quality === q} onClick={() => actions.setPreviewQuality(q)}
                className={cn('px-2 py-1 capitalize', quality === q ? 'bg-muted text-foreground' : 'text-muted-foreground')}>{q}</button>
            ))}
          </div>
          <Button variant="outline" size="icon-sm" aria-label="Loop" aria-pressed={loop} className={cn(loop && 'text-primary')} onClick={() => setLoop((v) => !v)}><Repeat /></Button>
          <Button variant="outline" size="icon-sm" aria-label="Fullscreen" onClick={() => void stage.current?.requestFullscreen?.().catch(() => {})}><Maximize /></Button>
        </div>
      </div>
    </div>
  )
}
