'use client'

import { useEffect, useRef, useState } from 'react'
import { downsample, scopeData, type ScopeData } from '@/lib/video-edit/scopes'

export type PixelReader = () => { data: Uint8Array; w: number; h: number } | null

const SCOPE_MS = 125

/**
 * The scopes of the frame on screen, read at most 8 times a second (0.9 ms each at 320 px, measured), and only while
 * `on`. They read `box` (the clip's picture in output pixels: bars would read as crushed shadows), and only the After
 * side while Before/After is on.
 */
export function useScopes(read: { current: PixelReader | null }, box: { x: number; y: number; w: number; h: number }, split: number | null, outputWidth: number, on = true): ScopeData | null {
  const [scopes, setScopes] = useState<ScopeData | null>(null)
  const area = useRef({ box, split, outputWidth })
  useEffect(() => { area.current = { box, split, outputWidth } })
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => {
      const p = read.current?.()
      if (!p) return
      const { box: b, split: sp, outputWidth: ow } = area.current
      const s = p.w / ow
      let x = b.x * s, w = b.w * s
      if (sp !== null) { const x0 = Math.max(x, sp * p.w); w = x + w - x0; x = x0 }
      if (w < 2) return
      const d = downsample(p.data, p.w, p.h, 320, { x, y: b.y * s, w, h: b.h * s })
      setScopes(scopeData(d.data, d.w, d.h))
    }, SCOPE_MS)
    return () => clearInterval(t)
  }, [on, read])
  return scopes
}
