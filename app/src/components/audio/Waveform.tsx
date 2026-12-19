'use client'

import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { peaksOf } from '@/lib/audio/peaks'

/** Decoded peaks per URL: a takes list re-renders on every progress frame. ponytail: never trimmed (60 numbers each). */
const cache = new Map<string, Promise<{ peaks: number[]; seconds: number }>>()

function decode(url: string, bars: number) {
  const key = `${bars}:${url}`
  if (!cache.has(key)) {
    const p = (async () => {
      const data = await (await fetch(url)).arrayBuffer()
      const ctx = new AudioContext()
      try {
        const buf = await ctx.decodeAudioData(data)
        return { peaks: peaksOf(buf.getChannelData(0), bars), seconds: buf.duration }
      } finally {
        void ctx.close()
      }
    })()
    p.catch(() => cache.delete(key)) // a failed read is tried again next time
    cache.set(key, p)
  }
  return cache.get(key)!
}

/** A sound as bars with a play button; tells its length once decoded. */
export default function Waveform({ url, bars = 60, height = 36, onSeconds, onError }: {
  url: string; bars?: number; height?: number; onSeconds?(s: number): void; onError?(): void
}) {
  const [peaks, setPeaks] = useState<number[] | null>(null)
  const [playing, setPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const audio = useRef<HTMLAudioElement | null>(null)
  // The caller's callback changes every render (a list builds it per row): read it, never re-decode for it.
  const told = useRef(onSeconds)
  const failed = useRef(onError)
  useEffect(() => { told.current = onSeconds; failed.current = onError })

  useEffect(() => {
    let live = true
    decode(url, bars).then(({ peaks, seconds }) => {
      if (!live) return
      setPeaks(peaks)
      told.current?.(seconds)
    }, () => {
      if (!live) return
      setPeaks([])
      failed.current?.()
    })
    return () => { live = false }
  }, [url, bars])

  useEffect(() => () => audio.current?.pause(), [])

  // Each sound drawn to its own loudest bar: takes peak near −10 dB, and raw bars read as a dotted line.
  const top = Math.max(0.01, ...(peaks ?? []))

  const toggle = () => {
    if (!audio.current) {
      const a = new Audio(url)
      a.ontimeupdate = () => setAt(a.duration ? a.currentTime / a.duration : 0)
      a.onended = () => { setPlaying(false); setAt(0) }
      audio.current = a
    }
    const a = audio.current
    if (a.paused) { void a.play(); setPlaying(true) } else { a.pause(); setPlaying(false) }
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? 'Pause' : 'Play'}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary ring-1 ring-primary/30 hover:bg-primary/25"
      >
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-[2px]" style={{ height }} aria-hidden>
        {(peaks ?? Array<number>(bars).fill(0.04)).map((p, i) => (
          <span
            key={i}
            className={`flex-1 rounded-full ${i / bars < at ? 'bg-primary' : peaks ? 'bg-primary/45' : 'bg-muted animate-pulse'}`}
            style={{ height: `${Math.max(6, (peaks ? p / top : p) * 100)}%` }}
          />
        ))}
      </div>
    </div>
  )
}
