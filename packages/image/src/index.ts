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
  // The short side rounds up, so scaling never makes the image narrower or
  // wider than its crop: a 4:5 crop stays at least 4:5 (1639×2048, not 1638×2048).
  const round = (side: number, short: boolean) => Math.max(1, short ? Math.ceil(side * scale - 1e-9) : Math.round(side * scale))
  const width = round(area.width, area.width < area.height)
  const height = round(area.height, area.height < area.width)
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
