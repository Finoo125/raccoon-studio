import type { PlanTitle, RenderPlan } from '@/lib/video-edit/plan'
import { drawTitle, layoutOn, loadTitleFonts } from '../title-png'

type Box = { x: number; y: number; w: number; h: number }

/**
 * The preview's titles: each drawn once by `drawTitle` (the export's own drawing) into a canvas of its box at the
 * output size, kept by look and size, so the compositor overlays the very picture the export's PNG is. `onReady` asks
 * for a redraw once a plan's fonts have loaded and its titles are drawn.
 */
export class TitleImages {
  private cache = new Map<string, { image: HTMLCanvasElement; box: Box }>()
  private seq = 0

  constructor(private onReady: () => void) {}

  private key = (t: PlanTitle, w: number, h: number) => `${JSON.stringify(t.spec)}@${w}x${h}`

  /** Draw the plan's titles that are not drawn yet (after their fonts load); drops the ones it no longer has. */
  prepare(plan: RenderPlan) {
    const titles = plan.titles ?? []
    const keys = new Set(titles.map((t) => this.key(t, plan.width, plan.height)))
    for (const k of [...this.cache.keys()]) if (!keys.has(k)) this.cache.delete(k)
    const todo = titles.filter((t) => !this.cache.has(this.key(t, plan.width, plan.height)))
    if (todo.length === 0) return
    const seq = ++this.seq
    void loadTitleFonts(todo.map((t) => t.spec)).then(() => {
      if (seq !== this.seq) return
      const measure = document.createElement('canvas').getContext('2d')!
      for (const t of todo) {
        const { box } = layoutOn(measure, t.spec, plan.width, plan.height)
        const image = document.createElement('canvas')
        image.width = box.w
        image.height = box.h
        drawTitle(image.getContext('2d')!, t.spec, plan.width, plan.height, box)
        this.cache.set(this.key(t, plan.width, plan.height), { image, box })
      }
      this.onReady()
    })
  }

  /** A title's picture and box at this output size, once drawn. */
  get(t: PlanTitle, w: number, h: number): { image: HTMLCanvasElement; box: Box } | null {
    return this.cache.get(this.key(t, w, h)) ?? null
  }
}
