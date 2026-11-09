import { type Account, accounts, hm, NETWORK_COLOR, NETWORK_GLYPH, NETWORK_LABEL, NOW, posts } from "./data.ts"

/** What the sidebar adds after an account that is not simply connected. */
const STATE_MARK: Record<Account["status"], string> = { needs_reconnect: `<i class="warn-dot" title="Needs reconnecting"></i>`, not_connected: `<span class="meta">Connect</span>`, active: "" }

export interface Style {
  id: string
  /** Google Fonts stylesheet; the CSS names fallbacks so a missing network degrades, not breaks. */
  fonts: string
  css: string
  mark: string
}

export type NavItem = "Calendar" | "Agenda" | "Canvas" | "Compose" | "History" | "Settings"

const ICONS: Record<NavItem, string> = {
  Calendar: `<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 7h11M5.5 2v3M10.5 2v3"/>`,
  Agenda: `<path d="M3 4h10M3 8h10M3 12h7"/><circle cx="1.8" cy="4" r=".6"/><circle cx="1.8" cy="8" r=".6"/><circle cx="1.8" cy="12" r=".6"/>`,
  Canvas: `<circle cx="4" cy="4" r="1.8"/><circle cx="12" cy="4" r="1.8"/><circle cx="8" cy="12" r="1.8"/><path d="M5.3 5.2 6.9 10.4M10.7 5.2 9.1 10.4"/>`,
  Compose: `<path d="M9.5 3.5 12.5 6.5 6 13H3v-3z"/><path d="M2.5 14.5h11"/>`,
  History: `<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.2 1.3"/>`,
  Settings: `<path d="M2.5 5h11M2.5 11h11"/><circle cx="6" cy="5" r="1.6" fill="var(--side-bg)"/><circle cx="10" cy="11" r="1.6" fill="var(--side-bg)"/>`,
}

export const icon = (name: NavItem) => `<svg viewBox="0 0 16 16" aria-hidden="true">${ICONS[name]}</svg>`

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** A network letter in a pale tint of the network's own colour: identity, not status. */
export const accountMark = (a: Account, size = 20) =>
  `<span class="mark${a.status === "not_connected" ? " off" : ""}" style="--c:${NETWORK_COLOR[a.network]};--size:${size}px" title="${NETWORK_LABEL[a.network]}">${NETWORK_GLYPH[a.network]}</span>`

export const dot = (a: Account) => `<i class="dot" style="--c:${NETWORK_COLOR[a.network]}"></i>`

const NAV: Array<NavItem> = ["Calendar", "Agenda", "Canvas", "Compose", "History", "Settings"]

const nextDeparture = () => posts.filter((p) => p.at > NOW).sort((a, b) => a.at.getTime() - b.at.getTime())[0]!

const sidebar = (s: Style, active: NavItem, callouts: boolean) => {
  const broken = accounts.filter((a) => a.status === "needs_reconnect")
  const next = nextDeparture()
  const co = (n: number) => (callouts ? `<i class="co">${n}</i>` : "")

  return `<aside class="side">
  <div class="brand">${s.mark}<span class="wordmark">Ferrydeck</span>${co(1)}</div>
  <div class="workspace">jhomra21 <span>· personal workspace</span></div>
  <a class="compose" href="#">${icon("Compose")}<span>New post</span>${co(2)}</a>
  <nav>${NAV.map((n) => `<a href="#" class="${n === active ? "active" : ""}">${icon(n)}<span>${n}</span></a>`).join("")}${co(3)}</nav>
  <div class="group">
    <div class="group-title">Accounts${co(4)}</div>
    ${accounts
      .map((a) => {
        const state = STATE_MARK[a.status]

        return `<a href="#" class="acct${a.status === "not_connected" ? " off" : ""}">${accountMark(a)}<span class="h">${esc(a.handle)}</span>${state}</a>`
      })
      .join("")}
  </div>
  <div class="next">${s.id === "ferry" ? `<span class="next-glyph">${s.mark}</span>` : ""}<div><span class="meta">Next departure</span><br>${hm(next.at)} tomorrow · ${esc(next.short)}</div></div>
  ${broken.length ? `<div class="notice">${co(5)}<strong>${esc(broken[0]!.handle)}</strong> needs reconnecting. TikTok asks every 6 months; 2 scheduled copies will fail without it. <a href="#">Reconnect</a></div>` : ""}
  <div class="user"><span class="avatar">J</span><span>jhomra21 · Sign out</span></div>
</aside>`
}

export interface ScreenOptions {
  active: NavItem
  title: string
  finding: string
  controls: string
  main: string
  /** Numbered badges on the shell's parts, for the shell mockup only. */
  callouts?: boolean
  /** Extra CSS for this screen. */
  css?: string
  /** Markup after the app frame (legends, overlays). */
  after?: string
}

export const screen = (s: Style, o: ScreenOptions) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=1440">
<title>Ferrydeck · ${esc(o.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${s.fonts}" rel="stylesheet">
<style>${BASE}${s.css}${o.css ?? ""}</style></head>
<body><div class="app">
${sidebar(s, o.active, o.callouts ?? false)}
<main class="main">
  <header class="titlebar"><div class="title"><h1>${o.title}</h1><p class="finding">${o.finding}</p></div><div class="controls">${o.controls}</div></header>
  <div class="wave" aria-hidden="true"></div>
  ${o.main}
</main></div>${o.after ?? ""}</body></html>`

/** View switcher and the month's controls, shared by every calendar screen. */
export const calendarControls = (view: "Month" | "Week" | "Agenda", callouts = false) => `
  <span class="btn icon" aria-label="Previous">‹</span><span class="btn">Today</span><span class="btn icon" aria-label="Next">›</span>
  <span class="seg" style="position:relative;overflow:visible">${["Month", "Week", "Agenda"].map((v) => `<a href="#" class="${v === view ? "on" : ""}">${v}</a>`).join("")}${callouts ? '<i class="co">6</i>' : ""}</span>
  <span class="btn primary">${icon("Compose")}New post</span>`

/** Structure only. Every colour, radius, face and size comes from the style's tokens. */
const BASE = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;overflow:hidden}
body{font:var(--fs-body)/1.45 var(--font);color:var(--text);background:var(--ground);-webkit-font-smoothing:antialiased;font-feature-settings:"tnum" 1}
a{color:inherit;text-decoration:none}
.app{display:grid;grid-template-columns:var(--side-w) 1fr;height:100vh}
.side{display:flex;flex-direction:column;padding:var(--side-pad);background:var(--side-bg);border-right:var(--side-rule);min-width:0}
.brand{display:flex;align-items:center;gap:10px;padding:4px 8px;position:relative}
.brand svg{flex:none}
.wordmark{font:var(--wordmark);letter-spacing:var(--wordmark-tracking,0)}
.workspace{padding:0 8px 12px;color:var(--muted);font-size:var(--fs-small)}
.compose{display:flex;align-items:center;justify-content:center;gap:8px;height:var(--control-h);margin:4px 4px 14px;border-radius:var(--r-control);background:var(--primary);color:var(--primary-ink);font-weight:500;position:relative}
.compose svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
nav{display:flex;flex-direction:column;gap:1px;position:relative}
nav a{display:flex;align-items:center;gap:10px;height:var(--nav-row);padding:0 10px;border-radius:var(--r-control);color:var(--nav-ink)}
nav a svg,.acct svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;color:var(--muted);flex:none}
nav a.active{background:var(--active);color:var(--text)}
nav a.active svg{color:var(--text)}
.group{margin-top:22px}
.group-title{padding:0 10px 6px;font-size:var(--fs-small);color:var(--muted);position:relative}
.acct{display:flex;align-items:center;gap:10px;height:var(--nav-row);padding:0 10px;color:var(--text);border-radius:var(--r-control)}
.acct .h{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;flex:1;min-width:0}
.acct.off{color:var(--muted)}
.acct .meta{font-size:var(--fs-small);color:var(--muted)}
.warn-dot{width:7px;height:7px;border-radius:999px;background:var(--warning);flex:none}
.mark{display:inline-flex;align-items:center;justify-content:center;width:var(--size,20px);height:var(--size,20px);border-radius:999px;font-size:calc(var(--size,20px) * .5);font-weight:600;flex:none;letter-spacing:0;
  background:color-mix(in srgb,var(--c) var(--tint-mix),var(--surface));color:color-mix(in srgb,var(--c) var(--ink-mix),var(--text))}
.mark.off{background:transparent;border:1px dashed var(--control);color:var(--muted)}
.dot{display:inline-block;width:6px;height:6px;border-radius:999px;background:var(--c);flex:none}
.next{margin-top:auto;display:flex;gap:10px;align-items:flex-start;padding:10px 10px 0;font-size:var(--fs-small);line-height:1.45;color:var(--text)}
.next .meta{color:var(--muted)}
.next-glyph{display:none}
.notice{margin-top:12px;padding:10px 12px;border-radius:var(--r-card);background:var(--notice-bg);border:1px solid var(--notice-border);color:var(--notice-ink);font-size:var(--fs-small);line-height:1.45;position:relative}
.notice a{font-weight:600;text-decoration:underline}
.user{display:flex;align-items:center;gap:10px;margin-top:12px;padding:6px 8px;color:var(--muted);font-size:var(--fs-small)}
.avatar{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:999px;background:var(--active);color:var(--text);font-size:11px;font-weight:600}
.main{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--main-bg);position:relative}
.titlebar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:var(--title-pad);border-bottom:var(--title-rule);flex:none}
h1{font:var(--h1);letter-spacing:var(--h1-tracking,0)}
.finding{color:var(--muted);margin-top:2px;font-size:var(--fs-body)}
.finding b{color:var(--text);font-weight:500}
.finding .neg{color:var(--negative);font-weight:500}
.controls{display:flex;align-items:center;gap:8px;position:relative}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--control-h);padding:0 12px;border-radius:var(--r-control);border:1px solid var(--control);background:var(--surface);color:var(--text);font-weight:500;font-size:var(--fs-body);white-space:nowrap}
.btn svg{width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.btn.primary{background:var(--primary);color:var(--primary-ink);border-color:transparent}
.btn.icon{width:var(--control-h);padding:0;font-size:16px}
.seg{display:inline-flex;border:1px solid var(--control);border-radius:var(--r-control);overflow:hidden;height:var(--control-h);background:var(--surface)}
.seg a{display:flex;align-items:center;padding:0 12px;color:var(--muted);font-weight:500;font-size:var(--fs-body)}
.seg a:first-child{border-radius:var(--r-control) 0 0 var(--r-control)}
.seg a:last-child{border-radius:0 var(--r-control) var(--r-control) 0}
.seg a.on{background:var(--active);color:var(--text)}
.wave{display:none}
.content{flex:1;min-height:0;padding:var(--content-pad);display:flex;flex-direction:column;gap:12px}
.filters{display:flex;gap:6px;align-items:center;flex:none}
.filters .meta{font-size:var(--fs-small);color:var(--muted);margin-right:6px}
.chip{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px 0 5px;border-radius:var(--r-chip);border:1px solid var(--control);background:var(--surface);font-size:12px;font-weight:500;white-space:nowrap}
.chip.on{background:var(--active);border-color:var(--active)}
.chip.plain{padding:0 10px}
.month{flex:1;display:grid;grid-template-rows:auto repeat(5,1fr);border:1px solid var(--border);border-radius:var(--r-card);background:var(--surface);overflow:hidden;min-height:0}
.wd{display:grid;grid-template-columns:repeat(7,1fr);border-bottom:1px solid var(--border)}
.wd div{padding:6px 10px;font-size:var(--fs-small);color:var(--muted)}
.week{display:grid;grid-template-columns:repeat(7,1fr);border-bottom:1px solid var(--rule);min-height:0}
.week:last-child{border-bottom:0}
.day{padding:6px 6px 4px;border-right:1px solid var(--rule);min-width:0;display:flex;flex-direction:column;gap:2px;overflow:hidden}
.day:last-child{border-right:0}
.day.wk{background:var(--weekend)}
.day.other .dn{color:var(--faint)}
.dn{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 5px;border-radius:999px;font:var(--day-num);align-self:flex-start;margin:0 0 2px 2px}
.day.today .dn{background:var(--accent);color:var(--accent-ink)}
.ev{display:grid;grid-template-columns:1fr auto;align-items:center;column-gap:6px;row-gap:1px;padding:3px 6px 4px 7px;border-radius:var(--r-chip);font-size:12px;min-width:0;border-left:2px solid var(--ev-edge);background:var(--ev-bg);color:var(--text);line-height:1.3}
.ev .et{color:var(--muted);font-family:var(--font-num);font-size:var(--fs-num)}
.ev .es{grid-column:1/-1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.ev .ed{grid-column:2;grid-row:1;display:flex;gap:3px;align-items:center;justify-self:end}
.ev .flag{flex:none;font-size:11px;font-weight:600}
.ev.st-scheduled{--ev-edge:var(--accent)}
.ev.st-published{--ev-edge:var(--positive);color:var(--muted)}
.ev.st-processing{--ev-edge:var(--warning)}
.ev.st-failed{--ev-edge:var(--negative);background:var(--pill-negative-bg);color:var(--pill-negative-ink)}
.ev.st-failed .et{color:inherit}
.co{position:absolute;top:-8px;right:-6px;width:20px;height:20px;border-radius:999px;background:var(--text);color:var(--ground);font:600 11px/20px var(--font);text-align:center;z-index:5}
`
