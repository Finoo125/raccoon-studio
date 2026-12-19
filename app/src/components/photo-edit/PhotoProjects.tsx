'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ImageIcon, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { PhotoProjectSummary } from '@/lib/photo-edit/projects'
import ImagePicker from './ImagePicker'
import { createPhotoProject } from './photo-projects'

/** Photo Editing's Projects (owner 2026-12-02): every kept edit, newest first, and New project (pick a picture). */
export default function PhotoProjects() {
  const router = useRouter()
  const [projects, setProjects] = useState<PhotoProjectSummary[] | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PhotoProjectSummary | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetch('/api/photo-edit/projects', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const data = (await res.json()) as { projects: PhotoProjectSummary[] }
        if (!cancelled) setProjects(data.projects)
      })
      .catch(() => { toast.error('Could not load your photo projects'); if (!cancelled) setProjects([]) })
    return () => { cancelled = true }
  }, [refreshKey])

  if (choosing) {
    return (
      <ImagePicker
        onCancel={() => setChoosing(false)}
        onChoose={(picture, origin) => {
          void createPhotoProject(picture, origin)
            .then((id) => router.push(`/photo-editing?project=${id}`))
            .catch((e: Error) => toast.error(e.message))
        }}
      />
    )
  }

  const remove = async (p: PhotoProjectSummary) => {
    setPendingDelete(null)
    const res = await fetch(`/api/photo-edit/projects/${p.id}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) { toast.error('Failed to delete project'); return }
    toast.success(`Deleted "${p.name}"`)
    setRefreshKey((k) => k + 1)
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 py-8">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-5 w-5 text-primary" />
            <h1 className="font-heading text-xl font-semibold">Photo projects</h1>
          </div>
          <Button size="lg" onClick={() => setChoosing(true)}><Plus data-icon="inline-start" />New project</Button>
        </div>

        {projects === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : projects.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
            <ImageIcon className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">No photo projects yet. Start one to keep a picture’s edit and come back to it.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {projects.map((p) => (
              <div key={p.id} role="button" tabIndex={0}
                onClick={() => router.push(`/photo-editing?project=${p.id}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') router.push(`/photo-editing?project=${p.id}`) }}
                className="group relative cursor-pointer overflow-hidden rounded-xl border border-border bg-card text-left transition-colors hover:border-primary/50">
                <img src={`/api/photo-edit/projects/${p.id}/file?which=${p.hasThumb ? 'thumb' : 'picture'}&v=${encodeURIComponent(p.modifiedAt)}`}
                  alt="" className="aspect-[4/3] w-full bg-muted object-cover" />
                <div className="flex items-start justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Edited {new Date(p.modifiedAt).toLocaleString()}</p>
                  </div>
                  <Button variant="ghost" size="icon" aria-label={`Delete ${p.name}`}
                    className="text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                    onClick={(e) => { e.stopPropagation(); setPendingDelete(p) }}>
                    <Trash2 />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Dialog open={pendingDelete !== null} onOpenChange={(open) => { if (!open) setPendingDelete(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete “{pendingDelete?.name}”?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">This removes the project and its copy of the picture. Pictures you saved to the Gallery are kept.</p>
          <DialogFooter>
            <Button size="lg" variant="outline" onClick={() => setPendingDelete(null)}>Cancel</Button>
            <Button size="lg" variant="destructive" onClick={() => { if (pendingDelete) void remove(pendingDelete) }}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
