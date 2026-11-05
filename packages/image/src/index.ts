/**
 * Still-image conversion in the browser, shaped like Mediabunny (which handles
 * only video and audio): an Input over a source, an Output with a format and a
 * target, and a Conversion that runs between them.
 *
 *   const input = new Input({ source: new BlobSource(file) })
 *   const output = new Output({ format: new JpegOutputFormat(), target: new BlobTarget() })
 *   const conversion = await Conversion.init({ input, output, image: { crop, width: 2048, quality: new Quality("high") } })
 *   await conversion.execute()
 *   output.target.blob
 *
 * Decoding (with EXIF orientation), cropping and resizing are native
 * createImageBitmap calls; the only canvas work is one draw and one encode.
 */

export class BlobSource {
  constructor(readonly blob: Blob) {}
}

export class Input {
  #bitmap: Promise<ImageBitmap> | undefined
  constructor(readonly options: { readonly source: BlobSource }) {}
  /** Decoded once, upright, and shared by every conversion of this input. */
  getBitmap = () => (this.#bitmap ??= createImageBitmap(this.options.source.blob, { imageOrientation: "from-image" }))
  getDisplayWidth = async () => (await this.getBitmap()).width
  getDisplayHeight = async () => (await this.getBitmap()).height
  dispose = () => void this.#bitmap?.then((b) => b.close())
}

export class OutputFormat {
  constructor(readonly mimeType: string, readonly supportsAlpha: boolean) {}
}
export class JpegOutputFormat extends OutputFormat { constructor() { super("image/jpeg", false) } }
/** Safari cannot encode WebP from a canvas and returns PNG instead. */
export class WebpOutputFormat extends OutputFormat { constructor() { super("image/webp", true) } }
export class PngOutputFormat extends OutputFormat { constructor() { super("image/png", true) } }

/** Holds the encoded file. A Blob, not Mediabunny's ArrayBuffer: canvas encoders produce Blobs, and copying would cost time. */
export class BlobTarget {
  blob: Blob | null = null
}

export class Output {
  constructor(readonly options: { readonly format: OutputFormat; readonly target: BlobTarget }) {}
  get target() {
    return this.options.target
  }
}

export type QualityLevel = "very-low" | "low" | "medium" | "high" | "very-high"
const LEVELS: Record<QualityLevel, number> = { "very-low": 0.5, low: 0.65, medium: 0.8, high: 0.9, "very-high": 0.95 }

/** Mediabunny's levels, mapped to encoder quality for lossy images; or a number from 0 to 1. */
export class Quality {
  readonly value: number
  constructor(level: QualityLevel | number) {
    this.value = typeof level === "number" ? level : LEVELS[level]
  }
}

export interface Rect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface ConversionImageOptions {
  /** In display pixels, applied before resizing, as in Mediabunny. */
  readonly crop?: Rect
  /** One side scales proportionally; both use `fit` (default "contain"). Neither keeps the size. */
  readonly width?: number
  readonly height?: number
  readonly fit?: "fill" | "contain" | "cover"
  readonly quality?: Quality
}

export class Conversion {
  private constructor(
    readonly input: Input,
    readonly output: Output,
    readonly area: Rect,
    readonly width: number,
    readonly height: number,
    readonly quality: Quality | undefined,
  ) {}

  static async init(options: { readonly input: Input; readonly output: Output; readonly image?: ConversionImageOptions }) {
    const { input, output, image = {} } = options
    const bitmap = await input.getBitmap()
    const area = image.crop ?? { left: 0, top: 0, width: bitmap.width, height: bitmap.height }
    const sx = image.width ? image.width / area.width : undefined
    const sy = image.height ? image.height / area.height : undefined
    const pick = image.fit === "cover" ? Math.max : Math.min
    const [x, y] = sx && sy ? (image.fit === "fill" ? [sx, sy] : [pick(sx, sy), pick(sx, sy)]) : [sx ?? sy ?? 1, sx ?? sy ?? 1]
    return new Conversion(input, output, area, Math.max(1, Math.round(area.width * x)), Math.max(1, Math.round(area.height * y)), image.quality)
  }

  async execute(): Promise<void> {
    const { left, top, width, height } = this.area
    const frame = await createImageBitmap(await this.input.getBitmap(), left, top, width, height, {
      resizeWidth: this.width,
      resizeHeight: this.height,
      resizeQuality: "high",
    })
    const canvas = new OffscreenCanvas(this.width, this.height)
    const format = this.output.options.format
    // A fresh canvas always has a 2D context.
    const context = canvas.getContext("2d", { alpha: format.supportsAlpha })!
    // Without alpha, transparent pixels would turn black; white is the expected backdrop.
    if (!format.supportsAlpha) context.fillStyle = "#fff", context.fillRect(0, 0, this.width, this.height)
    context.drawImage(frame, 0, 0)
    frame.close()
    this.output.target.blob = await canvas.convertToBlob({ type: format.mimeType, quality: this.quality?.value })
  }
}
