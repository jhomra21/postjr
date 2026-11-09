import { CSS, esc, ferryMark, icon, kbd, mark, type Network } from "./base.ts"

/** The owner's accounts. Threads and X are not connected. */
export interface Account { id: string; network: Network; handle: string; status: "active" | "needs_reconnect" }

export const accounts: Array<Account> = [
  { id: "bsky", network: "bluesky", handle: "jhomra21.bsky.social", status: "active" },
  { id: "masto", network: "mastodon", handle: "@jhomra21@mastodon.social", status: "active" },
  { id: "tt1", network: "tiktok", handle: "@jhonra121", status: "active" },
  { id: "tt2", network: "tiktok", handle: "@jess.icaa18", status: "needs_reconnect" },
]

export const byId = Object.fromEntries(accounts.map((a) => [a.id, a])) as Record<string, Account>

export type Nav = "Calendar" | "Agenda" | "Canvas" | "Compose" | "History" | "Settings"

const NAV: Array<[Nav, string]> = [["Calendar", "calendar"], ["Agenda", "agenda"], ["Canvas", "canvas"], ["Compose", "compose"], ["History", "history"]]

export interface SidebarOptions {
  active: Nav
  collapsed?: boolean
  /** Index of the nav item drawn hovered, with its tooltip (collapsed rail). */
  tooltipOn?: Nav
  /** Draw the user menu open. */
  userMenu?: boolean
  /** No accounts yet: the first-run shell. */
  firstRun?: boolean
  attention?: number
  next?: string
}

export const sidebar = (o: SidebarOptions) => {
  const state = o.collapsed ? "collapsed" : "expanded"
  const attention = o.attention ?? 1

  const item = (label: Nav, ic: string, extra = "") =>
    `<a data-slot="sidebar-menu-button" ${label === o.active ? "data-active" : ""} href="#" style="position:relative">${icon(ic)}<span class="label">${label}</span>${extra}${
      o.tooltipOn === label ? `<span data-slot="tooltip-content" style="left:46px;top:50%;transform:translateY(-50%)">${label}${label === "Agenda" && attention ? ` · ${attention} needs attention` : ""}</span>` : ""
    }</a>`

  const acct = (a: Account) =>
    `<a data-slot="sidebar-menu-button" href="#" style="position:relative;font-size:13px">${mark(a.network, 18)}<span class="label">${esc(a.handle)}</span>${a.status === "needs_reconnect" ? `<i class="warn-dot" title="Needs reconnecting"></i>` : ""}</a>`

  return `<aside data-slot="sidebar" data-state="${state}" data-collapsible="icon">
  <div data-slot="sidebar-header">
    <div class="brand">${ferryMark(26)}<div style="min-width:0"><div class="name">J-Post</div><div class="ws">jhomra21 · personal</div></div></div>
    <button data-slot="sidebar-trigger" aria-label="Toggle sidebar" title="Toggle sidebar (Ctrl B)">${icon("panel")}</button>
  </div>
  <div data-slot="sidebar-content">
    <a class="compose" href="#">${icon("compose")}<span>New post</span></a>
    <div data-slot="sidebar-group">
      ${NAV.map(([n, ic]) => item(n, ic, n === "Agenda" && attention && !o.firstRun ? `<span data-slot="sidebar-menu-badge">${attention}</span>` : "")).join("")}
    </div>
    <div data-slot="sidebar-group">
      <div data-slot="sidebar-group-label">Accounts</div>
      ${o.firstRun ? `<a data-slot="sidebar-menu-button" href="#" style="font-size:13px;color:var(--muted-foreground)">${icon("plus")}<span class="label">Add an account</span></a>` : accounts.map(acct).join("")}
    </div>
  </div>
  <div data-slot="sidebar-footer">
    <div class="next">${ferryMark(28)}<div class="next-text"><span class="k">Next departure</span><br>${o.firstRun ? "Nothing scheduled yet" : (o.next ?? "17:00 today · Timelapse: the 7:10 ferry")}</div></div>
    <button class="user" style="position:relative"><span class="avatar">J</span><span class="user-text">jhomra21<small>jhomra21@gmail.com</small></span>${icon("chevron", "chev")}
      ${o.userMenu ? userMenu() : ""}
    </button>
  </div>
  <div data-slot="sidebar-rail"></div>
</aside>`
}

const userMenu = () => `<div data-slot="dropdown-menu-content" style="left:0;bottom:46px;width:232px">
  <div data-slot="dropdown-menu-label">jhomra21@gmail.com</div>
  <div data-slot="dropdown-menu-item">${icon("settings")}Settings<span data-slot="dropdown-menu-shortcut">${kbd("G", "S")}</span></div>
  <div data-slot="dropdown-menu-item">${icon("key")}API keys</div>
  <div data-slot="dropdown-menu-item">${icon("search")}Keyboard shortcuts<span data-slot="dropdown-menu-shortcut">${kbd("?")}</span></div>
  <div data-slot="dropdown-menu-separator"></div>
  <div data-slot="dropdown-menu-item" data-highlighted>Sign out</div>
</div>`

export interface PageOptions {
  title: string
  finding: string
  controls?: string
  main: string
  /** Overlays drawn over the whole app frame (dialogs, toasts, palette). */
  overlay?: string
  css?: string
  width?: number
}

export const page = (side: SidebarOptions, o: PageOptions) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=${o.width ?? 1440}">
<title>J-Post · ${esc(o.title)}</title>
<style>${CSS}${o.css ?? ""}</style></head>
<body><div class="app">
${sidebar(side)}
<main class="main">
  <header class="titlebar"><div class="t"><h1>${o.title}</h1><p class="finding">${o.finding}</p></div><div class="controls">${o.controls ?? ""}</div></header>
  <div class="wave" aria-hidden="true"></div>
  <div class="content">${o.main}</div>
</main>
${o.overlay ?? ""}
</div></body></html>`

export const viewSwitch = (on: "Month" | "Week" | "Agenda") =>
  `<div class="tabs-pill"><div data-slot="tabs-list" role="tablist">${["Month", "Week", "Agenda"].map((v) => `<a data-slot="tabs-trigger" role="tab" data-state="${v === on ? "active" : ""}" href="#">${v}</a>`).join("")}</div></div>`

export const button = (label: string, variant = "secondary", extra = "", size = "") =>
  `<button data-slot="button" data-variant="${variant}" ${size ? `data-size="${size}"` : ""} ${extra}>${label}</button>`

export const phoneFrame = (title: string, body: string, opts: { back?: boolean; bottom?: string; overlay?: string; css?: string; trigger?: boolean } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=390, initial-scale=1, viewport-fit=cover">
<title>J-Post · ${esc(title)}</title>
<style>${CSS}${opts.css ?? ""}</style></head>
<body><div class="phone">
  <div class="island"></div>
  <div class="topbar">${opts.back ? button(icon("back"), "ghost", 'aria-label="Back"', "icon") : opts.trigger !== false ? button(icon("menu"), "ghost", 'aria-label="Menu"', "icon") : ""}<span class="ttl">${title}</span>${button(icon("search"), "ghost", 'aria-label="Search"', "icon")}</div>
  <div class="body">${body}</div>
  ${opts.bottom ? `<div class="bottombar">${opts.bottom}</div>` : ""}
  ${opts.overlay ?? ""}
  <div class="home"></div>
</div></body></html>`
