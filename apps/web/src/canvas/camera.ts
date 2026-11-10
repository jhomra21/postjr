/**
 * The compose canvas camera: three numbers, no DOM. Screen pixels are
 * relative to the viewport's top-left; world pixels are what items are saved
 * in. `screen = world * z + (x, y)`.
 */
export interface Camera {
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The floor is low enough for Fit to hold a full canvas of large items. */
export const ZOOM = { min: 0.1, max: 4 } as const

export const toWorld = (c: Camera, sx: number, sy: number) => ({ x: (sx - c.x) / c.z, y: (sy - c.y) / c.z })
export const pan = (c: Camera, dx: number, dy: number): Camera => ({ ...c, x: c.x + dx, y: c.y + dy })

/**
 * Zooms by `factor` keeping the world point under (sx, sy) still. The factor
 * is resolved against the clamped, rounded scale, so zooming past a limit
 * never drifts the pinned point; two decimals keep text crisp.
 */
export const zoomAt = (c: Camera, sx: number, sy: number, factor: number): Camera => {
  const z = Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, c.z * factor)) * 100) / 100
  const s = z / c.z

  return { z, x: sx - (sx - c.x) * s, y: sy - (sy - c.y) * s }
}

/**
 * Where an item moved to (x, y) may sit: at least `keep` screen pixels of it
 * (fewer for a smaller item) stay inside the visible area, so it can always be
 * grabbed. An item already past that limit may only move back toward it.
 */
export const keepVisible = (
  c: Camera,
  area: { readonly width: number; readonly height: number },
  item: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  to: { readonly x: number; readonly y: number },
  keep = 96,
) => {
  const along = (now: number, next: number, size: number, offset: number, extent: number) => {
    const margin = Math.min(keep, size * c.z) / c.z
    const low = -offset / c.z - size + margin
    const high = (extent - offset) / c.z - margin

    return Math.min(Math.max(now, high), Math.max(Math.min(now, low), next))
  }

  return { x: along(item.x, to.x, item.w, c.x, area.width), y: along(item.y, to.y, item.h, c.y, area.height) }
}

/** The smallest rect around every item, or null for an empty canvas. */
export const boundsOf = (items: ReadonlyArray<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number }>): Rect | null => {
  if (items.length === 0) return null
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity

  for (const i of items) {
    left = Math.min(left, i.x)
    top = Math.min(top, i.y)
    right = Math.max(right, i.x + i.w)
    bottom = Math.max(bottom, i.y + i.h)
  }

  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * A camera that shows `bounds` centred in the viewport with `padding` around
 * it, never above 100%. When even the smallest zoom does not fit, the
 * content starts at the top-left padding, the corner the composer and the
 * previews leave free, instead of being centred off the edge. An empty
 * canvas puts the world origin at the centre.
 */
export const fit = (viewport: { readonly width: number; readonly height: number }, bounds: Rect | null, padding = 48): Camera => {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return { x: viewport.width / 2, y: viewport.height / 2, z: 1 }
  const z = Math.max(ZOOM.min, Math.min(1, (viewport.width - 2 * padding) / bounds.width, (viewport.height - 2 * padding) / bounds.height))
  const fits = bounds.width * z <= viewport.width - 2 * padding && bounds.height * z <= viewport.height - 2 * padding

  return {
    z,
    x: (fits ? (viewport.width - bounds.width * z) / 2 : padding) - bounds.x * z,
    y: (fits ? (viewport.height - bounds.height * z) / 2 : padding) - bounds.y * z,
  }
}
