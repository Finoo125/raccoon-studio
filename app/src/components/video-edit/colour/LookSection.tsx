'use client'

import { useEffect, useRef, useState } from 'react'
import { FileUp, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { LookStrip } from '@/components/photo-edit/FilterStrip'
import SliderRow from '@/components/photo-edit/SliderRow'
import type { ClipGrade, MovieAsset, MovieClip } from '@/types/movie'
import { PRESETS } from '@/lib/photo-edit/presets'
import { defaultGrade, fromUserLook, lookPresetFrom } from '@/lib/video-edit/grade'
import { useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { assetThumbUrl } from '../media'

/** A picture as a bitmap for the look thumbnails (null while loading or when there is none). */
export function useBitmap(url: string | null): ImageBitmap | null {
  const [bmp, setBmp] = useState<ImageBitmap | null>(null)
  useEffect(() => {
    if (!url) return
    let live = true
    void fetch(url).then((r) => r.blob()).then((b) => createImageBitmap(b)).then((b) => { if (live) setBmp(b); else b.close() }, () => {})
    return () => { live = false }
  }, [url])
  return url ? bmp : null
}

/** "Teal & Orange · 70%"; null for no look. */
export function lookTitle(g: ClipGrade | undefined): string | null {
  if (!g || g.look.id === 'original') return null
  const name = PRESETS.find((p) => p.id === g.look.id)?.name ?? 'Look'
  return `${name} · ${Math.round(g.look.intensity * 100)}%`
}

/** What a colour action says when the request never reached the server (it stopped, or the network dropped). */
export const UNREACHABLE = 'Raccoon could not be reached. Try again.'

// Saved looks: `lookPresetFrom` / `fromUserLook` (lib/video-edit/grade); Simple's toolbar imports it from here.
export { fromUserLook }

/** An imported LUT (.cube) on this clip: load one, or its name, strength and Remove. Inspector and Colour workspace. */
export function LutRow({ clip }: { clip: MovieClip }) {
  const actions = useEditorActions()
  const projectId = useEditorStore((s) => s.editorModel.projectId)
  const file = useRef<HTMLInputElement>(null)
  const g = clip.grade ?? defaultGrade()
  const set = (fn: (g: ClipGrade) => ClipGrade, gesture?: string) => actions.setGrade([clip.id], fn, gesture)

  const loadLut = async (f: File) => {
    const body = new FormData()
    body.append('file', f)
    const res = await fetch(`/api/movies/${projectId}/lut`, { method: 'POST', body }).catch(() => null)
    if (!res) { toast.error(UNREACHABLE); return }
    const data = (await res.json().catch(() => ({}))) as { file?: string; name?: string; error?: string }
    if (!res.ok || !data.file) { toast.error(data.error ?? 'The LUT could not be loaded'); return }
    set((x) => ({ ...x, lut: { file: data.file!, name: data.name ?? data.file!, strength: 1 } }))
  }

  return g.lut ? (
    <div className="flex flex-col gap-1 rounded-lg border border-border px-2.5 py-1.5">
      <div className="flex items-center gap-2 text-xs"><span className="truncate font-semibold">{g.lut.name}.cube</span>
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Remove the LUT" onClick={() => set(({ lut: _l, ...x }) => x)}><X /></Button>
      </div>
      <SliderRow label="LUT strength" value={Math.round(g.lut.strength * 100)} min={0} max={100}
        onChange={(v) => set((x) => ({ ...x, lut: x.lut && { ...x.lut, strength: v / 100 } }), 'lut-strength')} onEnd={actions.endGesture} />
    </div>
  ) : (
    <>
      <Button variant="outline" onClick={() => file.current?.click()}><FileUp data-icon="inline-start" />Load a LUT (.cube)</Button>
      <input ref={file} type="file" accept=".cube" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadLut(f) }} />
    </>
  )
}

/** Board "Advanced", inspector: the look, its strength, an imported LUT, and "Use on every clip". */
export default function LookSection({ clip, asset, locked }: { clip: MovieClip; asset: MovieAsset | null | undefined; locked: boolean }) {
  const actions = useEditorActions()
  const source = useBitmap(asset && !asset.offline ? assetThumbUrl(asset) : null)
  const g = clip.grade ?? defaultGrade()
  const set = (fn: (g: ClipGrade) => ClipGrade, gesture?: string) => actions.setGrade([clip.id], fn, gesture)

  return (
    <section className="flex flex-col gap-2" aria-label="Look">
      <div className="flex items-center gap-2 text-[13px] font-bold">
        <span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />Look
        {lookTitle(clip.grade) && <span className="ml-auto text-[11px] font-medium text-primary">{lookTitle(clip.grade)}</span>}
      </div>
      <fieldset disabled={locked} className="contents">
        <LookStrip
          source={source} selectedId={g.look.id} intensity={g.look.intensity}
          onSelect={(id) => set((x) => ({ ...x, look: { id, intensity: 1 } }))}
          onIntensity={(v) => set((x) => ({ ...x, look: { ...x.look, intensity: v } }), 'look-strength')}
          onApplyUser={(p) => set((x) => fromUserLook(x, p))}
          makePreset={(name) => lookPresetFrom(name, g)}
          onEnd={actions.endGesture}
        />
        <LutRow clip={clip} />
        <Button variant="outline" onClick={() => actions.gradeAll(clip.id)}>Use on every clip</Button>
      </fieldset>
    </section>
  )
}
