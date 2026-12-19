import type { Adjustments, ColorWheels, FilterState, HslMixer, ToneCurve } from '@/lib/photo-edit/types'

export type AssetKind = 'video' | 'audio' | 'image'

/**
 * A clip's colour (spec §4.1): the Photo Editor's look and sliders, plus an imported LUT and a colour match. Its point
 * operations bake into one colour table (`lib/video-edit/grade.ts`); texture, clarity, sharpening, vignette and grain
 * run as filters of their own. `adjustments.dehaze` is never used (spec non-goal).
 */
export interface ClipGrade {
  /** Photo Editor look (preset id) and its strength, 0..1. */
  look: FilterState
  adjustments: Adjustments
  curve: ToneCurve
  hsl: HslMixer
  wheels: ColorWheels
  /** An imported `.cube`, stored under the project's `luts/` folder, mixed in by `strength` (0..1). */
  lut?: { file: string; name: string; strength: number }
  /** Colour match against another clip: per RGB channel `gain · v + offset`, before everything else. */
  match?: { gain: [number, number, number]; offset: [number, number, number] }
}
/** 'recorded': made with Record voice (a WAV in the project's assets). */
export type AssetSource = 'gallery' | 'imported' | 'recorded'

export interface MovieAsset {
  id: string
  kind: AssetKind
  source: AssetSource
  /** Absolute path on the server filesystem */
  path: string
  filename: string
  /** Media duration in seconds; 0 for still images */
  durationSec: number
  width?: number
  height?: number
  /** A video's own frame rate (ffprobe's average); absent on assets added before part 6. */
  fps?: number
  hasAudio: boolean
  /** Set at project load when the file is missing on disk */
  offline?: boolean
  /** A take of a Raccoon Film Studio shot (set only by the Film API's cuts; light editor spec §4.3). */
  shot?: AssetShot
}

/** Which Film Studio shot an asset is a take of, as the Film API's cuts last told it. */
export interface AssetShot {
  /** The story-map node, and the take's own id there. */
  node: string
  id: string
  name: string
  /** 1-based place on the film path; none once the shot has left it. */
  index?: number
  /** "take 2 of 3" */
  take: number
  takes: number
  /** Film Studio's pick when the cut was made or last updated. */
  picked: boolean
  chapter?: string
  /** A Film Studio chapter colour: blue, purple, green, red, yellow or grey. */
  color?: string
  /** The node this shot continues (a Continue or From frame wire into it). */
  after?: string
  /** The out the cut gave this take (the next shot's hand-off): an update moves a clip's out only while it equals this. */
  autoOut?: number
  /** The in the cut gave this take (its trim on the story map; none = 0): an update moves a clip's in only while it equals this. */
  autoIn?: number
  /** The sound fades the cut gave this take (a dip at a join that is not a Continue): an update moves a clip's fade only while it equals this. */
  soundIn?: number
  soundOut?: number
  /** The take was deleted on the story map: kept for a clip that still plays it, never offered again. */
  gone?: boolean
}

/** The project document's version. Later parts add optional fields; they never bump it. */
export const PROJECT_VERSION = 2

/** Transition kinds, named as ffmpeg's `xfade` names them (spec §4.2). */
/** A point of a clip's volume line: media time (it stays on the same word when the clip is trimmed), absolute gain. */
export interface VolumePoint {
  atSec: number
  /** Linear gain (1 = as recorded). */
  gain: number
  /** Made by "Quieter when people talk"; replaced whenever what it listens to changes. */
  duck?: true
}

/** What "Quieter when people talk" listens to: voice tracks, or the clips' own sound (and the Clip sound track). */
export type DuckSource = 'voice' | 'clip-sound'

export type CurvePreset = 'montage' | 'hero' | 'bullet' | 'ramp-up' | 'ramp-down' | 'by-hand'
/** A point of a speed curve: where in the trim, in playback order (0..1), and how fast (0.1..4). */
export interface SpeedPoint { at: number; rate: number }
/** A video clip's speed (spec §4.4); `lib/video-edit/timing.ts` turns it into output frames. */
export interface ClipSpeed {
  /** Same speed throughout, 0.25..4 (1 = as recorded); ignored when `curve` is set. */
  rate: number
  /** At least two points, the first at 0 and the last at 1, sorted. */
  curve?: { preset: CurvePreset; points: SpeedPoint[] }
  reverse?: boolean
  /** How frames are made where the clip plays slower than recorded; absent = 'repeat'. */
  slow?: 'repeat' | 'blend' | 'rife'
  /** Absent = true. */
  keepPitch?: boolean
}
/** Hold the frame at a media time (it stays on that frame when the clip is trimmed). */
export interface Freeze { atSec: number; durationSec: number }

/** A face's centre at a media time, as fractions of the upright source picture (Follow the face, spec §4.6). */
export interface FacePoint { atSec: number; x: number; y: number }

/** How a video clip sits in the frame (spec §4.5). */
export interface ClipFrame {
  mode: 'fit' | 'fill' | 'crop'
  /** Crop by hand: a window of the project's shape, as fractions of the turned (and mirrored) picture; it fills the frame. */
  crop?: { x: number; y: number; w: number; h: number }
  /** Clockwise quarter turns. */
  turn?: 1 | 2 | 3
  /** Left-right, after the turn. */
  mirror?: boolean
  /** Played from a stabilised copy (a made file, spec §4.6). */
  stabilise?: boolean
  /** Fill only: the fill follows the face. `path` is absent while the face is being found. */
  followFace?: { path?: FacePoint[] }
}

export type TransitionKind = 'fade' | 'fadeblack' | 'fadewhite' | 'wipeleft' | 'slideleft' | 'zoomin' | 'circleopen' | 'hblur'
/** `durationSec` is what plays (the plan reads only it); `wantSec` the length asked for while the layout has to shorten it. */
export interface Transition { kind: TransitionKind; durationSec: number; wantSec?: number }

export interface MovieClip {
  id: string
  assetId: string
  /**
   * Position on the timeline in seconds. On the video track it follows from the order, the clip lengths and the
   * transitions (the track is gapless); every edit re-lays it out (`lib/video-edit/timeline.ts`).
   */
  startSec: number
  /** Trim window inside the asset (media time); images use 0..duration */
  inSec: number
  outSec: number
  /** 0..1 */
  volume: number
  fadeInSec?: number
  fadeOutSec?: number
  muted?: boolean
  /** Video clips only: the transition from the clip before it. Never on the first clip. It overlaps the two clips. */
  transitionIn?: Transition
  /** Video clips only; absent = fit. */
  frame?: ClipFrame
  /** Video clips only; absent = ungraded (a grade equal to the default is removed, never stored). */
  grade?: ClipGrade
  /** Text and clip-sound clips: the video clip they follow when it moves. */
  linkedTo?: string
  /** Video clips: their sound lives on the clip-sound track. */
  detached?: boolean
  /** The volume line, sorted by `atSec`; absent = `volume` throughout. The clip's Volume scales the whole line. */
  volumePoints?: VolumePoint[]
  /** Music clips: quieter while a voice or the clips' own sound plays (spec §4.7). */
  ducking?: { on: boolean; listensTo: DuckSource[]; reduceDb: number }
  /** Video clips only; absent = as recorded. */
  speed?: ClipSpeed
  /** Video clips only, sorted by `atSec`. */
  freezes?: Freeze[]
  /** Text clips only (their `assetId` is ''): what the title says and how it looks. */
  title?: TitleSpec
  /**
   * A text clip the Film API's cut placed (a Film Studio title): the title, its start after its linked clip's and its
   * length as the cut set them. While the clip is still so, a cut with new titles replaces it; once the patron changed
   * it, the cut drops this and the title is theirs.
   */
  filmTitle?: { node: string; title: TitleSpec; offsetSec: number; lengthSec: number }
}

/** A title's font: the app's own web fonts (Display = Chakra Petch italic, Plain = Manrope, Typewriter = JetBrains Mono). */
export type TitleFont = 'display' | 'body' | 'mono'
/** Where a title sits inside the title-safe area. */
export type TitlePlace = 'top-left' | 'top' | 'top-right' | 'left' | 'middle' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right'

/** A title (spec §2 "Text clip"); sizes are fractions of the frame, so a shape switch re-places it. */
export interface TitleSpec {
  /** One or more lines (`\n`). */
  text: string
  font: TitleFont
  /** Letter height in % of the frame height, 3..25. */
  size: number
  /** `#rrggbb` */
  color: string
  edge: 'shadow' | 'outline' | 'none'
  place: TitlePlace
  /**
   * Placed by hand (dragged on the monitor, part 7): the text block's top-left as fractions of the frame; kept inside the
   * frame. Absent: `place`. Picking a place clears it.
   */
  at?: { x: number; y: number }
  /** A box behind the text (part 7): its colour and opacity (0..1); it reaches a third of the letter height past it. */
  box?: { color: string; opacity: number }
}

export type TrackKind = 'video' | 'audio' | 'text'
/** What an audio track holds: a video clip's own sound once detached, music, or a recorded voice. */
export type AudioRole = 'clip-sound' | 'music' | 'voice'

export interface MovieTrack {
  id: string
  kind: TrackKind
  role?: AudioRole
  /** Kept sorted by startSec. A v2 project has exactly one video track. */
  clips: MovieClip[]
  hidden?: boolean
  muted?: boolean
  locked?: boolean
}

export type ProjectShape = '16:9' | '9:16' | '1:1' | '4:5'

/** The project size each shape starts at. */
export const SHAPE_SIZES: Record<ProjectShape, { width: number; height: number }> = {
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
}

export interface MovieSettings {
  width: number
  height: number
  fps: number
  shape: ProjectShape
}

export type LoudnessTarget = 'online' | 'podcast' | 'tv'
/** Even loudness targets (spec §4.7). */
export const LOUDNESS_LUFS: Record<LoudnessTarget, number> = { online: -14, podcast: -16, tv: -23 }

/** The whole video's sound settings (spec §2). */
export interface ProjectSound {
  loudness?: LoudnessTarget
  /** Remove hiss and hum (every sound but music). */
  denoise?: boolean
  /**
   * The last export's result, what the meter shows. lufs null = the mix was too quiet to even out. `signature`: the mix
   * it measured (`soundSignature`); the meter shows it only while the mix is still that one.
   */
  measured?: { lufs: number | null; target: LoudnessTarget; dynamic: boolean; signature?: string }
}

export interface MovieProject {
  version: typeof PROJECT_VERSION
  id: string
  name: string
  createdAt: string
  modifiedAt: string
  settings: MovieSettings
  assets: MovieAsset[]
  tracks: MovieTrack[]
  sound?: ProjectSound
}

export interface MovieProjectSummary {
  id: string
  name: string
  createdAt: string
  modifiedAt: string
}

/** Default clip length for still images dropped on the timeline */
export const DEFAULT_IMAGE_CLIP_SEC = 5
