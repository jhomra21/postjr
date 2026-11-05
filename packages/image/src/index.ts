export interface Rect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * The source is already upright. createImageBitmap applies EXIF orientation when decoding it.
 * Safari cannot encode WebP from a canvas and returns PNG instead; this encoder only emits JPEG.
 * Return the canvas's native Blob; copying its bytes into an ArrayBuffer would cost time.
 */
export const encodeJpeg = async (
  bitmap: ImageBitmap,
  options: { readonly crop: Rect | null; readonly maxSide: number; readonly quality: number },
) => {
  const area = options.crop ?? { left: 0, top: 0, width: bitmap.width, height: bitmap.height }
  const scale = Math.min(1, options.maxSide / Math.max(area.width, area.height))
  const width = Math.max(1, Math.round(area.width * scale))
  const height = Math.max(1, Math.round(area.height * scale))
  const canvas = new OffscreenCanvas(width, height)
  const frame = await createImageBitmap(bitmap, area.left, area.top, area.width, area.height, {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: "high",
  })
  try {
    const context = canvas.getContext("2d", { alpha: false })!
    // JPEG has no alpha; use a white backdrop rather than turning transparent pixels black.
    context.fillStyle = "#fff"
    context.fillRect(0, 0, width, height)
    context.drawImage(frame, 0, 0)
  } finally {
    frame.close()
  }
  return { blob: await canvas.convertToBlob({ type: "image/jpeg", quality: options.quality }), width, height }
}
