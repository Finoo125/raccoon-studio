'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown, Clapperboard } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { MovieProjectSummary } from '@/types/movie'
import { addToProject } from './ways-in'

/** "Add to a project ▾" (board "Ways in"): the projects, newest first; picking one opens it with these clips at the end. */
export default function AddToProjectMenu({ paths, className }: { paths: string[]; className?: string }) {
  const router = useRouter()
  const [projects, setProjects] = useState<MovieProjectSummary[] | null>(null)
  const load = async (open: boolean) => {
    if (!open) return
    const res = await fetch('/api/movies').catch(() => null)
    const list = res?.ok ? ((await res.json()) as { projects: MovieProjectSummary[] }).projects : []
    setProjects([...list].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)))
  }
  return (
    <Popover onOpenChange={(o) => void load(o)}>
      <PopoverTrigger render={<Button variant="outline" className={className} />}>
        <Clapperboard className="h-4 w-4 mr-2" /> Add to a project <ChevronDown className="h-4 w-4 ml-1" />
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-1" aria-label="Add to a project">
        {projects === null ? <p className="p-2 text-xs text-muted-foreground">Loading…</p>
          : projects.length === 0 ? <p className="p-2 text-xs text-muted-foreground">No projects yet: use Edit in Video Editing.</p>
            : (
              <ul className="max-h-[300px] overflow-y-auto">
                {projects.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => { if (paths.length === 0) return toast.info('Pick a clip first'); addToProject(p.id, paths, router) }}
                      className="w-full truncate rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-muted">{p.name || 'Untitled'}</button>
                  </li>
                ))}
              </ul>
            )}
      </PopoverContent>
    </Popover>
  )
}
