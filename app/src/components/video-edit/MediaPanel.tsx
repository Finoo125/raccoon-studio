'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Film, Images, Music, Plus, RefreshCw, ScanFace, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { MovieAsset } from '@/types/movie'
import FaceSwapDialog from '@/components/video/FaceSwapDialog'
import { useEditorStore, useEditorStoreApi } from './editor-store'
import { selectAssets, selectTracks } from './editor-selectors'
import { useEditorActions } from './editor-actions'
import { DND_ASSET, DND_GALLERY, assetThumbUrl, formatSec, importFile, importGalleryPath } from './media'

interface GalleryVideo { filename: string; path: string; relPath: string; url: string; sizeBytes: number; modifiedAt: string }
type Chip = 'all' | 'clips' | 'pictures' | 'sound'
const CHIP_KIND: Record<Exclude<Chip, 'all'>, MovieAsset['kind']> = { clips: 'video', pictures: 'image', sound: 'audio' }

/** The project's media (clips, pictures, sound) and the Gallery to add more from. Board "Advanced", left column. */
export default function MediaPanel({ projectId }: { projectId: string }) {
  const assets = useEditorStore(selectAssets)
  const tracks = useEditorStore(selectTracks)
  const actions = useEditorActions()
  const api = useEditorStoreApi()
  const [chip, setChip] = useState<Chip>('all')
  const [gallery, setGallery] = useState<GalleryVideo[] | null>(null)
  const [showGallery, setShowGallery] = useState(false)
  const [galleryKey, setGalleryKey] = useState(0)
  const [swapping, setSwapping] = useState<GalleryVideo | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!showGallery) return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/movies/gallery-videos', { cache: 'no-store' })
        const data = (await res.json()) as { videos: GalleryVideo[] }
        if (!cancelled) setGallery(data.videos)
      } catch {
        toast.error('Could not load the Gallery’s clips')
        if (!cancelled) setGallery([])
      }
    })()
    return () => { cancelled = true }
  }, [showGallery, galleryKey])

  const used = new Set(tracks.flatMap((t) => t.clips.map((c) => c.assetId)))
  const counts = { all: assets.length, clips: 0, pictures: 0, sound: 0 }
  for (const a of assets) counts[a.kind === 'video' ? 'clips' : a.kind === 'image' ? 'pictures' : 'sound']++
  const shown = chip === 'all' ? assets : assets.filter((a) => a.kind === CHIP_KIND[chip])
  const appendToVideo = (assetId: string) => {
    const end = tracks.find((t) => t.kind === 'video')?.clips.length ?? 0
    if (!actions.insertAssets([assetId], end)) toast.error('This can’t go on the video track')
  }

  const importFiles = async (files: File[]) => {
    for (const file of files) {
      try {
        actions.addAsset(await importFile(projectId, file))
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Could not import ${file.name}`)
      }
    }
  }

  return (
    <div
      className={cn('flex h-full flex-col gap-2.5 p-3', dragOver && 'ring-2 ring-inset ring-primary')}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragOver(true) } }}
      // Only leaving the panel itself: passing over a tile inside it fired this too, and the ring flickered (review #27).
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false) }}
      onDrop={(e) => {
        setDragOver(false)
        if (e.dataTransfer.files.length === 0) return
        e.preventDefault()
        void importFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <div className="flex items-center gap-1.5">
        <span className="font-heading text-xs font-bold tracking-widest text-muted-foreground">MEDIA</span>
        <Button variant="outline" size="sm" className="ml-auto" aria-pressed={showGallery} onClick={() => setShowGallery((v) => !v)}>
          <Images data-icon="inline-start" />{showGallery ? 'Your media' : 'From Gallery'}
        </Button>
        <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
          <Upload data-icon="inline-start" />Import
        </Button>
        <input ref={fileInput} type="file" multiple accept="video/*,audio/*,image/*" className="hidden" aria-label="Import files"
          onChange={(e) => { void importFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
      </div>

      {showGallery ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center text-xs text-muted-foreground">
            Drag a clip onto the timeline, or add it to the end.
            <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Refresh the Gallery" onClick={() => setGalleryKey((k) => k + 1)}><RefreshCw /></Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {gallery === null ? <p className="p-2 text-xs text-muted-foreground">Loading…</p>
              : gallery.length === 0 ? <p className="p-2 text-xs text-muted-foreground">No clips in the Gallery yet.</p>
              : gallery.map((v) => (
                <div key={v.path} draggable
                  onDragStart={(e) => { e.dataTransfer.setData(DND_GALLERY, JSON.stringify({ path: v.path })); e.dataTransfer.effectAllowed = 'copy' }}
                  className="group flex cursor-grab items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted active:cursor-grabbing">
                  <Film className="size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs">{v.filename}</p>
                    <p className="text-[10px] text-muted-foreground">{new Date(v.modifiedAt).toLocaleDateString()}</p>
                  </div>
                  <Button variant="ghost" size="icon-sm" className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" title="Swap faces in this clip" aria-label="Swap faces in this clip" onClick={() => setSwapping(v)}><ScanFace /></Button>
                  <Button variant="ghost" size="icon-sm" title="Add to the end of the video" aria-label={`Add ${v.filename} to the end`}
                    onClick={() => void importGalleryPath(projectId, v.path, actions, api).then(appendToVideo).catch((err: Error) => toast.error(err.message))}><Plus /></Button>
                </div>
              ))}
          </div>
        </div>
      ) : (
        <>
          <div className="flex gap-1.5 text-xs font-semibold" role="group" aria-label="Show">
            {(['all', 'clips', 'pictures', 'sound'] as const).map((c) => (
              <button key={c} type="button" onClick={() => setChip(c)} aria-pressed={chip === c}
                className={cn('rounded-full px-2.5 py-1 capitalize', chip === c ? 'bg-gradient-to-br from-[#ffa64d] to-[#f5811e] text-primary-foreground' : 'border border-border text-muted-foreground hover:text-foreground')}>
                {c} {counts[c]}
              </button>
            ))}
          </div>
          <div className="grid min-h-0 grid-cols-2 content-start gap-2 overflow-y-auto">
            {shown.filter((a) => a.kind !== 'audio').map((a) => {
              const thumb = assetThumbUrl(a)
              return (
                <button key={a.id} type="button" draggable={!a.offline} title={a.offline ? 'File missing' : 'Double-click or Enter to add to the end'}
                  onDragStart={(e) => { e.dataTransfer.setData(DND_ASSET, JSON.stringify({ assetId: a.id })); e.dataTransfer.effectAllowed = 'copy' }}
                  onDoubleClick={() => appendToVideo(a.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !a.offline) { e.preventDefault(); appendToVideo(a.id) } }}
                  className={cn('relative h-[74px] overflow-hidden rounded-lg border border-border bg-muted', a.offline && 'opacity-50')}>
                  {thumb && <img src={thumb} alt="" className="size-full object-cover" />}
                  <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[9.5px] font-bold text-white">{a.kind === 'image' ? 'PICTURE' : 'CLIP'}</span>
                  <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-[9.5px] text-white">{a.offline ? 'missing' : a.kind === 'image' ? 'still' : formatSec(a.durationSec)}</span>
                  {used.has(a.id) && <span aria-label="On the timeline" className="absolute bottom-1 left-1 flex size-4 items-center justify-center rounded-full bg-[#f5811e] text-[#1a0e02]"><Check className="size-2.5" strokeWidth={4} /></span>}
                </button>
              )
            })}
          </div>
          <div className="flex flex-col gap-1.5">
            {shown.filter((a) => a.kind === 'audio').map((a) => (
              <div key={a.id} draggable={!a.offline} tabIndex={a.offline ? undefined : 0} title={a.offline ? 'File missing' : 'Enter adds it to the Music track at the playhead'}
                onDragStart={(e) => { e.dataTransfer.setData(DND_ASSET, JSON.stringify({ assetId: a.id })); e.dataTransfer.effectAllowed = 'copy' }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || a.offline) return
                  e.preventDefault()
                  if (actions.addSound(a.id, 'music', api.getState().session.playheadSec) === null) toast.error('The Music track is locked')
                }}
                className="flex h-9 cursor-grab items-center gap-2 rounded-lg border border-border bg-card px-2.5">
                <Music className="size-3.5 text-teal-400" />
                <span className={cn('min-w-0 flex-1 truncate text-xs font-semibold', a.offline && 'line-through text-destructive')}>{a.filename}</span>
                <span className="font-mono text-[10.5px] text-muted-foreground">{formatSec(a.durationSec)}</span>
              </div>
            ))}
          </div>
          <div className="flex min-h-12 flex-1 items-center justify-center rounded-xl border border-dashed border-border px-3 text-center text-xs text-muted-foreground">
            Drop clips, pictures or sound files here
          </div>
        </>
      )}

      <FaceSwapDialog open={swapping !== null} onOpenChange={(v) => { if (!v) setSwapping(null) }}
        clip={swapping ? { file: swapping.relPath, location: 'output' } : null} clipUrl={swapping?.url ?? ''} clipKey={swapping?.filename ?? 'clip'} />
    </div>
  )
}
