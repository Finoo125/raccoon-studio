import { describe, it, expect } from 'vitest'
import { dragCamera, project, stagePoint, TURN_STEP_PX, HEIGHT_STEP_PX } from './camera-stage'
import { CAMERA_DEFAULT, type CameraSetting } from '@/lib/workflows/edit-tasks'

describe('dragging the camera on the 3D stage', () => {
  it('a tap changes nothing', () => {
    expect(dragCamera(CAMERA_DEFAULT, 0, 0)).toEqual(CAMERA_DEFAULT)
    expect(dragCamera(CAMERA_DEFAULT, TURN_STEP_PX / 3, HEIGHT_STEP_PX / 3)).toEqual(CAMERA_DEFAULT)
  })

  it('left/right goes around in 45° steps and keeps orbiting past behind', () => {
    expect(dragCamera(CAMERA_DEFAULT, TURN_STEP_PX, 0).turn).toBe(45)
    expect(dragCamera(CAMERA_DEFAULT, -2 * TURN_STEP_PX, 0).turn).toBe(-90)
    const behind: CameraSetting = { ...CAMERA_DEFAULT, turn: 180 }
    expect(dragCamera(behind, TURN_STEP_PX, 0).turn).toBe(-135)
    expect(dragCamera(CAMERA_DEFAULT, 8 * TURN_STEP_PX, 0).turn).toBe(0)
  })

  it('up/down sets the height and stops at From above / From below', () => {
    expect(dragCamera(CAMERA_DEFAULT, 0, -HEIGHT_STEP_PX).height).toBe('above')
    expect(dragCamera(CAMERA_DEFAULT, 0, -500).height).toBe('above')
    expect(dragCamera(CAMERA_DEFAULT, 0, HEIGHT_STEP_PX).height).toBe('below')
    expect(dragCamera({ ...CAMERA_DEFAULT, height: 'below' }, 0, -2 * HEIGHT_STEP_PX).height).toBe('above')
  })

  it("a height the model failed on (Klein) is never reached by a drag; the distance is kept", () => {
    expect(dragCamera(CAMERA_DEFAULT, 0, -HEIGHT_STEP_PX, ['below', 'above']).height).toBe('eye')
    // Carried over from another model onto a locked height: a drag away from it stops on the nearest allowed one,
    // never back on the refused one.
    const stale: CameraSetting = { ...CAMERA_DEFAULT, height: 'above' }
    expect(dragCamera(stale, 0, HEIGHT_STEP_PX, ['below', 'above']).height).toBe('eye')
    expect(dragCamera(stale, 0, 2 * HEIGHT_STEP_PX, ['below', 'above']).height).toBe('eye')
    const far: CameraSetting = { ...CAMERA_DEFAULT, distance: 'farther' }
    expect(dragCamera(far, TURN_STEP_PX, -HEIGHT_STEP_PX).distance).toBe('farther')
  })
})

describe('where the camera marker stands', () => {
  const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 5)

  it('front at eye level sits straight in front of the picture, toward the viewer', () => {
    const p = stagePoint(CAMERA_DEFAULT, 70)
    close(p.x, 0); close(p.y, 0); close(p.z, 70)
  })

  it('turns to the right side, behind, and rises for From above', () => {
    const side = stagePoint({ ...CAMERA_DEFAULT, turn: 90 }, 70)
    close(side.x, 70); close(side.z, 0)
    close(stagePoint({ ...CAMERA_DEFAULT, turn: 180 }, 70).z, -70)
    expect(stagePoint({ ...CAMERA_DEFAULT, height: 'above' }, 70).y).toBeLessThan(0)
    expect(stagePoint({ ...CAMERA_DEFAULT, height: 'below' }, 70).y).toBeGreaterThan(0)
  })

  it('projects the stage as seen from a little above: front lower and nearer, up higher', () => {
    expect(project({ x: 0, y: 0, z: 0 }, 30)).toEqual({ u: 0, v: 0, depth: 0 })
    const front = project({ x: 0, y: 0, z: 70 }, 30)
    expect(front.v).toBeGreaterThan(0)
    expect(front.depth).toBeGreaterThan(0)
    expect(project({ x: 0, y: -40, z: 0 }, 30).v).toBeLessThan(0)
    // Nearer things are drawn bigger: the same sideways step spans more on screen in front than behind.
    expect(project({ x: 10, y: 0, z: 70 }, 30).u).toBeGreaterThan(project({ x: 10, y: 0, z: -70 }, 30).u)
  })

  it('Closer and Farther move it in and out', () => {
    const p = stagePoint({ ...CAMERA_DEFAULT, distance: 'closer' }, 70)
    close(Math.hypot(p.x, p.y, p.z), 52.5)
    const f = stagePoint({ ...CAMERA_DEFAULT, distance: 'farther' }, 70)
    close(Math.hypot(f.x, f.y, f.z), 91)
  })
})
