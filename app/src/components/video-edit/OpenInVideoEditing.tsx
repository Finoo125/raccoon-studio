'use client'

import { useRouter } from 'next/navigation'
import { Clapperboard } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { openInVideoEditing, projectNameFor } from './ways-in'

/**
 * "Open in Video Editing" on Generate Video's and Edit Video's result (board "Ways in"): a new project with these clips,
 * end to end. Its own component because it needs the router, and the canvases must mount without one.
 */
export default function OpenInVideoEditing({ paths, title }: { paths: string[]; title: string }) {
  const router = useRouter()
  return (
    <Button size="sm" className="h-8 gap-1.5 font-semibold" title={title}
      onClick={() => void openInVideoEditing(paths, projectNameFor(paths.slice(-1)), router).catch((e: Error) => toast.error(e.message))}>
      <Clapperboard className="h-4 w-4" /> Open in Video Editing
    </Button>
  )
}
