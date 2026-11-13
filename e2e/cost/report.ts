import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"

/** The fields of a receipt (run.ts) the report draws. */
const Receipt = Schema.fromJsonString(
  Schema.Struct({
    profile: Schema.String,
    users: Schema.Finite,
    date: Schema.String,
    commit: Schema.String,
    run: Schema.Struct({ valid: Schema.Boolean, publishedPublications: Schema.Finite, expectedPublications: Schema.Finite, failureCount: Schema.optional(Schema.Finite), overrun: Schema.optional(Schema.Finite), observedDurationLooksQuiet: Schema.optional(Schema.NullOr(Schema.Boolean)), publishLatencyMs: Schema.optional(Schema.Struct({ p50: Schema.Finite, p95: Schema.Finite, max: Schema.Finite })) }),
    perUserDay: Schema.Record(Schema.String, Schema.Finite),
    projections: Schema.Array(
      Schema.Struct({
        users: Schema.Finite,
        totalUsd: Schema.Finite,
        baseUsd: Schema.Finite,
        fitsFreePlan: Schema.Boolean,
        cpuUpperBoundUsd: Schema.Finite,
        lines: Schema.Array(Schema.Struct({ service: Schema.String, usd: Schema.Finite, counted: Schema.Boolean })),
      }),
    ),
  }),
)

type Receipt = typeof Receipt.Type

const readReceipt = Schema.decodeUnknownSync(Receipt)

const ORDER = ["light", "medium", "heavy"]

/** The newest receipt of each profile in `dir`. */
const latest = (dir: string): ReadonlyArray<Receipt> => {
  const files = readdirSync(dir).filter((name) => name.endsWith(".json")).sort()

  return ORDER.flatMap((profile) => {
    const file = files.filter((name) => name.endsWith(`-${profile}.json`)).at(-1)

    return file ? [readReceipt(readFileSync(join(dir, file), "utf8"))] : []
  })
}

/** One self-contained HTML file: the data is embedded and the charts are drawn by the script below it. */
export const writeReport = (resultsDir: string, out: string) => {
  const receipts = latest(resultsDir)
  const data = JSON.stringify(receipts.map(({ profile, users, date, commit, run, perUserDay, projections }) => ({ profile, users, date, commit, valid: run.valid, published: run.publishedPublications, expected: run.expectedPublications, failures: run.failureCount ?? 0, latency: run.publishLatencyMs ?? null, overrun: run.overrun ?? null, usable: run.observedDurationLooksQuiet ?? null, perUserDay, projections })))

  writeFileSync(out, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>PostJr cost model</title>
<style>
html{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:980px;padding:0 1rem;color:CanvasText;background:Canvas}
h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:2.2rem}
svg{width:100%;height:auto;color:CanvasText;background:color-mix(in srgb,CanvasText 4%,Canvas);border:1px solid color-mix(in srgb,CanvasText 18%,Canvas);border-radius:6px}svg text:not([fill]){fill:CanvasText}svg .grid{stroke:CanvasText;stroke-opacity:.18}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid color-mix(in srgb,CanvasText 18%,Canvas);padding:4px 8px;text-align:right}th:first-child,td:first-child{text-align:left}
.legend span{display:inline-block;margin-right:1rem}.legend i{display:inline-block;width:10px;height:10px;margin-right:4px;border-radius:2px}
button{font:inherit;padding:2px 10px;margin-right:6px;border:1px solid color-mix(in srgb,CanvasText 40%,Canvas);background:ButtonFace;color:ButtonText;border-radius:4px;cursor:pointer}button[aria-pressed=true]{background:CanvasText;color:Canvas}
.note{color:color-mix(in srgb,CanvasText 70%,Canvas);font-size:13px}.bad{color:#d92d20;font-weight:600}
</style></head><body>
<h1>PostJr cost model</h1>
<p class="note">Cloudflare Workers Paid plan, list prices (e2e/cost/prices.ts). Units are measured on a local instance with the fake networks; see docs/research/cost-model.md for what is measured and what is extrapolated. Workers CPU time is an estimate from workerd profiles per request kind (model.ts, CPU_MS), not a local measurement; the bar labels also show what handler wall time would cost, for context only.</p>
<div id="runs"></div>
<h2>Monthly cost by number of users</h2><svg id="cost" viewBox="0 0 900 360"></svg><div class="legend" id="legend"></div>
<h2>Cost split by service</h2><div id="tiers"></div><svg id="split" viewBox="0 0 900 220"></svg><div class="legend" id="services"></div>
<h2>Units per user per day</h2><svg id="units" viewBox="0 0 900 520"></svg>
<script>
const data=${data};
const COLORS={light:"#2b8a3e",medium:"#e67700",heavy:"#c92a2a"};
const SERVICES=["Workers","Durable Objects","D1","Queues","R2","Images","Workers AI"];
const SCOLORS=["#364fc7","#0b7285","#2b8a3e","#e67700","#862e9c","#c92a2a","#5f3dc4"];
const NS="http://www.w3.org/2000/svg";
const el=(tag,attrs,text)=>{const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);if(text!==undefined)e.textContent=text;return e};
const usd=v=>v>=100?"$"+Math.round(v).toLocaleString():"$"+v.toFixed(2);
const num=v=>v>=1e6?(v/1e6).toFixed(1)+"M":v>=1e3?(v/1e3).toFixed(1)+"k":v>=10?v.toFixed(0):v.toFixed(2);
document.getElementById("runs").innerHTML="<table><tr><th>Profile</th><th>Users</th><th>Date</th><th>Commit</th><th>Published</th><th>Failures</th><th>Publish latency p50 / p95 / max (s)</th><th>DO duration modelled / observed (GB-s per user-day)</th><th>Valid</th></tr>"+data.map(d=>"<tr><td>"+d.profile+"</td><td>"+d.users+"</td><td>"+d.date+"</td><td>"+d.commit+"</td><td>"+d.published+" / "+d.expected+"</td><td>"+d.failures+"</td><td>"+(d.latency?[d.latency.p50,d.latency.p95,d.latency.max].map(v=>(v/1000).toFixed(2)).join(" / "):"not recorded")+"</td><td>"+d.perUserDay["do.durationGbSeconds"].toFixed(2)+" / "+(d.perUserDay["do.durationGbSecondsObserved"]??NaN).toFixed(2)+(d.usable===false?" <span class='bad'>machine overloaded"+(d.overrun?" (overrun "+d.overrun.toFixed(2)+")":"")+": observed figure unusable</span>":d.usable===null?" <span class='bad'>load unknown</span>":"")+"</td><td class='"+(d.valid?"":"bad")+"'>"+(d.valid?"yes":"NO")+"</td></tr>").join("")+"</table>";
// 1. Monthly cost vs users, log-log.
(()=>{const svg=document.getElementById("cost"),L=70,R=860,T=20,B=320;
const tiers=data[0]?data[0].projections.map(p=>p.users):[];
const all=data.flatMap(d=>d.projections.map(p=>p.totalUsd));const lo=Math.log10(Math.min(5,...all)*0.9),hi=Math.log10(Math.max(...all)*1.2);
const x=u=>L+(Math.log10(u)-Math.log10(tiers[0]))/(Math.log10(tiers[tiers.length-1])-Math.log10(tiers[0]))*(R-L);
const y=v=>B-(Math.log10(v)-lo)/(hi-lo)*(B-T);
for(let e=Math.ceil(lo);e<=hi;e++){const v=Math.pow(10,e);svg.append(el("line",{x1:L,x2:R,y1:y(v),y2:y(v),class:"grid"}),el("text",{x:L-8,y:y(v)+4,"text-anchor":"end","font-size":12},usd(v)))}
tiers.forEach(u=>svg.append(el("line",{x1:x(u),x2:x(u),y1:T,y2:B,class:"grid"}),el("text",{x:x(u),y:B+20,"text-anchor":"middle","font-size":12},u.toLocaleString()+" users")));
data.forEach(d=>{const pts=d.projections.map(p=>[x(p.users),y(p.totalUsd)]);svg.append(el("polyline",{points:pts.map(p=>p.join(",")).join(" "),fill:"none",stroke:COLORS[d.profile],"stroke-width":2.5}));
d.projections.forEach(p=>{svg.append(el("circle",{cx:x(p.users),cy:y(p.totalUsd),r:4,fill:COLORS[d.profile]}),el("text",{x:x(p.users)+6,y:y(p.totalUsd)-8,"font-size":11,fill:COLORS[d.profile]},usd(p.totalUsd)))})});
document.getElementById("legend").innerHTML=data.map(d=>"<span><i style='background:"+COLORS[d.profile]+"'></i>"+d.profile+"</span>").join("")})();
// 2. Cost split by service, one tier at a time.
(()=>{const svg=document.getElementById("split"),box=document.getElementById("tiers");const tiers=data[0]?data[0].projections.map(p=>p.users):[];let tier=tiers[2]||tiers[0];
const draw=()=>{svg.replaceChildren();[...box.children].forEach(b=>b.setAttribute("aria-pressed",String(Number(b.dataset.u)===tier)));
const rows=data.map(d=>{const p=d.projections.find(q=>q.users===tier);const by=Object.fromEntries(SERVICES.map(s=>[s,p.lines.filter(l=>l.counted&&l.service===s).reduce((a,l)=>a+l.usd,0)]));return{d,p,by}});
const max=Math.max(...rows.map(r=>r.p.totalUsd));const L=90,W=480;
rows.forEach((r,i)=>{const yy=30+i*60;svg.append(el("text",{x:L-10,y:yy+22,"text-anchor":"end","font-size":13},r.d.profile));let xx=L;
const parts=[["Plan",r.p.baseUsd,"#999"],...SERVICES.map((s,k)=>[s,r.by[s],SCOLORS[k]])];
parts.forEach(([n,v,c])=>{const w=v/max*W;if(w>0){svg.append(el("rect",{x:xx,y:yy,width:w,height:34,fill:c}),el("title",{},n+" "+usd(v)));xx+=w}});
svg.append(el("text",{x:xx+8,y:yy+22,"font-size":13},usd(r.p.totalUsd)+(r.p.fitsFreePlan?" (fits the Free plan)":"")+" [wall-time CPU would be +"+usd(r.p.cpuUpperBoundUsd)+"]"))})};
tiers.forEach(u=>{const b=document.createElement("button");b.textContent=u.toLocaleString()+" users";b.dataset.u=u;b.onclick=()=>{tier=u;draw()};box.append(b)});
document.getElementById("services").innerHTML=["Plan",...SERVICES].map((s,k)=>"<span><i style='background:"+(k?SCOLORS[k-1]:"#999")+"'></i>"+s+"</span>").join("");draw()})();
// 3. Units per user per day, log scale.
(()=>{const svg=document.getElementById("units");const keys=["workers.requests","workers.cpuMs","do.requests","do.durationGbSeconds","d1.queries","d1.rowsRead","d1.rowsWritten","queues.operations","r2.classA","r2.classB","images.transformations","ai.neurons","do.sqlRowsWritten"];
const vals=data.flatMap(d=>keys.map(k=>d.perUserDay[k]||0)).filter(v=>v>0);const lo=Math.floor(Math.log10(Math.min(...vals,1)))-0.3,hi=Math.ceil(Math.log10(Math.max(...vals)));
const L=200,R=860,rowH=Math.min(40,480/keys.length);const x=v=>L+(Math.log10(Math.max(v,Math.pow(10,lo)))-lo)/(hi-lo)*(R-L);
for(let e=Math.ceil(lo);e<=hi;e++)svg.append(el("line",{x1:x(Math.pow(10,e)),x2:x(Math.pow(10,e)),y1:10,y2:10+rowH*keys.length,class:"grid"}),el("text",{x:x(Math.pow(10,e)),y:22+rowH*keys.length,"text-anchor":"middle","font-size":11},num(Math.pow(10,e))));
keys.forEach((k,i)=>{const y0=10+i*rowH;svg.append(el("text",{x:L-8,y:y0+rowH/2+4,"text-anchor":"end","font-size":12},k));
data.forEach((d,j)=>{const v=d.perUserDay[k]||0;const h=(rowH-6)/data.length;svg.append(el("rect",{x:L,y:y0+2+j*h,width:Math.max(0,x(v)-L),height:h-1,fill:COLORS[d.profile]}),el("text",{x:x(v)+4,y:y0+2+j*h+h-2,"font-size":9},num(v)),el("title",{},d.profile+" "+k+" "+v))})})})();
</script></body></html>
`)
}
