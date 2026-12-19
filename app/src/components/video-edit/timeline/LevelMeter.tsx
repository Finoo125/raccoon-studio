'use client'

import { useEffect, useRef, useState } from 'react'
import type { ProjectSound } from '@/types/movie'
import { meterSource } from '../engine/usePreview'

const FLOOR_DB = -60
/** How much of a bar stays dark above the level (the colours sit still; only the cover moves). */
const cover = (db: number) => `${(1 - Math.max(0, Math.min(1, (db - FLOOR_DB) / -FLOOR_DB))) * 100}%`

/**
 * The level meter (board "Sound", right of the timeline): left and right peak level of the preview while it plays
 * (green to −9 dBFS, yellow to −3, red above). Below them, while it plays, the loudness of the last 3 s ("LUFS now",
 * part 7); stopped, the loudness the last export reached for the whole video.
 */
export default function LevelMeter({ playing, measured }: { playing: boolean; measured?: ProjectSound['measured'] }) {
  const bars = useRef<(HTMLSpanElement | null)[]>([])
  const [now, setNow] = useState<number | null>(null)

  useEffect(() => {
    let raf = 0
    let shown = 0
    const draw = (t: number) => {
      const [l, r] = playing ? meterSource.levels?.() ?? [-Infinity, -Infinity] : [-Infinity, -Infinity]
      ;[l, r].forEach((db, i) => { const el = bars.current[i]; if (el) el.style.height = cover(db) })
      if (!playing) return
      // The loudness reader is fed every frame; the number changes four times a second, readable.
      const lufs = meterSource.lufs?.() ?? null
      if (t - shown > 250) { shown = t; setNow(lufs) }
      raf = requestAnimationFrame(draw)
    }
    draw(0)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  const live = playing
  const reading = live ? now : measured?.lufs ?? null
  const value = live ? (now === null ? '—' : now.toFixed(1).replace('-', '−'))
    : !measured ? '—' : reading === null ? 'too quiet' : reading.toFixed(1).replace('-', '−')
  return (
    <div aria-label="Level meters" className="flex h-full w-[96px] shrink-0 flex-col items-center gap-2 border-l border-border bg-card/40 py-3">
      <span className="font-heading text-[11px] font-bold tracking-widest text-muted-foreground">LEVEL</span>
      <div className="flex min-h-0 flex-1 gap-1.5">
        {['Left', 'Right'].map((side, i) => (
          <span key={side} aria-label={`${side} level`} className="relative w-3 overflow-hidden rounded-[3px]"
            style={{ background: 'linear-gradient(to top, #2fae9b 0%, #2fae9b 85%, #ffd27a 95%, #f28b82 100%)' }}>
            <span ref={(el) => { bars.current[i] = el }} className="absolute inset-x-0 top-0 h-full bg-[#1b2028]" />
          </span>
        ))}
      </div>
      <span className="font-mono text-[10.5px] text-foreground" data-testid="loudness-value">{value}</span>
      <span className="text-center text-[10px] leading-tight text-muted-foreground">{live ? <>LUFS<br />now</> : measured ? <>LUFS<br />whole video</> : <>LUFS after<br />an export</>}</span>
    </div>
  )
}
