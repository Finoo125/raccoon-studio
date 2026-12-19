/// <reference lib="webworker" />
import type { ClipGrade } from '@/types/movie'
import type { CubeLut } from '@/lib/video-edit/cube'
import { bakeTable } from '@/lib/video-edit/grade'

/** Bakes colour tables off the main thread (a 256³ one takes ~3 s): the same code as the export's `bakeTable`. */
self.onmessage = (e: MessageEvent<{ id: number; size: number; grade: ClipGrade; lut: CubeLut | null }>) => {
  const data = bakeTable(e.data.grade, e.data.size, e.data.lut)
  ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: e.data.id, data }, [data.buffer])
}
