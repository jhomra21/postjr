import { readFileSync } from "node:fs"

/** Bytes of a file in e2e/fixtures, for the specs that pick a file by name. */
export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))

/** One constant per fixture file, so a spec names the file it sends. */
export const LANDSCAPE_PNG = fixture("landscape.png")
export const LOCATION_PNG = fixture("location.png")
export const LOCATION_JPG = fixture("location.jpg")
export const LOCATION_GIF = fixture("location.gif")
export const SQUARE_JPG = fixture("square.jpg")
export const TALL_JPG = fixture("tall.jpg")
export const CLIP_MP4 = fixture("clip.mp4")
export const LARGE_SQUARE_WEBM = fixture("large-square.webm")
