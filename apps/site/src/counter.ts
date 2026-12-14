import { MASTODON_DEFAULTS, Networks, rulesFor } from "@postjr/domain/networks"

/** The page's counter: the same rules PostJr applies when it saves a post, run in the browser on each keystroke. */
const draft = document.querySelector<HTMLTextAreaElement>("#draft")
const total = document.querySelector<HTMLElement>("#total")

/** The Mastodon checker's server list: each option's value is that server's post length. */
const server = document.querySelector<HTMLElement & { value: string }>("#server-limit")

const plural = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`

const update = () => {
  if (!draft || !total) return

  const text = draft.value
  const words = text.trim() === "" ? 0 : text.trim().split(/\s+/).length

  // Code points, as the app counts characters; a grapheme count would differ for emoji sequences.
  // oxlint-disable-next-line typescript/no-misused-spread -- counting code points is the intent
  total.textContent = `${plural([...text].length, "character")}, ${plural(words, "word")}`

  for (const row of document.querySelectorAll<HTMLElement>("[data-network]")) {
    const network = Networks.find((n) => n === row.dataset.network)
    const status = row.querySelector(".count-status")
    const bar = row.querySelector("progress")
    const problem = row.querySelector<HTMLElement>(".count-problem")

    if (!network || !status || !bar || !problem) continue

    const rules = rulesFor(network, server ? { ...MASTODON_DEFAULTS, maxChars: Number(server.value) } : undefined)
    const used = rules.length(text)
    const left = rules.maxChars - used
    const extra = rules.extra?.(text)

    bar.max = rules.maxChars
    bar.value = Math.min(used, rules.maxChars)
    status.textContent = left >= 0 ? `${used.toLocaleString("en")} of ${rules.maxChars.toLocaleString("en")}, ${left.toLocaleString("en")} left` : `${used.toLocaleString("en")} of ${rules.maxChars.toLocaleString("en")}, ${plural(-left, "character")} over`
    row.classList.toggle("over", left < 0 || Boolean(extra))
    problem.hidden = !extra
    problem.textContent = extra ?? ""
  }
}

draft?.addEventListener("input", update)

server?.addEventListener("change", update)

update()
