'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Pencil, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { useStudioStore } from '@/lib/generation/studio-store'
import { editVideoPrefillFor } from '@/lib/generation/useContinueVideo'
import { VIDEO_PAGE_PATH } from '@/lib/workflows/video-page'
import { useEditorGetState } from './editor-store'
import { projectFromModel } from './editor-state'

/**
 * Edit with AI (spec §7): the clip goes to Edit Video (its trimmed range cut first, `/api/movies/[id]/edit-clip`) with
 * a handle to this project and clip, so Edit Video's result can be put back here.
 */
/** Edit with AI's way out (the inspector's button, the timeline's menu): the clip cut and sent to Edit Video. */
export function useEditWithAi(clip: MovieClip): { go: () => Promise<void>; busy: boolean } {
  const router = useRouter()
  const getState = useEditorGetState()
  const setPrefill = useStudioStore((s) => s.setPrefill)
  const [busy, setBusy] = useState(false)
  const go = async () => {
    const project = projectFromModel(getState().editorModel)
    setBusy(true)
    try {
      const res = await fetch(`/api/movies/${project.id}/edit-clip`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clipId: clip.id, project }),
      })
      const data = (await res.json().catch(() => ({}))) as { file?: string; error?: string }
      if (!res.ok || !data.file) throw new Error(data.error ?? 'The clip could not be sent to Edit Video')
      setPrefill(editVideoPrefillFor(data.file, { projectId: project.id, clipId: clip.id }))
      router.push(VIDEO_PAGE_PATH.edit)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return { go, busy }
}

export function EditWithAiButton({ clip, size = 'sm', className }: { clip: MovieClip; size?: 'sm' | 'xs'; className?: string }) {
  const { go, busy } = useEditWithAi(clip)
  return (
    <Button variant="outline" size={size} className={className} disabled={busy} onClick={() => void go()}
      title="Change this clip with Edit Video, then put the result back here">
      {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Wand2 data-icon="inline-start" />}Edit with AI
    </Button>
  )
}

/** A picture's place in the Gallery (`images/<model>/<date>`), or null for a picture imported from elsewhere. */
export function galleryPicture(asset: MovieAsset): { subfolder: string; filename: string } | null {
  const m = /[\\/](images(?:[\\/][^\\/]+)*)[\\/]([^\\/]+)$/.exec(asset.path)
  return asset.source === 'gallery' && m ? { subfolder: m[1].replace(/\\/g, '/'), filename: m[2] } : null
}

/** Edit in Photo Editing: a Gallery picture on the timeline opens in Photo Editing (as the Gallery's button does). */
export function EditInPhotoButton({ asset, className }: { asset: MovieAsset; className?: string }) {
  const router = useRouter()
  const at = galleryPicture(asset)
  if (!at) return null
  return (
    <Button variant="outline" size="sm" className={className} onClick={() => router.push(`/photo-editing?${new URLSearchParams(at)}`)}>
      <Pencil data-icon="inline-start" />Edit in Photo Editing
    </Button>
  )
}
