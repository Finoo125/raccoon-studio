import { snapTurn, type CameraSetting } from '@/lib/workflows/edit-tasks'

/** Pixels of drag per step on Camera angle's 3D stage: one 45° turn, one height. */
export const TURN_STEP_PX = 32
export const HEIGHT_STEP_PX = 36

const HEIGHTS: CameraSetting['height'][] = ['below', 'eye', 'above']
const ELEVATION: Record<CameraSetting['height'], number> = { below: -20, eye: 0, above: 40 }
const REACH: Record<CameraSetting['distance'], number> = { closer: 0.75, same: 1, farther: 1.3 }

/**
 * A drag (dx, dy from where it started) as a camera setting: left/right goes around in 45° steps and keeps orbiting
 * past behind, up/down raises or lowers it and stops at the ends. A height the model failed on (`CAMERA_AVOID`) is
 * never reached; the distance is the buttons' alone.
 */
export function dragCamera(start: CameraSetting, dx: number, dy: number, lockedHeights: readonly CameraSetting['height'][] = []): CameraSetting {
  const turn = snapTurn(start.turn + 45 * Math.round(dx / TURN_STEP_PX))
  const s = HEIGHTS.indexOf(start.height)
  let i = Math.min(HEIGHTS.length - 1, Math.max(0, s + Math.round(-dy / HEIGHT_STEP_PX)))
  // A locked target steps back toward the start, so a drag away from a locked height (carried over from another
  // model) stops on the nearest allowed one instead of snapping back onto it.
  while (i !== s && lockedHeights.includes(HEIGHTS[i])) i += Math.sign(s - i)
  return { ...start, turn, height: HEIGHTS[i] }
}

/**
 * A stage point (x right, y down, z toward the viewer) on screen, seen from `tilt` degrees above with a perspective
 * of `focal` px: its offset from the floor's centre (u, v) and its depth (+ = nearer the viewer).
 */
export function project(p: { x: number; y: number; z: number }, tilt: number, focal = 600): { u: number; v: number; depth: number } {
  const t = (tilt * Math.PI) / 180
  const depth = p.z * Math.cos(t) - p.y * Math.sin(t)
  const s = focal / (focal - depth)
  return { u: p.x * s, v: (p.y * Math.cos(t) + p.z * Math.sin(t)) * s, depth }
}

/**
 * The camera marker relative to the picture's centre, in stage pixels: turn 0 is toward the viewer (+z), a turn to
 * the right is +x, up is −y.
 */
export function stagePoint(c: CameraSetting, radius: number): { x: number; y: number; z: number } {
  const az = (c.turn * Math.PI) / 180
  const el = (ELEVATION[c.height] * Math.PI) / 180
  const r = radius * REACH[c.distance]
  return { x: r * Math.sin(az) * Math.cos(el), y: -r * Math.sin(el), z: r * Math.cos(az) * Math.cos(el) }
}
