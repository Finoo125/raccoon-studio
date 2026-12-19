'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { AlertTriangle, ExternalLink, Play, Square, ChevronDown, ChevronUp, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/lib/comfyui/connection'

type Status = 'checking' | 'online' | 'offline' | 'starting' | 'restarting' | 'updating'

// The status light. Colour says the state; the word stays plain text while online.
const STATUS_DISPLAY: Record<Status, { text: string; label: string; dot?: string }> = {
  checking:   { text: 'text-muted-foreground', label: '…', dot: 'bg-muted-foreground/50' },
  online:     { text: 'text-foreground',  label: 'Online', dot: 'bg-green-500 shadow-[0_0_0_3px_rgba(34,197,94,0.15)]' },
  offline:    { text: 'text-destructive', label: 'Offline' },
  starting:   { text: 'text-amber-500 bg-amber-500/10', label: 'Starting…' },
  restarting: { text: 'text-sky-500 bg-sky-500/10',     label: 'Restarting…' },
  updating:   { text: 'text-sky-500 bg-sky-500/10',     label: 'Repairing…' },
}

const CHIP = 'flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium'
/** Shaped like the nav's icon-only System buttons, so the whole bar shares one button. */
const ICON_BUTTON =
  'flex h-9 items-center justify-center rounded-lg px-2 text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-35'

interface DetectResult {
  url: string | null
  online: boolean
  phase: 'idle' | 'starting' | 'updating' | 'restarting' | 'error'
  phaseMessage: string | null
  hasStartScript: boolean
  hasPid: boolean
  hasComfyUIDir: boolean
}

export default function ComfyUIStatus({ className }: { className?: string }) {
  const [status, setStatus] = useState<Status>('checking')
  const [phaseMessage, setPhaseMessage] = useState<string | null>(null)
  const [hasStartScript, setHasStartScript] = useState(false)
  const [hasPid, setHasPid] = useState(false)
  const [hasComfyUIDir, setHasComfyUIDir] = useState(false)
  const [busy, setBusy] = useState<'start' | 'stop' | 'repair' | null>(null)
  const [logLines, setLogLines] = useState<string[]>([])
  const [logsOpen, setLogsOpen] = useState(false)
  const { setWsBase } = useConnectionStore()
  const prevStatusRef = useRef<Status>('checking')
  const logEndRef = useRef<HTMLDivElement>(null)
  // Poll cadence: relaxed while idle, faster while booting/updating ComfyUI.
  const IDLE_POLL_MS = 30000
  const BOOT_POLL_MS = 3000
  const phaseActive = status === 'starting' || status === 'restarting' || status === 'updating'
  const pollMs = phaseActive ? BOOT_POLL_MS : IDLE_POLL_MS

  const transition = useCallback((next: Status) => {
    const prev = prevStatusRef.current
    if (next === 'online' && (prev === 'starting' || prev === 'restarting' || prev === 'updating')) {
      // auto-collapse logs 2s after coming online
      window.setTimeout(() => setLogsOpen(false), 2000)
    }
    prevStatusRef.current = next
    setStatus(next)
  }, [])

  const detect = useCallback(async () => {
    try {
      const r = await fetch('/api/comfyui-control/detect', { cache: 'no-store' })
      const d = (await r.json()) as DetectResult
      setHasStartScript(d.hasStartScript)
      setHasPid(d.hasPid)
      setHasComfyUIDir(d.hasComfyUIDir)
      setPhaseMessage(d.phaseMessage)
      if (d.online && d.url) setWsBase(d.url)
      // The server tracks the lifecycle phase, so a reload mid-boot or
      // mid-update lands back in the right state instead of online/offline.
      if (d.phase === 'updating') transition('updating')
      else if (d.phase === 'restarting') transition('restarting')
      else if (d.phase === 'starting') transition('starting')
      else transition(d.online ? 'online' : 'offline')
    } catch {
      // Our own API is unreachable — keep the current state, except on first
      // load where we'd otherwise render nothing forever.
      if (prevStatusRef.current === 'checking') transition('offline')
    }
  }, [setWsBase, transition])

  // Visibility-aware polling: pause when the tab is hidden — but only while
  // idle. During start/update/restart we keep polling regardless, otherwise
  // switching away mid-update freezes the UI at "Updating…" until the user
  // comes back. Catch up immediately when the tab becomes visible again.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null
    const stop = () => {
      if (timer) { clearInterval(timer); timer = null }
    }
    const start = () => {
      stop()
      timer = setInterval(() => void detect(), pollMs)
    }
    const shouldPoll = () => phaseActive || document.visibilityState === 'visible'
    const onVisibility = () => {
      if (shouldPoll()) {
        void detect()
        start()
      } else {
        stop()
      }
    }

    // Initial check on mount; detect() awaits before any setState, so this is
    // not a synchronous render cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void detect()
    if (shouldPoll()) start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [detect, pollMs, phaseActive])

  // Follow the server boot/update log over SSE while something is in flight.
  // No onerror handler: EventSource auto-reconnects on its own, and the logs
  // route replays recent lines on (re)connect, so transient drops heal — the
  // onopen reset keeps the replay from duplicating lines already shown.
  useEffect(() => {
    if (status !== 'starting' && status !== 'restarting' && status !== 'updating') return
    const es = new EventSource('/api/comfyui-control/logs')
    es.onopen = () => setLogLines([])
    es.onmessage = (e) => {
      const line = JSON.parse(e.data as string) as string
      setLogLines((prev) => [...prev.slice(-299), line])
      // Surface failures prominently — the collapsible log panel is easy to miss.
      if (line.startsWith('[error]')) {
        toast.error(line.replace(/^\[error\]\s*/, ''))
      } else if (line.includes('Update reported errors')) {
        toast.warning('ComfyUI update reported errors — check the update log')
      }
    }
    return () => es.close()
  }, [status])

  // Scroll log to bottom on new lines
  useEffect(() => {
    if (logsOpen) logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logLines, logsOpen])

  const handleStart = async () => {
    setBusy('start')
    setLogLines([])
    setLogsOpen(true)
    try {
      const res = await fetch('/api/comfyui-control/start', { method: 'POST' })
      if (!res.ok) {
        const { error } = (await res.json().catch(() => ({ error: 'Start failed' }))) as { error?: string }
        setLogLines((prev) => [...prev, `[error] ${error ?? 'Start failed'}`])
        toast.error(error ?? 'Start failed')
        await detect()
        return
      }
      transition('starting')
    } catch {
      transition('offline')
    } finally {
      setBusy(null)
    }
  }

  const handleStop = async () => {
    if (!confirm('Stop ComfyUI? Any running jobs will be cancelled.')) return
    setBusy('stop')
    try {
      // The server kills the whole process group and only answers once the
      // process is actually gone (or escalation failed) — may take a few seconds.
      const res = await fetch('/api/comfyui-control/stop', { method: 'POST' })
      if (!res.ok) {
        const { error } = (await res.json().catch(() => ({ error: 'Stop failed' }))) as { error?: string }
        setLogLines((prev) => [...prev, `[error] ${error ?? 'Stop failed'}`])
        setLogsOpen(true)
      } else {
        setLogsOpen(false)
        setLogLines([])
      }
    } catch {
      // fall through to re-detect
    } finally {
      // No optimistic state — ask the server what actually happened.
      await detect()
      setBusy(null)
    }
  }

  const handleRepair = async () => {
    if (
      !confirm(
        'Re-apply tested versions?\n\n' +
          'This stops ComfyUI, resets it and its custom nodes to the versions this ' +
          'release was tested against, then restarts it. Any local changes you made ' +
          'inside those folders are discarded.\n\n' +
          'To get a newer Raccoon Studio, use Update in the launcher instead.',
      )
    )
      return
    setBusy('repair')
    setLogLines([])
    setLogsOpen(true)
    try {
      const res = await fetch('/api/comfyui-control/update', { method: 'POST' })
      if (!res.ok) {
        // e.g. 409 while a previous update/restart is still in flight — show
        // the reason and let detect report the real state, don't paint offline.
        const { error } = (await res.json().catch(() => ({ error: 'Repair failed' }))) as { error?: string }
        setLogLines((prev) => [...prev, `[error] ${error ?? 'Repair failed'}`])
        toast.error(error ?? 'Repair failed')
        await detect()
        return
      }
      transition('updating')
    } catch {
      transition('offline')
    } finally {
      setBusy(null)
    }
  }

  // The controls sit to the RIGHT of the status light, under the bar's ComfyUI caption,
  // so the user can drive the ComfyUI instance regardless of the current state.
  const canStart = status === 'offline' && hasStartScript && busy === null
  // Not gated on hasPid: the launcher starts ComfyUI on a normal install, so the
  // app has no tracked PID and this button used to be hidden exactly when someone
  // needed it. If ComfyUI is answering we can stop it, whoever started it.
  const canStop = (hasPid || status === 'online') &&
    (status === 'online' || status === 'starting' || status === 'restarting') && busy === null
  // Always available once we know where ComfyUI is: this repairs an install that
  // drifted off the pins (a stray git pull, a half-finished install, ComfyUI-Manager),
  // so it has to be reachable exactly when something is already broken.
  const showRepair = hasComfyUIDir

  const isTransitional = status === 'starting' || status === 'restarting' || status === 'updating'
  const sd = STATUS_DISPLAY[status]

  return (
    <div className={cn('relative flex items-center gap-1', className)}>
      {/* The status light. While ComfyUI starts, restarts or repairs, it is the button that shows the log. */}
      {isTransitional ? (
        <button
          onClick={() => setLogsOpen((v) => !v)}
          className={cn(CHIP, 'transition-[filter] hover:brightness-125', sd.text)}
          title={logsOpen ? 'Hide the log' : 'Show the log'}
        >
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span className="hidden lg:inline">{sd.label}</span>
          {logsOpen
            ? <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
            : <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />}
        </button>
      ) : (
        <span className={cn(CHIP, sd.text)} title={status === 'offline' ? (phaseMessage ?? undefined) : undefined}>
          {status === 'offline'
            ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            : <span className={cn('h-[7px] w-[7px] shrink-0 rounded-full', sd.dot)} />}
          <span className="hidden lg:inline">{sd.label}</span>
        </span>
      )}

      {/* Offline, Start is the one thing to do, so it is the one control in the accent colour. */}
      {canStart && (
        <button
          onClick={() => void handleStart()}
          className="mx-0.5 flex h-8 items-center gap-1.5 rounded-lg border border-primary/55 bg-primary/10 px-3 text-sm font-semibold text-[#ffa64d] transition-colors hover:bg-primary/20"
          title="Start ComfyUI"
        >
          <Play className="h-3 w-3 fill-current" />
          <span className="hidden lg:inline">Start</span>
        </button>
      )}

      {/* ComfyUI's own web interface (binds 127.0.0.1:8188), in a new tab. Only while it answers: offline,
          the Start button takes this room, and with both the bar overflowed at 1920 px by 22 px. */}
      {status === 'online' && (
        <button
          onClick={() => window.open(`http://${window.location.hostname}:8188`, '_blank', 'noopener,noreferrer')}
          className={ICON_BUTTON}
          aria-label="Open the ComfyUI web interface"
          title="Open the ComfyUI web interface in a new tab"
        >
          <ExternalLink className="h-4 w-4" />
        </button>
      )}

      {(canStop || busy === 'stop') && (
        <button
          onClick={() => void handleStop()}
          disabled={!canStop && busy !== 'stop'}
          className={ICON_BUTTON}
          aria-label="Stop ComfyUI"
          title="Stop ComfyUI"
        >
          {busy === 'stop' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-[15px] w-[15px]" />}
        </button>
      )}

      {showRepair && (
        <button
          onClick={() => void handleRepair()}
          disabled={busy !== null}
          className={ICON_BUTTON}
          aria-label="Repair ComfyUI"
          title="Re-apply tested versions — reset ComfyUI and its custom nodes to the pinned revisions, then restart"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      )}

      {/* ── Boot/update log panel — floats as overlay, never affects layout ── */}
      {logsOpen && logLines.length > 0 && (
        <div className="absolute right-0 top-full mt-1 z-50 w-80 rounded-md border border-border bg-black/95 text-[10px] font-mono leading-relaxed text-green-400 px-2 py-1.5 h-48 overflow-y-auto shadow-lg">
          {logLines.map((line, i) => (
            <div key={i} className="break-all whitespace-pre-wrap">{line}</div>
          ))}
          <div ref={logEndRef} />
        </div>
      )}
    </div>
  )
}
