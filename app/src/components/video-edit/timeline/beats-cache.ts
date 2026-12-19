'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { fetchOnce } from '../fetch-once'

/** Each file's beats (media seconds), fetched once per page (a failed fetch is asked again); kept for drags to read. */
const loaded = new Map<string, number[]>()

export function loadBeats(path: string): Promise<number[]> {
  return fetchOnce(`/api/movies/media/peaks?path=${encodeURIComponent(path)}&what=beats`, (d: { beats: number[] }) => {
    loaded.set(path, d.beats)
    return d.beats
  })
}

/** The beats already loaded for a file, or none yet. */
export const beatsOf = (path: string): number[] => loaded.get(path) ?? []

/** A file's beats while `on` (Show beats), loading them the first time. */
export function useBeats(path: string | undefined, on: boolean): number[] | null {
  const [beats, setBeats] = useState<number[] | null>(null)
  useEffect(() => {
    if (!path || !on) return
    let live = true
    void loadBeats(path).then((b) => { if (live) setBeats(b) }, () => {
      if (live) toast.error('The beats of this music could not be read', { id: 'beats' })
    })
    return () => { live = false }
  }, [path, on])
  return on ? beats : null
}
