'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useGalleryStore } from '@/lib/gallery/store'
import { useFileDrop } from '@/lib/generation/useFileDrop'
import GalleryFolderSidebar from '@/components/gallery/GalleryFolderSidebar'
import GalleryGrid from '@/components/gallery/GalleryGrid'
import type { GalleryImage } from '@/types/gallery'
import { galleryPath, openInVideoEditing, projectNameFor, quickEditFile } from './ways-in'

/**
 * Video Editing's Quick edit start (owner 2026-12-02): one video, from the Gallery or the disk, opened straight into the
 * editor as a temporary project (kept only on "Keep as project"). The photo picker's layout: folders, a drop zone, the grid.
 */
export default function VideoQuickStart() {
  const router = useRouter()
  const { setImages, setLoading, setScanMeta, setMediaMode } = useGalleryStore()
  const [opening, setOpening] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setMediaMode('video')
    setLoading(true)
    fetch('/api/gallery?media=video&sort=newest', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Gallery load failed: ${res.status}`)
        const data = (await res.json()) as { images: GalleryImage[]; imagesDir: string; scannedAt: string }
        setImages(data.images)
        setScanMeta(data.imagesDir, data.scannedAt)
      })
      .catch(() => toast.error('Could not load the Gallery’s videos'))
      .finally(() => setLoading(false))
  }, [setImages, setLoading, setScanMeta, setMediaMode])

  const open = async (go: () => Promise<void>) => {
    if (opening) return
    setOpening(true)
    try {
      await go()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not open this video')
      setOpening(false)
    }
  }
  const pick = (v: GalleryImage) => {
    const p = galleryPath(v)
    void open(() => openInVideoEditing([p], projectNameFor([p]), router, { quick: true }))
  }
  const pickFile = (file: File) => void open(() => quickEditFile(file, router))
  const { isDragging, dragProps } = useFileDrop(pickFile, 'video/*')

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <GalleryFolderSidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="shrink-0 border-b border-border p-4" {...dragProps}>
          <div className={cn(
            'flex items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-card/40 px-6 py-5 transition-colors',
            isDragging ? 'border-primary bg-primary/5 ring-2 ring-primary/30' : 'border-border',
          )}>
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              {opening ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
            </div>
            <p className="text-sm">
              {opening ? 'Opening…' : <>Drop a video here, or{' '}
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => inputRef.current?.click()}>browse</button>
                <span className="ml-2 text-xs text-muted-foreground">or pick one from the Gallery below</span></>}
            </p>
            <input ref={inputRef} type="file" accept="video/*" className="hidden" aria-label="Open a video"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pickFile(f) }} />
          </div>
        </div>
        <div className="min-h-0 flex-1"><GalleryGrid onPick={pick} /></div>
      </div>
    </div>
  )
}
