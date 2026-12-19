import type { CSSProperties } from 'react'
import type { TransitionKind } from '@/types/movie'

/** The transitions in the order the picker shows them, with the words the user sees (board "Split, transitions, speed"). */
export const TRANSITIONS: { kind: TransitionKind; label: string; preview: CSSProperties; over?: CSSProperties }[] = [
  { kind: 'fade', label: 'Crossfade', preview: { opacity: 0.5 } },
  { kind: 'fadeblack', label: 'Through black', preview: { opacity: 0 }, over: { background: 'rgba(0,0,0,0.75)' } },
  { kind: 'fadewhite', label: 'Through white', preview: { opacity: 0 }, over: { background: 'rgba(255,255,255,0.7)' } },
  { kind: 'wipeleft', label: 'Wipe', preview: { clipPath: 'inset(0 0 0 50%)' } },
  { kind: 'slideleft', label: 'Slide', preview: { transform: 'translateX(45%)' } },
  { kind: 'zoomin', label: 'Zoom', preview: { transform: 'scale(0.55)' } },
  { kind: 'circleopen', label: 'Circle', preview: { clipPath: 'circle(32% at 50% 50%)' } },
  { kind: 'hblur', label: 'Blur', preview: { opacity: 0.5, filter: 'blur(3px)' } },
]

export const TRANSITION_LENGTHS = [0.25, 0.5, 1, 2]

export const transitionLabel = (kind: TransitionKind) => TRANSITIONS.find((t) => t.kind === kind)?.label ?? kind
