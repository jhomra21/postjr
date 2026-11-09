import { account, type Account, type Copy, hm, NETWORK_LABEL, postById, posts, NOW, type State, weekdayShort } from "./data.ts"
import { accountMark, esc, icon, screen, type Style } from "./shell.ts"

/** The post every concept shows: today's video, with one copy in each state. */
const POST = postById("p06")
const copyOf = (id: string): Copy => POST.copies.find((c) => c.account === id)!

const STATE_WORD: Record<State, string> = { scheduled: "scheduled", processing: "waiting on TikTok", published: "published", failed: "failed" }
const STATE_GLYPH: Record<State, string> = { scheduled: "", processing: "…", published: "✓", failed: "!" }

interface Box { x: number; y: number; w: number; h: number }

const NODE = { w: 232, h: 56 }

/** The status line under a node's handle; a connected account shows its network instead. */
const STATUS_LINE: Record<Account["status"], (a: Account) => string> = {
  needs_reconnect: () => `<span class="st warn">Needs reconnect</span>`,
  not_connected: () => `<span class="st off">Not connected yet · <u>Connect</u></span>`,
  active: (a) => `<span class="st">${NETWORK_LABEL[a.network]}</span>`,
}

const accountNode = (a: Account, b: Box, extra = "") => {
  const status = STATUS_LINE[a.status](a)

  return `<div class="node${a.status === "not_connected" ? " off" : ""}${extra}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px">${accountMark(a, 28)}<div class="nt"><span class="nh">${esc(a.handle)}</span>${status}</div></div>`
}

const postNode = (b: Box, selected = true) => `<div class="node post${selected ? " sel" : ""}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px">
  <div class="pk">Video · ${weekdayShort(POST.at)} ${POST.at.getDate()} Nov, ${hm(POST.at)}</div>
  <div class="pt">${esc(POST.title)}</div>
  <div class="pm">${POST.copies.length} copies · 1 out · 1 waiting · 1 failed · 1 at ${hm(copyOf("bsky").at!)}</div>
</div>`

/** A cubic edge from one anchor to another, labelled at its midpoint. */
const edge = (x1: number, y1: number, x2: number, y2: number, state: State, label?: string, cls = "") => {
  const dx = Math.max(40, Math.abs(x2 - x1) / 2) * Math.sign(x2 - x1 || 1)
  const d = `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2
  const chip = label === undefined ? "" : `<span class="echip st-${state}" style="left:${mx}px;top:${my}px">${label}</span>`

  return { path: `<path class="e st-${state} ${cls}" d="${d}"/>`, chip }
}

const edgeLabel = (c: Copy) => (c.state === "scheduled" ? (c.at ? hm(c.at) : "scheduled") : `${STATE_GLYPH[c.state]} ${STATE_WORD[c.state]}`)

const toolbar = (zoom: string) => `
<div class="tools"><span class="tool on" title="Select"><svg viewBox="0 0 16 16"><path d="M4 2.5 12.5 8 8.5 9 11 13.5 9.5 14.2 7 9.8 4 12.5z"/></svg></span><span class="tool" title="Hand"><svg viewBox="0 0 16 16"><path d="M5 8V3.5a1 1 0 0 1 2 0V7M7 7V2.8a1 1 0 0 1 2 0V7M9 7V3.6a1 1 0 0 1 2 0V8.5M11 8.5V5.5a1 1 0 0 1 2 0V10c0 2.5-2 4.5-4.5 4.5S4 12.5 4 10V8"/></svg></span><span class="tool" title="Add group"><svg viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" rx="2" stroke-dasharray="2 2"/><path d="M8 5.5v5M5.5 8h5"/></svg></span></div>
<div class="zoom"><span>−</span><span class="z">${zoom}</span><span>+</span><span class="fit">Fit</span></div>`

const legend = `<div class="elegend">${(["scheduled", "published", "processing", "failed"] as const).map((s) => `<span><svg viewBox="0 0 28 6" width="28" height="6"><path class="e st-${s}" d="M1 3h26"/></svg>${STATE_WORD[s]}</span>`).join("")}</div>`

const CANVAS_CSS = `
.board{flex:1;position:relative;overflow:hidden;background-color:var(--main-bg);background-image:radial-gradient(var(--control) 1px,transparent 1px);background-size:20px 20px}
.board svg.edges{position:absolute;inset:0;width:100%;height:100%;z-index:1;pointer-events:none;overflow:visible}
.e{fill:none;stroke-width:1.75;stroke-linecap:round}
.e.st-scheduled{stroke:var(--text)}
.e.st-published{stroke:var(--positive)}
.e.st-processing{stroke:var(--warning);stroke-dasharray:5 4}
.e.st-failed{stroke:var(--negative);stroke-dasharray:2 4}
.e.trunk{stroke-width:2.5}
.echip{position:absolute;transform:translate(-50%,-50%);z-index:3;height:20px;padding:0 7px;border-radius:999px;background:var(--surface);border:1px solid var(--border);font-size:11px;font-weight:500;line-height:18px;white-space:nowrap;color:var(--text)}
.echip.st-published{color:var(--positive);border-color:#bfe3cc}
.echip.st-processing{color:var(--warning);border-color:#ecd1a3}
.echip.st-failed{color:var(--negative);border-color:#f0c4bd;background:#fdf4f2}
.node{position:absolute;z-index:2;display:flex;align-items:center;gap:10px;padding:0 12px;background:var(--surface);border:1px solid var(--border);border-radius:8px;min-width:0}
.node.off{border-style:dashed;background:transparent}
.node .nt{display:flex;flex-direction:column;min-width:0;line-height:1.25}
.node .nh{font-weight:500;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.node .st{font-size:11px;color:var(--muted)}
.node .st.warn{color:var(--warning);font-weight:500}
.node.post{flex-direction:column;align-items:flex-start;justify-content:center;gap:4px;padding:14px 16px;border-color:var(--text);box-shadow:0 0 0 1px var(--text)}
.node.post .pk{font-size:11px;color:var(--muted)}
.node.post .pt{font-weight:500;font-size:14px;line-height:1.3}
.node.post .pm{font-size:11px;color:var(--muted)}
.hull{position:absolute;z-index:0;border:1px dashed var(--control);border-radius:14px;background:rgba(0,0,0,.025)}
.hull .hl{position:absolute;left:14px;top:-9px;padding:0 6px;background:var(--main-bg);font-size:11px;color:var(--muted);font-weight:500}
.frame{position:absolute;z-index:1;border:1px solid var(--control);border-radius:12px;background:rgba(255,255,255,.55)}
.frame.drop{border-color:var(--text);border-width:1.5px}
.frame .fh{display:flex;align-items:center;gap:8px;height:40px;padding:0 10px 0 14px;border-bottom:1px solid var(--rule)}
.frame .fh b{font-weight:600;font-size:13px}
.frame .fh .meta{font-size:11px;color:var(--muted)}
.frame .fh .tgt{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--muted)}
.tog{display:inline-block;width:26px;height:16px;border-radius:999px;background:var(--control);position:relative}
.tog::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:999px;background:#fff}
.tog.on{background:var(--positive)}
.tog.on::after{left:12px}
.slot{position:absolute;z-index:1;border:1.5px dashed var(--text);border-radius:8px;opacity:.5}
.node.drag{background:var(--surface);border-style:solid;box-shadow:0 12px 28px rgba(0,0,0,.14),0 0 0 1px var(--border);transform:rotate(-1.5deg);z-index:6}
.cursor{position:absolute;z-index:7;width:18px;height:18px}
.tools{position:absolute;left:16px;top:16px;z-index:5;display:flex;gap:2px;padding:4px;background:var(--surface);border:1px solid var(--border);border-radius:8px}
.tool{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:6px;color:var(--muted)}
.tool.on{background:var(--active);color:var(--text)}
.tool svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.4;stroke-linejoin:round;stroke-linecap:round}
.zoom{position:absolute;right:16px;bottom:16px;z-index:5;display:flex;align-items:center;gap:2px;padding:4px;background:var(--surface);border:1px solid var(--border);border-radius:8px;font-size:12px}
.zoom span{display:inline-flex;align-items:center;justify-content:center;height:26px;min-width:26px;padding:0 6px;border-radius:5px;color:var(--text)}
.zoom .z{font-variant-numeric:tabular-nums;color:var(--muted)}
.zoom .fit{border-left:1px solid var(--rule);border-radius:0;margin-left:2px;padding-left:10px}
.elegend{position:absolute;left:16px;bottom:16px;z-index:5;display:flex;gap:14px;padding:8px 12px;background:var(--surface);border:1px solid var(--border);border-radius:8px;font-size:12px;color:var(--muted)}
.elegend span{display:inline-flex;align-items:center;gap:7px}
.caption{position:absolute;right:16px;top:var(--cap-top,16px);bottom:var(--cap-bottom,auto);z-index:5;max-width:360px;padding:10px 12px;background:var(--surface);border:1px solid var(--border);border-radius:8px;font-size:12px;line-height:1.45;color:var(--muted)}
.caption b{color:var(--text);font-weight:600}
`

// ------------------------------------------------------------- A: graph

export const canvasGraph = (style: Style) => {
  const post: Box = { x: 468, y: 344, w: 300, h: 118 }

  const nodes = {
    masto: { x: 920, y: 178, ...NODE },
    bsky: { x: 920, y: 372, ...NODE },
    tt1: { x: 124, y: 232, ...NODE },
    tt2: { x: 124, y: 470, ...NODE },
    threads: { x: 920, y: 588, ...NODE },
    x: { x: 920, y: 668, ...NODE },
  }

  const mid = (b: Box) => b.y + b.h / 2

  const edges = [
    edge(post.x + post.w, mid(post), nodes.masto!.x, mid(nodes.masto!), "published", edgeLabel(copyOf("masto"))),
    edge(post.x + post.w, mid(post), nodes.bsky!.x, mid(nodes.bsky!), "scheduled", edgeLabel(copyOf("bsky"))),
    edge(post.x, mid(post), nodes.tt1!.x + NODE.w, mid(nodes.tt1!), "processing", edgeLabel(copyOf("tt1"))),
    edge(post.x, mid(post), nodes.tt2!.x + NODE.w, mid(nodes.tt2!), "failed", `${edgeLabel(copyOf("tt2"))} · Retry`),
  ]

  const hull = (b: Box, label: string) => `<div class="hull" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"><span class="hl">${label}</span></div>`

  return screen(style, {
    active: "Canvas",
    title: "Canvas",
    finding: `Graph · one post and where it went · <b>${POST.short}</b>, ${hm(POST.at)} today`,
    controls: `<span class="seg"><a class="on" href="#">By post</a><a href="#">All accounts</a></span><span class="btn primary">${icon("Compose")}New post</span>`,
    css: CANVAS_CSS,
    main: `<div class="board">
      ${toolbar("100%")}
      ${hull({ x: 100, y: 196, w: 280, h: 358 }, "TikTok · 2 accounts")}
      ${hull({ x: 896, y: 142, w: 280, h: 120 }, "Mastodon")}
      ${hull({ x: 896, y: 336, w: 280, h: 120 }, "Bluesky")}
      ${hull({ x: 896, y: 552, w: 280, h: 200 }, "Not connected yet")}
      <svg class="edges">${edges.map((e) => e.path).join("")}</svg>
      ${edges.map((e) => e.chip).join("")}
      ${postNode(post)}
      ${Object.entries(nodes).map(([id, b]) => accountNode(account(id), b)).join("")}
      ${legend}
      <div class="caption"><b>Concept A, node graph.</b> The selected post sits in the middle; each edge is one copy, drawn in that copy's state. Accounts cluster by network. Not-connected networks stay on the canvas as dashed nodes with no edge.</div>
    </div>`,
  })
}

// ------------------------------------------------------------- B: board

interface Frame extends Box { title: string; target: boolean; count: string }

const frame = (f: Frame, inner: string, drop = false) => `<div class="frame${drop ? " drop" : ""}" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px">
  <div class="fh"><b>${f.title}</b><span class="meta">${f.count}</span><span class="tgt">${f.target ? "Publish target" : "Not a target yet"}<i class="tog${f.target ? " on" : ""}"></i></span></div>${inner}
</div>`

export const canvasBoard = (style: Style) => {
  const personal: Frame = { x: 96, y: 80, w: 440, h: 236, title: "Personal", target: true, count: "2 accounts" }
  const video: Frame = { x: 600, y: 80, w: 440, h: 236, title: "Video", target: true, count: "2 accounts · 1 needs reconnect" }
  const brand: Frame = { x: 96, y: 400, w: 440, h: 236, title: "Brand", target: false, count: "0 connected" }
  const inFrame = (f: Frame, i: number): Box => ({ x: f.x + 24, y: f.y + 56 + i * 68, w: f.w - 48, h: NODE.h })

  return screen(style, {
    active: "Canvas",
    title: "Canvas",
    finding: `Board · accounts in named groups · a group with the toggle on is a <b>publish target</b> in Compose`,
    controls: `<span class="seg"><a class="on" href="#">Groups</a><a href="#">By post</a></span><span class="btn primary">${icon("Compose")}New post</span>`,
    css: CANVAS_CSS,
    main: `<div class="board">
      ${toolbar("80%")}
      ${frame(personal, "")}
      ${accountNode(account("bsky"), inFrame(personal, 0))}
      ${accountNode(account("masto"), inFrame(personal, 1))}
      ${frame(video, "")}
      ${accountNode(account("tt1"), inFrame(video, 0))}
      ${accountNode(account("tt2"), inFrame(video, 1))}
      ${frame(brand, "", true)}
      ${accountNode(account("x"), inFrame(brand, 0))}
      <div class="slot" style="left:${inFrame(brand, 1).x}px;top:${inFrame(brand, 1).y}px;width:${inFrame(brand, 1).w}px;height:${NODE.h}px"></div>
      ${accountNode(account("threads"), { x: 404, y: 560, w: brand.w - 48, h: NODE.h }, " drag")}
      <svg class="cursor" viewBox="0 0 16 16" style="left:612px;top:586px"><path d="M2 1.5 13 8 8 9.2l3 5.3-2 1-3-5.3L2 13z" fill="#111" stroke="#fff" stroke-width="1"/></svg>
      <div class="caption" style="--cap-top:auto;--cap-bottom:60px"><b>Concept B, infinite board.</b> Account cards live in named groups on a zoomable dotted board. A group can be switched on as a publish target, so Compose offers "Personal" as one checkbox. Here the Threads card is being dragged into Brand.</div>
    </div>`,
  })
}

// --------------------------------------------------------------- C: both

export const canvasBoth = (style: Style, animated = false) => {
  const personal: Frame = { x: 760, y: 124, w: 400, h: 228, title: "Personal", target: true, count: "2 copies" }
  const video: Frame = { x: 760, y: 436, w: 400, h: 228, title: "Video", target: true, count: "2 copies · 1 failed" }
  const post: Box = { x: 352, y: 336, w: 280, h: 118 }
  const inFrame = (f: Frame, i: number): Box => ({ x: f.x + 124, y: f.y + 56 + i * 68, w: f.w - 148, h: NODE.h })
  const port = (f: Frame) => ({ x: f.x - 56, y: f.y + f.h / 2 })
  const members: Array<[Frame, string, number]> = [[personal, "masto", 0], [personal, "bsky", 1], [video, "tt1", 0], [video, "tt2", 1]]
  const py = post.y + post.h / 2
  const trunks = [personal, video].map((f) => edge(post.x + post.w, py, port(f).x, port(f).y, "scheduled", `${f.count.split(" ·")[0]}`, "trunk"))

  const branches = members.map(([f, id, i]) => {
    const b = inFrame(f, i)
    const c = copyOf(id)
    const e = edge(port(f).x, port(f).y, b.x, b.y + b.h / 2, c.state)

    // The state sits in the frame's left column, just before its account, instead of on the curve.
    return { path: e.path, chip: `<span class="echip end st-${c.state}" style="left:${b.x - 10}px;top:${b.y + b.h / 2}px">${edgeLabel(c)}</span>` }
  })

  const upcoming = posts.filter((p) => p.at >= new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate())).slice(0, 9)

  const tray = `<div class="tray"><div class="tray-h">Posts <span class="meta">next 14 days</span></div>${upcoming
    .map((p) => `<div class="tr${p.id === POST.id ? " on" : ""}"><span class="trd">${weekdayShort(p.at)} ${p.at.getDate()}</span><span class="trt">${hm(p.at)}</span><span class="trs">${esc(p.short)}</span></div>`)
    .join("")}</div>`

  return screen(style, {
    active: "Canvas",
    title: "Canvas",
    finding: `Groups on the board · the selected post fans out to its groups and their accounts`,
    controls: `<span class="seg"><a class="on" href="#">By post</a><a href="#">Groups</a></span><span class="btn primary">${icon("Compose")}New post</span>`,
    css:
      CANVAS_CSS +
      `
.tray{position:absolute;left:0;top:0;bottom:0;width:300px;z-index:4;background:var(--surface);border-right:1px solid var(--border);padding:12px 8px;display:flex;flex-direction:column;gap:2px}
.tray-h{padding:4px 10px 10px;font-weight:600;font-size:13px;display:flex;gap:8px;align-items:baseline}
.tr{display:grid;grid-template-columns:44px 40px 1fr;gap:8px;align-items:center;height:34px;padding:0 10px;border-radius:6px;font-size:12px}
.tr.on{background:var(--active)}
.tr .trd,.tr .trt{color:var(--muted);font-variant-numeric:tabular-nums}
.tr.on .trd,.tr.on .trt{color:var(--text)}
.tr .trs{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.tools{left:316px}.elegend{left:316px}
.echip.end{transform:translate(-100%,-50%)}
.echip.st-scheduled{color:var(--text)}
${animated ? `body.anim .edges,body.anim .echip{animation:reveal 1.1s cubic-bezier(.2,.7,.2,1) .5s both}@keyframes reveal{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 -20px 0 0)}}body.anim .echip{animation-name:fade;animation-delay:1.2s;animation-duration:.4s}@keyframes fade{from{opacity:0;transform:translate(-50%,-30%)}to{opacity:1;transform:translate(-50%,-50%)}}` : ""}`,
    main: `<div class="board">
      ${tray}
      ${toolbar("90%")}
      <svg class="edges">${[...trunks, ...branches].map((e) => e.path).join("")}</svg>
      ${[...trunks, ...branches].map((e) => e.chip).join("")}
      ${postNode(post)}
      ${frame(personal, "")}
      ${frame(video, "")}
      ${members.map(([f, id, i]) => accountNode(account(id), inFrame(f, i))).join("")}
      <div class="frame" style="left:760px;top:716px;width:400px;height:44px"><div class="fh" style="border:0;height:42px"><b>Brand</b><span class="meta">0 connected · Threads, X</span><span class="tgt">Not a target yet<i class="tog"></i></span></div></div>
      ${legend}
      <div class="caption"><b>Concept C, both.</b> Groups from B stay on the board. Choosing a post in the tray fans it out: one trunk per group, then one branch per account in that copy's state. Click a branch to retry or open the copy.</div>
    </div>${animated ? `<script>if(location.hash==="#anim")document.body.classList.add("anim")</script>` : ""}`,
  })
}
