import { IMAGE_TARGET } from "@j-post/domain/networks"
import type { CropRect } from "./crop.ts"

export interface PreparedImage {
  readonly blob: Blob
  readonly width: number
  readonly height: number
}

/** JPEG qualities to try, best first, until the file fits IMAGE_TARGET.maxBytes. */
const QUALITIES = [0.9, 0.82, 0.74, 0.66, 0.58, 0.5]

const decode = (file: Blob) => createImageBitmap(file, { imageOrientation: "from-image" })

/** Display size after EXIF orientation. */
export const probeImage = async (file: Blob): Promise<{ width: number; height: number }> => {
  const bitmap = await decode(file)
  const size = { width: bitmap.width, height: bitmap.height }
  bitmap.close()
  return size
}

/**
 * Crops, then scales the long side down to IMAGE_TARGET.maxSide and encodes a
 * JPEG under IMAGE_TARGET.maxBytes. A JPEG or GIF that already fits and is not
 * cropped is returned unchanged; a GIF would lose its animation otherwise.
 */
export const prepareImage = async (file: Blob, crop: CropRect | null): Promise<PreparedImage> => {
  const bitmap = await decode(file)
  try {
    const fits = Math.max(bitmap.width, bitmap.height) <= IMAGE_TARGET.maxSide && file.size <= IMAGE_TARGET.maxBytes
    if (fits && !crop && (file.type === IMAGE_TARGET.mime || file.type === "image/gif")) return { blob: file, width: bitmap.width, height: bitmap.height }
    if (file.type === "image/gif") {
      throw new Error(
        `J-Post cannot crop or resize GIFs without losing the animation. Use a GIF up to ${IMAGE_TARGET.maxSide} px and ${IMAGE_TARGET.maxBytes / 1024} KB, uncropped.`,
      )
    }
    const area = crop ?? { left: 0, top: 0, width: bitmap.width, height: bitmap.height }
    const scale = Math.min(1, IMAGE_TARGET.maxSide / Math.max(area.width, area.height))
    const width = Math.round(area.width * scale)
    const height = Math.round(area.height * scale)
    const canvas = new OffscreenCanvas(width, height)
    // A fresh canvas always has a 2D context to give.
    const context = canvas.getContext("2d")!
    // JPEG has no alpha: transparent pixels would turn black.
    context.fillStyle = "#fff"
    context.fillRect(0, 0, width, height)
    context.imageSmoothingQuality = "high"
    context.drawImage(bitmap, area.left, area.top, area.width, area.height, 0, 0, width, height)
    for (const quality of QUALITIES) {
      const blob = await canvas.convertToBlob({ type: IMAGE_TARGET.mime, quality })
      if (blob.size <= IMAGE_TARGET.maxBytes) return { blob, width, height }
    }
    throw new Error(`This image stays over ${IMAGE_TARGET.maxBytes / 1024} KB even at low quality. Crop it or use a simpler image.`)
  } finally {
    bitmap.close()
  }
}
