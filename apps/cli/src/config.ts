import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

/** Where the CLI finds its instance and API key. */
export interface Config {
  readonly url: string
  readonly apiKey: string
}

/** $JPOST_CONFIG, else $XDG_CONFIG_HOME/j-post/config.json (~/.config when unset), or %APPDATA%\j-post\config.json on Windows. */
export const configPath = () => {
  if (process.env.JPOST_CONFIG) return process.env.JPOST_CONFIG
  if (process.platform === "win32" && process.env.APPDATA) return join(process.env.APPDATA, "j-post", "config.json")
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "j-post", "config.json")
}

const readFile = (): Partial<Config> => {
  try {
    return JSON.parse(readFileSync(configPath(), "utf8")) as Partial<Config>
  } catch {
    return {}
  }
}

/** The file, with JPOST_URL and JPOST_API_KEY taking precedence. A key never comes from a flag: process lists show flags. */
export const readConfig = (): Partial<Config> => ({
  ...readFile(),
  ...(process.env.JPOST_URL ? { url: process.env.JPOST_URL } : {}),
  ...(process.env.JPOST_API_KEY ? { apiKey: process.env.JPOST_API_KEY } : {}),
})

/** Writes the file readable by its owner only. */
export const writeConfig = (config: Config) => {
  const path = configPath()
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  chmodSync(path, 0o600)
}
