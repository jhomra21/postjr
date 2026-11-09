/** A region of the source in display pixels (after orientation or rotation). */
export interface CropRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** Width over height; null keeps the whole frame. */
export const CROP_PRESETS = [
  { id: "original", label: "Original", ratio: null },
  { id: "square", label: "Square (1:1)", ratio: 1 },
  { id: "portrait", label: "Portrait (4:5)", ratio: 4 / 5 },
  { id: "landscape", label: "Landscape (16:9)", ratio: 16 / 9 },
  { id: "vertical", label: "Vertical (9:16)", ratio: 9 / 16 },
] as const

export type CropPreset = (typeof CROP_PRESETS)[number]["id"]

// H.264 needs even frame sides.
const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2)

/**
 * Rounds the side being cut to an even length, in the direction that makes
 * the crop squarer, without passing the source. Networks bound aspect ratio
 * at both extremes (Instagram: 4:5 to 1.91:1), so rounding toward square
 * keeps a preset like 4:5 inside the bound instead of a pixel past it.
 */
const evenTowardSquare = (cut: number, other: number, source: number) =>
  cut < other ? Math.min(even(source), Math.ceil(cut / 2) * 2) : even(cut)

/** The largest centered crop of the preset's ratio, or null when it would keep the whole frame. */
export const cropFor = (width: number, height: number, preset: CropPreset): CropRect | null => {
  const ratio = CROP_PRESETS.find((p) => p.id === preset)?.ratio ?? null

  if (ratio === null) return null
  const w = width > height * ratio ? evenTowardSquare(height * ratio, height, width) : even(width)
  const h = height > width / ratio ? evenTowardSquare(width / ratio, width, height) : even(height)

  // Rounding to even sides trims at most one pixel; that is not a crop.
  if (w >= width - 1 && h >= height - 1) return null

  return { left: Math.floor((width - w) / 2), top: Math.floor((height - h) / 2), width: w, height: h }
}
