import { DESCRIBE_MAX_SIDE, IMAGE_TARGET } from "@postjr/domain/networks"
import { encodeJpeg } from "@postjr/image"
import { stripImageLocation } from "@postjr/image/metadata"
import type { CropRect } from "./crop.ts"

export interface PreparedImage {
  readonly blob: Blob
  readonly width: number
  readonly height: number
}

const QUALITIES = [0.9, 0.82, 0.74, 0.66, 0.58, 0.5]

/** Display size after EXIF orientation. */
export const probeImage = async (file: Blob): Promise<{ width: number; height: number }> => {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })

  try {
    return { width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close()
  }
}

/**
 * The JPEG the description model reads: the image scaled to DESCRIBE_MAX_SIDE
 * on its long side. Null when the browser cannot decode or encode it; the
 * server then makes the same picture itself.
 */
export const describeFrame = async (file: Blob): Promise<Blob | null> => {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })

    try {
      return (await encodeJpeg(bitmap, { crop: null, maxSide: DESCRIBE_MAX_SIDE, quality: 0.85 })).blob
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}

/**
 * Crops, then scales the long side down to IMAGE_TARGET.maxSide and encodes a
 * JPEG under IMAGE_TARGET.maxBytes. Every image is re-encoded, even one that
 * already fits, because the encode drops EXIF metadata such as the location a
 * phone recorded. Only a GIF that fits passes unchanged: re-encoding would
 * lose its animation. Its XMP application metadata is stripped without decoding.
 */
export const prepareImage = async (file: Blob, crop: CropRect | null): Promise<PreparedImage> => {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })

  try {
    const { width, height } = bitmap
    const fits = Math.max(width, height) <= IMAGE_TARGET.maxSide && file.size <= IMAGE_TARGET.maxBytes

    if (fits && !crop && file.type === "image/gif") {
      const bytes = stripImageLocation(new Uint8Array(await file.arrayBuffer()), file.type)

      return { blob: new Blob([bytes], { type: file.type }), width, height }
    }

    if (file.type === "image/gif") {
      throw new Error(
        `PostJr cannot crop or resize GIFs without losing the animation. Use a GIF up to ${IMAGE_TARGET.maxSide} px and ${IMAGE_TARGET.maxBytes / 1024} KB, uncropped.`,
      )
    }

    for (const quality of QUALITIES) {
      const output = await encodeJpeg(bitmap, { crop, maxSide: IMAGE_TARGET.maxSide, quality })

      if (output.blob.size <= IMAGE_TARGET.maxBytes) return output
    }

    throw new Error(`This image stays over ${IMAGE_TARGET.maxBytes / 1024} KB even at low quality. Crop it or use a simpler image.`)
  } finally {
    bitmap.close()
  }
}
