import { Option, Predicate, Schema } from "effect"
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

/** The hosted service, where `postjr login` and POSTJR_API_KEY go unless told otherwise. */
export const DEFAULT_URL = "https://app.postjr.com"

/** Where the CLI finds its instance and API key. */
export interface Config {
  readonly url: string
  readonly apiKey: string
}

/** $JPOST_CONFIG, else $XDG_CONFIG_HOME/j-post/config.json (~/.config when unset), or %APPDATA%\j-post\config.json on Windows. */
// The "j-post" directory is frozen from before the PostJr rename, so a saved login keeps working.
const configPath = () => {
  if (process.env.JPOST_CONFIG) return process.env.JPOST_CONFIG

  if (process.platform === "win32" && process.env.APPDATA) return join(process.env.APPDATA, "j-post", "config.json")

  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "j-post", "config.json")
}

/** The file's fields, each optional: a file written by an older version may lack some. */
const SavedConfig = Schema.fromJsonString(Schema.Struct({ url: Schema.optional(Schema.String), apiKey: Schema.optional(Schema.String) }))

/** The saved config: undefined when there is no file, a message when the file cannot be used. */
const readFile = (): Partial<Config> | string | undefined => {
  const path = configPath()
  let text: string

  try {
    text = readFileSync(path, "utf8")
  } catch (cause) {
    if (Predicate.hasProperty(cause, "code") && cause.code === "ENOENT") return undefined

    return `${path} could not be read: ${Predicate.isError(cause) ? cause.message : String(cause)}`
  }

  return Option.getOrElse(Schema.decodeOption(SavedConfig)(text), () => `${path} is not a PostJr config: run \`postjr login\` to write it again.`)
}

/**
 * The instance and key to call, or why there are none. POSTJR_URL and
 * POSTJR_API_KEY (JPOST_* from before the rename work too) take precedence
 * over the file, but a saved key goes only to its saved URL: a URL variable
 * alone would send that key to another host. A key with no URL anywhere goes
 * to the hosted service. A key never comes from a flag: process lists show flags.
 */
export const readConfig = (): Config | string => {
  const url = process.env.POSTJR_URL || process.env.JPOST_URL
  const apiKey = process.env.POSTJR_API_KEY || process.env.JPOST_API_KEY

  if (url && apiKey) return { url, apiKey }

  if (url) {
    const prefix = process.env.POSTJR_URL ? "POSTJR" : "JPOST"

    return `${prefix}_URL needs ${prefix}_API_KEY: a saved key is only sent to the instance it was saved with.`
  }

  const file = readFile()

  if (Predicate.isString(file)) return file
  const saved = file?.url && file.apiKey ? { url: file.url, apiKey: file.apiKey } : undefined

  if (!saved) return apiKey ? { url: DEFAULT_URL, apiKey } : "No PostJr configured: run `postjr login`, or set POSTJR_API_KEY."

  return apiKey ? { url: saved.url, apiKey } : saved
}

/** Writes the file readable by its owner only, whole: a temporary file made 0600 is renamed over it, so no other reader ever sees the key. */
export const writeConfig = (config: Config) => {
  const path = configPath()
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" })
  // The mode above is filtered by the umask; set it outright before the key is visible at the real path.
  chmodSync(temporary, 0o600)
  renameSync(temporary, path)
}
