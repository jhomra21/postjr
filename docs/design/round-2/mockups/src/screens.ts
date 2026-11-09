import { esc, ferryMark, icon, kbd, mark, NET_COLOR, type Network } from "./base.ts"
import { accounts, button, byId, page, phoneFrame, sidebar, viewSwitch } from "./shell.ts"

/** Today is Sunday 8 November 2026; weeks start on Monday. */
const NOW = new Date(2026, 10, 8, 11, 40)

type State = "scheduled" | "published" | "failed" | "processing"

interface Post { at: Date; short: string; copies: Array<[string, State]> }

const d = (day: number, h: number, m = 0, month = 10) => new Date(2026, month, day, h, m)

const posts: Array<Post> = [
  { at: d(2, 8, 30), short: "Monday plan", copies: [["bsky", "published"], ["masto", "published"]] },
  { at: d(3, 9), short: "App passwords, explained", copies: [["bsky", "published"], ["masto", "published"]] },
  { at: d(4, 13), short: "Poll: alt text", copies: [["masto", "published"]] },
  { at: d(5, 10), short: "Clip: compose in 20 s", copies: [["tt1", "published"]] },
  { at: d(6, 16), short: "Shipped this week, no. 3", copies: [["bsky", "published"], ["masto", "published"]] },
  { at: d(7, 11), short: "Weekend reel", copies: [["tt1", "published"], ["tt2", "failed"]] },
  { at: d(8, 17), short: "Timelapse: the 7:10 ferry", copies: [["bsky", "scheduled"], ["masto", "scheduled"], ["tt1", "scheduled"]] },
  { at: d(9, 9, 30), short: "J-Post 0.4 is out", copies: [["bsky", "scheduled"], ["masto", "scheduled"]] },
  { at: d(11, 12), short: "Walkthrough: per-account copies", copies: [["bsky", "scheduled"], ["masto", "scheduled"]] },
  { at: d(13, 16), short: "Shipped this week, no. 4", copies: [["bsky", "scheduled"], ["masto", "scheduled"]] },
  { at: d(17, 9), short: "Office hours Thursday", copies: [["bsky", "scheduled"], ["masto", "scheduled"]] },
  { at: d(18, 19), short: "Clip: drag to reschedule", copies: [["tt1", "scheduled"]] },
  { at: d(20, 16), short: "Shipped this week, no. 5", copies: [["bsky", "scheduled"], ["masto", "scheduled"]] },
  { at: d(24, 9), short: "Threads and X status", copies: [["bsky", "scheduled"]] },
  { at: d(27, 16), short: "Shipped this week, no. 6", copies: [["bsky", "scheduled"], ["masto", "scheduled"]] },
  { at: d(1, 9, 30, 11), short: "December roadmap", copies: [["bsky", "scheduled"], ["masto", "scheduled"]] },
]

const hm = (x: Date) => `${String(x.getHours()).padStart(2, "0")}:${String(x.getMinutes()).padStart(2, "0")}`
const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const worst = (p: Post): State => (p.copies.some(([, s]) => s === "failed") ? "failed" : p.copies.some(([, s]) => s === "processing") ? "processing" : p.copies.every(([, s]) => s === "published") ? "published" : "scheduled")
const FLAG: Partial<Record<State, string>> = { failed: "!", processing: "…", published: "✓" }

/** Monday-first grid for November 2026: 26 Oct to 6 Dec, six rows. */
const cells = () => Array.from({ length: 42 }, (_, i) => new Date(2026, 9, 26 + i))

const event = (p: Post, hover = false) => `<div class="ev st-${worst(p)}${hover ? " hover" : ""}" draggable="true">
  ${hover ? `<span class="grip">${icon("grip")}</span>` : ""}
  <span class="et">${hm(p.at)}</span>
  <span class="ed">${p.copies.map(([id]) => `<i class="dot" style="--c:${NET_COLOR[byId.get(id)!.network]}"></i>`).join("")}${FLAG[worst(p)] ? `<span class="flag">${FLAG[worst(p)]}</span>` : ""}</span>
  <span class="es">${esc(p.short)}</span>
  ${hover ? `<span class="open" title="Open">${icon("arrow")}</span>` : ""}
</div>`

const monthGrid = (hoverPost?: string, hoverDay?: number) => {
  const all = cells()
  const rows = Array.from({ length: 6 }, (_, w) => all.slice(w * 7, w * 7 + 7))

  return `<div class="month">
  <div class="wd">${WD.map((w) => `<div>${w}</div>`).join("")}</div>
  ${rows.map((week) => `<div class="week">${week.map((day) => {
    const on = posts.filter((p) => same(p.at, day))
    const cls = ["day", day.getDay() === 0 || day.getDay() === 6 ? "wk" : "", day.getMonth() !== 10 ? "other" : "", same(day, NOW) ? "today" : "", hoverDay === day.getDate() && day.getMonth() === 10 ? "hover-day" : ""].join(" ")

    return `<div class="${cls}"><span class="dn">${day.getDate()}</span><span class="add" title="New post on ${WD[(day.getDay() + 6) % 7]} ${day.getDate()}">${icon("plus")}</span>${on.map((p) => event(p, p.short === hoverPost)).join("")}</div>`
  }).join("")}</div>`).join("")}
</div>`
}

const calendarControls = () => `
  ${button(icon("filter") + "Filter", "secondary", "")}
  ${button("‹", "secondary", 'aria-label="Previous month"', "icon")}${button("Today", "secondary")}${button("›", "secondary", 'aria-label="Next month"', "icon")}
  ${viewSwitch("Month")}
  ${button(icon("compose") + "New post", "default")}`

const monthFacts = () => {
  const inMonth = posts.filter((p) => p.at.getMonth() === 10)
  const copies = inMonth.flatMap((p) => p.copies)

  return `<b>${inMonth.length} posts</b>, ${copies.length} copies to 4 accounts · ${copies.filter(([, s]) => s === "published").length} out · <span class="neg">1 did not go out</span>`
}

export const shellScreen = () =>
  page({ active: "Calendar" }, { title: "November 2026", finding: monthFacts(), controls: calendarControls(), main: monthGrid("Walkthrough: per-account copies", 11) })

/* Agenda */
/** The chip's colour by the copy's state; a scheduled or processing copy keeps the plain chip. */
const CHIP_CLASS: Record<State, string> = { published: "ok", failed: "bad", scheduled: "", processing: "" }

const chip = (id: string, state: State, reconnect = false) => {
  const a = byId.get(id)!
  const note = state === "published" ? `<em class="ok">✓</em>` : state === "failed" ? `<em class="bad">did not go out</em>` : state === "processing" ? `<em class="wait">boarding</em>` : reconnect ? `<em class="wait">needs reconnect</em>` : ""

  return `<span class="chip ${CHIP_CLASS[state]}">${mark(a.network, 16)}${esc(a.handle)}${note}</span>`
}

const agendaRow = (p: Post, hover = false) => `<div class="arow${hover ? " hover" : ""}">
  <div class="t">${hm(p.at)}</div>
  <div><a class="x" href="#">${esc(p.short)}</a><div class="chips">${p.copies.map(([id, s]) => chip(id, s, byId.get(id)!.status === "needs_reconnect")).join("")}</div></div>
  <div class="acts">${button(icon("arrow"), "ghost", 'aria-label="Open"', "icon-sm")}${button(icon("more"), "ghost", 'aria-label="More"', "icon-sm")}</div>
</div>`

export const agendaMain = (o: { hoverRow?: string; published?: string } = {}) => {
  const published = (id: string): [string, State] => [id, "published"]
  const inRange = (p: Post) => p.at > new Date(2026, 10, 8) && p.at < new Date(2026, 10, 22)
  const rows = posts.flatMap((p) => (inRange(p) ? [p.short === o.published ? { ...p, copies: p.copies.map(([id]) => published(id)) } : p] : []))
  const days = [...new Set(rows.map((p) => p.at.toDateString()))]
  const label = (x: Date) => (same(x, NOW) ? `Today <span>Sun 8 Nov</span>` : same(x, d(9, 0)) ? `Tomorrow <span>Mon 9 Nov</span>` : `${WD[(x.getDay() + 6) % 7]} ${x.getDate()} Nov`)

  return `<div class="agenda">
  <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
    <section data-slot="card" class="attn">
      <h2>Needs attention <span style="font-weight:400;color:var(--muted-foreground)">1</span></h2>
      <div class="who">${mark("tiktok", 20)}<div><div style="font-weight:500">@jess.icaa18 · Weekend reel</div><div class="why">Did not go out Sat 11:00 · TikTok asked for a new sign-in</div></div><div class="row">${button("Reconnect", "default", "", "sm")}${button("Retry", "secondary", "", "sm")}</div></div>
    </section>
    ${days.map((key) => {
      const day = new Date(key)

      return `<section data-slot="card" class="daycard"><h2>${label(day)}</h2>${rows.flatMap((p) => (p.at.toDateString() === key ? [agendaRow(p, p.short === o.hoverRow)] : [])).join("")}</section>`
    }).join("")}
  </div>
  <aside style="display:flex;flex-direction:column;gap:12px">
    <div data-slot="card" class="stat"><div><b>8</b><small>posts, 14 days</small></div><div><b>17</b><small>copies</small></div><div><b style="color:var(--destructive)">1</b><small>did not go out</small></div></div>
    <div data-slot="card" style="padding:14px"><div class="row" style="justify-content:space-between;margin-bottom:8px"><h3 style="font-size:13px;font-weight:600">Drafts <span class="muted" style="font-weight:400">2</span></h3>${button("Select", "ghost", "", "sm")}</div>
      <div style="font-size:13px;display:flex;flex-direction:column;gap:8px">
        <div><div style="font-weight:500">Why I schedule from the terminal</div><div class="hint">Saved yesterday · no accounts chosen</div></div>
        <div><div style="font-weight:500">Dock lights, 06:40</div><div class="hint">Saved Thu · 1 video</div></div>
      </div></div>
  </aside>
</div>`
}

const agendaFacts = `Next 14 days · <b>8 posts</b>, 17 copies · <span class="neg">1 needs attention</span>`
const agendaControls = `${viewSwitch("Agenda")}${button(icon("compose") + "New post", "default")}`

export const shellCollapsedScreen = () =>
  page({ active: "Agenda", collapsed: true, tooltipOn: "Agenda" }, { title: "Agenda", finding: agendaFacts, controls: agendaControls, main: agendaMain({ hoverRow: "Timelapse: the 7:10 ferry" }) })

/* Command palette */
const command = () => {
  const item = (ic: string, label: string, meta = "", selected = false, m: Network | null = null) =>
    `<div data-slot="command-item" ${selected ? "data-selected" : ""}>${m ? mark(m, 18) : icon(ic)}<span>${label}</span><span class="meta">${meta}</span></div>`

  return `<div data-slot="dialog-overlay"></div>
<div data-slot="command" role="dialog" aria-label="Command palette">
  <div data-slot="command-input-wrapper">${icon("search")}<input data-slot="command-input" placeholder="Type a command or search posts and accounts…" value=""></div>
  <div data-slot="command-list">
    <div data-slot="command-group-heading">Go to</div>
    ${item("calendar", "Calendar", kbd("G", "C"), true)}${item("agenda", "Agenda", "1 needs attention " + kbd("G", "A"))}${item("compose", "New post", kbd("N"))}${item("settings", "Settings", kbd("G", "S"))}
    <div data-slot="command-group-heading">Posts</div>
    ${item("clock", "Timelapse: the 7:10 ferry", "17:00 today")}${item("clock", "J-Post 0.4 is out", "Tomorrow 09:30")}${item("compose", "Why I schedule from the terminal", "Draft")}
    <div data-slot="command-group-heading">Accounts</div>
    ${item("", "Reconnect @jess.icaa18", "needs reconnecting", false, "tiktok")}${item("", "jhomra21.bsky.social", "", false, "bluesky")}
    <div data-slot="command-group-heading">Actions</div>
    ${item("panel", "Toggle sidebar", kbd("Ctrl", "B"))}${item("key", "Create an API key")}${item("search", "Keyboard shortcuts", kbd("?"))}
  </div>
  <footer><span>${kbd("↑")}${kbd("↓")} move</span><span>${kbd("↵")} open</span><span>${kbd("esc")} close</span></footer>
</div>`
}

export const commandScreen = () =>
  page({ active: "Calendar" }, { title: "November 2026", finding: monthFacts(), controls: calendarControls(), main: monthGrid(), overlay: command() })

/* Compose, concept C */
const BODY = "The 7:10 ferry, sped up 40×. Three weeks of mornings in twenty seconds, shot from the upper deck with the phone wedged in a cup holder."

const copyTabs = (active: string, compare = false) => `<div data-slot="tabs-list" role="tablist" style="align-items:center">
  ${[["Shared", ""], ["Bluesky", "131/300"], ["Mastodon", "131/500"], ["TikTok", "dot"]].map(([n, c]) => `<button data-slot="tabs-trigger" role="tab" data-state="${n === active ? "active" : ""}">${n}${c === "dot" ? `<i class="dot"></i>` : c ? `<span class="count">${c}</span>` : ""}</button>`).join("")}
  <span style="margin-left:auto;flex:none">${button(icon("split") + (compare ? "Comparing" : "Compare"), "ghost", "", "sm")}</span>
</div>`

const needCard = () => `<section data-slot="card" class="need">
  <h3>${icon("warn")}TikTok needs two choices before this can go out</h3>
  <div class="f">
    <label><span data-slot="label" style="font-size:13px">Who can see this video</span><div data-slot="select">Choose… ${icon("chevron", "chev")}</div></label>
    <label><span data-slot="label" style="font-size:13px">Promotional content</span><div class="toggle" style="height:34px"><span data-slot="switch" data-state="unchecked"><i></i></span>This video promotes a brand or me</div></label>
  </div>
  <div class="row" style="justify-content:space-between"><span class="hint">Until TikTok approves J-Post, every post is Only me.</span>${button("More TikTok options", "link")}</div>
</section>`

const mediaRow = () => `<div class="media"><div class="thumb"><i></i></div><div class="alt"><span style="font-weight:500">timelapse-0710.mp4</span> · 0:20 · 1080×1920<small>Alt text, written for you: a blue and white ferry leaving a sand-coloured harbour at dawn, clouds moving fast. <a href="#" style="text-decoration:underline">Edit</a></small></div>${button(icon("close"), "ghost", 'aria-label="Remove video"', "icon-sm")}</div>`

const targets = () => `<div class="targets">
  <span class="target set on">${icon("check")}Personal <span class="count" style="opacity:.7">2</span></span>
  ${accounts.map((a) => {
    const on = a.status === "active"

    return `<span class="target${on ? " on" : ""}" style="position:relative">${mark(a.network, 20)}${esc(a.handle.replace("@jhomra21@", "@jhomra21@"))}${a.status === "needs_reconnect" ? `<i class="warn-dot"></i>` : ""}</span>`
  }).join("")}
</div><p class="hint" style="margin-top:8px">Threads and X are not connected. <a href="#" style="text-decoration:underline">Add an account</a></p>`

const whenCard = () => `<div class="when">
  <div class="quick"><span>In an hour</span><span class="on">Tonight 17:00</span><span>Tomorrow 09:00</span><span>Pick a time…</span></div>
  <input data-slot="input" value="Sun 8 Nov 2026, 17:00" style="font-variant-numeric:tabular-nums">
</div>`

const publishRail = (label = "Schedule for 17:00") => `<aside class="rail">
  <section data-slot="card" style="padding:14px 16px"><h2>Publish to</h2>${targets()}</section>
  <section data-slot="card" style="padding:14px 16px"><h2>When</h2>${whenCard()}</section>
  <div class="row"><button data-slot="button" data-variant="default" class="split" style="flex:1;justify-content:space-between;padding-left:16px">${label}<span class="caret">${icon("chevron", "chev")}</span></button>${button("Save draft", "secondary")}</div>
  <div class="row" style="justify-content:space-between"><span class="saved">${icon("check")}Saved 2 s ago</span><span class="hint">${kbd("Ctrl", "↵")} publishes</span></div>
</aside>`

export const composeScreen = () =>
  page({ active: "Compose" }, {
    title: "New post",
    finding: "One text for every account; customize a copy only where it needs it.",
    main: `<div class="composer">
    <div class="editor">
      ${copyTabs("Shared")}
      <div class="box"><textarea data-slot="textarea">${esc(BODY)}</textarea><span class="counter">131 / 300 on Bluesky</span></div>
      ${mediaRow()}
      ${needCard()}
    </div>
    ${publishRail()}
  </div>`,
  })

export const tabsCScreen = () =>
  page({ active: "Compose" }, {
    title: "New post",
    finding: "Concept C · per-network copies as tabs, with Compare on.",
    main: `<div class="composer">
    <div class="editor">
      ${copyTabs("Bluesky", true).replace("131/300", "108/300")}
      <div class="split">
        <div class="pane"><div class="ph"><b>Shared</b> · what every account gets</div>${esc(BODY)}<span class="counter">131</span></div>
        <div class="pane"><div class="ph">${mark("bluesky", 16)}<b>Bluesky</b> · customized · <a href="#" style="text-decoration:underline">use shared text</a></div>The 7:10 ferry, sped up 40×. Three weeks of mornings in twenty seconds. <span class="diff">Full clip on TikTok, link in bio.</span><span class="counter">108 / 300</span></div>
      </div>
      ${mediaRow()}
      <p class="hint">${kbd("Ctrl", "1")} to ${kbd("Ctrl", "4")} switch copies · ${kbd("Ctrl", "\\")} toggles Compare · the TikTok tab holds its two required choices.</p>
    </div>
    ${publishRail()}
  </div>`,
  })

export const tabsAScreen = () => {
  const tabs = [["Timelapse: the 7:10 ferry", true, false], ["Why I schedule from the terminal", false, true], ["Dock lights, 06:40", false, false]] as const

  return page({ active: "Compose" }, {
    title: "Compose",
    finding: "Concept A · open drafts as browser-style tabs across the top.",
    main: `<div style="display:flex;align-items:flex-end;gap:2px;border-bottom:1px solid var(--border);padding:0 2px">
    ${tabs.map(([t, on, dirty]) => `<div style="display:flex;align-items:center;gap:8px;height:38px;padding:0 10px 0 14px;border-radius:10px 10px 0 0;font-size:13px;${on ? "background:var(--card);border:1px solid var(--border);border-bottom-color:var(--card);margin-bottom:-1px;font-weight:500" : "color:var(--muted-foreground)"}">${dirty ? `<i style="width:7px;height:7px;border-radius:999px;background:var(--ochre)"></i>` : ""}${esc(t)}${button(icon("close"), "ghost", 'aria-label="Close tab"', "icon-sm")}</div>`).join("")}
    ${button(icon("plus"), "ghost", 'aria-label="New draft"', "icon-sm")}
  </div>
  <div class="composer" style="margin-top:4px">
    <div class="editor">
      ${copyTabs("Shared")}
      <div class="box"><textarea data-slot="textarea">${esc(BODY)}</textarea><span class="counter">131 / 300 on Bluesky</span></div>
      ${mediaRow()}
    </div>
    ${publishRail()}
  </div>`,
  })
}

export const tabsBScreen = () => {
  const row = (t: string, sub: string, marks: Array<Network>, on = false) => `<a href="#" style="display:flex;flex-direction:column;gap:3px;padding:10px 12px;border-radius:10px;${on ? "background:var(--accent)" : ""}"><span style="font-weight:500;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t)}</span><span class="row" style="gap:6px"><span class="hint">${sub}</span>${marks.map((m) => mark(m, 14)).join("")}</span></a>`

  return page({ active: "Compose" }, {
    title: "Compose",
    finding: "Concept B · a drafts rail on the left, the editor on the right.",
    main: `<div style="display:grid;grid-template-columns:260px minmax(0,1fr);gap:20px;align-items:start;min-height:0">
    <nav data-slot="card" style="padding:8px;display:flex;flex-direction:column;gap:2px" aria-label="Drafts">
      <div class="row" style="justify-content:space-between;padding:4px 8px 6px"><span style="font-size:12px;color:var(--muted-foreground)">Drafts · 3</span>${button(icon("plus"), "ghost", 'aria-label="New draft"', "icon-sm")}</div>
      ${row("Timelapse: the 7:10 ferry", "editing", ["bluesky", "mastodon", "tiktok"], true)}
      ${row("Why I schedule from the terminal", "saved yesterday", [])}
      ${row("Dock lights, 06:40", "saved Thu · video", ["tiktok"])}
      <div style="font-size:12px;color:var(--muted-foreground);padding:12px 8px 6px;border-top:1px solid var(--rule);margin-top:6px">Scheduled next</div>
      ${row("J-Post 0.4 is out", "Tomorrow 09:30", ["bluesky", "mastodon"])}
      ${row("Walkthrough: per-account copies", "Wed 12:00", ["bluesky", "mastodon"])}
      <p class="hint" style="padding:10px 8px 4px">${kbd("J")}${kbd("K")} move · ${kbd("↵")} open · ${kbd("N")} new</p>
    </nav>
    <div class="composer" style="grid-template-columns:minmax(0,1fr) 300px;gap:20px">
      <div class="editor">
        ${copyTabs("Shared")}
        <div class="box"><textarea data-slot="textarea">${esc(BODY)}</textarea><span class="counter">131 / 300 on Bluesky</span></div>
        ${mediaRow()}
      </div>
      ${publishRail()}
    </div>
  </div>`,
  })
}

/* First run */
const dock = () => `<svg viewBox="0 0 520 320" aria-hidden="true">
  <rect width="520" height="320" fill="#e3eef6"/>
  <rect y="190" width="520" height="130" fill="#2b6c9c" opacity=".18"/>
  <path d="M0 215c14 0 14-8 28-8s14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8" fill="none" stroke="#2b6c9c" stroke-width="2" stroke-linecap="round" opacity=".6"/>
  <path d="M0 262c14 0 14-8 28-8s14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8" fill="none" stroke="#2b6c9c" stroke-width="2" stroke-linecap="round" opacity=".35"/>
  <rect x="300" y="168" width="220" height="14" rx="3" fill="#1f2a37"/>
  <rect x="320" y="182" width="8" height="60" fill="#1f2a37"/><rect x="400" y="182" width="8" height="60" fill="#1f2a37"/><rect x="480" y="182" width="8" height="60" fill="#1f2a37"/>
  <rect x="312" y="140" width="6" height="28" fill="#1f2a37"/><circle cx="315" cy="136" r="6" fill="#b7791f"/>
  <g transform="translate(70 150) scale(2.6)"><rect x="15" y="6" width="3.2" height="5" rx=".6" fill="#c7482c"/><rect x="7.5" y="10" width="13" height="5" rx="1" fill="#2b6c9c"/><path d="M4 16h20l-2.6 4.5H6.6z" fill="#1f2a37"/></g>
</svg>`

const steps = () => `<section data-slot="card" class="steps">
  <div class="l">
    <div><h2>Welcome aboard.</h2><p class="muted" style="margin-top:6px">Three steps to your first post. The agenda fills in as you go.</p></div>
    <div class="step on"><span class="n">1</span><div><div class="ttl">Connect an account</div><div class="d">Bluesky takes an app password. Mastodon signs you in on your server and brings you back.</div>${button(icon("plus") + "Add account", "default")}</div></div>
    <div class="step dim"><span class="n">2</span><div><div class="ttl">Write a post</div><div class="d">One text goes to every account you pick. Customize a copy only where a network needs it.</div></div></div>
    <div class="step dim"><span class="n">3</span><div><div class="ttl">Schedule it</div><div class="d">Pick a time. J-Post publishes while you sleep and tells you what went out.</div></div></div>
    <p class="hint">Prefer the terminal? <code>j-post accounts connect</code> does step 1. Agents can use the MCP server from Settings.</p>
  </div>
  <div class="dock">${dock()}</div>
</section>`

export const firstRunScreen = () =>
  page({ active: "Agenda", firstRun: true, attention: 0 }, { title: "Agenda", finding: "Nothing scheduled yet.", controls: `${viewSwitch("Agenda")}${button(icon("compose") + "New post", "default")}`, main: steps() })

/* Accounts */
/** The letter and the name an account card shows for its network. */
const NET_INITIAL: Record<Network, string> = { tiktok: "T", bluesky: "B", mastodon: "M", threads: "M", x: "M" }
const NET_NAME: Record<Network, string> = { tiktok: "TikTok", bluesky: "Bluesky", mastodon: "Mastodon", threads: "Mastodon", x: "Mastodon" }

export const accountsScreen = () => {
  const card = (a: typeof accounts[number]) => {
    const bad = a.status === "needs_reconnect"

    return `<li data-slot="card" class="acct">
      <span class="av" style="background:color-mix(in srgb,${NET_COLOR[a.network]} 16%,var(--card));color:color-mix(in srgb,${NET_COLOR[a.network]} 70%,var(--foreground))">${NET_INITIAL[a.network]}</span>
      <div><div class="nm">${esc(a.handle)}</div><div class="sub">${NET_NAME[a.network]} · ${bad ? `<span style="color:var(--ochre-ink);font-weight:500">Needs reconnecting</span> · TikTok asks every 6 months; 2 scheduled copies will not go out` : "connected · checked 09:12"}</div></div>
      <div class="row">${bad ? button("Reconnect", "default") : ""}${button(icon("more"), "ghost", 'aria-label="More"', "icon")}</div>
    </li>`
  }

  const member = (id: string, on: boolean) => `<label class="row" style="height:30px;padding:0 8px;font-size:13px;gap:8px"><span data-slot="checkbox" data-state="${on ? "checked" : ""}">${on ? icon("check") : ""}</span>${mark(byId.get(id)!.network, 16)}${esc(byId.get(id)!.handle)}</label>`

  return page({ active: "Settings" }, {
    title: "Accounts",
    finding: "4 connected · <span class='neg'>1 needs reconnecting</span>",
    controls: button(icon("plus") + "Add account", "default"),
    main: `<ul style="list-style:none;display:flex;flex-direction:column;gap:10px">${accounts.map(card).join("")}</ul>
    <div class="row" style="justify-content:space-between;margin-top:14px"><div><h2 style="font-size:15px;font-weight:600">Groups</h2><p class="hint">A named set of accounts. A group offered when composing is one chip that posts to all of them.</p></div>${button(icon("plus") + "New group", "secondary")}</div>
    <div class="groups">
      <section data-slot="card" class="group"><h3>Personal</h3><div class="members">${mark("bluesky", 24)}${mark("mastodon", 24)}<span class="hint" style="margin-left:6px">jhomra21.bsky.social, @jhomra21@mastodon.social</span></div>
        <div class="row" style="justify-content:space-between"><label class="toggle"><span data-slot="switch" data-state="checked"><i></i></span>Offered when composing</label>${button("Edit members", "ghost", "", "sm")}</div></section>
      <section data-slot="card" class="group"><h3>Video</h3><div class="members">${mark("tiktok", 24)}${mark("tiktok", 24)}<span class="hint" style="margin-left:6px">@jhonra121, @jess.icaa18</span></div>
        <div class="row" style="justify-content:space-between;position:relative"><label class="toggle"><span data-slot="switch" data-state="unchecked"><i></i></span>Offered when composing</label>${button("Edit members", "ghost", "", "sm")}
          <div data-slot="popover-content" style="right:0;top:34px;width:260px"><div data-slot="dropdown-menu-label">Members of Video</div>${member("bsky", false)}${member("masto", false)}${member("tt1", true)}${member("tt2", true)}</div>
        </div></section>
    </div>
    <p class="hint" style="margin-top:4px">Not connected: Threads, X, Instagram. They appear under Add account.</p>`,
  })
}

/* Toast */
const toast = (o: { title: string; desc: string; marks: Array<Network>; anim?: boolean }) => `<ol data-slot="toaster">
  <li data-slot="toast" role="status" class="${o.anim ? "anim" : ""}">
    <div class="sea"><div class="wave"></div>${ferryMark(26)}</div>
    <div><div data-slot="toast-title">${o.title}</div><div data-slot="toast-description"><span class="txt">${o.desc}</span>${o.marks.map((m) => mark(m, 14)).join("")}</div></div>
    ${button("View", "ghost", "", "sm")}
  </li>
</ol>`

export const toastScreen = () =>
  page({ active: "Agenda", next: "09:30 tomorrow · J-Post 0.4 is out" }, {
    title: "Agenda",
    finding: agendaFacts,
    controls: agendaControls,
    main: agendaMain({ published: "Timelapse: the 7:10 ferry" }),
    overlay: toast({ title: "Departed 17:00", desc: "Timelapse: the 7:10 ferry", marks: ["bluesky", "mastodon", "tiktok"] }),
  })

/** The clip: the toast slides up, the ferry sails its wave once, the ticks fade in. Reduced motion keeps only the fade. */
export const departureAnim = () =>
  page({ active: "Agenda", next: "09:30 tomorrow · J-Post 0.4 is out" }, {
    title: "Agenda",
    finding: agendaFacts,
    controls: agendaControls,
    main: agendaMain({ published: "Timelapse: the 7:10 ferry" }),
    overlay: toast({ title: "Departed 17:00", desc: "Timelapse: the 7:10 ferry", marks: ["bluesky", "mastodon", "tiktok"], anim: true }),
    css: `
[data-slot=toast].anim{animation:toast-in 300ms var(--ease-out) 600ms both}
[data-slot=toast].anim .ferry{animation:sail 600ms var(--ease-in-out) 1000ms both}
[data-slot=toast].anim .wave{animation:drift 600ms linear 1000ms both}
[data-slot=toast].anim [data-slot=toast-description] .mark{animation:tick 200ms var(--ease-out) both}
[data-slot=toast].anim [data-slot=toast-description] .mark:nth-child(2){animation-delay:1500ms}
[data-slot=toast].anim [data-slot=toast-description] .mark:nth-child(3){animation-delay:1560ms}
[data-slot=toast].anim [data-slot=toast-description] .mark:nth-child(4){animation-delay:1620ms}
@keyframes toast-in{from{opacity:0;transform:translateY(100%)}to{opacity:1;transform:none}}
@keyframes sail{from{transform:translateX(0)}to{transform:translateX(14px)}}
@keyframes drift{from{background-position:0 0}to{background-position:-28px 0}}
@keyframes tick{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){[data-slot=toast].anim{animation:fade 200ms ease both}[data-slot=toast].anim .ferry,[data-slot=toast].anim .wave{animation:none}@keyframes fade{from{opacity:0}to{opacity:1}}}
`,
  })

/* Phone */
export const phoneCompose = () =>
  phoneFrame("New post", `
    <div class="strip">${accounts.filter((a) => a.status === "active").map((a) => `<span class="target on">${mark(a.network, 18)}${esc(a.handle.split("@").filter(Boolean)[0]!.replace(".bsky.social", ""))}</span>`).join("")}<span class="target">${icon("plus")}</span></div>
    <div class="editor">
      <div data-slot="tabs-list" role="tablist" style="overflow:hidden">${[["Shared", ""], ["Bluesky", "131/300"], ["Mastodon", ""], ["TikTok", "dot"]].map(([n, c], i) => `<button data-slot="tabs-trigger" data-state="${i === 0 ? "active" : ""}" style="padding:0 10px">${n}${c === "dot" ? `<i class="dot"></i>` : c ? `<span class="count">${c}</span>` : ""}</button>`).join("")}</div>
      <div class="box"><textarea data-slot="textarea" style="font-size:16px">${esc(BODY)}</textarea><span class="counter">131 / 300</span></div>
      ${mediaRow()}
      <section data-slot="card" class="need" style="padding:12px 14px"><h3>${icon("warn")}TikTok needs two choices</h3><div data-slot="select" style="height:40px;display:flex;align-items:center;justify-content:space-between">Who can see this video ${icon("chevron")}</div><label class="toggle"><span data-slot="switch" data-state="unchecked"><i></i></span>Promotional content</label></section>
    </div>`, {
    back: true,
    bottom: `${button("Draft", "secondary")}<button data-slot="button" data-variant="default" class="split" style="flex:1;justify-content:space-between;padding-left:16px;height:44px">Schedule · Tonight 17:00<span class="caret" style="height:44px">${icon("chevron", "chev")}</span></button>`,
    css: `.phone [data-slot=button]{height:44px}.phone .bottombar .split .caret{height:44px}.phone .strip .target{height:34px}`,
  })

export const phoneSidebar = () =>
  phoneFrame("Agenda", `<div style="display:flex;flex-direction:column;gap:12px">${agendaMain().replace('class="agenda"', 'class="agenda" style="grid-template-columns:1fr"')}</div>`, {
    overlay: `<div data-slot="dialog-overlay"></div><div data-slot="sheet-content">${sidebar({ active: "Agenda" }).replace('data-slot="sidebar"', 'data-slot="sidebar" style="width:100%;height:100%;padding-top:58px"')}</div>`,
    css: `.phone .agenda aside{display:none}.phone .arow{grid-template-columns:44px minmax(0,1fr)}.phone .arow .acts{display:none}`,
  })

export const phoneFirstRun = () =>
  phoneFrame("Agenda", steps().replace('class="steps"', 'class="steps" style="grid-template-columns:1fr"').replace('<div class="dock">', '<div class="dock" style="min-height:180px;order:-1">'), {
    css: `.phone .steps .l{padding:18px 18px 20px}.phone .steps h2{font-size:22px}`,
  })
