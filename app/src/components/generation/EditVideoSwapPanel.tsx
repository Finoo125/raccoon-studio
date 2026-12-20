'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, ScanFace, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { v4 as uuidv4 } from 'uuid'
import { useEngineReady } from '@/lib/comfyui/engine-ready'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { listFaceModels } from '@/lib/generation/face-models'
import { inputViewUrl, uploadImageBlob } from '@/lib/generation/upload'
import { swapCapabilities, useVideoFaceSwap, type SwapCapabilities } from '@/lib/generation/useVideoFaceSwap'
import { editSourceRef } from '@/lib/video/edit-source'
import { playerTime } from '@/lib/video/edit-player'
import { EDIT_SWAP_DEFAULTS, MAX_SWAP_CHARACTERS, editSwapModel, sharpenModel, VIDEO_SWAP_FILE_NODE } from '@/lib/workflows/video-face-swap'
import { swapFacesFor } from '@/lib/workflows/video-edit-tasks'
import type { EditSwapFace, EditSwapTune } from '@/types/video-workflow'
import { useVideoForm } from './video-form-context'
import { FieldLabel, GroupHeader } from './VideoFormPanels'

// Sentinels, not empty strings: the Select throws on `value=""` (it means "nothing selected"), and Don't swap IS a pick.
const SKIP = '__skip__'
const UPLOAD = '__upload__'
const PHOTO_PREFIX = /^swapface-[0-9a-f-]{36}-/

function Slider({ label, value, min, max, step, shown, disabled, onChange }: {
  label: string; value: number; min: number; max: number; step: number; shown: string; disabled?: boolean; onChange: (v: number) => void
}) {
  return (
    <label className={`block space-y-0.5 text-xs ${disabled ? 'opacity-50' : ''}`}>
      <span className="flex justify-between text-muted-foreground">
        <span>{label}</span><span className="font-mono tabular-nums">{shown}</span>
      </span>
      <input
        type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-label={label}
        // Rounded: a range's value is min + n × step, which can land a hair off the decimal the default is written as.
        onChange={(e) => onChange(Math.round(Number(e.target.value) * 100) / 100)}
        className="w-full accent-primary"
      />
    </label>
  )
}

/** One name per clip (djb2 of its reference), so every Find overwrites the last full-size frame instead of adding one. */
const clipKey = (clip: string) => {
  let h = 5381
  for (let i = 0; i < clip.length; i++) h = ((h * 33) ^ clip.charCodeAt(i)) >>> 0
  return h.toString(16)
}

/**
 * Edit Video's Swap face task (spec 2026-12-01, The panel): the faces found on the player's frame and who replaces
 * each, where the original face stays, and (Advanced) the swap's own settings. Simple shows the faces and the two
 * checkboxes.
 */
export function SwapFaceFields() {
  const { params, setParams, simple } = useVideoForm()
  const { detectFacesInPicture } = useVideoFaceSwap()
  const [caps, setCaps] = useState<SwapCapabilities | null>(null)
  const [faceModels, setFaceModels] = useState<string[]>([])
  const [finding, setFinding] = useState(false)
  /** The crop (`reference`) whose row an "Upload a photo…" pick is filling, so one file input serves every row. */
  const [uploadingFor, setUploadingFor] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const engineReady = useEngineReady()
  useEffect(() => {
    if (!engineReady) return
    let alive = true
    void Promise.all([swapCapabilities(VIDEO_SWAP_FILE_NODE), listFaceModels()]).then(([c, models]) => {
      if (!alive) return
      setCaps(c)
      setFaceModels(models ?? [])
    })
    return () => { alive = false }
  }, [engineReady])

  const faces = swapFacesFor(params)
  const keep = { covered: params.editSwapKeep?.covered ?? true, turned: params.editSwapKeep?.turned ?? true }
  const tune = params.editSwapTune ?? {}
  const d = EDIT_SWAP_DEFAULTS

  /** The faces of the clip being edited, changed; faces found on another clip are dropped. */
  const writeFaces = (change: (faces: EditSwapFace[]) => EditSwapFace[]) =>
    setParams((p) => (p.editSource ? { ...p, editSwapFaces: { clip: p.editSource, faces: change(swapFacesFor(p)) } } : p))
  const writeFace = (index: number, face: EditSwapFace) => writeFaces((all) => all.map((f, i) => (i === index ? face : f)))

  const setKeep = (key: 'covered' | 'turned', on: boolean) =>
    setParams((p) => ({ ...p, editSwapKeep: { covered: p.editSwapKeep?.covered ?? true, turned: p.editSwapKeep?.turned ?? true, [key]: on } }))

  /** A setting at its default leaves the key out, so an untouched panel stores no `editSwapTune` at all. */
  const setTune = <K extends keyof EditSwapTune>(key: K, value: EditSwapTune[K] | undefined) =>
    setParams((p) => {
      const next: EditSwapTune = { ...p.editSwapTune }
      if (value === undefined || value === (d as Partial<EditSwapTune>)[key]) delete next[key]
      else next[key] = value
      return { ...p, editSwapTune: Object.keys(next).length ? next : undefined }
    })

  const find = async () => {
    const clip = params.editSource
    if (!clip) return
    const seconds = playerTime()
    if (seconds === null) {
      toast('Play or pause the clip on the frame you want first')
      return
    }
    setFinding(true)
    try {
      // The frame from the file at the player's time (as the swap decodes it), never the player's own pixels.
      const res = await fetch('/api/video/frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...editSourceRef(clip), seconds }),
      })
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`)
      const frame = await uploadImageBlob(await res.blob(), `swapframe-${clipKey(clip)}.png`)
      // A fresh stem per Find, so the crops an earlier swap used are never overwritten (Tweak loads them).
      const found = await detectFacesInPicture(frame, `swapref_${uuidv4().slice(0, 8)}`)
      if (!found.length) {
        toast('No faces found in this frame')
        return
      }
      setParams((p) => {
        if (p.editSource !== clip) return p
        const have = swapFacesFor(p)
        const add = found.slice(0, Math.max(MAX_SWAP_CHARACTERS - have.length, 0)).map((f) => ({ reference: f.filename }))
        return { ...p, editSwapFaces: { clip, faces: [...have, ...add] } }
      })
    } catch (e) {
      toast.error(`Face detection failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setFinding(false)
    }
  }

  const assign = (index: number, value: string) => {
    if (value === UPLOAD) {
      setUploadingFor(faces[index].reference)
      fileRef.current?.click()
      return
    }
    const { reference, sourceImage } = faces[index]
    writeFace(index, value === SKIP ? { reference } : value === sourceImage ? { reference, sourceImage } : { reference, faceModel: value })
  }

  const onPhoto = async (file: File | undefined) => {
    const ref = uploadingFor
    setUploadingFor(null)
    if (!file || ref === null) return
    try {
      // A unique name, so a later upload of the same file name never replaces the photo this swap (or Tweak) uses.
      const name = await uploadImageBlob(file, `swapface-${uuidv4()}-${file.name}`)
      // By crop, not row index: a row removed while this uploaded would shift the rows. A removed row drops the photo.
      writeFaces((all) => all.map((f) => (f.reference === ref ? { reference: f.reference, sourceImage: name } : f)))
    } catch (e) {
      toast.error(`Upload failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  if (caps && !caps.available) {
    return (
      <p className="text-xs text-muted-foreground">
        The face-swap node isn&apos;t loaded. Check ComfyUI&apos;s startup log for a RaccoonSwapNodes import error, then
        restart it.
      </p>
    )
  }

  const swapModels = caps?.swapModels ?? []
  const defaultModel = editSwapModel(swapModels)
  // A stored model whose file is gone shows the default, never a raw value the list does not hold.
  const model = tune.swapModel && swapModels.includes(tune.swapModel) ? tune.swapModel : defaultModel
  const hasOccluder = (caps?.occluders.length ?? 0) > 0
  const canSharpen = !!sharpenModel(caps?.restorers)
  const sharpHint = !caps ? '' : caps.restorers === null ? ' — restart ComfyUI to use it'
    : !canSharpen ? ' — needs GPEN-BFR-1024 from the Models page' : " — matches the face to the video's own sharpness; a little slower"

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <GroupHeader>Faces</GroupHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            disabled={finding || !params.editSource || faces.length >= MAX_SWAP_CHARACTERS}
            onClick={() => void find()}
          >
            {finding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanFace className="h-3.5 w-3.5" />}
            Find faces in this frame
          </Button>
          <span className="text-[11px] text-muted-foreground">Uses the frame the player is on.</span>
        </div>
        {faces.map((f, i) => {
          const value = f.faceModel ?? f.sourceImage ?? SKIP
          // A saved model ComfyUI no longer lists still shows as itself, not as a raw value.
          const models = f.faceModel && !faceModels.includes(f.faceModel) ? [f.faceModel, ...faceModels] : faceModels
          const photo = f.sourceImage?.replace(PHOTO_PREFIX, '')
          // Base UI's Select shows the raw value when closed unless it gets `items`.
          const items: Record<string, string> = {
            [SKIP]: "Don't swap", ...Object.fromEntries(models.map((m) => [m, m])),
            ...(f.sourceImage ? { [f.sourceImage]: photo! } : {}), [UPLOAD]: 'Upload a photo…',
          }
          return (
            <div key={f.reference} className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a crop in ComfyUI's input folder */}
              <img src={inputViewUrl(f.reference)} alt={`Face ${i + 1}`} className="size-12 shrink-0 rounded-md object-cover" />
              <span className="text-xs text-muted-foreground">replace with</span>
              <Select value={value} items={items} onValueChange={(v) => { if (v !== null) assign(i, v) }}>
                <SelectTrigger className="h-8 min-w-0 flex-1 text-xs" aria-label={`Face ${i + 1}: replace with`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={SKIP}>Don&apos;t swap</SelectItem>
                  {f.sourceImage && <SelectItem value={f.sourceImage}>{photo}</SelectItem>}
                  {models.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                  <SelectItem value={UPLOAD}><Upload className="mr-1 inline size-3.5" />Upload a photo…</SelectItem>
                </SelectContent>
              </Select>
              {/* Not in the brief: without it, finding the same frame twice fills the four rows for good. */}
              <Button
                size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Remove face ${i + 1}`} title="Remove this face"
                onClick={() => writeFaces((all) => all.filter((_, j) => j !== i))}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          )
        })}
        {faces.length >= MAX_SWAP_CHARACTERS && (
          <p className="text-[11px] text-muted-foreground">{MAX_SWAP_CHARACTERS} faces is the limit for one pass.</p>
        )}
      </div>

      <div className="space-y-2">
        <GroupHeader>Keep the original face when</GroupHeader>
        <div className="grid grid-cols-2 items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" className="accent-primary" checked={keep.covered} onChange={(e) => setKeep('covered', e.target.checked)} />
            something covers it
          </label>
          {!simple ? (
            <Slider
              label="sureness" min={0.3} max={0.95} step={0.05} disabled={!keep.covered}
              value={tune.coveredScore ?? d.coveredScore} shown={(tune.coveredScore ?? d.coveredScore).toFixed(2)}
              onChange={(v) => setTune('coveredScore', v)}
            />
          ) : <span />}
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" className="accent-primary" checked={keep.turned} onChange={(e) => setKeep('turned', e.target.checked)} />
            the head turns past
          </label>
          {!simple ? (
            <Slider
              label="angle" min={15} max={80} step={1} disabled={!keep.turned}
              value={tune.turnedDegrees ?? d.turnedDegrees} shown={`${tune.turnedDegrees ?? d.turnedDegrees}°`}
              onChange={(v) => setTune('turnedDegrees', v)}
            />
          ) : <span />}
          {!simple && (
            <>
              <span className="text-xs text-muted-foreground">Fade between swapped and original</span>
              <Slider
                label="fade" min={0} max={1} step={0.05} disabled={!keep.covered && !keep.turned}
                value={tune.fadeSeconds ?? d.fadeSeconds} shown={`${(tune.fadeSeconds ?? d.fadeSeconds).toFixed(2)} s`}
                onChange={(v) => setTune('fadeSeconds', v)}
              />
            </>
          )}
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox" className="accent-primary" disabled={!canSharpen}
          checked={!!tune.sharper && canSharpen}
          onChange={(e) => setTune('sharper', e.target.checked)}
        />
        Sharper face
        <span className="text-muted-foreground">{sharpHint}</span>
      </label>

      {!simple && (
        <div className="space-y-2">
          <GroupHeader>Swap</GroupHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <FieldLabel>Model</FieldLabel>
              <Select
                value={model ?? ''}
                items={Object.fromEntries(swapModels.map((m) => [m, m.replace(/\.onnx$/, '')]))}
                onValueChange={(v) => { if (v !== null) setTune('swapModel', v === defaultModel ? undefined : v) }}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="Swap model"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {swapModels.map((m) => <SelectItem key={m} value={m}>{m.replace(/\.onnx$/, '')}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <FieldLabel>Detail</FieldLabel>
              <Select
                value={tune.pixelBoost ?? d.pixelBoost}
                items={{ '512x512': '512 — fastest', '768x768': '768', '1024x1024': '1024 — slowest' }}
                onValueChange={(v) => { if (v !== null) setTune('pixelBoost', v as EditSwapTune['pixelBoost']) }}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="Detail"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="512x512">512 — fastest</SelectItem>
                  <SelectItem value="768x768">768</SelectItem>
                  <SelectItem value="1024x1024">1024 — slowest</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox" className="accent-primary" disabled={!hasOccluder}
              checked={tune.occlusion !== false && hasOccluder}
              onChange={(e) => setTune('occlusion', e.target.checked)}
            />
            Handle objects in front
            {!hasOccluder && <span className="text-muted-foreground">— needs the occlusion model from the Models page</span>}
          </label>
          <div className="grid grid-cols-3 gap-3">
            <Slider
              label="Strength" min={0} max={1} step={0.05}
              value={tune.identity ?? d.identity} shown={(tune.identity ?? d.identity).toFixed(2)}
              onChange={(v) => setTune('identity', v)}
            />
            <Slider
              label="Match strictness" min={0} max={0.9} step={0.05}
              value={tune.matchThreshold ?? d.matchThreshold} shown={(tune.matchThreshold ?? d.matchThreshold).toFixed(2)}
              onChange={(v) => setTune('matchThreshold', v)}
            />
            <Slider
              label="Smooth jitter" min={0} max={0.9} step={0.05}
              value={tune.smooth ?? d.smooth} shown={(tune.smooth ?? d.smooth).toFixed(2)}
              onChange={(v) => setTune('smooth', v)}
            />
          </div>
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void onPhoto(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </div>
  )
}
