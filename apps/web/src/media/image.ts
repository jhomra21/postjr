import { IMAGE_TARGET } from "@j-post/domain/networks"
import { BlobSource, BlobTarget, Conversion, Input, JpegOutputFormat, Output, Quality } from "@j-post/image"
import { stripImageLocation } from "@j-post/image/metadata"
import type { CropRect } from "./crop.ts"

export interface PreparedImage {
  readonly blob: Blob
  readonly width: number
  readonly height: number
}

/** JPEG qualities to try, best first, until the file fits IMAGE_TARGET.maxBytes. */
const QUALITIES = [0.9, 0.82, 0.74, 0.66, 0.58, 0.5]

/** Display size after EXIF orientation. */
export const probeImage = async (file: Blob): Promise<{ width: number; height: number }> => {
  const input = new Input({ source: new BlobSource(file) })
  try {
    return { width: await input.getDisplayWidth(), height: await input.getDisplayHeight() }
  } finally {
    input.dispose()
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
  const input = new Input({ source: new BlobSource(file) })
  try {
    const [width, height] = [await input.getDisplayWidth(), await input.getDisplayHeight()]
    const fits = Math.max(width, height) <= IMAGE_TARGET.maxSide && file.size <= IMAGE_TARGET.maxBytes
    if (fits && !crop && file.type === "image/gif") {
      const bytes = stripImageLocation(new Uint8Array(await file.arrayBuffer()), file.type)
      return { blob: new Blob([bytes], { type: file.type }), width, height }
    }
    if (file.type === "image/gif") {
      throw new Error(
        `J-Post cannot crop or resize GIFs without losing the animation. Use a GIF up to ${IMAGE_TARGET.maxSide} px and ${IMAGE_TARGET.maxBytes / 1024} KB, uncropped.`,
      )
    }
    const area = crop ?? { width, height }
    const side = area.width >= area.height ? "width" : "height"
    const size = { [side]: Math.min(area[side], IMAGE_TARGET.maxSide) }
    for (const quality of QUALITIES) {
      const output = new Output({ format: new JpegOutputFormat(), target: new BlobTarget() })
      const conversion = await Conversion.init({ input, output, image: { ...(crop ? { crop } : {}), ...size, quality: new Quality(quality) } })
      await conversion.execute()
      const blob = output.target.blob!
      if (blob.size <= IMAGE_TARGET.maxBytes) return { blob, width: conversion.width, height: conversion.height }
    }
    throw new Error(`This image stays over ${IMAGE_TARGET.maxBytes / 1024} KB even at low quality. Crop it or use a simpler image.`)
  } finally {
    input.dispose()
  }
}
