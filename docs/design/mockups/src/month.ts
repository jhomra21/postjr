import { account, accounts, hm, monthCells, monthFacts, NOW, postsOn, sameDay, type Post, worstState } from "./data.ts"
import { accountMark, calendarControls, dot, esc, screen, type Style } from "./shell.ts"

const FLAG: Partial<Record<ReturnType<typeof worstState>, string>> = { failed: "!", processing: "…", published: "✓" }

const event = (p: Post) => {
  const state = worstState(p)
  const flag = FLAG[state]

  return `<div class="ev st-${state}" title="${esc(p.title)}"><span class="et">${hm(p.at)}</span><span class="es">${esc(p.short)}</span><span class="ed">${p.copies.map((c) => dot(account(c.account))).join("")}${flag ? `<span class="flag">${flag}</span>` : ""}</span></div>`
}

export const accountFilters = () => `<div class="filters"><span class="meta">Show</span><span class="chip plain on">All accounts</span>${
  accounts.filter((a) => a.status !== "not_connected").map((a) => `<span class="chip">${accountMark(a, 16)}${esc(a.handle)}</span>`).join("")
}</div>`

const monthGrid = () => {
  const cells = monthCells()
  const weeks = Array.from({ length: 5 }, (_, i) => cells.slice(i * 7, i * 7 + 7))

  return `<div class="month">
  <div class="wd">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => `<div>${d}</div>`).join("")}</div>
  ${weeks
    .map(
      (week) => `<div class="week">${week
        .map((day) => {
          const cls = ["day", day.getDay() === 0 || day.getDay() === 6 ? "wk" : "", day.getMonth() !== 10 ? "other" : "", sameDay(day, NOW) ? "today" : ""].filter(Boolean).join(" ")

          return `<div class="${cls}"><span class="dn">${day.getDate()}</span>${postsOn(day).map(event).join("")}</div>`
        })
        .join("")}</div>`,
    )
    .join("")}
</div>`
}

export const monthFinding = () => {
  const f = monthFacts()

  return `<b>${f.posts} posts</b>, ${f.copies} copies to 4 accounts · ${f.published} out · <span class="neg">${f.failed} failed</span> · ${f.processing} waiting on TikTok`
}

export const monthScreen = (style: Style, callouts = false) =>
  screen(style, {
    active: "Calendar",
    title: "November 2026",
    finding: monthFinding(),
    controls: calendarControls("Month", callouts),
    main: `<div class="content">${accountFilters()}${monthGrid()}</div>`,
    callouts,
    ...(callouts
      ? {
          css: `.legend{position:absolute;right:24px;bottom:24px;z-index:6;background:var(--text);color:var(--ground);padding:12px 14px;border-radius:8px;font-size:12px;line-height:1.5;max-width:300px}
.legend b{display:inline-block;width:18px;height:18px;border-radius:999px;background:var(--ground);color:var(--text);text-align:center;line-height:18px;font-weight:600;margin-right:8px}
.legend p{display:flex;align-items:flex-start}`,
          after: `<div class="legend">
<p><b>1</b>Product mark and workspace.</p>
<p><b>2</b>Compose, always one click away.</p>
<p><b>3</b>Six destinations; Queue, Channels and Compose fold in.</p>
<p><b>4</b>Accounts with a reconnect dot; Connect for the missing ones.</p>
<p><b>5</b>The reconnect warning lives here, not in a banner.</p>
<p><b>6</b>Month, Week and Agenda are one Calendar with three views.</p>
</div>`,
        }
      : {}),
  })
