'use client'

import { cn } from '@/lib/utils'
import type { MovieClip, TitleFont, TitlePlace, TitleSpec } from '@/types/movie'
import { DEFAULT_TITLE } from '@/lib/video-edit/title'
import { useEditorActions } from '../editor-actions'
import { SectionTitle } from '../sound/SoundSection'

const FONTS: { id: TitleFont; name: string; className: string }[] = [
  { id: 'display', name: 'Display', className: 'font-heading italic font-bold' },
  { id: 'body', name: 'Plain', className: 'font-sans font-bold' },
  { id: 'mono', name: 'Typewriter', className: 'font-mono font-semibold' },
]
const EDGES: { id: TitleSpec['edge']; name: string }[] = [{ id: 'shadow', name: 'Shadow' }, { id: 'outline', name: 'Outline' }, { id: 'none', name: 'None' }]
const PLACES: TitlePlace[] = ['top-left', 'top', 'top-right', 'left', 'middle', 'right', 'bottom-left', 'bottom', 'bottom-right']
const COLOURS = ['#ffffff', '#ffe3c4', '#ffd23f', '#f5811e', '#ff5c5c', '#8fb0f0', '#111111']
const lit = 'border-primary/60 bg-primary/10 text-primary'
const off = 'border-border bg-card text-foreground/85'
const placeName = (p: TitlePlace) => p.replace('-', ' ')

/**
 * A title's words and look (board "Advanced": the Text track's clip in the inspector), everything visible: the words,
 * the font, its size, colour and edge, where it sits (9 places inside the title-safe area) and its fades. A typing run
 * or a slider drag is one undo step.
 */
export default function TextSection({ clip, locked }: { clip: MovieClip; locked: boolean }) {
  const actions = useEditorActions()
  const spec = clip.title ?? DEFAULT_TITLE
  const set = (patch: Partial<TitleSpec>, gesture?: string) => actions.setTitle(clip.id, patch, gesture ?? null)
  const fade = (key: 'fadeInSec' | 'fadeOutSec', v: number) =>
    actions.setClipSound(clip.id, { [key]: Math.max(0, Math.min(2, Math.min(v, (clip.outSec - clip.inSec) / 2))) })

  return (
    <section className={cn('flex flex-col gap-2.5', locked && 'pointer-events-none opacity-50')} aria-label="Text">
      <SectionTitle aside="a title over the video">Text</SectionTitle>
      <textarea aria-label="Title text" rows={2} value={spec.text}
        onChange={(e) => set({ text: e.target.value }, `title-text:${clip.id}`)} onBlur={actions.endGesture}
        className="resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm" />

      <div role="group" aria-label="Font" className="grid grid-cols-3 gap-1.5">
        {FONTS.map((f) => (
          <button key={f.id} type="button" aria-pressed={spec.font === f.id} onClick={() => set({ font: f.id })}
            className={cn('h-8 rounded-lg border text-xs', f.className, spec.font === f.id ? lit : off)}>{f.name}</button>
        ))}
      </div>

      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="w-12">Size</span>
        <input type="range" min={3} max={25} step={0.5} value={spec.size} aria-label="Size"
          onChange={(e) => set({ size: Number(e.target.value) }, `title-size:${clip.id}`)} onPointerUp={actions.endGesture}
          className="flex-1 accent-[#f5811e]" />
        <span className="w-10 text-right font-mono text-foreground/85">{spec.size}%</span>
      </label>

      <div className="flex items-center gap-1.5" role="group" aria-label="Colour">
        {COLOURS.map((c) => (
          <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={spec.color.toLowerCase() === c} onClick={() => set({ color: c })}
            className={cn('size-6 rounded-full border-2', spec.color.toLowerCase() === c ? 'border-[#f5811e]' : 'border-border')} style={{ background: c }} />
        ))}
        <input type="color" aria-label="Another colour" value={spec.color} onChange={(e) => set({ color: e.target.value }, `title-colour:${clip.id}`)}
          onBlur={actions.endGesture} className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent" />
      </div>

      <div role="group" aria-label="Edge" className="grid grid-cols-3 gap-1.5">
        {EDGES.map((e) => (
          <button key={e.id} type="button" aria-pressed={spec.edge === e.id} onClick={() => set({ edge: e.id })}
            className={cn('h-8 rounded-lg border text-xs font-semibold', spec.edge === e.id ? lit : off)}>{e.name}</button>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <label className="flex items-center gap-2">
            <input type="checkbox" role="switch" aria-label="Box behind" className="size-4 accent-[#f5811e]" checked={!!spec.box}
              onChange={(e) => set({ box: e.target.checked ? { color: '#000000', opacity: 0.6 } : undefined })} />
            Box behind
          </label>
          {spec.box && (
            <>
              <input type="color" aria-label="Box colour" value={spec.box.color} onChange={(e) => set({ box: { ...spec.box!, color: e.target.value } }, `title-box-colour:${clip.id}`)}
                onBlur={actions.endGesture} className="ml-auto h-6 w-8 cursor-pointer rounded border border-border bg-transparent" />
              <input type="range" aria-label="Box opacity" min={0.1} max={1} step={0.05} value={spec.box.opacity}
                onChange={(e) => set({ box: { ...spec.box!, opacity: Number(e.target.value) } }, `title-box-opacity:${clip.id}`)}
                onPointerUp={actions.endGesture} className="w-24 accent-[#f5811e]" />
            </>
          )}
        </div>
        {spec.at && <span className="text-[11px] text-muted-foreground">Placed by hand on the monitor: pick a place to put it back.</span>}
      </div>

      <div className="flex items-start gap-3">
        <div role="group" aria-label="Place" className="grid w-[96px] grid-cols-3 gap-1 rounded-lg border border-border bg-background p-1">
          {PLACES.map((p) => (
            <button key={p} type="button" aria-label={`Place: ${placeName(p)}`} aria-pressed={spec.place === p && !spec.at} onClick={() => set({ place: p, at: undefined })}
              className={cn('h-6 rounded border', spec.place === p && !spec.at ? 'border-primary bg-primary/30' : 'border-border/60 bg-card hover:bg-muted')} />
          ))}
        </div>
        <div className="flex flex-1 flex-col gap-1.5 text-xs text-muted-foreground">
          {(['fadeInSec', 'fadeOutSec'] as const).map((k) => (
            <label key={k} className="flex items-center justify-between gap-2">
              {k === 'fadeInSec' ? 'Fade in' : 'Fade out'}
              <span className="flex items-center gap-1">
                <input type="number" min={0} max={2} step={0.1} value={Number((clip[k] ?? 0).toFixed(2))} aria-label={k === 'fadeInSec' ? 'Fade in' : 'Fade out'}
                  onChange={(e) => fade(k, Number(e.target.value))} className="h-7 w-16 rounded border border-border bg-background px-1.5 text-right font-mono text-foreground" />
                s
              </span>
            </label>
          ))}
        </div>
      </div>
    </section>
  )
}
