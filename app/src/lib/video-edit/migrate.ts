import {
  PROJECT_VERSION, SHAPE_SIZES,
  type MovieClip, type MovieProject, type MovieTrack, type ProjectShape, type TitleSpec,
} from '@/types/movie'
import { relayoutVideo } from './timeline'
import { FPS } from './export-request'
import { DEFAULT_TITLE, TITLE_FADE_SEC, TITLE_FONTS } from './title'

const EPS = 0.001
const clipEnd = (c: MovieClip) => c.startSec + (c.outSec - c.inSec)
const overlaps = (a: MovieClip, b: MovieClip) => a.startSec < clipEnd(b) - EPS && b.startSec < clipEnd(a) - EPS

/** The shape whose ratio is nearest to width/height (compared on a log scale, so 2:1 and 1:2 are equally far). */
export function shapeOf(width: number, height: number): ProjectShape {
  const r = Math.log(width / height)
  let best: ProjectShape = '16:9'
  let bestDist = Infinity
  for (const shape of Object.keys(SHAPE_SIZES) as ProjectShape[]) {
    const { width: w, height: h } = SHAPE_SIZES[shape]
    const d = Math.abs(r - Math.log(w / h))
    if (d < bestDist) { best = shape; bestDist = d }
  }
  return best
}

/** A clip as Movie Maker v1 saved it: its crossfade was an overlap with the clip before. */
type V1Clip = MovieClip & { crossfadeWithPrevious?: number }

/** A v1 clip without the v1-only field; a v1 crossfade becomes a fade transition. */
function convertClip(c: V1Clip, keepTransition: boolean): MovieClip {
  const { crossfadeWithPrevious: fade, ...rest } = c
  return keepTransition && fade && fade > 0 ? { ...rest, transitionIn: { kind: 'fade', durationSec: fade } } : rest
}

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const opt = (v: unknown) => v === undefined || num(v)
const size = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 16384

/**
 * A project document is data from a file someone may have shared (a bundle), and its numbers end up in ffmpeg's filter
 * graph (`fps=${fps}`): every number that reaches it must be one, and the frame rate one of the editor's.
 */
function looksLikeProject(raw: unknown): raw is MovieProject {
  const p = raw as Partial<MovieProject> | null
  if (!p || typeof p.id !== 'string' || !Array.isArray(p.tracks) || !Array.isArray(p.assets) || !p.settings) return false
  const s = p.settings
  if (!size(s.width) || !size(s.height) || !num(s.fps)) return false
  if (!p.assets.every((a) => a && typeof a.path === 'string' && num(a.durationSec) && opt(a.width) && opt(a.height) && opt(a.fps))) return false
  return p.tracks.every((t) => t && Array.isArray(t.clips) && t.clips.every((c) => c && num(c.startSec) && num(c.inSec) && num(c.outSec)
    && opt(c.volume) && opt(c.fadeInSec) && opt(c.fadeOutSec) && opt(c.transitionIn?.durationSec) && opt(c.speed?.rate)
    && (c.speed?.curve?.points ?? []).every((x) => num(x.at) && num(x.rate))
    && (c.freezes ?? []).every((f) => num(f.atSec) && num(f.durationSec))
    && (c.volumePoints ?? []).every((v) => num(v.atSec) && num(v.gain))
    && (!c.frame?.crop || ['x', 'y', 'w', 'h'].every((k) => num(c.frame!.crop![k as 'x'])))))
}

const COLOR = /^#[0-9a-f]{6}$/i
const PLACES = ['top-left', 'top', 'top-right', 'left', 'middle', 'right', 'bottom-left', 'bottom', 'bottom-right']

/** A title whose fields are all what the drawing expects; one that is not takes a new title's (B-38). */
function cleanTitle(raw: unknown): TitleSpec {
  const t = (raw && typeof raw === 'object' ? raw : {}) as TitleSpec
  const { at, box, ...rest } = t
  return {
    ...rest,
    text: typeof t.text === 'string' ? t.text : DEFAULT_TITLE.text,
    font: typeof t.font === 'string' && Object.hasOwn(TITLE_FONTS, t.font) ? t.font : DEFAULT_TITLE.font,
    size: num(t.size) && t.size > 0 && t.size <= 100 ? t.size : DEFAULT_TITLE.size,
    color: COLOR.test(String(t.color)) ? t.color : DEFAULT_TITLE.color,
    edge: ['shadow', 'outline', 'none'].includes(t.edge) ? t.edge : DEFAULT_TITLE.edge,
    place: PLACES.includes(t.place) ? t.place : DEFAULT_TITLE.place,
    ...(at && num(at.x) && num(at.y) ? { at } : {}),
    ...(box && COLOR.test(String(box.color)) && num(box.opacity) ? { box: { ...box, opacity: Math.min(1, Math.max(0, box.opacity)) } } : {}),
  }
}

/**
 * The project with clean titles: a bad one used to load, and then every export failed with a message about something
 * else. Before `looksLikeProject`, which has the last word, so a title's bad fade is a default and not a refusal.
 */
function withCleanTitles(raw: unknown): unknown {
  const p = raw as MovieProject | null
  if (!p || !Array.isArray(p.tracks)) return raw
  const fade = (v: unknown) => (v === undefined || (num(v) && (v as number) >= 0) ? v : TITLE_FADE_SEC) as number | undefined
  const clean = (c: MovieClip): MovieClip => (!c || c.title === undefined ? c : {
    ...c, title: cleanTitle(c.title),
    ...(c.filmTitle ? { filmTitle: { ...c.filmTitle, title: cleanTitle(c.filmTitle.title) } } : {}),
    ...('fadeInSec' in c ? { fadeInSec: fade(c.fadeInSec) } : {}), ...('fadeOutSec' in c ? { fadeOutSec: fade(c.fadeOutSec) } : {}),
  })
  return { ...p, tracks: p.tracks.map((t) => (t && Array.isArray(t.clips) ? { ...t, clips: t.clips.map(clean) } : t)) }
}

/**
 * Bring a saved project to the current document version. A v1 Movie Maker project had several free video tracks with
 * gaps; v2 has one gapless video track. Clips from the other video tracks move into the gaps they fit, or to the end.
 */
export function migrateProject(saved: unknown): { project: MovieProject; notices: string[] } {
  const input = withCleanTitles(saved)
  if (!looksLikeProject(input)) throw new Error('Not a movie project')
  // Any other number (an old Director project, a hand edit) snaps to the nearest of the editor's rates: refusing it
  // would leave the project unopenable, and a number cannot inject anything.
  const fps = FPS.reduce((a, b) => (Math.abs(b - input.settings.fps) < Math.abs(a - input.settings.fps) ? b : a))
  const raw: MovieProject = { ...input, settings: { ...input.settings, fps } }
  const version = (raw as { version?: unknown }).version
  if (typeof version === 'number' && version > PROJECT_VERSION) throw new Error('This project was made by a newer Raccoon Studio')
  // Movie Maker's files had no version (or 1); anything else is not one of ours.
  if (version !== PROJECT_VERSION && version !== undefined && version !== 1) throw new Error('Not a movie project: unknown version')
  if (version === PROJECT_VERSION) {
    // A v2 file is input too (a bundle, the Director, a hand edit): one video track, laid out on the frame grid.
    if (raw.tracks.filter((t) => t.kind === 'video').length !== 1) throw new Error('Not a movie project: it needs one video track')
    if (!Object.hasOwn(SHAPE_SIZES, raw.settings.shape)) throw new Error('Not a movie project: unknown shape')
    return { project: relayoutVideo(raw), notices: [] }
  }

  const videos = raw.tracks.filter((t) => t.kind === 'video')
  const firstTrack = videos[0]
  const base = [...(firstTrack?.clips ?? [])].sort((a, b) => a.startSec - b.startSec)
  const fitted: MovieClip[] = base.map((c) => convertClip(c, true))
  const appended: MovieClip[] = []
  const others = videos.slice(1).flatMap((t) => t.clips).sort((a, b) => a.startSec - b.startSec)
  for (const c of others) {
    const moved = convertClip(c, false)
    if (fitted.some((f) => overlaps(f, moved))) appended.push(moved)
    else fitted.push(moved)
  }
  fitted.sort((a, b) => a.startSec - b.startSec)
  const videoClips = [...fitted, ...appended]

  const tracks: MovieTrack[] = [
    { id: firstTrack?.id ?? 'video', kind: 'video', clips: videoClips },
    ...raw.tracks
      .filter((t) => t.kind === 'audio')
      .map((t): MovieTrack => ({ id: t.id, kind: 'audio', role: 'music', clips: t.clips.map((c) => convertClip(c, false)) })),
  ]

  const notices = appended.length === 0 ? [] : [
    `${appended.length} clip${appended.length === 1 ? '' : 's'} from the old second video track `
    + `${appended.length === 1 ? 'was' : 'were'} moved to the end of the video.`,
  ]
  const { width, height } = raw.settings
  return {
    project: relayoutVideo({
      ...raw,
      version: PROJECT_VERSION,
      settings: { ...raw.settings, shape: shapeOf(width, height) },
      tracks,
    }),
    notices,
  }
}
