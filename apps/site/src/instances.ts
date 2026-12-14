/** Sorts the Mastodon servers table in the browser. The rows are already on the page, so nothing is fetched. */
const table = document.querySelector<HTMLTableElement>("#servers")
const body = table?.tBodies[0]
const note = document.querySelector<HTMLElement>("#sort-status")

const KEYS = ["name", "users", "limit"] as const

type Key = (typeof KEYS)[number]

const WORDS: Record<Key, string> = { name: "server name", users: "users", limit: "post limit" }

/** Ascending order of two rows. A server with no reported limit (data-limit -1) is placed last by `sort`, not here. */
const ORDER: Record<Key, (a: HTMLTableRowElement, b: HTMLTableRowElement) => number> = {
  name: (a, b) => (a.dataset.name ?? "").localeCompare(b.dataset.name ?? ""),
  users: (a, b) => Number(a.dataset.users) - Number(b.dataset.users),
  limit: (a, b) => Number(a.dataset.limit) - Number(b.dataset.limit),
}

const unreported = (row: HTMLTableRowElement) => row.dataset.limit === "-1"

/** Names start A to Z and numbers start with the largest; a second click on the same column reverses it. */
const sort = (key: Key, ascending: boolean) => {
  if (!table || !body) return

  const rows = Array.from(body.rows).toSorted((a, b) => {
    if (key === "limit" && unreported(a) !== unreported(b)) return unreported(a) ? 1 : -1

    return ascending ? ORDER[key](a, b) : ORDER[key](b, a)
  })

  for (const row of rows) body.appendChild(row)

  for (const th of table.querySelectorAll<HTMLTableCellElement>("th[aria-sort]")) {
    th.ariaSort = th.querySelector("button")?.dataset.sort === key ? (ascending ? "ascending" : "descending") : "none"
  }

  if (note) note.textContent = `Sorted by ${WORDS[key]}, ${key === "name" ? (ascending ? "A to Z" : "Z to A") : ascending ? "smallest first" : "largest first"}.`
}

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-sort]")) {
  const key = KEYS.find((k) => k === button.dataset.sort)

  if (!key) continue

  button.addEventListener("click", () => {
    const current = button.closest("th")?.ariaSort

    sort(key, current === "none" ? key === "name" : current === "descending")
  })
}
