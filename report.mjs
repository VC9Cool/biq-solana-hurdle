import { units } from "./market.mjs";
const pct=(n,d)=>d?(100*n/d).toFixed(1)+"%":"no peers";
const fmt=n=>BigInt(n).toLocaleString("en-US");

export function render(v,scenarios) {
  const covered=Number(units(v.matchedUSDC)*10000n/units(v.target))/100;
  const period=new Date(v.asOf).toISOString().slice(0,16).replace("T"," ")+" UTC";
  const data=JSON.stringify(scenarios).replaceAll("<","\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Hurdle · Solana seller check</title><style>
:root{--ink:#132c28;--paper:#f6f5ed;--acid:#dafa75;--muted:#536b63;--line:#cfd6c9}
*{box-sizing:border-box}body{margin:0 auto;background:var(--paper);color:var(--ink);max-width:1060px;padding:26px;font:16px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums}
header,.line,.bar,footer{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}
header{margin-bottom:30px}.name{font-size:25px;font-weight:800;letter-spacing:-1px;display:flex;gap:10px;align-items:center}
small,.tag,button{font:700 12px/1.4 ui-monospace,monospace;letter-spacing:.05em;text-transform:uppercase}
.tag{padding:6px 10px;border:1px solid currentColor;border-radius:4px}
h1{margin:0 0 22px;font-size:clamp(31px,4vw,48px);letter-spacing:-.045em;line-height:1.15;font-weight:650}h2{font-size:20px;margin:0 0 7px}p{margin:6px 0;color:var(--muted)}
.stats{background:var(--ink);color:white;display:grid;grid-template-columns:1fr 1fr;gap:22px;padding:30px;border-radius:15px}
.stats p{color:#ccddd7}.big{display:block;font-size:clamp(33px,5vw,62px);letter-spacing:-.05em;line-height:1.14;overflow-wrap:anywhere;margin:8px 0}
mark{background:none;color:var(--acid)}.meter{background:#45635c;border-radius:10px;width:100%;height:9px;margin:19px 0 12px;overflow:hidden}
.meter b{height:100%;background:var(--acid);display:block}.box{padding:24px 0;border-bottom:1px solid var(--line)}
.bar{justify-content:start;gap:7px;margin-top:14px}button{cursor:pointer;background:none;border:1px solid var(--line);border-radius:8px;color:var(--ink);padding:10px 17px;font-size:14px}
button:hover{border-color:var(--ink)}button[aria-pressed=true]{background:var(--ink);color:var(--acid);border-color:var(--ink)}
.grid{display:grid;grid-template-columns:1.05fr 1fr;gap:40px}.ratio{display:flex;flex-direction:column;gap:10px}.ratio .meter{margin:0 0 6px;height:16px;background:#dde2d7}.ratio b{background:#277c66}.ratio .head{background:#858f85}
strong{font-weight:720}footer{padding:14px 0;color:var(--muted);font-size:13px}a{color:inherit}
@media(max-width:700px){body{padding:18px}.stats,.grid{grid-template-columns:1fr;gap:22px}.stats{padding:20px}header{margin-bottom:20px}button{padding:9px 12px}.box{padding:18px 0}}
</style></head><body>
<header><div class="name"><svg aria-hidden="true" width="34" height="32" viewBox="0 0 34 32"><path fill="#237c63" d="M0 30V13h7v17zm13 0V8h7v22zm13 0V2h7v28z"/></svg>Hurdle</div>
<span class="tag">${v.source}</span><small>Solana / USDC &nbsp; · &nbsp; ${period}</small></header>
<main><h1>What would it take to gross $${v.target}?</h1>
<section class="stats"><div><small>Matched transfers · Last 30 days</small>
<strong class="big">$${v.matchedUSDC}</strong><div class="meter"><b style="width:${Math.min(100,covered)}%"></b></div>
<p>${v.receipts} matched · ${v.duplicates} duplicate · ${v.unverified} unresolved</p>
<p>Gap of $${v.remainingUSDC} based on submitted receipts only.</p></div>
<div aria-live="polite"><small>Additional calls at $<span id="price">${v.price}</span> each</small>
<strong class="big"><mark id="extra">${fmt(v.extraCalls)}</mark></strong><p id="need"></p><p>Assumes every call settles at the chosen price, before costs.</p></div></section>
<section class="box"><h2>Try a different price per call</h2><p>Each change also selects sellers whose listed range includes that price.</p>
<div class="bar">${scenarios.map((s,i)=>`<button type="button" data-id="${i}" aria-pressed="${s.price===v.price}">$${s.price}</button>`).join("")}</div></section>
<section class="box grid">
<div><h2>How common is that volume?</h2><p id="reach"></p><p id="depth"></p></div>
<div class="ratio"><div class="line"><strong>All matching peers</strong><span id="all"></span></div><div class="meter"><b id="bar"></b></div>
<div class="line"><strong>First ${fmt(v.rankedHead)} listings only</strong><span id="head"></span></div><div class="meter"><b class="head" id="short"></b></div></div></section>
<section class="box"><h2>How to read this comparison</h2>
<p>Among ${fmt(v.indexSize)} listings, ${v.sellers} peers use exact Solana USDC. ${v.withPayers} show a payer. ${v.missingPrice} lack a usable price range. The ranked first page favors protocol conformance.</p>
<p>Calls cover all resources at each seller. The price range can span different products. Seller volume cannot establish revenue or predict demand at a given price. A matched transfer alone cannot establish delivery.</p></section></main>
<footer><span>Data: <a href="https://x402-list.com">x402-list.com</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>) · Coinbase Bazaar · <a href="https://www.blockchainiq.co/x402/index">Blockchain IQ</a></span><span>Local calculations · No trades</span></footer>
<script>
const cases=${data}, fmt=${fmt}, pct=${pct};
const show=(id,t)=>document.getElementById(id).textContent=t;
function chart(id,bar,n,d){
  show(id,n+" / "+d+" · "+pct(n,d));
  document.getElementById(bar).style.width=d?pct(n,d):"0%";
}
function choose(button){
  for(const b of document.querySelectorAll("button")) b.setAttribute("aria-pressed",String(b===button));
  const s=cases[button.dataset.id];
  show("price",s.price);show("extra",fmt(s.extraCalls));show("need",fmt(s.callsNeeded)+" calls to earn the full target from zero.");
  show("reach",s.inRange?s.cleared+" of "+s.inRange+" peers recorded at least "+fmt(s.callsNeeded)+" calls over 30 days.":"There are no price matches. The rate is unknown.");
  show("depth",s.inRange?s.multiplePayers+" of those also show at least two distinct payers on one resource.":"");
  chart("all","bar",s.cleared,s.inRange);chart("head","short",s.headCleared,s.headInRange);
}
for(const b of document.querySelectorAll("button")) b.onclick=()=>choose(b);
choose(document.querySelector('[aria-pressed="true"]'));
</script></body></html>`;
}
