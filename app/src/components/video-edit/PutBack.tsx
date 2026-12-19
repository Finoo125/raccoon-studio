'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { MovieProject } from '@/types/movie'
import type { VideoEditingHandle } from '@/lib/generation/edit-history'
import AddToProjectMenu from './AddToProjectMenu'
import { sendTo } from './ways-in'

/**
 * Edit Video's result after Edit with AI (spec §7): "Put back in Video Editing" replaces the clip it came from, in its
 * project; when that project or clip is gone, "Add to a project ▾" instead. `path` is the result, output-relative.
 */
export default function PutBack({ handle, path }: { handle: VideoEditingHandle; path: string }) {
  const router = useRouter()
  const [there, setThere] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void fetch(`/api/movies/${handle.projectId}`)
      .then(async (r) => (r.ok ? ((await r.json()) as { project: MovieProject }).project : null))
      .catch(() => null)
      .then((p) => { if (live) setThere(!!p?.tracks.some((t) => t.kind === 'video' && t.clips.some((c) => c.id === handle.clipId))) })
    return () => { live = false }
  }, [handle.projectId, handle.clipId])
  if (there === null) return null
  if (!there) return <AddToProjectMenu paths={[path]} className="h-8 gap-1.5 text-sm" />
  return (
    <Button size="sm" className="h-8 gap-1.5 font-semibold" title="Replace the clip in its Video Editing project with this result"
      onClick={() => sendTo(handle.projectId, { replace: { clipId: handle.clipId, path } }, router)}>
      <Undo2 className="h-4 w-4" /> Put back in Video Editing
    </Button>
  )
}
