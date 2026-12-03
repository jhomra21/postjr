import type { Network } from "./networks.ts"

/**
 * The image models a person can ask for. Ids are ours, so a row here is all a new model needs on the domain side;
 * `weight` is how many of a day's images one costs, and `paid` marks a model only paid workspaces get.
 */
export const IMAGE_MODELS = [
  { id: "flux-schnell", label: "Fast", provider: "workers-ai", model: "@cf/black-forest-labs/flux-1-schnell", weight: 1, paid: false },
  { id: "flux-klein", label: "Better", provider: "workers-ai", model: "@cf/black-forest-labs/flux-2-klein-4b", weight: 1, paid: false },
  { id: "gemini", label: "Gemini", provider: "gemini", model: "gemini-3.1-flash-lite-image", weight: 5, paid: true },
] as const

export type ImageModel = (typeof IMAGE_MODELS)[number]

/** The ids as a tuple, which the API's schema needs; every row above has its id here. */
export const IMAGE_MODEL_IDS = ["flux-schnell", "flux-klein", "gemini"] as const satisfies ReadonlyArray<ImageModel["id"]>

export const IMAGE_PROMPT_MAX = 2048

/** Images a workspace may make in the last 24 hours; a model's `weight` counts against it. */
export const IMAGES_PER_DAY = { free: 10, paid: 100 } as const

/** Every generated image is stored as a JPEG of exactly one of these sizes, which every network's limits take (TikTok's photo fit is 1080x1920). */
export const IMAGE_ASPECTS = {
  "9:16": { width: 720, height: 1280 },
  "4:5": { width: 896, height: 1120 },
} as const

export type ImageAspect = keyof typeof IMAGE_ASPECTS

/** TikTok shows a photo post full screen; Instagram, Threads, Facebook, X and LinkedIn all show 4:5 uncropped in a feed. */
export const aspectFor = (networks: ReadonlyArray<Network>): ImageAspect => (networks.includes("tiktok") ? "9:16" : "4:5")
