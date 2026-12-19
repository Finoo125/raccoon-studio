'use client'

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { MovieAsset } from '@/types/movie'
import { micBlockedReason } from '@/lib/video-edit/mic'
import { useEditorStoreApi } from './editor-store'
import { useEditorActions } from './editor-actions'
import { importFile } from './media'

export type RecorderState = 'idle' | 'starting' | 'recording' | 'saving'
export interface RecordOptions {
  /** Where the playhead goes first (Record with the mic on a clip starts at the clip). */
  atSec?: number
  /**
   * What becomes of the take; by default it goes on the Voice track where it was spoken. `startSec` is where on the
   * timeline the take's first moment lies (before the clip, or before 0, when playback took a moment to start).
   */
  onSaved?: (asset: MovieAsset, startSec: number) => void
}
export interface Recorder {
  state: RecorderState
  /** How long the take is so far. */
  seconds: number
  /** Why the microphone cannot be used here, or null. */
  blocked: string | null
  start(opts?: RecordOptions): void
  stop(): void
}

const RecorderContext = createContext<Recorder | null>(null)
const noSubscribe = () => () => {}

const PLAIN: Record<string, string> = {
  NotAllowedError: 'The browser was not allowed to use the microphone',
  NotFoundError: 'No microphone was found',
  NotReadableError: 'The microphone is in use by another program',
}

/**
 * Record voice (spec §4.7): the microphone records while the video plays from the playhead, so a voice-over is spoken
 * over the picture. The take is uploaded, made a WAV by the server, and placed where it was spoken: each frame playback
 * shows says where the video was at that moment of the take, which also absorbs the time playback took to start.
 * ponytail: input latency (~20–40 ms) is not taken off; measure with a loopback if users report the voice late.
 */
export function RecorderProvider({ children }: { children: React.ReactNode }) {
  const api = useEditorStoreApi()
  const actions = useEditorActions()
  const [state, setState] = useState<RecorderState>('idle')
  const [seconds, setSeconds] = useState(0)
  const blocked = useSyncExternalStore(noSubscribe,
    () => micBlockedReason({ secure: window.isSecureContext, host: location.host, hasMediaDevices: !!navigator.mediaDevices?.getUserMedia }),
    () => null)
  const live = useRef<{ rec: MediaRecorder; stream: MediaStream; discard: boolean } | null>(null)
  const mounted = useRef(false)
  /** Stop pressed while the browser was still handing over the microphone (review #24: the take started anyway). */
  const stopAsked = useRef(false)

  // Leaving the editor mid-take stops the microphone and keeps nothing (a microphone the browser hands over after
  // that is turned off at once, below).
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const l = live.current
      if (l) { l.discard = true; if (l.rec.state !== 'inactive') l.rec.stop(); l.stream.getTracks().forEach((t) => t.stop()) }
    }
  }, [])

  const start = (opts: RecordOptions = {}) => {
    if (state !== 'idle') return
    if (blocked) { toast.error(blocked); return }
    setState('starting')
    stopAsked.current = false
    void (async () => {
      if (opts.atSec !== undefined) actions.setPlayhead(opts.atSec)
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } })
      } catch (err) {
        const name = err instanceof DOMException ? err.name : ''
        toast.error(PLAIN[name] ?? 'The microphone could not be started')
        setState('idle')
        return
      }
      const off = () => stream.getTracks().forEach((t) => t.stop())
      if (!mounted.current) { off(); return } // the editor went while the browser was asking
      if (stopAsked.current) { off(); setState('idle'); return }
      let rec: MediaRecorder
      try {
        const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : ''
        rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
      } catch {
        off()
        toast.error('This browser cannot record sound here')
        setState('idle')
        return
      }
      const l = { rec, stream, discard: false }
      live.current = l
      const chunks: Blob[] = []
      let startSec = api.getState().session.playheadSec
      let timer: ReturnType<typeof setInterval> | undefined
      let unsubscribe = () => {}
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      rec.onstart = () => {
        const w0 = performance.now()
        const p0 = api.getState().session.playheadSec
        // While it plays, the video stands at p when the take is (w − w0) long. The last such moment counts: early
        // ones can still show a seek that had not finished when the take began.
        unsubscribe = api.subscribe((s) => {
          if (s.session.isPlaying && s.session.playheadSec !== p0) startSec = s.session.playheadSec - (performance.now() - w0) / 1000
        })
        actions.setIsPlaying(true)
        setState('recording')
        timer = setInterval(() => setSeconds((performance.now() - w0) / 1000), 200)
      }
      rec.onstop = async () => {
        unsubscribe()
        clearInterval(timer)
        stream.getTracks().forEach((t) => t.stop())
        live.current = null
        if (l.discard) return
        setSeconds(0)
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
        if (blob.size === 0) { toast.error('Nothing was recorded'); setState('idle'); return }
        setState('saving')
        try {
          const asset = await importFile(api.getState().editorModel.projectId, new File([blob], 'voice.webm', { type: blob.type }), { record: true })
          actions.addAsset(asset)
          const stored = api.getState().editorModel.assets.find((a) => a.path === asset.path) ?? asset
          if (opts.onSaved) opts.onSaved(stored, startSec)
          // A take that began before the timeline's start plays from later in its file, so it stays in sync.
          else if (!actions.addSound(stored.id, 'voice', Math.max(0, startSec), Math.max(0, -startSec))) toast.error('The Voice track is locked')
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'The recording could not be saved')
        } finally {
          setState('idle')
        }
      }
      try {
        rec.start()
      } catch {
        off()
        live.current = null
        toast.error('This browser cannot record sound here')
        setState('idle')
      }
    })()
  }

  const stop = () => {
    if (state === 'starting') stopAsked.current = true
    const l = live.current
    if (!l || l.rec.state === 'inactive') return
    actions.setIsPlaying(false)
    l.rec.stop()
  }

  return <RecorderContext.Provider value={{ state, seconds, blocked, start, stop }}>{children}</RecorderContext.Provider>
}

export function useRecorder(): Recorder {
  const r = useContext(RecorderContext)
  if (!r) throw new Error('useRecorder needs a RecorderProvider')
  return r
}
