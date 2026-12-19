'use client'

import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { ProjectShape } from '@/types/movie'
import { buildPlan, soundSignature } from '@/lib/video-edit/plan'
import { EXPORT_EXT, EXPORT_PRESETS, exportSize, listedInGallery, type ExportFormat, type ExportPreset } from '@/lib/video-edit/export-presets'
import { titlePngs } from './title-png'
import { RIFE_SEC_PER_SEC, UPSCALE_SEC_PER_SEC, estimateExport } from '@/lib/video-edit/export-estimate'
import { mixerBudgetProblem, mixerClips } from '@/lib/video-edit/mixer-budget'
import type { ExportJob } from '@/lib/movies/export-job'
import { useEditorGetState, useEditorStore, useEditorStoreApi } from './editor-store'
import { saverOf } from './useAutosave'
import type { PutResult } from './saver'
import { answerOf, type ExportAnswer } from './export-client'
import { selectProjectName, selectSettings } from './editor-selectors'
import { useEditorActions } from './editor-actions'
import { projectFromModel } from './editor-state'
import { followsExport } from '@/lib/video-edit/film-messages'

const FRAME: Record<ProjectShape, { w: number; h: number }> = { '16:9': { w: 22, h: 12 }, '9:16': { w: 10, h: 18 }, '1:1': { w: 15, h: 15 }, '4:5': { w: 13, h: 16 } }
const FORMATS: { id: ExportFormat; label: string }[] = [{ id: 'mp4', label: 'MP4' }, { id: 'webm', label: 'WebM' }, { id: 'gif', label: 'GIF' }, { id: 'prores', label: 'ProRes' }]
/** Sharpen and Film grain start on for a video to watch, off for a GIF and for ProRes (a file to keep editing). */
const finishedLook = (f: ExportFormat) => f === 'mp4' || f === 'webm'
const today = () => new Date().toLocaleDateString('sv-SE')

function FinishTile({ label, cost, on, disabled, why, onChange }: { label: string; cost: string; on: boolean; disabled?: boolean; why?: string; onChange: (on: boolean) => void }) {
  return (
    <label title={disabled ? why : undefined} className={cn('flex h-10 items-center gap-2.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold', disabled && 'opacity-40')}>
      <input type="checkbox" role="switch" aria-label={label} className="size-4 accent-[#f5811e]" checked={on && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="flex-1">{label}</span>
      <span className="font-mono text-[11px] text-muted-foreground">{disabled ? why : cost}</span>
    </label>
  )
}

function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-bold">{label}</span>
      <div className="grid overflow-hidden rounded-lg border border-border text-[11.5px] font-semibold" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="group" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.id)} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}
            className={cn('py-1.5', value === o.id ? 'bg-gradient-to-br from-[#ffa64d] to-[#f5811e] text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>{o.label}</button>
        ))}
      </div>
    </div>
  )
}

/** Export the video (board "Export"): one ffmpeg pass into the Gallery's Video Editing folder. */
/** What Even loudness reached, after the saved line. */
function loudnessNote(l: ExportJob['loudness']): string {
  if (!l) return ''
  if (l.lufs === null) return ' · too quiet to even out'
  return ` · loudness ${l.lufs.toFixed(1).replace('-', '−')} LUFS${l.dynamic ? ' (levelled harder to reach it)' : ''}`
}

/** `onDone`: once per export this dialog saw running, when it finishes (Film Studio's frame tells its panel). */
export default function ExportDialog({ projectId, open, onOpenChange, onDone }: { projectId: string; open: boolean; onOpenChange: (v: boolean) => void; onDone?: (job: ExportJob) => void }) {
  const settings = useEditorStore(selectSettings)
  const getState = useEditorGetState()
  const storeApi = useEditorStoreApi()
  const actions = useEditorActions()
  const [preset, setPreset] = useState<ExportPreset['id']>('project')
  const [height, setHeight] = useState<720 | 1080 | 2160>(1080)
  const [fps, setFps] = useState<24 | 30 | 36>(settings.fps === 30 ? 30 : 24)
  const [format, setFormat] = useState<ExportFormat>('mp4')
  // Board "Export": Sharpen and Film grain on, Smoother motion (= 36 fps) and Upscale off.
  const [finish, setFinish] = useState({ upscale: false, sharpen: true, grain: true })
  const [nvenc, setNvenc] = useState(false)
  const [freeBytes, setFreeBytes] = useState<number | null>(null)
  const name = useEditorStore(selectProjectName)
  const [quality, setQuality] = useState(72)
  const [download, setDownload] = useState(false)
  const [job, setJob] = useState<ExportJob | null>(null)
  /** From the Export click to the server's answer: Export is disabled (a double click started two). */
  const [starting, setStarting] = useState(false)
  /** Polls in a row Raccoon did not answer while following the export (long-film round). */
  const [lostPolls, setLostPolls] = useState(0)
  const [showDetail, setShowDetail] = useState(false)
  const p = EXPORT_PRESETS.find((x) => x.id === preset)!
  const otherShape = p.shape && p.shape !== settings.shape ? p.shape : null
  // Read through the store (never getState() in render): the plan follows the project while the dialog is open.
  const model = useEditorStore((s) => s.editorModel)
  const plan = open ? buildPlan(projectFromModel(model)) : null
  const durationSec = plan ? plan.durationFrames / settings.fps : 0
  // Each colour-mixer clip holds ~260 MB of ffmpeg memory at export: refused above the free memory (the server too).
  const tooBig = plan && freeBytes !== null ? mixerBudgetProblem(mixerClips(plan), freeBytes) : null
  const running = job?.status === 'running'
  // A GIF is not listed in the Gallery, so it always downloads.
  const gallery = listedInGallery(format)
  const downloading = download || !gallery

  // An export the user asked to download is handed over once, when it finishes.
  const wantDownload = useRef(false)
  const handed = useRef<string | null>(null)
  const handOver = (j: ExportJob) => {
    if (j.status !== 'done' || !wantDownload.current || handed.current === j.outputPath) return
    handed.current = j.outputPath
    const a = document.createElement('a')
    a.href = `/api/movies/media?path=${encodeURIComponent(j.outputPath)}`
    a.download = j.outputPath.split(/[\\/]/).pop() ?? 'video.mp4'
    a.click()
  }

  const doneRef = useRef(onDone)
  useEffect(() => { doneRef.current = onDone })
  const sawRunning = useRef(false)
  useEffect(() => {
    if (!job) return
    if (job.status === 'running') sawRunning.current = true
    else if (sawRunning.current) {
      sawRunning.current = false
      if (job.status === 'done') doneRef.current?.(job)
    }
  }, [job])

  // Bumped by every Export press: a poll asked before it answers about the old job (or none) and is dropped. Without
  // this, the opening poll's "no export yet" landing after Export's answer stopped the dialog following the export.
  const asked = useRef(0)

  // A finished export's loudness goes into the project once (the meter shows it), never as an undo step, with the
  // mix it measured (the project as Export sent it), so the meter drops it once the mix changes.
  const measuredFor = useRef<string | null>(null)
  const exportedMix = useRef<string | undefined>(undefined)

  // Follow a running export (also one started before the dialog was opened; in Film Studio's frame also while closed).
  const follow = followsExport(open, !!onDone, running)
  useEffect(() => {
    if (!follow) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const keepLoudness = (j: ExportJob) => {
      if (j.status !== 'done' || !j.loudness || measuredFor.current === j.outputPath) return
      measuredFor.current = j.outputPath
      actions.setMeasuredLoudness({ ...j.loudness, signature: exportedMix.current })
    }
    const poll = async () => {
      const at = asked.current
      try {
        const res = await fetch(`/api/movies/${projectId}/export`, { cache: 'no-store' })
        if (!res.ok) throw new Error(`Raccoon answered ${res.status}`)
        const data = (await res.json()) as { job: ExportJob | null; nvenc?: boolean; freeBytes?: number }
        if (!live || at !== asked.current) return
        setLostPolls(0)
        setJob(data.job)
        setNvenc(!!data.nvenc)
        if (typeof data.freeBytes === 'number') setFreeBytes(data.freeBytes)
        if (data.job) { handOver(data.job); keepLoudness(data.job) }
        if (data.job?.status === 'running') timer = setTimeout(poll, 500)
      } catch {
        // Raccoon busy or restarting: keep asking every 2 s while the dialog is open; after three misses say so.
        if (!live) return
        setLostPolls((n) => n + 1)
        timer = setTimeout(poll, 2000)
      }
    }
    void poll()
    return () => { live = false; clearTimeout(timer) }
  }, [follow, projectId, running, actions])

  // Smoother motion and Upscale run on ComfyUI, which saves MP4s; Upscale stops below 4K.
  const mp4 = format === 'mp4'
  const pickFormat = (f: ExportFormat) => {
    setFormat(f)
    if (finishedLook(f) !== finishedLook(format)) setFinish((x) => ({ ...x, sharpen: finishedLook(f), grain: finishedLook(f) }))
    if (f !== 'mp4') { if (fps === 36) setFps(settings.fps === 30 ? 30 : 24); setFinish((x) => ({ ...x, upscale: false })) }
  }
  const pickFps = (f: 24 | 30 | 36) => { setFps(f); if (f === 36 && format !== 'mp4') setFormat('mp4') }
  const pickPreset = (x: ExportPreset) => {
    setPreset(x.id)
    pickFormat(x.format)
    // A preset without its own frame rate (As the project, GIF, Keep editing) takes the project's back.
    setFps(x.fps === 24 || x.fps === 30 ? x.fps : settings.fps === 30 ? 30 : 24)
  }
  const outSize = exportSize(settings.shape, height)
  const megapixels = (outSize.width * outSize.height) / (1280 * 720)
  const cost = (perSec: number) => `+≈${Math.max(1, Math.round(perSec * durationSec * megapixels))} s`
  const start = async () => {
    if (starting) return
    setStarting(true)
    try {
      await startExport()
    } catch (err) {
      toast.error(`The export could not start: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setStarting(false)
    }
  }
  const startExport = async () => {
    wantDownload.current = downloading
    asked.current++
    setShowDetail(false)
    const model = getState().editorModel
    const project = projectFromModel(model)
    exportedMix.current = soundSignature(project)
    // The titles drawn here at the export's size (spec §4.3): ffmpeg overlays these very pictures.
    const size = exportSize(project.settings.shape, height)
    const titles = await titlePngs(buildPlan(project, { ...size, fps }), size.width, size.height)
    // What the editor shows right now; the server saves it, then exports it. Through the Saver, so a running autosave
    // lands first and none starts with a stale base meanwhile (long-film round).
    let data: ExportAnswer = {}
    const send = async (base: string | null): Promise<PutResult> => {
      const res = await fetch(`/api/movies/${projectId}/export`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ presetId: preset, height, fps, format, quality, download: downloading, project, base, titles, finish: { ...finish, upscale: finish.upscale && mp4 && height !== 2160 } }),
      })
      data = await answerOf(res)
      return data.modifiedAt ? { ok: true, modifiedAt: data.modifiedAt } : { ok: false, status: res.status }
    }
    const saver = saverOf(storeApi)
    if (saver) await saver.exclusive(model, send)
    else await send(getState().projectSync.base)
    if (!data.job) { toast.error(data.error ?? 'The export could not start'); return }
    setJob(data.job)
  }
  const cancel = async () => {
    const res = await fetch(`/api/movies/${projectId}/export`, { method: 'DELETE' }).catch(() => null)
    // Refused or unreachable: the export runs on, and the dialog keeps following it.
    if (!res?.ok) { toast.error(`The export could not be cancelled${res ? ` (Raccoon answered ${res.status})` : ': Raccoon could not be reached'}. It is still running.`); return }
    setJob((j) => (j ? { ...j, status: 'cancelled' } : j))
  }
  // The pass renders at the chosen size (a GIF is scaled to 480 px after it): the output's own pixels, as the tiles count them.
  const est = estimateExport(durationSec, outSize, quality, format, { rife: fps === 36 && mp4, upscale: finish.upscale && mp4 && height !== 2160, look: finish.sharpen || finish.grain, nvenc: nvenc && mp4 })
  const clipCount = model.tracks.find((t) => t.kind === 'video')?.clips.length ?? 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[700px]">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl italic">EXPORT VIDEO</DialogTitle>
          <p className="text-xs text-muted-foreground">{name} · {durationSec.toFixed(1)} s · {clipCount} {clipCount === 1 ? 'clip' : 'clips'}</p>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <span className="text-[13px] font-bold">For</span>
            <div className="grid grid-cols-3 gap-1.5">
              {EXPORT_PRESETS.map((x) => {
                const shape = x.shape ?? settings.shape
                const on = preset === x.id
                const spec = x.format === 'gif' ? '480 px · 12 fps' : x.format === 'prores' ? 'ProRes · big file' : `${shape} · ${x.fps ?? settings.fps} fps`
                return (
                  <button key={x.id} type="button" aria-pressed={on} onClick={() => pickPreset(x)}
                    className={cn('flex h-14 items-center gap-2.5 rounded-xl border px-3 text-left', on ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card text-foreground/85')}>
                    <span className="shrink-0 rounded-[3px] border-[1.5px] border-current" style={{ width: FRAME[shape].w, height: FRAME[shape].h }} />
                    <span className="flex flex-col"><span className="text-[12.5px] font-bold">{x.label}</span><span className="font-mono text-[10.5px] text-muted-foreground">{spec}</span></span>
                  </button>
                )
              })}
            </div>
          </section>

          {otherShape ? (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm">
              <span className="flex-1">This is a {otherShape} preset and the project is {settings.shape}. Switch the project first, then check the preview: every clip is refitted.</span>
              <Button onClick={() => { actions.setShape(otherShape); onOpenChange(false) }}>Switch the project to {otherShape}</Button>
            </div>
          ) : (
            <>
              <section className="grid grid-cols-3 gap-3">
                {format === 'gif'
                  ? <div className="flex flex-col gap-1.5"><span className="text-xs font-bold">Size</span><span className="py-1.5 text-[11.5px] font-semibold text-muted-foreground">480 px</span></div>
                  : <Segmented label="Size" value={height} onChange={setHeight} options={[{ id: 720, label: '720p' }, { id: 1080, label: '1080p' }, { id: 2160, label: '4K' }]} />}
                <Segmented label="Frames per second" value={fps} onChange={pickFps} options={[{ id: 24, label: '24' }, { id: 30, label: '30' }, { id: 36, label: '36' }]} />
                <Segmented label="File type" value={format} onChange={pickFormat} options={FORMATS} />
              </section>
              <label htmlFor="export-quality" className="flex items-center gap-2.5 text-xs">
                <span className="font-bold">Quality</span><span className="text-muted-foreground">smaller file</span>
                <input id="export-quality" type="range" min={0} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="flex-1 accent-[#f5811e]" />
                <span className="text-muted-foreground">best picture</span>
              </label>
              <section className="flex flex-col gap-1.5" aria-label="Finishing">
                <span className="flex items-baseline gap-2 text-[13px] font-bold">Finishing<span className="text-[11.5px] font-medium text-muted-foreground">the same steps as Generate Video</span></span>
                <div className="grid grid-cols-2 gap-1.5">
                  <FinishTile label="Smoother motion (RIFE)" cost={cost(RIFE_SEC_PER_SEC)} on={fps === 36} disabled={!mp4}
                    why="MP4 only"
                    onChange={(on) => setFps(on ? 36 : settings.fps === 30 ? 30 : 24)} />
                  <FinishTile label="Upscale 1.5× (RTX)" cost={cost(UPSCALE_SEC_PER_SEC)} on={finish.upscale} disabled={!mp4 || height === 2160}
                    why={!mp4 ? 'MP4 only' : 'Not at 4K'}
                    onChange={(on) => setFinish((x) => ({ ...x, upscale: on }))} />
                  <FinishTile label="Sharpen" cost="free" on={finish.sharpen} onChange={(on) => setFinish((x) => ({ ...x, sharpen: on }))} />
                  <FinishTile label="Film grain" cost="free" on={finish.grain} onChange={(on) => setFinish((x) => ({ ...x, grain: on }))} />
                </div>
                <span className="text-[11.5px] text-muted-foreground">Finishing is not shown in the preview.</span>
              </section>
              <section className="flex flex-col gap-1.5">
                <span className="text-[13px] font-bold">Save to</span>
                <div className="grid grid-cols-2 gap-1.5 text-xs font-semibold">
                  <div className={cn('flex h-10 items-center gap-2.5 rounded-xl border border-border bg-card px-3', !gallery && 'text-muted-foreground')}><span className={cn('relative h-[18px] w-[30px] rounded-full', gallery ? 'bg-[#f5811e]' : 'bg-muted')}><span className={cn('absolute top-0.5 size-3.5 rounded-full', gallery ? 'right-0.5 bg-[#1a0e02]' : 'left-0.5 bg-muted-foreground')} /></span>{gallery ? 'The Gallery' : 'The Gallery lists no GIFs'}</div>
                  <button type="button" aria-pressed={downloading} disabled={!gallery} onClick={() => setDownload((v) => !v)} className="flex h-10 items-center gap-2.5 rounded-xl border border-border bg-card px-3 text-left disabled:cursor-default">
                    <span className={cn('relative h-[18px] w-[30px] rounded-full', downloading ? 'bg-[#f5811e]' : 'bg-muted')}><span className={cn('absolute top-0.5 size-3.5 rounded-full', downloading ? 'right-0.5 bg-[#1a0e02]' : 'left-0.5 bg-muted-foreground')} /></span>{gallery ? 'Also download it' : 'Download it'}
                  </button>
                </div>
                <span className="truncate font-mono text-[11px] text-muted-foreground">output/video/VideoEditing/{today()}/{name}.{EXPORT_EXT[format]}</span>
              </section>
            </>
          )}

          {lostPolls >= 3 && <p role="status" className="text-xs text-destructive">Lost contact with Raccoon, still trying…</p>}

          {job && job.status !== 'cancelled' && (
            <div className="flex flex-col gap-1.5 text-xs">
              <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-[#f5811e] transition-[width]" style={{ width: `${Math.round(job.progress * 100)}%` }} /></div>
              <span className={cn(job.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
                {job.status === 'running' ? job.stage ?? `Exporting… ${Math.round(job.progress * 100)}%${job.encoder === 'h264_nvenc' ? ' · on the graphics card' : ''}`
                  : job.status === 'done' ? `${/\.gif$/i.test(job.outputPath) ? 'Saved and downloaded' : 'Saved to the Gallery'}: ${job.outputPath.split(/[\\/]/).pop()}${loudnessNote(job.loudness)}`
                  : `The export failed: ${job.error ?? 'unknown error'}`}
              </span>
              {job.status === 'error' && job.detail && (
                <>
                  <button type="button" aria-expanded={showDetail} onClick={() => setShowDetail((v) => !v)} className="self-start text-muted-foreground underline">Details</button>
                  {showDetail && <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-2 font-mono text-[10.5px] text-muted-foreground">{job.detail}</pre>}
                </>
              )}
            </div>
          )}

          {!otherShape && (
            <div className="flex items-center gap-3 border-t border-border pt-3">
              {tooBig
                ? <span role="alert" className="text-[11.5px] text-destructive">{tooBig}</span>
                : <span className="font-mono text-xs">≈ {est.mb} MB · ≈ {est.sec < 120 ? `${est.sec} s` : `${Math.round(est.sec / 60)} min`}</span>}
              {!tooBig && nvenc && mp4 && <span className="text-[11.5px] text-muted-foreground">Encodes on the graphics card (NVENC)</span>}
              {running
                ? <Button variant="outline" className="ml-auto" onClick={() => void cancel()}>Cancel</Button>
                : <Button variant="outline" className="ml-auto" onClick={() => onOpenChange(false)}>Close</Button>}
              <Button disabled={running || starting || durationSec <= 0 || !!tooBig} onClick={() => void start()}><Download data-icon="inline-start" />Export</Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
