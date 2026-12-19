'use client'

import React, { use, useEffect, useState } from 'react'
import Link from 'next/link'
import AddonGuard from '@/components/addons/AddonGuard'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { ArrowLeft, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { MovieProject } from '@/types/movie'
import VideoEditor from '@/components/video-edit/VideoEditor'
import { HttpError, fetchShared } from '@/components/video-edit/fetch-once'

export default function VideoEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [loaded, setLoaded] = useState<{ project: MovieProject; notices: string[]; quick: boolean } | null>(null)
  /** 'missing': no such project; otherwise why it could not be opened (Raccoon unreachable, a newer Raccoon's file). */
  const [failed, setFailed] = useState<'missing' | string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        // Shared with this page's second mount in development: the first load of a v1 project carries its notice.
        const data = await fetchShared<{ project: MovieProject; notices?: string[]; quick?: boolean }>(`/api/movies/${id}`)
        if (!cancelled) setLoaded({ project: data.project, notices: data.notices ?? [], quick: !!data.quick })
      } catch (err) {
        if (!cancelled) setFailed(err instanceof HttpError && err.status === 404 ? 'missing' : err instanceof Error ? err.message : String(err))
      }
    })()
    return () => { cancelled = true }
  }, [id, attempt])

  const retry = () => { setFailed(null); setAttempt((n) => n + 1) }

  let inner: React.ReactNode
  if (failed) {
    inner = (
      <div className="flex flex-col items-center gap-4 py-24">
        <p className="text-sm text-muted-foreground">
          {failed === 'missing' ? 'This project could not be found.' : `The project could not be opened (${failed}).`}
        </p>
        <div className="flex gap-2">
          {failed !== 'missing' && (
            <Button size="lg" onClick={retry}>
              <RotateCw data-icon="inline-start" />
              Retry
            </Button>
          )}
          <Button size="lg" variant="outline" nativeButton={false} render={<Link href="/video-editing" />}>
            <ArrowLeft data-icon="inline-start" />
            Back to projects
          </Button>
        </div>
      </div>
    )
  } else if (!loaded) {
    inner = <p className="py-24 text-center text-sm text-muted-foreground">Loading…</p>
  } else {
    inner = <VideoEditor project={loaded.project} notices={loaded.notices} quick={loaded.quick} />
  }

  return <AddonGuard featureId={VIDEO_EDITING_UNLOCK}>{inner}</AddonGuard>
}
