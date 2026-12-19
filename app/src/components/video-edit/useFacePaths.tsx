'use client'

import { useEffect } from 'react'
import { faceUncovered } from '@/lib/video-edit/face-path'
import { useEditorActions } from './editor-actions'
import { useEditorStore } from './editor-store'

/**
 * A long file's face path covers the part that was in the film (B-55): a clip trimmed or slipped past it has its face
 * looked for again, a second after the last change. One that could not be found keeps its path (no repeat until the
 * next change).
 */
export function FacePaths(): null {
  const actions = useEditorActions()
  const wanted = useEditorStore((s) => s.editorModel.tracks
    .flatMap((t) => (t.kind === 'video' ? t.clips : []))
    .filter((c) => faceUncovered(c, s.editorModel.assets.find((a) => a.id === c.assetId)?.durationSec ?? 0))
    .map((c) => `${c.id} ${c.inSec} ${c.outSec}`).join('\n'))
  useEffect(() => {
    if (!wanted) return
    const timer = setTimeout(async () => {
      for (const line of wanted.split('\n')) await actions.findFace(line.split(' ')[0])
    }, 1000)
    return () => clearTimeout(timer)
  }, [wanted, actions])
  return null
}
