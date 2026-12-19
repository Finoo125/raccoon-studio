import { ALL_FORMATS, Input, UrlSource, VideoSampleSink, type VideoSample } from 'mediabunny'

/**
 * Exact frames from a clip file, decoded with Mediabunny (WebCodecs) instead of seeking a `<video>` element, which does
 * not promise frame accuracy. Reads the file from disk through `/api/movies/media` (never ComfyUI's `/view`).
 *
 * `frameAt(t)` returns the last frame whose timestamp is ≤ t, like ffmpeg's frame picking; a forward run of times
 * (playback) reuses one decode stream, any jump back or far ahead starts a new one.
 */

/** `turns`: clockwise quarter turns from the stored frame to the upright picture (a phone clip's rotation). */
export interface Picture { source: TexImageSource; turns: number; release(): void }

export const mediaUrl = (path: string) => `/api/movies/media?path=${encodeURIComponent(path)}`

export class ClipDecoder {
  private input: Input
  private sink: Promise<VideoSampleSink | null> | null = null
  private iter: AsyncGenerator<VideoSample, void, unknown> | null = null
  private cur: VideoSample | null = null
  private next: VideoSample | null = null
  private busy: Promise<unknown> = Promise.resolve()
  private disposed = false

  constructor(private path: string) {
    this.input = new Input({ source: new UrlSource(mediaUrl(path)), formats: ALL_FORMATS })
  }

  /** The file's video track, opened once; a failed open is asked again next time (a file copied in late, a busy server). */
  private openSink(): Promise<VideoSampleSink | null> {
    if (this.sink) return this.sink
    const sink = this.input.getPrimaryVideoTrack().then((t) => (t ? new VideoSampleSink(t) : null))
    this.sink = sink
    sink.catch(() => {
      if (this.sink !== sink) return
      this.sink = null
      this.input.dispose()
      this.input = new Input({ source: new UrlSource(mediaUrl(this.path)), formats: ALL_FORMATS })
    })
    return sink
  }

  /**
   * Decode calls are serialised: the stream is shared state. `stale`: asked when the call's turn comes; true (a newer
   * seek came while it waited behind a slower decode) skips it, so a scrub does not drain a queue of old seeks.
   */
  frameAt(t: number, stale?: () => boolean): Promise<Picture | null> {
    const run = this.busy.then(() => (this.disposed || stale?.() ? null : this.decode(t)))
    this.busy = run.catch(() => undefined)
    return run
  }

  private dropStream() {
    this.cur?.close()
    if (this.next !== this.cur) this.next?.close()
    this.cur = null
    this.next = null
    void this.iter?.return().catch(() => {})
    this.iter = null
  }

  private async restart(sink: VideoSampleSink, t: number) {
    this.cur?.close()
    this.next?.close()
    this.cur = null
    this.next = null
    // Ending the old stream lets Mediabunny close the frames it decoded ahead.
    await this.iter?.return()
    this.iter = sink.samples(Math.max(0, t - 0.25))
    this.next = (await this.iter.next()).value ?? null
  }

  private async decode(t: number): Promise<Picture | null> {
    const sink = await this.openSink()
    if (!sink) return null
    const curT = this.cur?.timestamp ?? -Infinity
    try {
      if (!this.iter || t < curT - 1e-6 || t > curT + 1) await this.restart(sink, t)
      while (this.next && this.next.timestamp <= t + 1e-6) {
        this.cur?.close()
        this.cur = this.next
        this.next = (await this.iter!.next()).value ?? null
      }
    } catch (err) {
      // A read that failed mid-stream (a busy server): the iterator only repeats its error, and `cur` may be `next`.
      // Drop the stream, so the next call starts a new one (final review #4).
      this.dropStream()
      throw err
    }
    if (!this.cur) {
      // Before the stream's first frame (a seek into a long GOP): ask for it directly.
      const s = await sink.getSample(t)
      if (!s) return null
      const frame = s.toVideoFrame()
      const turns = s.rotation / 90
      s.close()
      return { source: frame, turns, release: () => frame.close() }
    }
    // toVideoFrame() hands over the stored (coded) frame; ffmpeg autorotates, so the compositor turns it upright.
    const frame = this.cur.toVideoFrame()
    return { source: frame, turns: this.cur.rotation / 90, release: () => frame.close() }
  }

  /** After the decode in flight, if any: closing its frames under it left the ones it decoded next open (review #24). */
  dispose() {
    this.disposed = true
    void this.busy.then(() => {
      this.dropStream()
      this.input.dispose()
    })
  }
}

/** A still picture: decoded once, the same frame at every time. */
export class StillDecoder {
  private bitmap: Promise<ImageBitmap | null>
  constructor(path: string) {
    this.bitmap = fetch(mediaUrl(path)).then((r) => r.blob()).then((b) => createImageBitmap(b)).catch(() => null)
  }
  async frameAt(): Promise<Picture | null> {
    const bmp = await this.bitmap
    return bmp ? { source: bmp, turns: 0, release: () => {} } : null
  }
  dispose() { void this.bitmap.then((b) => b?.close()) }
}
