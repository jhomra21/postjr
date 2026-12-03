import { createSignal } from "solid-js"
import { readStored, writeStored } from "../storage.ts"

const IMAGE_MODEL_KEY = "j-post.image-model"

const [remembered, setRemembered] = createSignal(readStored(IMAGE_MODEL_KEY))

/** The model of the last image this person asked for, whether from the dialog or /image; kept in this browser. */
export const rememberImageModel = (id: string) => {
  setRemembered(id)
  writeStored(IMAGE_MODEL_KEY, id)
}

/** The remembered model if the workspace may still use it, else the first one offered. */
export const preferredImageModel = (offered: ReadonlyArray<{ readonly id: string }>) =>
  offered.find((model) => model.id === remembered())?.id ?? offered[0]?.id
