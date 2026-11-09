/**
 * Round 2 mockups: the Ferry tokens under shadcn's variable names, and the
 * component classes the plan proposes (data-slot names follow shadcn, so the
 * markup here reads as the structure of apps/web/src/ui/). Fonts come from
 * apps/web/public/fonts, so rendering needs no network.
 */
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const FONTS = "../../../../../apps/web/public/fonts"

export const WAVE = encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='28' height='10' viewBox='0 0 28 10'><path d='M0 5c3.5 0 3.5-3 7-3s3.5 3 7 3 3.5-3 7-3 3.5 3 7 3' fill='none' stroke='#2b6c9c' stroke-width='1.2' stroke-linecap='round'/></svg>`,
)

export const ferryMark = (size = 26) => `<svg viewBox="0 0 28 28" width="${size}" height="${size}" aria-hidden="true" class="ferry">
  <rect x="15" y="6" width="3.2" height="5" rx=".6" fill="#c7482c"/>
  <rect x="7.5" y="10" width="13" height="5" rx="1" fill="#2b6c9c"/>
  <path d="M4 16h20l-2.6 4.5H6.6z" fill="#1f2a37"/>
  <path d="M1.5 24c2.1 0 2.1-2 4.2-2s2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2" fill="none" stroke="#2b6c9c" stroke-width="1.5" stroke-linecap="round"/>
</svg>`

const PATHS = new Map(Object.entries({
  calendar: `<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 7h11M5.5 2v3M10.5 2v3"/>`,
  agenda: `<path d="M3 4h10M3 8h10M3 12h7"/><circle cx="1.8" cy="4" r=".6"/><circle cx="1.8" cy="8" r=".6"/><circle cx="1.8" cy="12" r=".6"/>`,
  canvas: `<circle cx="4" cy="4" r="1.8"/><circle cx="12" cy="4" r="1.8"/><circle cx="8" cy="12" r="1.8"/><path d="M5.3 5.2 6.9 10.4M10.7 5.2 9.1 10.4"/>`,
  compose: `<path d="M9.5 3.5 12.5 6.5 6 13H3v-3z"/><path d="M2.5 14.5h11"/>`,
  history: `<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.2 1.3"/>`,
  settings: `<path d="M2.5 5h11M2.5 11h11"/><circle cx="6" cy="5" r="1.6" fill="var(--sidebar)"/><circle cx="10" cy="11" r="1.6" fill="var(--sidebar)"/>`,
  panel: `<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6 3v10"/>`,
  search: `<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>`,
  plus: `<path d="M8 3v10M3 8h10"/>`,
  chevron: `<path d="M6 4l4 4-4 4"/>`,
  chevrons: `<path d="M5 6l3-3 3 3M5 10l3 3 3-3"/>`,
  more: `<circle cx="3.5" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12.5" cy="8" r="1"/>`,
  grip: `<circle cx="6" cy="4" r="1"/><circle cx="10" cy="4" r="1"/><circle cx="6" cy="8" r="1"/><circle cx="10" cy="8" r="1"/><circle cx="6" cy="12" r="1"/><circle cx="10" cy="12" r="1"/>`,
  arrow: `<path d="M3 8h10M9 4l4 4-4 4"/>`,
  check: `<path d="M3 8.5l3 3 7-7"/>`,
  close: `<path d="M4 4l8 8M12 4l-8 8"/>`,
  image: `<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><circle cx="6" cy="6.5" r="1.2"/><path d="M13 11l-3.5-3.5L5 12"/>`,
  clock: `<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.2 1.3"/>`,
  filter: `<path d="M2.5 4h11M4.5 8h7M6.5 12h3"/>`,
  back: `<path d="M13 8H3M7 4L3 8l4 4"/>`,
  menu: `<path d="M2.5 4h11M2.5 8h11M2.5 12h11"/>`,
  split: `<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M8 3v10"/>`,
  warn: `<path d="M8 2.5l6 11H2z"/><path d="M8 7v3M8 11.5v.5"/>`,
  key: `<circle cx="5.5" cy="8" r="2.5"/><path d="M8 8h6M12 8v2.5"/>`,
}))

export const icon = (name: string, cls = "") => `<svg viewBox="0 0 16 16" aria-hidden="true" class="icon ${cls}">${PATHS.get(name) ?? ""}</svg>`

export type Network = "bluesky" | "mastodon" | "tiktok" | "threads" | "x"

export const NET_COLOR: Record<Network, string> = { bluesky: "#1185fe", mastodon: "#6364ff", tiktok: "#2a2a2a", threads: "#6b6b6b", x: "#8a8a8a" }
export const NET_GLYPH: Record<Network, string> = { bluesky: "B", mastodon: "M", tiktok: "T", threads: "Th", x: "X" }
export const NET_LABEL: Record<Network, string> = { bluesky: "Bluesky", mastodon: "Mastodon", tiktok: "TikTok", threads: "Threads", x: "X" }

export const mark = (network: Network, size = 20, off = false) =>
  `<span class="mark${off ? " off" : ""}" style="--c:${NET_COLOR[network]};--size:${size}px" title="${NET_LABEL[network]}">${NET_GLYPH[network]}</span>`

export const kbd = (...keys: string[]) => keys.map((k) => `<kbd>${k}</kbd>`).join("")

/** Tokens and components. The Ferry values sit under shadcn's names; the extra Ferry tokens keep their own. */
export const CSS = `
@font-face{font-family:"Fraunces";font-weight:100 900;font-display:block;src:url("${FONTS}/fraunces-latin.woff2") format("woff2")}
@font-face{font-family:"Work Sans";font-weight:100 900;font-display:block;src:url("${FONTS}/work-sans-latin.woff2") format("woff2")}
:root{
  --background:#f4ecdd;--foreground:#1f2a37;
  --card:#fffbf2;--card-foreground:#1f2a37;--popover:#fffbf2;--popover-foreground:#1f2a37;
  --primary:#2b6c9c;--primary-foreground:#ffffff;--primary-hover:#245c85;
  --secondary:#fffbf2;--secondary-foreground:#1f2a37;
  --muted:#e8dec8;--muted-foreground:#5a6473;
  --accent:#e8dec8;--accent-foreground:#1f2a37;
  --destructive:#c7482c;--destructive-foreground:#ffffff;
  --border:#e2d6bf;--input:#9c8c69;--ring:#2b6c9c;
  --radius:10px;--radius-card:14px;
  --sidebar:#f4ecdd;--sidebar-foreground:#1f2a37;--sidebar-primary:#2b6c9c;--sidebar-primary-foreground:#fff;
  --sidebar-accent:#e8dec8;--sidebar-accent-foreground:#1f2a37;--sidebar-border:#e2d6bf;--sidebar-ring:#2b6c9c;
  --sidebar-width:16rem;--sidebar-width-icon:3rem;--sidebar-width-mobile:18rem;
  --rule:#ece3d1;--control:#d2c4a8;--weekend:#faf5ea;--faint:#616b7e;
  --sea-soft:#e3eef6;--rust-ink:#8a2c17;--rust-soft:#fbe5dd;--rust-line:#f0c4bd;--rust-bg:#fdf4f2;
  --moss:#2e7d4f;--moss-soft:#e4f1e8;--ochre:#b7791f;--ochre-ink:#8a5a14;--ochre-soft:#fbf0d9;
  --notice:#fff3d6;--notice-line:#ecd59a;--notice-ink:#6b4a0a;
  --font:"Work Sans",system-ui,sans-serif;--display:"Fraunces",Georgia,serif;
  --ease-out:cubic-bezier(.23,1,.32,1);--ease-in-out:cubic-bezier(.77,0,.175,1);--ease-drawer:cubic-bezier(.32,.72,0,1);
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;overflow:hidden}
body{font:14px/1.45 var(--font);color:var(--foreground);background:var(--background);-webkit-font-smoothing:antialiased;font-feature-settings:"tnum" 1}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.icon{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
kbd{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:5px;border:1px solid var(--control);background:var(--card);font:500 11px/1 var(--font);color:var(--muted-foreground)}
kbd+kbd{margin-left:3px}
.mark{display:inline-flex;align-items:center;justify-content:center;width:var(--size,20px);height:var(--size,20px);border-radius:999px;font-size:calc(var(--size,20px) * .5);font-weight:600;flex:none;
  background:color-mix(in srgb,var(--c) 16%,var(--card));color:color-mix(in srgb,var(--c) 70%,var(--foreground))}
.mark.off{background:transparent;border:1px dashed var(--control);color:var(--muted-foreground)}
.avatar{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:999px;background:var(--accent);color:var(--foreground);font-size:11px;font-weight:600;flex:none}
.ferry{flex:none}

/* Button */
[data-slot=button]{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 14px;border-radius:999px;border:1px solid transparent;font-weight:500;font-size:14px;white-space:nowrap;transition:transform 100ms var(--ease-out),background 100ms;user-select:none}
[data-slot=button]:active{transform:scale(.97)}
[data-slot=button][data-variant=default]{background:var(--primary);color:var(--primary-foreground)}
[data-slot=button][data-variant=secondary]{background:var(--secondary);border-color:var(--control);color:var(--secondary-foreground)}
[data-slot=button][data-variant=ghost]{color:var(--muted-foreground)}
[data-slot=button][data-variant=destructive]{background:var(--card);border-color:var(--rust-line);color:var(--destructive)}
[data-slot=button][data-variant=link]{color:var(--primary);text-decoration:underline;text-underline-offset:2px;padding:0;height:auto}
[data-slot=button][data-size=sm]{height:28px;padding:0 10px;font-size:13px}
[data-slot=button][data-size=icon]{width:34px;padding:0}
[data-slot=button][data-size=icon-sm]{width:28px;height:28px;padding:0}
[data-slot=button].split{padding-right:0;overflow:hidden}
[data-slot=button].split .caret{display:inline-flex;align-items:center;justify-content:center;height:34px;width:34px;margin-left:6px;border-left:1px solid rgba(255,255,255,.3)}
.focus{outline:2px solid var(--ring);outline-offset:2px}

/* Form */
[data-slot=input],[data-slot=textarea],[data-slot=select]{width:100%;border:1px solid var(--input);border-radius:var(--radius);background:var(--card);padding:8px 12px;font:inherit;color:inherit;outline:none}
[data-slot=textarea]{resize:none;line-height:1.5}
[data-slot=label]{display:block;font-weight:500;font-size:14px;margin-bottom:4px}
.hint{font-size:12px;color:var(--muted-foreground)}
[data-slot=checkbox]{display:inline-flex;width:16px;height:16px;border-radius:4px;border:1px solid var(--input);background:var(--card);align-items:center;justify-content:center;flex:none}
[data-slot=checkbox][data-state=checked]{background:var(--primary);border-color:var(--primary);color:#fff}
[data-slot=checkbox] .icon{width:12px;height:12px;stroke-width:2}
[data-slot=switch]{display:inline-flex;width:32px;height:18px;border-radius:999px;background:var(--control);padding:2px;flex:none;transition:background 150ms}
[data-slot=switch] i{display:block;width:14px;height:14px;border-radius:999px;background:#fff;transition:transform 150ms var(--ease-out)}
[data-slot=switch][data-state=checked]{background:var(--primary)}
[data-slot=switch][data-state=checked] i{transform:translateX(14px)}

/* Badge, card, separator, skeleton */
[data-slot=badge]{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:999px;font-size:11px;font-weight:600;background:var(--accent);color:var(--accent-foreground)}
[data-slot=badge][data-variant=destructive]{background:var(--rust-soft);color:var(--rust-ink)}
[data-slot=badge][data-variant=outline]{background:transparent;border:1px solid var(--control);color:var(--muted-foreground);font-weight:500}
[data-slot=badge][data-variant=moss]{background:var(--moss-soft);color:var(--moss)}
[data-slot=badge][data-variant=ochre]{background:var(--ochre-soft);color:var(--ochre-ink)}
[data-slot=card]{background:var(--card);border:1px solid var(--border);border-radius:var(--radius-card)}
[data-slot=separator]{height:1px;background:var(--border);border:0}
[data-slot=skeleton]{background:var(--accent);border-radius:6px}

/* Tooltip, popover, menu */
[data-slot=tooltip-content]{position:absolute;z-index:40;padding:5px 9px;border-radius:8px;background:var(--foreground);color:#fff;font-size:12px;white-space:nowrap;box-shadow:0 4px 14px rgba(31,42,55,.18)}
[data-slot=tooltip-content] kbd{background:rgba(255,255,255,.12);border-color:transparent;color:#fff;margin-left:6px}
[data-slot=popover-content],[data-slot=dropdown-menu-content]{position:absolute;z-index:40;min-width:200px;padding:6px;border-radius:12px;background:var(--popover);border:1px solid var(--border);box-shadow:0 10px 30px rgba(31,42,55,.14)}
[data-slot=dropdown-menu-item],[data-slot=command-item]{display:flex;align-items:center;gap:10px;height:32px;padding:0 10px;border-radius:8px;font-size:13px}
[data-slot=dropdown-menu-item][data-highlighted],[data-slot=command-item][data-selected]{background:var(--accent)}
[data-slot=dropdown-menu-item].danger{color:var(--destructive)}
[data-slot=dropdown-menu-label]{padding:6px 10px 4px;font-size:11px;color:var(--muted-foreground)}
[data-slot=dropdown-menu-shortcut]{margin-left:auto;display:inline-flex}
[data-slot=dropdown-menu-separator]{height:1px;margin:4px 6px;background:var(--border)}

/* Tabs */
[data-slot=tabs-list]{display:flex;gap:2px;position:relative;border-bottom:1px solid var(--border);min-width:0;overflow:hidden}
[data-slot=tabs-trigger]{display:inline-flex;align-items:center;gap:7px;height:36px;padding:0 12px;font-size:13px;font-weight:500;color:var(--muted-foreground);border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap}
[data-slot=tabs-trigger][data-state=active]{color:var(--foreground);border-bottom-color:var(--primary)}
[data-slot=tabs-trigger] .count{font-weight:400;color:var(--muted-foreground);font-size:12px}
[data-slot=tabs-trigger] .dot{width:6px;height:6px;border-radius:999px;background:var(--ochre)}
.tabs-pill [data-slot=tabs-list]{display:inline-flex;gap:0;border:1px solid var(--control);border-radius:999px;overflow:hidden;background:var(--card);height:34px}
.tabs-pill [data-slot=tabs-trigger]{height:34px;border:0;margin:0;padding:0 12px}
.tabs-pill [data-slot=tabs-trigger][data-state=active]{background:var(--foreground);color:#fff}

/* Toast */
[data-slot=toaster]{position:absolute;right:24px;bottom:24px;z-index:50;display:flex;flex-direction:column;gap:8px;width:400px}
[data-slot=toast]{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center;padding:12px 14px;border-radius:12px;background:var(--card);border:1px solid var(--border);box-shadow:0 10px 30px rgba(31,42,55,.14)}
[data-slot=toast] .sea{position:relative;width:60px;height:36px;overflow:hidden;border-radius:8px;background:var(--sea-soft)}
[data-slot=toast] .sea .wave{position:absolute;left:0;right:0;bottom:3px;height:10px;background:url("data:image/svg+xml,${WAVE}") repeat-x;opacity:.7}
[data-slot=toast] .sea .ferry{position:absolute;left:8px;top:3px}
[data-slot=toast-title]{font-weight:600;font-size:13px}
[data-slot=toast-description]{font-size:12px;color:var(--muted-foreground);display:flex;align-items:center;gap:6px;margin-top:2px;white-space:nowrap;min-width:0}
[data-slot=toast-description] .txt{overflow:hidden;text-overflow:ellipsis}

/* Dialog, sheet, command */
[data-slot=dialog-overlay]{position:absolute;inset:0;background:rgba(31,42,55,.28);z-index:45}
[data-slot=dialog-content]{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:46;width:480px;padding:20px;border-radius:16px;background:var(--card);border:1px solid var(--border);box-shadow:0 20px 60px rgba(31,42,55,.25)}
[data-slot=sheet-content]{position:absolute;top:0;bottom:0;left:0;z-index:46;width:var(--sidebar-width-mobile);background:var(--sidebar);box-shadow:0 0 40px rgba(31,42,55,.25);display:flex;flex-direction:column}
[data-slot=command]{position:absolute;left:50%;top:120px;transform:translateX(-50%);z-index:46;width:600px;border-radius:16px;background:var(--popover);border:1px solid var(--border);box-shadow:0 24px 70px rgba(31,42,55,.28);overflow:hidden}
[data-slot=command-input-wrapper]{display:flex;align-items:center;gap:10px;height:48px;padding:0 16px;border-bottom:1px solid var(--border);color:var(--muted-foreground)}
[data-slot=command-input]{flex:1;border:0;background:none;font:inherit;font-size:15px;color:var(--foreground);outline:none}
[data-slot=command-list]{padding:6px;max-height:470px;overflow:hidden}
[data-slot=command-group-heading]{padding:8px 10px 4px;font-size:11px;color:var(--muted-foreground)}
[data-slot=command-item] .meta{margin-left:auto;display:inline-flex;align-items:center;gap:6px;color:var(--muted-foreground);font-size:12px}
[data-slot=command] footer{display:flex;gap:14px;padding:8px 14px;border-top:1px solid var(--border);font-size:11px;color:var(--muted-foreground)}

/* Shell */
.app{display:flex;height:100vh;position:relative;overflow:hidden}
[data-slot=sidebar]{width:var(--sidebar-width);flex:none;display:flex;flex-direction:column;background:var(--sidebar);color:var(--sidebar-foreground);padding:14px 12px;position:relative}
[data-slot=sidebar][data-state=collapsed]{width:var(--sidebar-width-icon);padding:14px 6px}
[data-slot=sidebar-rail]{position:absolute;top:0;bottom:0;right:-2px;width:4px;cursor:ew-resize}
[data-slot=sidebar-header]{display:flex;align-items:center;gap:10px;padding:2px 6px 10px;min-height:40px}
[data-slot=sidebar-header] .brand{display:flex;align-items:center;gap:10px;min-width:0}
[data-slot=sidebar-header] .name{font:600 17px/1 var(--display)}
[data-slot=sidebar-header] .ws{font-size:11px;color:var(--muted-foreground);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-slot=sidebar-trigger]{margin-left:auto;color:var(--muted-foreground);width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center}
[data-slot=sidebar-content]{flex:1;min-height:0;display:flex;flex-direction:column;gap:14px;overflow:hidden}
[data-slot=sidebar-group]{display:flex;flex-direction:column;gap:1px}
[data-slot=sidebar-group-label]{padding:0 10px 6px;font-size:11px;color:var(--muted-foreground)}
[data-slot=sidebar-menu-button]{display:flex;align-items:center;gap:10px;height:34px;padding:0 10px;border-radius:999px;color:#3d4756;font-size:14px;width:100%;text-align:left}
[data-slot=sidebar-menu-button] .icon{color:var(--muted-foreground)}
[data-slot=sidebar-menu-button][data-active]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
[data-slot=sidebar-menu-button][data-active] .icon{color:var(--foreground)}
[data-slot=sidebar-menu-button] .label{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-slot=sidebar-menu-badge]{min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:var(--rust-soft);color:var(--rust-ink);font-size:11px;font-weight:600;display:inline-flex;align-items:center;justify-content:center}
[data-slot=sidebar-menu-action]{margin-left:auto;color:var(--muted-foreground);opacity:0}
[data-slot=sidebar-menu-button]:hover [data-slot=sidebar-menu-action]{opacity:1}
.warn-dot{width:7px;height:7px;border-radius:999px;background:var(--ochre);flex:none}
[data-slot=sidebar][data-state=collapsed] [data-slot=sidebar-header]{padding:2px 0 10px;flex-direction:column;gap:8px}
[data-slot=sidebar][data-state=collapsed] .name,[data-slot=sidebar][data-state=collapsed] .ws,[data-slot=sidebar][data-state=collapsed] .label,[data-slot=sidebar][data-state=collapsed] [data-slot=sidebar-group-label],[data-slot=sidebar][data-state=collapsed] [data-slot=sidebar-menu-badge],[data-slot=sidebar][data-state=collapsed] .next-text,[data-slot=sidebar][data-state=collapsed] .user-text{display:none}
[data-slot=sidebar][data-state=collapsed] [data-slot=sidebar-trigger]{margin:0}
[data-slot=sidebar][data-state=collapsed] [data-slot=sidebar-content]{overflow:visible}
[data-slot=sidebar][data-state=collapsed] [data-slot=sidebar-menu-button]{width:36px;height:36px;padding:0;justify-content:center;margin:0 auto}
[data-slot=sidebar][data-state=collapsed] .compose{width:36px;padding:0;margin:0 auto 4px}
[data-slot=sidebar][data-state=collapsed] .compose span{display:none}
[data-slot=sidebar][data-state=collapsed] .warn-dot{position:absolute;right:6px;top:6px}
[data-slot=sidebar][data-state=collapsed] [data-slot=sidebar-footer]{align-items:center}
[data-slot=sidebar][data-state=collapsed] .next{padding:6px;justify-content:center}
.compose{display:flex;align-items:center;justify-content:center;gap:8px;height:34px;margin:0 2px 4px;border-radius:999px;background:var(--sidebar-primary);color:var(--sidebar-primary-foreground);font-weight:500}
[data-slot=sidebar-footer]{display:flex;flex-direction:column;gap:8px;padding-top:10px}
.next{display:flex;gap:10px;align-items:center;padding:10px 12px;border-radius:var(--radius-card);background:var(--card);font-size:12px;line-height:1.4;position:relative}
.next .k{color:var(--muted-foreground)}
.user{display:flex;align-items:center;gap:10px;height:40px;padding:0 6px;border-radius:999px;font-size:13px;width:100%;text-align:left}
.user .user-text{flex:1;min-width:0;line-height:1.2}
.user .user-text small{display:block;font-size:11px;color:var(--muted-foreground)}
.user .chev{color:var(--muted-foreground);transform:rotate(90deg)}
.main{flex:1;min-width:0;display:flex;flex-direction:column;position:relative;min-height:0}
.titlebar{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:22px 28px 8px;flex:none}
h1{font:600 28px/1.1 var(--display);letter-spacing:-.01em}
.finding{color:var(--muted-foreground);margin-top:2px}
.finding b{color:var(--foreground);font-weight:500}
.finding .neg{color:var(--destructive);font-weight:500}
.controls{display:flex;align-items:center;gap:8px;flex:none}
.wave{height:10px;margin:0 28px 10px;background:url("data:image/svg+xml,${WAVE}") repeat-x;opacity:.45;flex:none}
.content{flex:1;min-height:0;padding:0 28px 28px;display:flex;flex-direction:column;gap:12px}
.row{display:flex;align-items:center;gap:8px}
.muted{color:var(--muted-foreground)}
.small{font-size:12px}

/* Calendar */
.month{flex:1;display:grid;grid-template-rows:auto repeat(6,1fr);border:1px solid var(--border);border-radius:var(--radius-card);background:var(--card);overflow:hidden;min-height:0}
.wd{display:grid;grid-template-columns:repeat(7,1fr);border-bottom:1px solid var(--border)}
.wd div{padding:6px 10px;font-size:12px;color:var(--muted-foreground);font-weight:500}
.week{display:grid;grid-template-columns:repeat(7,1fr);border-bottom:1px solid var(--rule);min-height:0}
.week:last-child{border-bottom:0}
.day{padding:6px 6px 4px;border-right:1px solid var(--rule);min-width:0;display:flex;flex-direction:column;gap:2px;overflow:hidden;position:relative}
.day:last-child{border-right:0}
.day.wk{background:var(--weekend)}
.day.other .dn{color:var(--faint)}
.dn{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 5px;border-radius:999px;font:600 14px/1 var(--display);align-self:flex-start;margin:0 0 2px 2px}
.day.today .dn{background:var(--primary);color:#fff}
.day .add{position:absolute;top:6px;right:6px;width:22px;height:22px;border-radius:999px;display:none;align-items:center;justify-content:center;color:var(--primary);background:var(--sea-soft)}
.day.hover-day .add{display:inline-flex}
.ev{display:grid;grid-template-columns:1fr auto;align-items:center;column-gap:6px;row-gap:1px;padding:3px 6px 4px 7px;border-radius:8px;font-size:12px;min-width:0;border-left:3px solid var(--ev-edge);background:var(--ev-bg,transparent);line-height:1.3;position:relative}
.ev .et{color:var(--muted-foreground)}
.ev .es{grid-column:1/-1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.ev .ed{display:flex;gap:3px;align-items:center}
.ev .flag{font-size:11px;font-weight:600;margin-left:2px}
.ev.st-scheduled{--ev-edge:var(--primary);--ev-bg:#fff}
.ev.st-published{--ev-edge:var(--moss);color:var(--muted-foreground)}
.ev.st-processing{--ev-edge:var(--ochre);--ev-bg:var(--ochre-soft)}
.ev.st-failed{--ev-edge:var(--destructive);--ev-bg:var(--rust-soft);color:var(--rust-ink)}
.ev.st-failed .et{color:inherit}
.ev.hover{box-shadow:0 0 0 1px var(--control),0 4px 12px rgba(31,42,55,.1)}
.ev.hover{padding-left:18px}
.ev.hover .grip{position:absolute;left:2px;top:50%;transform:translateY(-50%);color:var(--muted-foreground);width:14px;height:14px}
.ev.hover .open{position:absolute;right:-10px;top:50%;transform:translateY(-50%);width:22px;height:22px;border-radius:999px;background:var(--foreground);color:#fff;display:inline-flex;align-items:center;justify-content:center}
.ev.hover .open .icon{width:12px;height:12px}
.dot{display:inline-block;width:6px;height:6px;border-radius:999px;background:var(--c);flex:none}

/* Agenda */
.agenda{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;align-items:start}
.daycard{padding:12px 14px 4px}
.daycard h2{font-size:13px;font-weight:600;display:flex;gap:8px;align-items:baseline;padding-bottom:8px}
.daycard h2 span{font-weight:400;font-size:12px;color:var(--muted-foreground)}
.arow{display:grid;grid-template-columns:48px minmax(0,1fr) auto;gap:4px 12px;padding:10px 0 12px;border-top:1px solid var(--rule);align-items:start;position:relative;margin:0 -8px;padding-left:8px;padding-right:8px;border-radius:10px}
.arow.hover{background:var(--background)}
.arow .t{color:var(--muted-foreground);padding-top:1px}
.arow .x{font-weight:500}
.arow .chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px 0 4px;border-radius:999px;border:1px solid var(--border);background:var(--background);font-size:12px}
.chip.ok{background:var(--card)}
.chip.bad{border-color:var(--rust-line);background:var(--rust-bg)}
.chip em{font-style:normal;font-weight:600}
.chip em.ok{color:var(--moss)}
.chip em.bad{color:var(--destructive)}
.chip em.wait{color:var(--ochre-ink);font-weight:500}
.arow .acts{display:flex;gap:4px;opacity:0;align-self:center}
.arow.hover .acts{opacity:1}
.stat{display:grid;grid-template-columns:repeat(3,1fr);padding:14px}
.stat div{display:flex;flex-direction:column;border-left:1px solid var(--rule);padding-left:12px}
.stat div:first-child{border:0;padding:0}
.stat b{font-size:24px;font-weight:500;letter-spacing:-.01em}
.stat small{font-size:12px;color:var(--muted-foreground)}
.attn{border-color:var(--rust-line);background:var(--rust-bg);padding:12px 14px}
.attn h2{font-size:13px;font-weight:600;color:var(--destructive);margin-bottom:8px}
.attn .who{display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:center}
.attn .why{font-size:12px;color:var(--muted-foreground)}

/* Compose */
.composer{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:24px;align-items:start}
.editor{display:flex;flex-direction:column;gap:12px;min-width:0}
.editor [data-slot=textarea]{min-height:180px;font-size:16px;padding:14px 16px;border-color:var(--border)}
.editor .counter{position:absolute;right:14px;bottom:10px;font-size:12px;color:var(--muted-foreground)}
.editor .box{position:relative}
.media{display:flex;gap:12px;align-items:center;padding:8px;border-radius:12px;border:1px solid var(--border);background:var(--card)}
.media .thumb{width:72px;height:72px;border-radius:8px;background:linear-gradient(160deg,#9cc4de,#2b6c9c 60%,#1f2a37);flex:none;position:relative;overflow:hidden}
.media .thumb i{position:absolute;left:0;right:0;bottom:0;height:18px;background:#f4ecdd;opacity:.9}
.media .alt{flex:1;min-width:0;font-size:13px}
.media .alt small{display:block;color:var(--muted-foreground);font-size:12px;margin-top:2px}
.need{padding:14px 16px;border-color:var(--notice-line);background:var(--notice);display:flex;flex-direction:column;gap:10px}
.need h3{font-size:13px;font-weight:600;color:var(--notice-ink);display:flex;align-items:center;gap:8px}
.need .f{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.need [data-slot=select]{height:34px;padding:0 12px;display:flex;align-items:center;justify-content:space-between}
.toggle{display:flex;align-items:center;gap:10px;font-size:13px}
.rail{display:flex;flex-direction:column;gap:14px}
.rail h2{font-size:13px;font-weight:600;margin-bottom:10px}
.targets{display:flex;flex-wrap:wrap;gap:6px}
.target{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 10px 0 5px;border-radius:999px;border:1px solid var(--control);background:var(--card);font-size:13px}
.target.on{border-color:var(--foreground);background:var(--foreground);color:#fff}
.target.on .mark{background:#fff}
.target.set{padding-left:10px;font-weight:500}
.when{display:flex;flex-direction:column;gap:10px}
.quick{display:flex;flex-wrap:wrap;gap:6px}
.quick span{display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--control);background:var(--card);font-size:12px}
.quick span.on{background:var(--foreground);border-color:var(--foreground);color:#fff}
.saved{font-size:12px;color:var(--muted-foreground);display:flex;align-items:center;gap:6px}
.saved .icon{width:12px;height:12px;color:var(--moss)}
.split{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.pane{border:1px solid var(--border);border-radius:12px;background:var(--card);padding:12px 14px;min-height:200px;font-size:15px;line-height:1.5;position:relative}
.pane .ph{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted-foreground);margin-bottom:8px}
.pane .ph b{color:var(--foreground);font-weight:500}
.pane .counter{position:absolute;right:12px;bottom:8px;font-size:12px;color:var(--muted-foreground)}
.pane .diff{background:var(--sea-soft);border-radius:3px}

/* Accounts */
.acct{display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:14px;align-items:center;padding:14px 16px}
.acct .av{width:40px;height:40px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-weight:600}
.acct .nm{font-weight:500}
.acct .sub{font-size:12px;color:var(--muted-foreground)}
.groups{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.group{padding:14px 16px;display:flex;flex-direction:column;gap:10px;position:relative}
.group h3{font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px}
.group .members{display:flex;align-items:center;gap:6px}
.group .members .mark{box-shadow:0 0 0 2px var(--card)}
.group .members .mark+.mark{margin-left:-8px}

/* First run */
.steps{display:grid;grid-template-columns:1.1fr 1fr;gap:0;overflow:hidden}
.steps .l{padding:26px 28px;display:flex;flex-direction:column;gap:16px}
.steps h2{font:600 24px/1.15 var(--display);letter-spacing:-.01em}
.step{display:grid;grid-template-columns:28px minmax(0,1fr);gap:12px;align-items:start}
.step .n{width:28px;height:28px;border-radius:999px;border:1.5px solid var(--control);display:inline-flex;align-items:center;justify-content:center;font:600 13px/1 var(--display);color:var(--muted-foreground)}
.step.on .n{border-color:var(--primary);color:var(--primary)}
.step.done .n{background:var(--moss);border-color:var(--moss);color:#fff}
.step .ttl{font-weight:600}
.step .d{font-size:13px;color:var(--muted-foreground);margin:2px 0 8px}
.step.dim .ttl,.step.dim .d{color:var(--faint)}
.dock{background:var(--sea-soft);display:flex;align-items:flex-end;justify-content:center;position:relative;min-height:320px}
.dock svg{width:100%;height:auto;display:block}

/* Phone */
.phone{width:390px;height:844px;overflow:hidden;position:relative;display:flex;flex-direction:column;background:var(--background)}
.phone .topbar{display:flex;align-items:center;gap:10px;padding:14px 16px 8px;padding-top:calc(14px + 44px)}
.phone .topbar .ttl{font:600 20px/1 var(--display);flex:1}
.phone .body{flex:1;min-height:0;overflow:hidden;padding:0 16px 16px;display:flex;flex-direction:column;gap:12px}
.phone .bottombar{display:flex;gap:10px;align-items:center;padding:10px 16px calc(10px + 34px);background:var(--card);border-top:1px solid var(--border)}
.phone .island{position:absolute;top:11px;left:50%;transform:translateX(-50%);width:126px;height:37px;border-radius:999px;background:#000}
.phone .home{position:absolute;bottom:8px;left:50%;transform:translateX(-50%);width:140px;height:5px;border-radius:999px;background:var(--foreground);opacity:.8}
.phone .strip{display:flex;gap:6px;overflow:hidden}
.phone .editor [data-slot=textarea]{min-height:150px}
`
