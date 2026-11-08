import type { Style } from "./shell.ts"

/** Three stacked decks, the product's object reduced to a monogram. */
const decks = (bg: string, ink: string, rx: number) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="${rx}" fill="${bg}"/><path d="M6 9.5h12M7.5 13h9M9 16.5h6" stroke="${ink}" stroke-width="1.9" stroke-linecap="round"/></svg>`

/** A ferry seen from the side, on one wave. */
const ferryMark = `<svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true">
  <rect x="15" y="6" width="3.2" height="5" rx=".6" fill="#c7482c"/>
  <rect x="7.5" y="10" width="13" height="5" rx="1" fill="#2b6c9c"/>
  <path d="M4 16h20l-2.6 4.5H6.6z" fill="#1f2a37"/>
  <path d="M1.5 24c2.1 0 2.1-2 4.2-2s2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2" fill="none" stroke="#2b6c9c" stroke-width="1.5" stroke-linecap="round"/>
</svg>`

const WAVE = encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='28' height='10' viewBox='0 0 28 10'><path d='M0 5c3.5 0 3.5-3 7-3s3.5 3 7 3 3.5-3 7-3 3.5 3 7 3' fill='none' stroke='#2b6c9c' stroke-width='1.2' stroke-linecap='round'/></svg>`,
)

export const calm: Style = {
  id: "calm",
  mark: decks("#1f6f78", "#ffffff", 6),
  fonts: "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Instrument+Serif:ital@1&display=swap",
  css: `
:root{
  --font:"Instrument Sans",system-ui,sans-serif;--font-num:var(--font);--fs-body:14px;--fs-small:12px;--fs-num:12px;
  --ground:#f6f5f1;--surface:#ffffff;--main-bg:var(--ground);--side-bg:var(--ground);--side-rule:0;--side-w:232px;--side-pad:16px 12px;
  --border:#e6e3dc;--rule:#eeece6;--control:#d9d5cc;--active:#e9e6df;--weekend:#fbfaf7;
  --text:#1c1b18;--muted:#625e56;--faint:#8a867d;
  --primary:#1c1b18;--primary-ink:#ffffff;--accent:#1f6f78;--accent-ink:#ffffff;
  --positive:#247b50;--negative:#b42318;--warning:#b45309;
  --pill-negative-bg:#fbe9e6;--pill-negative-ink:#7a1c12;
  --notice-bg:#fdf6e7;--notice-border:#efdcae;--notice-ink:#6b4a0a;
  --tint-mix:14%;--ink-mix:70%;
  --r-card:8px;--r-control:6px;--r-chip:4px;--control-h:32px;--nav-row:32px;--nav-ink:#44413b;
  --wordmark:600 15px/1 var(--font);--h1:italic 400 27px/1.1 "Instrument Serif",Georgia,serif;--day-num:500 13px/1 var(--font);
  --title-pad:20px 24px 14px;--title-rule:0;--content-pad:0 24px 24px;--ev-bg:transparent;
}
.ev.st-scheduled{background:#f3f2ee}
`,
}

export const pro: Style = {
  id: "pro",
  mark: decks("#4f9cf9", "#071224", 4),
  fonts: "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap",
  css: `
:root{
  --font:"IBM Plex Sans",system-ui,sans-serif;--font-num:"IBM Plex Mono",ui-monospace,Consolas,monospace;--fs-body:13px;--fs-small:12px;--fs-num:11.5px;
  --ground:#0f0f10;--surface:#161618;--main-bg:#131315;--side-bg:#0f0f10;--side-rule:1px solid #232327;--side-w:220px;--side-pad:12px 8px;
  --border:#27272b;--rule:#1f1f23;--control:#3a3a41;--active:#232327;--weekend:#161618;
  --text:#ececef;--muted:#a0a0a9;--faint:#7a7a84;
  --primary:#ececef;--primary-ink:#111113;--accent:#4f9cf9;--accent-ink:#071224;
  --positive:#3fc07a;--negative:#ef6a7a;--warning:#e0a63a;
  --pill-negative-bg:#2c1a20;--pill-negative-ink:#f3a1ac;
  --notice-bg:#26200f;--notice-border:#4a3d18;--notice-ink:#f0c66b;
  --tint-mix:28%;--ink-mix:50%;
  --r-card:0;--r-control:4px;--r-chip:3px;--control-h:28px;--nav-row:28px;--nav-ink:#b8b8c0;
  --wordmark:600 13px/1 var(--font);--wordmark-tracking:.01em;--h1:600 15px/1.2 var(--font);--day-num:500 12px/1 var(--font-num);
  --title-pad:0 16px;--title-rule:1px solid #232327;--content-pad:0;--ev-bg:transparent;
}
.titlebar{height:44px}
.title{display:flex;align-items:baseline;gap:12px}
.finding{margin:0;font-size:12px}
.content{gap:0}
.filters{height:36px;padding:0 12px;border-bottom:1px solid var(--border)}
.month{border:0;border-radius:0}
.wd div{padding:4px 8px}
.ev{padding:2px 6px 3px 7px}
.ev .et{color:var(--faint)}
.ev .es{font-weight:400}
.ev.st-scheduled{background:#1b1b1f}
.dn{height:20px;min-width:20px}
.compose{margin:4px 4px 10px}
.mark{font-weight:500}
`,
}

export const ferry: Style = {
  id: "ferry",
  mark: ferryMark,
  fonts: "https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600;1,9..144,500&family=Work+Sans:wght@400;500;600&display=swap",
  css: `
:root{
  --font:"Work Sans",system-ui,sans-serif;--font-num:var(--font);--fs-body:14px;--fs-small:12px;--fs-num:12px;
  --ground:#f4ecdd;--surface:#fffbf2;--main-bg:var(--ground);--side-bg:var(--ground);--side-rule:0;--side-w:240px;--side-pad:18px 14px;
  --border:#e2d6bf;--rule:#ece3d1;--control:#d2c4a8;--active:#e8dec8;--weekend:#faf5ea;
  --text:#1f2a37;--muted:#5a6473;--faint:#8a92a0;
  --primary:#2b6c9c;--primary-ink:#ffffff;--accent:#2b6c9c;--accent-ink:#ffffff;
  --positive:#2e7d4f;--negative:#c7482c;--warning:#b7791f;
  --pill-negative-bg:#fbe5dd;--pill-negative-ink:#8a2c17;
  --notice-bg:#fff3d6;--notice-border:#ecd59a;--notice-ink:#6b4a0a;
  --tint-mix:16%;--ink-mix:70%;
  --r-card:14px;--r-control:999px;--r-chip:999px;--control-h:34px;--nav-row:34px;--nav-ink:#3d4756;
  --wordmark:600 17px/1 "Fraunces",Georgia,serif;--h1:600 28px/1.1 "Fraunces",Georgia,serif;--h1-tracking:-.01em;--day-num:600 14px/1 "Fraunces",Georgia,serif;
  --title-pad:22px 28px 8px;--title-rule:0;--content-pad:0 28px 28px;--ev-bg:transparent;
}
.wave{display:block;height:10px;margin:0 28px 10px;background:url("data:image/svg+xml,${WAVE}") repeat-x;opacity:.45}
.ev{border-radius:8px;border-left-width:3px}
.ev.st-scheduled{background:#ffffff}
.ev.st-published{background:transparent}
.next{margin:auto 0 0;padding:12px;background:var(--surface);border-radius:var(--r-card);align-items:center}
.next-glyph{display:inline-flex}
.next-glyph svg{width:30px;height:30px}
.btn.primary{box-shadow:none}
.seg a.on{background:var(--text);color:#fff}
.chip.on{background:var(--text);color:#fff}
.wd div{font-weight:500}
`,
}

/** Greys only, so the canvas concepts differ by idea and not by look. Status keeps its three colours. */
export const neutral: Style = {
  id: "neutral",
  mark: decks("#3a3a3a", "#ffffff", 6),
  fonts: "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&display=swap",
  css: `
:root{
  --font:"Instrument Sans",system-ui,sans-serif;--font-num:var(--font);--fs-body:14px;--fs-small:12px;--fs-num:12px;
  --ground:#f5f5f5;--surface:#ffffff;--main-bg:#fafafa;--side-bg:var(--ground);--side-rule:1px solid #e8e8e8;--side-w:232px;--side-pad:16px 12px;
  --border:#e3e3e3;--rule:#ececec;--control:#d4d4d4;--active:#e7e7e7;--weekend:#fafafa;
  --text:#1a1a1a;--muted:#616161;--faint:#8a8a8a;
  --primary:#1a1a1a;--primary-ink:#ffffff;--accent:#3a3a3a;--accent-ink:#ffffff;
  --positive:#247b50;--negative:#b42318;--warning:#b45309;
  --pill-negative-bg:#fbe9e6;--pill-negative-ink:#7a1c12;
  --notice-bg:#f3f3f3;--notice-border:#e0e0e0;--notice-ink:#444444;
  --tint-mix:14%;--ink-mix:70%;
  --r-card:8px;--r-control:6px;--r-chip:4px;--control-h:32px;--nav-row:32px;--nav-ink:#444444;
  --wordmark:600 15px/1 var(--font);--h1:600 20px/1.2 var(--font);--day-num:500 13px/1 var(--font);
  --title-pad:16px 20px 12px;--title-rule:1px solid var(--border);--content-pad:0;--ev-bg:transparent;
}
`,
}
