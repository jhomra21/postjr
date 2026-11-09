import { account, accounts, type Copy, dayLabel, hm, monthShort, NOW, type Post, posts, postsOn, sameDay, type State, weekCells, weekdayShort, worstState } from "./data.ts"
import { accountMark, calendarControls, esc, screen, type Style } from "./shell.ts"
import { accountFilters, monthScreen } from "./month.ts"

const KIND: Record<Post["kind"], string> = { text: "Post", video: "Video", thread: "Thread" }
const STATE_WORD: Record<State, string> = { scheduled: "scheduled", processing: "waiting on TikTok", published: "published", failed: "failed" }

/** A copy's account mark with a ring in the copy's state colour. */
const copyMark = (c: Copy) => `<span class="cm st-${c.state}" title="${esc(account(c.account).handle)} · ${STATE_WORD[c.state]}">${accountMark(account(c.account), 16)}</span>`

const legend = () => `<span class="legend-inline"><span class="cm st-published"><i></i></span>published <span class="cm st-processing"><i></i></span>in flight <span class="cm st-failed"><i></i></span>failed</span>`

// ------------------------------------------------------------------ week

const HOUR_FIRST = 7
const HOUR_LAST = 21
const ROW = 50

const y = (date: Date) => (date.getHours() - HOUR_FIRST + date.getMinutes() / 60) * ROW

const block = (p: Post) => {
  const state = worstState(p)
  const failed = p.copies.filter((c) => c.state === "failed")
  // Copies that go out at their own time get their own block.
  const main = p.copies.filter((c) => !c.at)
  const own = p.copies.filter((c) => c.at)

  const blocks = [
    `<div class="blk st-${state}" style="top:${y(p.at)}px">
      <div class="b1"><span class="et">${hm(p.at)}</span><span class="kind">${KIND[p.kind]}</span></div>
      <div class="b2">${esc(p.title)}</div>
      <div class="b3">${main.map(copyMark).join("")}${failed.length ? `<span class="fail-note">${failed.length} of ${p.copies.length} failed · <a href="#">Retry</a></span>` : ""}</div>
    </div>`,
    ...own.map(
      (c) => `<div class="blk blk-copy st-${c.state}" style="top:${y(c.at!)}px">
      <div class="b1"><span class="et">${hm(c.at!)}</span><span class="kind">Copy</span></div>
      <div class="b2">${esc(p.short)}</div>
      <div class="b3">${copyMark(c)}<span class="meta">${esc(account(c.account).handle)}</span></div>
    </div>`,
    ),
  ]

  return blocks.join("")
}

const weekGrid = () => {
  const days = weekCells()
  const hours = Array.from({ length: HOUR_LAST - HOUR_FIRST }, (_, i) => HOUR_FIRST + i)

  return `<div class="wv">
  <div class="wv-head"><div class="gutter"></div>${days
    .map((d) => {
      const copies = postsOn(d).reduce((n, p) => n + p.copies.length, 0)

      return `<div class="wd-head${sameDay(d, NOW) ? " today" : ""}"><span class="wd-name">${weekdayShort(d)}</span><span class="wd-num">${d.getDate()}</span><span class="wd-count">${copies ? `${copies} ${copies === 1 ? "copy" : "copies"}` : ""}</span></div>`
    })
    .join("")}</div>
  <div class="wv-body" style="height:${hours.length * ROW}px">
    <div class="gutter">${hours.map((h) => `<span style="top:${(h - HOUR_FIRST) * ROW}px">${String(h).padStart(2, "0")}:00</span>`).join("")}<span class="now-time" style="top:${y(NOW)}px">${hm(NOW)}</span></div>
    ${days
      .map(
        (d) => `<div class="col${d.getDay() % 6 === 0 ? " wk" : ""}${sameDay(d, NOW) ? " today" : ""}">
      ${hours.map((h) => `<i class="hl" style="top:${(h - HOUR_FIRST) * ROW}px"></i>`).join("")}
      ${postsOn(d).map(block).join("")}
      ${sameDay(d, NOW) ? `<div class="now" style="top:${y(NOW)}px"></div>` : ""}
    </div>`,
      )
      .join("")}
  </div>
</div>`
}

const WEEK_CSS = `
.wv{flex:1;min-height:0;display:flex;flex-direction:column;border:1px solid var(--border);border-radius:var(--r-card);background:var(--surface);overflow:hidden}
.wv-head{display:grid;grid-template-columns:56px repeat(7,1fr);border-bottom:1px solid var(--border);flex:none}
.wd-head{display:flex;align-items:baseline;gap:8px;padding:10px 12px 8px;border-left:1px solid var(--rule)}
.wd-name{font-size:12px;color:var(--muted)}
.wd-num{font-size:18px;font-weight:500;letter-spacing:-.01em}
.wd-head.today .wd-num{color:var(--accent)}
.wd-count{margin-left:auto;font-size:12px;color:var(--muted)}
.wv-body{display:grid;grid-template-columns:56px repeat(7,1fr);position:relative;flex:none}
.wv-body .gutter{position:relative}
.wv-body .gutter span{position:absolute;right:8px;transform:translateY(-7px);font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
.wv-body .gutter .now-time{color:var(--accent);font-weight:600;background:var(--surface);padding:0 2px}
.col{position:relative;border-left:1px solid var(--rule)}
.col.wk{background:var(--weekend)}
.hl{position:absolute;left:0;right:0;height:1px;background:var(--rule)}
.now{position:absolute;left:0;right:0;height:1px;background:var(--accent);z-index:1}
.now::before{content:"";position:absolute;left:-4px;top:-3.5px;width:8px;height:8px;border-radius:999px;background:var(--accent);z-index:3}
.blk{position:absolute;left:4px;right:6px;padding:6px 8px 7px 9px;border-radius:6px;border-left:2px solid var(--ev-edge);background:var(--surface);box-shadow:0 0 0 1px var(--border);font-size:12px;line-height:1.3;z-index:2;display:flex;flex-direction:column;gap:3px}
.blk.st-scheduled{--ev-edge:var(--accent);background:#f3f2ee}
.blk.st-published{--ev-edge:var(--positive)}
.blk.st-published .b2{color:var(--muted);font-weight:400}
.blk.st-processing{--ev-edge:var(--warning)}
.blk.st-failed{--ev-edge:var(--negative);box-shadow:0 0 0 1px #f0c4bd;background:#fdf4f2}
.blk .b1{display:flex;gap:6px;align-items:baseline}
.blk .et{color:var(--muted);font-variant-numeric:tabular-nums}
.blk .kind{margin-left:auto;font-size:11px;color:var(--muted)}
.blk .b2{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.blk .b3{display:flex;gap:5px;align-items:center;flex-wrap:wrap}
.blk .meta{color:var(--muted);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fail-note{color:var(--negative);font-weight:500;margin-left:2px}
.fail-note a{text-decoration:underline}
.cm{display:inline-flex;border-radius:999px;box-shadow:0 0 0 2px var(--ring,transparent)}
.cm.st-published{--ring:var(--positive)}
.cm.st-processing{--ring:var(--warning)}
.cm.st-failed{--ring:var(--negative)}
.legend-inline{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.legend-inline .cm{margin-left:6px}
.legend-inline .cm i{display:block;width:10px;height:10px;border-radius:999px;background:var(--surface)}
`

export const weekScreen = (style: Style) =>
  screen(style, {
    active: "Calendar",
    title: "1 to 7 November",
    finding: `<b>9 copies</b> this week · 8 out · <span class="neg">1 failed</span> today at 11:00 (@jess.icaa18) · 1 waiting on TikTok`,
    controls: calendarControls("Week"),
    main: `<div class="content">${accountFilters().replace("</div>", `${legend()}</div>`)}${weekGrid()}</div>`,
    css: WEEK_CSS,
  })

// ---------------------------------------------------------------- agenda

const copyChip = (c: Copy) => {
  const a = account(c.account)
  const broken = a.status === "needs_reconnect" && c.state === "scheduled"

  const suffix =
    c.state === "failed"
      ? `<em class="neg">failed · ${esc(c.error ?? "")}</em>`
      : c.state === "processing"
        ? `<em class="warn">waiting on TikTok</em>`
        : c.state === "published"
          ? `<em class="pos">✓</em>`
          : broken
            ? `<em class="warn">needs reconnect</em>`
            : c.at
              ? `<em>${hm(c.at)}</em>`
              : ""

  return `<span class="pc st-${c.state}">${accountMark(a, 16)}${esc(a.handle)}${suffix}</span>`
}

const agendaRow = (p: Post) => `<div class="ag-row">
  <div class="ag-time">${hm(p.at)}</div>
  <div class="ag-main"><div class="ag-title">${esc(p.title)}</div><div class="ag-chips">${p.copies.map(copyChip).join("")}</div></div>
  <div class="ag-kind">${KIND[p.kind]}</div>
</div>`

const agendaList = () => {
  const horizon = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 14)
  const upcoming = posts.filter((p) => p.at >= new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate()) && p.at < horizon)
  const days = [...new Map(upcoming.map((p) => [p.at.toDateString(), p.at])).values()]

  const attention = [
    { p: posts.find((p) => p.id === "p06")!, c: posts.find((p) => p.id === "p06")!.copies.find((c) => c.state === "failed")!, actions: `<a href="#">Retry</a> · <a href="#">Reconnect account</a>`, note: "Failed 11:02 today · TikTok sign-in expired" },
    { p: posts.find((p) => p.id === "p07")!, c: posts.find((p) => p.id === "p07")!.copies.find((c) => c.account === "tt2")!, actions: `<a href="#">Reconnect account</a> · <a href="#">Remove from post</a>`, note: "Will fail tomorrow at 18:00 unless the account is reconnected" },
  ]

  return `<div class="ag-list">
  <section class="ag-attn">
    <h2>Needs attention <span>${attention.length}</span></h2>
    ${attention
      .map(
        (x) => `<div class="attn-row">
      <span class="cm st-${x.c.state === "failed" ? "failed" : "processing"}">${accountMark(account(x.c.account), 18)}</span>
      <div><div class="ag-title">${esc(account(x.c.account).handle)} · ${esc(x.p.short)}</div><div class="meta">${x.note}</div></div>
      <div class="attn-actions">${x.actions}</div>
    </div>`,
      )
      .join("")}
  </section>
  ${days
    .map(
      (d) => `<section class="ag-day">
    <h2>${dayLabel(d)}${sameDay(d, NOW) || dayLabel(d) === "Tomorrow" ? `<span>${weekdayShort(d)} ${d.getDate()} ${monthShort(d)}</span>` : ""}</h2>
    ${postsOn(d).map(agendaRow).join("")}
  </section>`,
    )
    .join("")}
</div>`
}

const agendaRail = () => {
  const horizon = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 14)
  const upcoming = posts.filter((p) => p.at >= new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate()) && p.at < horizon)
  const copies = upcoming.flatMap((p) => p.copies)

  const perAccount = accounts
    .filter((a) => a.status !== "not_connected")
    .map((a) => ({ a, n: copies.filter((c) => c.account === a.id).length }))
    .sort((x, y) => y.n - x.n)

  const max = perAccount[0]!.n

  return `<aside class="ag-rail">
  <div class="panel">
    <h3>Next 14 days</h3>
    <div class="kpis"><div><span class="k">${upcoming.length}</span><span class="kl">posts</span></div><div><span class="k">${copies.length}</span><span class="kl">copies</span></div><div><span class="k neg">${copies.filter((c) => c.state === "failed").length}</span><span class="kl">failed</span></div></div>
  </div>
  <div class="panel">
    <h3>Copies per account</h3>
    ${perAccount
      .map(
        ({ a, n }, i) => `<div class="bl"><div class="bl-row">${accountMark(a, 16)}<span class="bl-name">${esc(a.handle)}</span><span class="bl-n">${n}</span></div><div class="bl-bar"><i style="width:${(n / max) * 100}%;${i === 0 ? "background:var(--text)" : ""}"></i></div></div>`,
      )
      .join("")}
  </div>
  <div class="panel">
    <h3>Drafts <span class="meta">2</span></h3>
    <div class="draft"><div class="ag-title">Q&amp;A recap from office hours</div><div class="meta">Saved Thu 5 Nov · no media</div></div>
    <div class="draft"><div class="ag-title">Year in review, outline</div><div class="meta">Saved Mon 2 Nov · 2 images</div></div>
  </div>
</aside>`
}

const AGENDA_CSS = `
.ag{display:grid;grid-template-columns:1fr 320px;gap:24px;flex:1;min-height:0;align-items:start}
.ag-list{display:flex;flex-direction:column;gap:20px;min-width:0}
.ag h2{font-size:13px;font-weight:600;color:var(--text);display:flex;align-items:baseline;gap:8px;padding:0 0 8px}
.ag h2 span{font-weight:400;color:var(--muted);font-size:12px}
.ag-attn{border:1px solid #f0c4bd;background:#fdf4f2;border-radius:var(--r-card);padding:12px 14px 4px}
.ag-attn h2{color:var(--negative)}
.ag-attn h2 span{color:var(--negative)}
.attn-row{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center;padding:8px 0 10px;border-top:1px solid #f3d6d0}
.attn-row:first-of-type{border-top:0}
.attn-actions{font-size:12px;font-weight:500;color:var(--text)}
.attn-actions a{text-decoration:underline}
.ag-day{border:1px solid var(--border);background:var(--surface);border-radius:var(--r-card);padding:12px 14px 0}
.ag-row{display:grid;grid-template-columns:52px 1fr auto;gap:12px;padding:10px 0 12px;border-top:1px solid var(--rule)}
.ag-time{font-variant-numeric:tabular-nums;color:var(--muted);padding-top:1px}
.ag-title{font-weight:500}
.ag-kind{font-size:12px;color:var(--muted)}
.ag-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.pc{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px 0 4px;border-radius:999px;border:1px solid var(--border);font-size:12px;background:var(--ground)}
.pc em{font-style:normal;color:var(--muted)}
.pc em.neg{color:var(--negative);font-weight:500}
.pc em.warn{color:var(--warning);font-weight:500}
.pc em.pos{color:var(--positive);font-weight:600}
.pc.st-failed{border-color:#f0c4bd;background:#fdf4f2}
.pc.st-published{background:var(--surface)}
.meta{font-size:12px;color:var(--muted)}
.ag-rail{display:flex;flex-direction:column;gap:16px}
.panel{border:1px solid var(--border);background:var(--surface);border-radius:var(--r-card);padding:14px 16px}
.panel h3{font-size:13px;font-weight:600;margin-bottom:10px;display:flex;align-items:baseline;gap:8px}
.kpis{display:grid;grid-template-columns:repeat(3,1fr)}
.kpis div{display:flex;flex-direction:column;border-left:1px solid var(--rule);padding-left:12px}
.kpis div:first-child{border-left:0;padding-left:0}
.k{font-size:24px;font-weight:500;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.k.neg{color:var(--negative)}
.kl{font-size:12px;color:var(--muted)}
.bl{padding:5px 0}
.bl-row{display:flex;align-items:center;gap:8px;font-size:13px}
.bl-name{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bl-n{font-variant-numeric:tabular-nums;color:var(--muted)}
.bl-bar{height:2px;background:var(--rule);margin-top:5px;border-radius:2px}
.bl-bar i{display:block;height:100%;background:var(--control)}
.draft{padding:8px 0;border-top:1px solid var(--rule)}
.draft:first-of-type{border-top:0}
.cm{display:inline-flex;border-radius:999px;box-shadow:0 0 0 2px var(--ring,transparent)}
.cm.st-processing{--ring:var(--warning)}
.cm.st-failed{--ring:var(--negative)}
`

export const agendaScreen = (style: Style) =>
  screen(style, {
    active: "Agenda",
    title: "Agenda",
    finding: `Next 14 days · <b>8 posts</b>, 18 copies · <span class="neg">1 failed</span> and 1 at risk, both @jess.icaa18`,
    controls: calendarControls("Agenda"),
    main: `<div class="content"><div class="ag">${agendaList()}${agendaRail()}</div></div>`,
    css: AGENDA_CSS,
  })

export const shellScreen = (style: Style) => monthScreen(style, true)
