'use client'

import { useEffect, useRef, useState } from 'react'
import { micBlockedReason } from '@/lib/video-edit/mic'

/** Records the microphone into one Blob (the browser's own format, webm/opus). The server converts it. */
export function useMicRecorder() {
  const [recording, setRecording] = useState(false)
  const [blocked, setBlocked] = useState<string | null>(null)
  const rec = useRef<MediaRecorder | null>(null)
  // A second click while the browser is still opening the microphone would open a second stream and leak the first.
  const starting = useRef(false)

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser's answer, read once on the client
    setBlocked(micBlockedReason({
      secure: window.isSecureContext, host: location.host, hasMediaDevices: !!navigator.mediaDevices?.getUserMedia,
    }))
    return () => rec.current?.stream.getTracks().forEach((t) => t.stop())
  }, [])

  /** Starts; the returned promise settles with the recording when `stop()` is called. Null if already starting or recording. */
  const start = async (): Promise<Blob | null> => {
    if (starting.current || rec.current?.state === 'recording') return null
    starting.current = true
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } finally {
      starting.current = false
    }
    const r = new MediaRecorder(stream)
    const chunks: Blob[] = []
    rec.current = r
    setRecording(true)
    return new Promise((resolve) => {
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        setRecording(false)
        resolve(new Blob(chunks, { type: r.mimeType || 'audio/webm' }))
      }
      r.start()
    })
  }
  const stop = () => rec.current?.state === 'recording' && rec.current.stop()

  return { recording, blocked, start, stop }
}
