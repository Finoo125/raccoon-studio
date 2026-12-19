import { layersAt, pickTime, pictureBox, titleAlpha, type PlanVideo, type RenderPlan } from '@/lib/video-edit/plan'
import { createCompositor, type Compositor, type DrawLayer } from './compositor'
import { ClipDecoder, StillDecoder, type Picture } from './decoder'
import { decodeSound, scheduleAudio } from './audio'
import { GradeTables, type BakeJob } from './grade-tables'
import { parseCube } from '@/lib/video-edit/cube'
import { shortTermLufs } from '@/lib/video-edit/lufs'
import { TitleImages } from './title-images'
import type { TitleLayer } from './title-pass'

type Bake = { id: number; job: BakeJob; resolve: (d: Uint8Array) => void; reject: (e: Error) => void }

/**
 * Bakes colour tables in two workers: 33³ ones (~50 ms) in one, 256³ ones (~3 s) in the other, so a stand-in never
 * waits behind an exact table. Only the newest waiting 256³ job is kept: a colour-mixer drag makes a new table every
 * tick, and the tables that are still on screen are asked for again.
 */
class Bakers {
  private workers: { small: Worker | null; big: Worker | null } = { small: null, big: null }
  private running = new Map<number, Bake>()
  private bigQueue: Bake[] = []
  private bigBusy = false
  private nextId = 0

  private worker(which: 'small' | 'big'): Worker {
    let w = this.workers[which]
    if (w) return w
    w = new Worker(new URL('./grade-bake.worker.ts', import.meta.url))
    w.onmessage = (e: MessageEvent<{ id: number; data: Uint8Array }>) => {
      const b = this.running.get(e.data.id)
      this.running.delete(e.data.id)
      b?.resolve(e.data.data)
      if (which === 'big') { this.bigBusy = false; this.nextBig() }
    }
    w.onerror = () => {
      for (const b of this.running.values()) b.reject(new Error('The colour could not be prepared'))
      this.running.clear()
      if (which === 'big') { this.bigBusy = false; this.nextBig() }
    }
    this.workers[which] = w
    return w
  }

  private send(which: 'small' | 'big', b: Bake) {
    this.running.set(b.id, b)
    this.worker(which).postMessage({ id: b.id, size: b.job.size, grade: b.job.grade, lut: b.job.lut })
  }

  private nextBig() {
    const b = this.bigQueue.shift()
    if (!b || this.bigBusy) { if (b) this.bigQueue.unshift(b); return }
    this.bigBusy = true
    this.send('big', b)
  }

  bake = (job: BakeJob): Promise<Uint8Array> => new Promise((resolve, reject) => {
    const b: Bake = { id: ++this.nextId, job, resolve, reject }
    if (job.size <= 33) { this.send('small', b); return }
    for (const stale of this.bigQueue.splice(0)) stale.reject(new Error('superseded'))
    this.bigQueue.push(b)
    this.nextBig()
  })

  dispose() {
    this.workers.small?.terminate()
    this.workers.big?.terminate()
  }
}

/**
 * Draws the render plan on one canvas, frame by frame, and plays its sound. Imperative on purpose: a rAF loop and
 * decoders do not belong in React state (the hook `usePreview` wraps it).
 *
 * Frame picking (`pickTime` in the plan) copies ffmpeg's `fps` filter (round = near): output frame n of a clip shows the last source frame that
 * starts before (n + ½) / fps.
 */

type Decoder = ClipDecoder | StillDecoder

/**
 * Long films (long-film round): at most this many clip decoders stay open, least recently used closed first (each holds
 * a VideoDecoder and two frames; Chrome's hardware decoders run out at a few dozen), and the next clip is opened this
 * long before its cut, so a cut does not wait for its file's first frame.
 */
export const MAX_DECODERS = 6
export const PRELOAD_SEC = 1

/**
 * Sound is decoded in a window as it plays (long-film round): the sounds of the next `SOUND_AHEAD_SEC` before Play
 * starts, more as the clock moves (`topUpSound`, about once a second), and a sound that ended `SOUND_KEEP_BEHIND_SEC` ago
 * is freed. A whole 10-minute film decoded up front was hundreds of MB before the first frame played.
 */
export const SOUND_AHEAD_SEC = 15
export const SOUND_KEEP_BEHIND_SEC = 30

export class PreviewEngine {
  private compositor: Compositor
  /** The plan on screen (the dev hook draws its titles for the parity check). */
  plan: RenderPlan | null = null
  private scale = 1
  private decoders = new Map<string, { path: string; dec: Decoder }>()
  private sounds = new Map<string, AudioBuffer>()
  /** Sounds being decoded: an overlapping top-up waits for the same decode instead of starting another. */
  private decodingSounds = new Map<string, Promise<void>>()
  /** Files whose sound did not decode: not fetched again until the next Play. */
  private failedSounds = new Set<string>()
  /** Files whose sounds the playing schedule holds. */
  private scheduledSounds = new Set<string>()
  private lastTopUp = 0
  private ctx: AudioContext | null = null
  /** All sound goes through here to the speakers, and through a splitter into one analyser per channel (the meter). */
  private master: {
    gain: GainNode; meters: [AnalyserNode, AnalyserNode]; buf: Float32Array<ArrayBuffer>
    /** K-weighted, for the loudness reading; `blocks`: its mean squares of the last 3 s. */
    weighted: [AnalyserNode, AnalyserNode]; wbuf: Float32Array<ArrayBuffer>; blocks: { t: number; ms: [number, number] }[]
  } | null = null
  private stopAudio: ((at?: number) => void) | null = null
  /** An edit while playing restarts the sound after the edits pause (a slider drag commits on every move). */
  private restartTimer: ReturnType<typeof setTimeout> | undefined
  private restartSince: number | null = null
  private raf = 0
  private drawing = false
  private disposed = false
  /** The newest draw; an older one that finishes later neither draws nor reports (latest wins while scrubbing). */
  private drawSeq = 0
  /** The newest play or pause; a play still waiting for its sound gives up when it is no longer the newest. */
  private playToken = 0
  private clock = { frame0: 0, t0: 0, rate: 0 }
  frame = 0
  /** The last frame drawn used a 33³ stand-in for a colour table that is still being prepared (the "≈" mark). */
  approxColour = false
  private bakers = new Bakers()
  private tables = new GradeTables(this.bakers.bake, () => this.tablesReady(), (file) => this.loadLut(file))
  /** Titles drawn once their fonts load (a redraw shows them, as a better colour table does). */
  private titleImages = new TitleImages(() => this.tablesReady())
  private split: number | null = null
  readonly decodeMs: number[] = []
  dropped = 0
  drawn = 0

  constructor(
    private canvas: HTMLCanvasElement,
    private onFrame: (frame: number, playing: boolean) => void,
    /** Called when playback runs off either end by itself (not on pause). */
    private onStopped: () => void = () => {},
    /** A clip that can not be drawn while playing (long-film round): playback pauses and says which. */
    private onError: (message: string) => void = () => {},
  ) {
    this.compositor = createCompositor(canvas)
    canvas.addEventListener?.('webglcontextlost', this.contextLost)
    canvas.addEventListener?.('webglcontextrestored', this.contextRestored)
  }

  /** The canvas lost its WebGL context (a graphics driver reset, too many contexts): nothing draws until it is back. */
  private lost = false
  private quality: 'full' | 'half' = 'full'

  private contextLost = (e: Event) => {
    e.preventDefault() // without it the browser never restores the context
    this.lost = true
    this.pause()
    this.onError('The graphics card was reset. The preview comes back by itself.')
  }

  /** Every texture and program died with the context: a new compositor, the plan set again, the frame drawn again. */
  private contextRestored = () => {
    this.lost = false
    this.compositor = createCompositor(this.canvas)
    const plan = this.plan
    if (!plan) return
    this.setPlan(plan, this.quality)
    void this.drawAt(this.frame).then((ok) => { if (ok) this.onFrame(this.frame, false) }, (err: unknown) => this.onError(String(err)))
  }

  get playing() { return this.clock.rate !== 0 }

  setPlan(plan: RenderPlan, quality: 'full' | 'half') {
    const replaced = this.plan !== null && this.plan !== plan
    this.plan = plan
    // An edit while playing: the picture follows the new plan at once, the sound once the edits pause for 120 ms (at
    // least every 300 ms during a long drag), from where the picture is then. Restarting on every move of a slider kept
    // the sound silent for the whole drag.
    if (replaced && this.clock.rate === 1) {
      const now = performance.now()
      this.restartSince ??= now
      clearTimeout(this.restartTimer)
      this.restartTimer = setTimeout(() => { this.restartSince = null; void this.restartSound() }, Math.max(0, Math.min(120, this.restartSince + 300 - now)))
    }
    this.quality = quality
    this.scale = quality === 'half' ? 0.5 : 1
    this.compositor.resize(Math.round(plan.width * this.scale), Math.round(plan.height * this.scale))
    const live = new Set(plan.video.map((v) => v.clipId))
    for (const [id, d] of this.decoders) if (!live.has(id)) { d.dec.dispose(); this.decoders.delete(id) }
    this.preloaded.clear()
    if (this.frame >= plan.durationFrames) this.frame = Math.max(0, plan.durationFrames - 1)
    this.tables.prefetchPlan(plan.video.flatMap((v) => (v.grade ? [v.grade] : [])))
    this.titleImages.prepare(plan)
    this.compositor.setSplit(this.split === null ? null : this.split * plan.width)
  }

  /** Before/After: left of this fraction of the width the clips show without their grade; null = off. */
  setSplit(x: number | null) {
    this.split = x
    this.compositor.setSplit(x === null || !this.plan ? null : x * this.plan.width)
  }

  /** A project's imported LUT, read through the route that stored it. */
  private async loadLut(file: string) {
    const id = this.plan?.projectId
    if (!id) return null
    const res = await fetch(`/api/movies/${id}/lut?file=${encodeURIComponent(file)}`)
    return res.ok ? parseCube(await res.text()) : null
  }

  /** A better colour table arrived: show it now when paused (playback picks it up on its next frame). */
  private tablesReady() {
    if (this.disposed || this.playing) return
    void this.drawAt(this.frame).then((ok) => { if (ok) this.onFrame(this.frame, false) }, () => {})
  }

  private decoderFor(v: PlanVideo): Decoder | null {
    if (!v.assetPath) return null
    const have = this.decoders.get(v.clipId)
    // Map order is use order: a decoder used now moves to the end.
    this.decoders.delete(v.clipId)
    if (have && have.path === v.assetPath) {
      this.decoders.set(v.clipId, have)
      return have.dec
    }
    have?.dec.dispose()
    const dec = v.kind === 'image' ? new StillDecoder(v.assetPath) : new ClipDecoder(v.assetPath)
    this.decoders.set(v.clipId, { path: v.assetPath, dec })
    return dec
  }

  /** Close the least recently used decoders past `MAX_DECODERS`, never one of `keep` (the frame on screen). */
  private trimDecoders(keep: Set<string>) {
    for (const [id, d] of this.decoders) {
      if (this.decoders.size <= MAX_DECODERS) return
      if (keep.has(id)) continue
      d.dec.dispose()
      this.decoders.delete(id)
    }
  }

  /** Clips already asked for their first frame ahead of their cut (asked once per plan). */
  private preloaded = new Set<string>()

  /**
   * While playing: the next clip that starts within `PRELOAD_SEC` after `frame` is asked for its first frame now (the
   * file opened, its first keyframe decoded), so the cut shows it on time.
   */
  async preloadNext(frame: number): Promise<void> {
    const plan = this.plan
    if (!plan) return
    const v = plan.video.find((x) => x.startFrame > frame && x.startFrame <= frame + PRELOAD_SEC * plan.fps && !this.preloaded.has(x.clipId))
    if (!v) return
    this.preloaded.add(v.clipId)
    const pic = await this.decoderFor(v)?.frameAt(pickTime(v, 0, plan.fps)).catch(() => null)
    pic?.release()
  }

  /** Draw one output frame; resolves true once it is on the canvas, false when a newer draw took its place. */
  async drawAt(frame: number): Promise<boolean> {
    const plan = this.plan
    if (!plan || this.disposed || this.lost) return false
    const seq = ++this.drawSeq
    try {
      return await this.draw(plan, frame, seq)
    } catch (err) {
      // A decode still in flight when the engine was disposed, or a stale draw whose decoder a newer draw closed
      // (long films keep six), fails; nobody is waiting for it.
      if (!this.disposed && seq === this.drawSeq) throw err
      return false
    }
  }

  private async draw(plan: RenderPlan, frame: number, seq: number): Promise<boolean> {
    const started = performance.now()
    const L = layersAt(plan, frame)
    const pics: Picture[] = []
    let approx = false
    const layer = async (v: PlanVideo, pickSec: number): Promise<DrawLayer | null> => {
      // Never draw a graded clip ungraded: wait for at least its stand-in table (they are asked for with the plan).
      const [pic] = await Promise.all([this.decoderFor(v)?.frameAt(pickSec, () => seq !== this.drawSeq), v.grade ? this.tables.whenAvailable(v.grade) : null])
      if (!pic) return null
      pics.push(pic)
      const t = v.grade ? this.tables.table(v.grade) : null
      if (v.grade?.tableKey && !t?.exact) approx = true
      const c = v.cropPx
      return {
        frame: pic.source, turns: (pic.turns + (v.view?.turn ?? 0)) % 4, mirror: !!v.view?.mirror,
        box: pictureBox(v, frame - v.startFrame, plan.width, plan.height),
        crop: c ? [c.x / v.srcWidth, c.y / v.srcHeight, c.w / v.srcWidth, c.h / v.srcHeight] : null,
        lut: t, spatial: v.grade ?? null,
      }
    }
    // Both layers settle before anything is drawn or thrown: a frame decoded for one is released even if the other fails.
    const settled = await Promise.allSettled([L.a ? layer(L.a.v, L.a.pickSec) : null, L.b ? layer(L.b.v, L.b.pickSec) : null])
    const failed = settled.find((r) => r.status === 'rejected')
    if (failed || seq !== this.drawSeq) {
      pics.forEach((p) => p.release())
      if (failed) throw (failed as PromiseRejectedResult).reason
      return false
    }
    const [a, b] = settled.map((r) => (r as PromiseFulfilledResult<DrawLayer | null>).value)
    this.trimDecoders(new Set([L.a?.v.clipId, L.b?.v.clipId].filter((x): x is string => !!x)))
    this.approxColour = approx
    const out = { width: plan.width, height: plan.height }
    // Titles on top, at the export's fade; one whose picture is not drawn yet shows on the redraw that follows.
    const titles: TitleLayer[] = []
    for (const t of plan.titles ?? []) {
      const alpha = titleAlpha(t, frame)
      const img = alpha > 0 ? this.titleImages.get(t, plan.width, plan.height) : null
      if (img) titles.push({ key: `${t.clipId}:${JSON.stringify(t.spec)}@${plan.width}x${plan.height}`, image: img.image, box: img.box, alpha })
    }
    if (L.b && b) this.compositor.draw(out, a, { ...b, kind: L.b.v.transitionIn!.kind, progress: 1 - L.b.progress }, frame, titles)
    else this.compositor.draw(out, a ?? b, undefined, frame, titles)
    pics.forEach((p) => p.release())
    this.frame = frame
    this.drawn++
    this.decodeMs.push(performance.now() - started)
    if (this.decodeMs.length > 600) this.decodeMs.shift()
    return true
  }

  async seek(frame: number) {
    const plan = this.plan
    if (!plan) return
    const f = Math.max(0, Math.min(plan.durationFrames - 1, Math.round(frame)))
    const wasPlaying = this.playing
    const rate = this.clock.rate
    if (wasPlaying) this.pause()
    if (await this.drawAt(f)) this.onFrame(f, false)
    if (wasPlaying) await this.shuttle(rate)
  }

  /** Play at a rate: 1 with sound; 2, −1, −2 silent (J/K/L shuttle); 0 stops. */
  async shuttle(rate: number) {
    const plan = this.plan
    if (!plan) return
    this.pause()
    if (rate === 0) return
    const token = this.playToken
    let start = this.frame
    if (rate > 0 && start >= plan.durationFrames - 1) start = 0
    this.clock = { frame0: start, t0: performance.now() / 1000, rate }
    if (rate === 1) {
      const { ctx, dest } = this.ensureAudio()
      await ctx.resume()
      if (token !== this.playToken) return
      this.failedSounds.clear() // Play tries a sound that failed before again
      await this.loadSounds(ctx, plan, start / plan.fps)
      if (token !== this.playToken) return // paused, or played again, while the sound was loading
      // The newest plan: an edit made while the sound loaded is in it (its own restart had nothing to replace yet). A
      // later edit restarts the sound once this one plays.
      const latest = this.plan ?? plan
      if (latest !== plan) await this.loadSounds(ctx, latest, start / latest.fps)
      if (token !== this.playToken) return
      this.stopAudio = scheduleAudio(ctx, latest, start, this.sounds, dest)
      this.scheduledSounds = new Set(this.sounds.keys())
      this.clock.t0 = ctx.currentTime + 0.05
      this.lastTopUp = ctx.currentTime
    }
    this.loop()
  }

  /**
   * The loudness of the last 3 s (BS.1770 short-term, ungated: part 7's "LUFS now"), from the K-weighted analysers; each
   * call adds the newest block, so the meter's polling is its clock. Null while silent.
   */
  shortTermLufs(): number | null {
    const m = this.master
    if (!m || !this.ctx) return null
    const ms = m.weighted.map((a) => {
      a.getFloatTimeDomainData(m.wbuf)
      let sum = 0
      for (const x of m.wbuf) sum += x * x
      return sum / m.wbuf.length
    }) as [number, number]
    const now = this.ctx.currentTime
    m.blocks.push({ t: now, ms })
    while (m.blocks.length > 0 && m.blocks[0].t <= now - 3) m.blocks.shift()
    return shortTermLufs(m.blocks, now)
  }

  /** Peak level of each channel over the last ~21 ms, in dBFS (-Infinity when silent or before the first play). */
  levels(): [number, number] {
    const m = this.master
    if (!m) return [-Infinity, -Infinity]
    return m.meters.map((a) => {
      a.getFloatTimeDomainData(m.buf)
      let peak = 0
      for (const x of m.buf) peak = Math.max(peak, Math.abs(x))
      return peak > 0 ? 20 * Math.log10(peak) : -Infinity
    }) as [number, number]
  }

  private ensureAudio(): { ctx: AudioContext; dest: AudioNode } {
    this.ctx ??= new AudioContext()
    if (!this.master) {
      const gain = this.ctx.createGain()
      const split = this.ctx.createChannelSplitter(2)
      const meters = [this.ctx.createAnalyser(), this.ctx.createAnalyser()] as [AnalyserNode, AnalyserNode]
      // Two speaker channels, so a mono sound reaches both meters (and both speakers) as it does in the export.
      gain.channelCount = 2
      gain.channelCountMode = 'explicit'
      gain.channelInterpretation = 'speakers'
      gain.connect(this.ctx.destination)
      gain.connect(split)
      meters.forEach((a, i) => { a.fftSize = 1024; split.connect(a, i) })
      // BS.1770's K-weighting (a +4 dB shelf from 1.68 kHz, a high-pass at 38 Hz), for the loudness reading.
      const shelf = this.ctx.createBiquadFilter()
      shelf.type = 'highshelf'
      shelf.frequency.value = 1681.97
      shelf.gain.value = 4
      const highpass = this.ctx.createBiquadFilter()
      highpass.type = 'highpass'
      highpass.frequency.value = 38.135
      highpass.Q.value = 20 * Math.log10(0.5003) // Web Audio reads a high-pass Q in dB
      const wsplit = this.ctx.createChannelSplitter(2)
      const weighted = [this.ctx.createAnalyser(), this.ctx.createAnalyser()] as [AnalyserNode, AnalyserNode]
      gain.connect(shelf)
      shelf.connect(highpass)
      highpass.connect(wsplit)
      weighted.forEach((a, i) => { a.fftSize = 4096; wsplit.connect(a, i) })
      this.master = { gain, meters, buf: new Float32Array(1024), weighted, wbuf: new Float32Array(4096), blocks: [] }
    }
    return { ctx: this.ctx, dest: this.master.gain }
  }

  /** Decode the sounds that play between `fromSec` and `fromSec + SOUND_AHEAD_SEC` and are not held yet. */
  private async loadSounds(ctx: BaseAudioContext, plan: RenderPlan, fromSec: number) {
    const toSec = fromSec + SOUND_AHEAD_SEC
    const paths = new Set(plan.audio
      .filter((a) => a.startFrame / plan.fps < toSec && (a.startFrame + a.frames) / plan.fps > fromSec)
      .map((a) => a.assetPath)
      .filter((p) => !this.sounds.has(p) && !this.failedSounds.has(p)))
    await Promise.all([...paths].map((p) => {
      let pending = this.decodingSounds.get(p)
      if (!pending) {
        pending = decodeSound(ctx, p).then((buf) => {
          if (buf) this.sounds.set(p, buf)
          else this.failedSounds.add(p)
        }).finally(() => this.decodingSounds.delete(p))
        this.decodingSounds.set(p, pending)
      }
      return pending
    }))
  }

  /** Clip decoders open now (dev checks: at most `MAX_DECODERS` after a draw). */
  get decodersOpen(): number {
    return this.decoders.size
  }

  /** The files whose decoded sound is held now (dev checks and tests). */
  soundsHeld(): string[] {
    return [...this.sounds.keys()]
  }

  /**
   * While playing with sound: decode the sounds of the next `SOUND_AHEAD_SEC`, schedule the ones the playing schedule does
   * not hold yet from where the picture is, and free sounds that ended `SOUND_KEEP_BEHIND_SEC` ago or left the plan.
   */
  async topUpSound(): Promise<void> {
    const plan = this.plan
    if (!plan || this.clock.rate !== 1 || !this.stopAudio || !this.ctx || !this.master) return
    const token = this.playToken
    const ctx = this.ctx
    this.lastTopUp = ctx.currentTime
    const nowSec = Math.max(0, this.clock.frame0 / plan.fps + (ctx.currentTime - this.clock.t0))
    await this.loadSounds(ctx, plan, nowSec)
    if (token !== this.playToken || this.plan !== plan || !this.stopAudio) return
    const fresh = new Map([...this.sounds].filter(([p]) => !this.scheduledSounds.has(p)))
    if (fresh.size > 0) {
      const lead = 0.05
      const frame = this.clock.frame0 + (ctx.currentTime + lead - this.clock.t0) * plan.fps
      const stopMore = scheduleAudio(ctx, plan, Math.max(0, frame), fresh, this.master.gain, lead)
      const stopBefore = this.stopAudio
      this.stopAudio = (at?: number) => { stopBefore(at); stopMore(at) }
      for (const p of fresh.keys()) this.scheduledSounds.add(p)
    }
    this.freeSounds(plan, nowSec)
  }

  /** Drop sounds no longer in the plan, and those whose every use ended `SOUND_KEEP_BEHIND_SEC` before `nowSec`. */
  private freeSounds(plan: RenderPlan, nowSec: number) {
    const lastEnd = new Map<string, number>()
    for (const a of plan.audio) lastEnd.set(a.assetPath, Math.max(lastEnd.get(a.assetPath) ?? 0, (a.startFrame + a.frames) / plan.fps))
    for (const p of [...this.sounds.keys()]) {
      const end = lastEnd.get(p)
      if (end === undefined || end < nowSec - SOUND_KEEP_BEHIND_SEC) {
        this.sounds.delete(p)
        this.scheduledSounds.delete(p)
      }
    }
  }

  /**
   * The newest plan's sound in place of the playing one, from the moment the new sound can start: the old one stops
   * there, and the picture's clock runs on untouched. Before the first sound is playing there is nothing to replace
   * (that play schedules the newest plan itself).
   */
  private async restartSound() {
    const plan = this.plan
    if (!plan || this.clock.rate !== 1 || !this.stopAudio) return
    const token = this.playToken
    const { ctx, dest } = this.ensureAudio()
    await this.loadSounds(ctx, plan, Math.max(0, this.clock.frame0 / plan.fps + (ctx.currentTime - this.clock.t0)))
    if (token !== this.playToken || this.plan !== plan || this.clock.rate !== 1 || !this.stopAudio) return
    const lead = 0.05
    const at = ctx.currentTime + lead
    const frame = this.clock.frame0 + (at - this.clock.t0) * plan.fps
    this.stopAudio(at)
    this.stopAudio = scheduleAudio(ctx, plan, Math.max(0, frame), this.sounds, dest, lead)
    this.scheduledSounds = new Set(this.sounds.keys())
  }

  /** Dev builds: the sound of `frames` output frames from `fromFrame`, rendered offline through the same schedule. */
  async renderSound(fromFrame: number, frames: number): Promise<Float32Array[]> {
    const plan = this.plan
    if (!plan) return []
    const octx = new OfflineAudioContext(2, Math.max(1, Math.round((frames / plan.fps) * 48000)), 48000)
    const buffers = new Map<string, AudioBuffer>()
    // The whole range at once (dev checks): its own buffers, outside the playing window.
    await Promise.all([...new Set(plan.audio.map((a) => a.assetPath))].map(async (p) => {
      const buf = await decodeSound(octx, p)
      if (buf) buffers.set(p, buf)
    }))
    scheduleAudio(octx, plan, fromFrame, buffers, octx.destination, 0)
    const out = await octx.startRendering()
    return [out.getChannelData(0), out.getChannelData(1)]
  }

  private now() {
    return this.clock.rate === 1 && this.ctx ? this.ctx.currentTime : performance.now() / 1000
  }

  private loop = () => {
    const plan = this.plan
    if (!plan || this.clock.rate === 0) return
    // The sound starts a moment after play (its lead time): hold the first frame until the clock reaches it.
    const elapsed = Math.max(0, this.now() - this.clock.t0)
    const target = this.clock.frame0 + Math.trunc(elapsed * plan.fps * this.clock.rate)
    if (target >= plan.durationFrames || target < 0) {
      this.pause()
      this.onFrame(this.frame, false)
      this.onStopped()
      return
    }
    if (this.clock.rate > 0) void this.preloadNext(target)
    if (this.clock.rate === 1 && this.ctx && this.ctx.currentTime - this.lastTopUp >= 1) void this.topUpSound()
    if (target !== this.frame && !this.drawing) {
      if (Math.abs(target - this.frame) > 1) this.dropped += Math.abs(target - this.frame) - 1
      this.drawing = true
      void this.drawAt(target).then(
        () => { this.drawing = false; this.onFrame(this.frame, true) },
        // A broken take: pause on the frame before it and name it, instead of retrying it every frame while the sound
        // runs on (long-film round). Play again tries it again.
        (err: unknown) => {
          this.drawing = false
          this.pause()
          this.onFrame(this.frame, false)
          const v = plan.video.find((x) => target >= x.startFrame && target < x.startFrame + x.frames)
          this.onError(`${v?.name ?? 'A clip'} could not be played: ${err instanceof Error ? err.message : String(err)}`)
        },
      )
    }
    this.raf = requestAnimationFrame(this.loop)
  }

  pause() {
    this.playToken++
    clearTimeout(this.restartTimer)
    this.restartSince = null
    cancelAnimationFrame(this.raf)
    this.stopAudio?.()
    this.stopAudio = null
    this.clock = { ...this.clock, rate: 0 }
  }

  readPixels() { return this.compositor.readPixels() }

  dispose() {
    this.disposed = true
    this.canvas.removeEventListener?.('webglcontextlost', this.contextLost)
    this.canvas.removeEventListener?.('webglcontextrestored', this.contextRestored)
    this.pause()
    for (const d of this.decoders.values()) d.dec.dispose()
    this.decoders.clear()
    void this.ctx?.close()
    this.bakers.dispose()
    this.compositor.dispose()
  }
}
