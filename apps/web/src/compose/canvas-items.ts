import type { DraftItem } from "./draft.ts"

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

/** Calculates a canvas item that fits the box, centered on a drop point. */
export const placedMedia = (assetId: string, size: Size, at: Point, box: Size, index: number, z: number): DraftItem => {
  const scale = Math.min(1, box.width / size.width, box.height / size.height)
  const w = Math.round(size.width * scale)
  const h = Math.round(size.height * scale)

  return { assetId, x: Math.round(at.x - w / 2 + index * 24), y: Math.round(at.y - h / 2 + index * 24), w, h, z }
}

/** A canvas note's size in world pixels: with the stage's readable first zoom (0.6) it is about 200px wide, as tall as a photo. */
export const NOTE_SIZE = { w: 340, h: 240 } as const

/** Creates a canvas note at a world-coordinate drop point. */
export const placedNote = (noteId: string, at: Point, z: number): DraftItem =>
  ({ noteId, x: Math.round(at.x), y: Math.round(at.y), ...NOTE_SIZE, z })

/** Updates only the moved item, preserving the canvas collection and item identity. */
export const moveCanvasItem = (canvas: Array<DraftItem>, index: number, x: number, y: number) => {
  const item = canvas[index]

  if (item) {
    item.x = Math.round(x)
    item.y = Math.round(y)
  }
}

/** Returns a canvas with one item removed. */
export const withoutCanvasItem = (canvas: ReadonlyArray<DraftItem>, index: number) =>
  canvas.filter((_, i) => i !== index)
