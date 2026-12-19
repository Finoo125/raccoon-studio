'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ClipboardCopy, ClipboardPaste, Loader2, RotateCcw, Save, ScanEye, SplitSquareHorizontal, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ToneCurveField } from '@/components/photo-edit/ToneCurveEditor'
import type { ClipGrade, MovieClip } from '@/types/movie'
import { saveUserPreset } from '@/lib/photo-edit/user-presets'
import { defaultGrade, lookPresetFrom } from '@/lib/video-edit/grade'
import { clipAtTime } from '@/lib/video-edit/timeline'
import { buildPlan } from '@/lib/video-edit/plan'
import { titlePngs } from '../title-png'
import { scopeBox } from '@/lib/video-edit/scopes'
import { useEditorGetState, useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { projectFromModel } from '../editor-state'
import ProgramMonitor from '../ProgramMonitor'
import Scopes from './Scopes'
import { useScopes, type PixelReader } from './useScopes'
import { UNREACHABLE } from './LookSection'
import ClipStrip from './ClipStrip'
import WheelsPanel from './WheelsPanel'
import MixerPanel from './MixerPanel'
import { LutRow } from './LookSection'

/** Board "Colour": a full-width view of the editor for one clip's grade. Every change lands on every frame of it. */
export default function ColourWorkspace() {
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const model = useEditorStore((s) => s.editorModel)
  const selectedIds = useEditorStore((s) => s.session.selectedClipIds)
  const playhead = useEditorStore((s) => s.session.playheadSec)
  const split = useEditorStore((s) => s.session.split)
  const clipboard = useEditorStore((s) => s.session.gradeClipboard)
  const clips = model.tracks.find((t) => t.kind === 'video')?.clips ?? []
  const clip: MovieClip | undefined = clips.find((c) => selectedIds.includes(c.id)) ?? clipAtTime(projectFromModel(model), playhead) ?? clips[0]
  const [picking, setPicking] = useState(false)
  const [naming, setNaming] = useState(false)
  const [checking, setChecking] = useState(false)
  // Any edit makes the exported frame stale (its grade, or a neighbour inside a transition).
  useEffect(() => { actions.setCheckFrame(null) }, [model.tracks, model.settings]) // eslint-disable-line react-hooks/exhaustive-deps -- actions are stable
  const readRef = useRef<PixelReader | null>(null)

  // What the scopes read: the picture on screen (the clip at the playhead, turned as it plays, never its bars), and only
  // the After side while Before/After is on. In output pixels; the selected clip may be another one.
  const W = model.settings.width
  const box = scopeBox(buildPlan(projectFromModel(model)), Math.round(playhead * model.settings.fps))
  const scopes = useScopes(readRef, box, split, W)

  if (!clip) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        Add a clip to grade it.
        <Button variant="outline" onClick={() => actions.setView('edit')}><ArrowLeft data-icon="inline-start" />Timeline</Button>
      </div>
    )
  }
  const index = clips.findIndex((c) => c.id === clip.id) + 1
  const asset = model.assets.find((a) => a.id === clip.assetId)
  const g = clip.grade ?? defaultGrade()

  const pick = (c: MovieClip) => {
    if (!picking) { actions.selectClips([c.id]); actions.setPlayhead(c.startSec + 0.01); return }
    setPicking(false)
    if (c.id === clip.id) return
    void (async () => {
      const res = await fetch(`/api/movies/${model.projectId}/match`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project: projectFromModel(getState().editorModel), referenceClipId: c.id, clipIds: [clip.id] }),
      }).catch(() => null)
      if (!res) { toast.error(UNREACHABLE); return }
      const data = (await res.json().catch(() => ({}))) as { matches?: Record<string, ClipGrade['match']>; error?: string }
      const match = data.matches?.[clip.id]
      if (!res.ok || !match) { toast.error(data.error ?? 'The colours could not be matched'); return }
      actions.setGrade([clip.id], (x) => ({ ...x, match }))
      toast.success(`Matched to clip ${clips.findIndex((x) => x.id === c.id) + 1}`)
    })()
  }
  const saveLook = (name: string) => {
    const n = name.trim()
    if (!n) return
    saveUserPreset(lookPresetFrom(n, g))
    setNaming(false)
    toast.success(`Saved look “${n}”`)
  }
  /** Check this frame: the export's own ffmpeg renders the frame on screen, shown left of the split as "Export". */
  const checkThisFrame = async () => {
    const st = getState()
    const frame = Math.round(st.session.playheadSec * st.editorModel.settings.fps)
    setChecking(true)
    try {
      const project = projectFromModel(st.editorModel)
      const titles = await titlePngs(buildPlan(project), project.settings.width, project.settings.height)
      const res = await fetch(`/api/movies/${model.projectId}/frame`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, frame, titles }),
      }).catch(() => null)
      if (!res) { toast.error(UNREACHABLE); return }
      if (!res.ok) { toast.error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'The frame could not be rendered'); return }
      const blob = await res.blob()
      // An answer for a project edited since, or a workspace left since, shows a frame that no longer exists.
      const now = getState()
      if (now.session.view !== 'colour' || now.editorModel.tracks !== st.editorModel.tracks || now.editorModel.settings !== st.editorModel.settings) return
      const url = URL.createObjectURL(blob)
      if (getState().session.split === null) actions.setSplit(0.5)
      actions.setCheckFrame({ frame, url })
    } finally { setChecking(false) }
  }
  const back = () => { actions.setSplit(null); actions.setCheckFrame(null); actions.setView('edit') }

  return (
    <section aria-label="Colour workspace" className="flex h-full flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/40 px-3 py-2">
        <Button variant="outline" size="sm" onClick={back}><ArrowLeft data-icon="inline-start" />Timeline</Button>
        <span className="font-heading text-lg font-bold italic">COLOUR</span>
        <span className="truncate text-xs text-muted-foreground">Clip {index} · {asset?.filename.replace(/\.[^.]+$/, '') ?? 'Missing'} · changes show on every frame of the clip</span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="sm" aria-pressed={split !== null} onClick={() => actions.setSplit(split === null ? 0.5 : null)}><SplitSquareHorizontal data-icon="inline-start" />Before / After</Button>
          <Button variant="outline" size="sm" disabled={checking} onClick={() => void checkThisFrame()} title="Render this frame the way the export will, and show it left of the split">
            {checking ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <ScanEye data-icon="inline-start" />}Check this frame</Button>
          <Button variant="outline" size="sm" onClick={() => { actions.copyGrade(clip.id); toast.success('Grade copied') }}><ClipboardCopy data-icon="inline-start" />Copy grade</Button>
          <Button variant="outline" size="sm" disabled={!clipboard} onClick={() => actions.pasteGrade([clip.id])}><ClipboardPaste data-icon="inline-start" />Paste grade</Button>
          <Button variant="outline" size="sm" aria-pressed={picking} disabled={clips.length < 2} onClick={() => setPicking((v) => !v)}><Wand2 data-icon="inline-start" />Match to clip…</Button>
          {naming ? (
            <input autoFocus aria-label="Look name" placeholder="Name this look" className="h-8 w-36 rounded-md border border-border bg-transparent px-2 text-xs"
              onKeyDown={(e) => { if (e.key === 'Enter') saveLook(e.currentTarget.value); if (e.key === 'Escape') setNaming(false) }} onBlur={() => setNaming(false)} />
          ) : (
            <Button variant="outline" size="sm" onClick={() => setNaming(true)}><Save data-icon="inline-start" />Save as look</Button>
          )}
          <Button variant="outline" size="sm" onClick={() => actions.resetGrade([clip.id])}><RotateCcw data-icon="inline-start" />Reset</Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1"><ProgramMonitor readRef={readRef} /></div>
          <div className="grid shrink-0 grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-4 border-t border-border bg-card/40 p-3">
            <Scopes data={scopes} />
            <ClipStrip clips={clips} assets={model.assets} current={clip} picking={picking} onPick={pick} />
          </div>
        </div>
        <aside aria-label="Grade" className="flex w-[400px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-border bg-card/40 p-3.5">
          <WheelsPanel clip={clip} />
          <section aria-label="Tone curve" className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[13px] font-bold"><span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />Tone curve</div>
            <ToneCurveField curve={g.curve} onEnd={actions.endGesture}
              onChange={(channel, points) => actions.setGrade([clip.id], (x) => ({ ...x, curve: { ...x.curve, [channel]: points } }), `curve:${channel}`)} />
          </section>
          <MixerPanel clip={clip} />
          <section aria-label="LUT" className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[13px] font-bold"><span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />LUT</div>
            <LutRow clip={clip} />
          </section>
        </aside>
      </div>
    </section>
  )
}
