// The paid endpoint returns the head of a ranked index. Continue via the public
// index only when the remaining pages belong to the very same probe.
export const SOLANA="solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const USDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const CREDIT="Data: x402-list.com (CC BY 4.0) · Coinbase Bazaar · Blockchain IQ x402 Conformance Index";
const index="https://www.blockchainiq.co/api/x402/index.json";
const count=n=>Number.isSafeInteger(n) && n>=0;

export function units(value) {
  if (typeof value!=="string" || !/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(value)) throw Error("Use a decimal USDC string, up to six places");
  const [a,b=""]=value.split(".");
  return BigInt(a)*1000000n+BigInt(b.padEnd(6,"0"));
}
export function dollars(n) {
  return (n/1000000n).toString()+"."+(n%1000000n).toString().padStart(6,"0").replace(/0{1,4}$/,"");
}

async function page(offset,fetcher) {
  const r=await fetcher(index+"?offset="+offset+"&limit=1000",{redirect:"error",signal:AbortSignal.timeout(15000)});
  if (!r.ok) throw Error("Index page unavailable. Retry analysis only.");
  const doc=await r.json();
  if (doc.status!=="ok" || doc.stale!==false || doc.total!==doc.summary?.sellers || doc.probeDay!==doc.summary?.probeDay)
    throw Error("Index unavailable or stale");
  return doc;
}

export async function market(paid=null, fetcher=fetch, now=Date.now()) {
  const first=paid ?? await page(0,fetcher);
  const {summary,lastProbeAt}=first;
  const size=summary?.sellers, time=Date.parse(lastProbeAt);
  if (!count(size) || !size || size>50000 || !Number.isFinite(time) || time>now+60000 ||
      now-time>48*3600000 || summary.probeDay!==new Date(time).toISOString().slice(0,10))
    throw Error("Invalid or expired probe. Use the free index for a new reading.");
  const ids=new Set(), peers=[];
  let offset=0, head=0;
  while (offset<size) {
    const p=offset ? await page(offset,fetcher) : first;
    if (p.lastProbeAt!==lastProbeAt || p.summary?.sellers!==size || p.summary.probeDay!==summary.probeDay ||
        !Array.isArray(p.sellers) || p.sellers.length!==Math.min(1000,size-offset) || p.count!==p.sellers.length)
      throw Error("Inconsistent index pages. No estimate issued.");
    if (!offset) head=p.count;
    for (const s of p.sellers) {
      const id=JSON.stringify([s.network,s.payTo]);
      if (s.rank!==++offset || !s.network || !s.payTo || ids.has(id)) throw Error("Overlapping or unordered index");
      ids.add(id);
      if (s.testnet!==false || s.network!==SOLANA || s.asset!==USDC || s.scheme!=="exact") continue;
      const {minPriceUsd:lo,maxPriceUsd:hi,l30Calls:calls,l30Payers:payers}=s;
      if (!count(calls) || !count(payers) || payers>calls) throw Error("Invalid 30-day counts");
      const priced=[lo,hi].every(x=>Number.isFinite(x) && x>=0) && lo<=hi;
      peers.push({payTo:s.payTo,head:s.rank<=head,calls,payers,lo:priced?units(String(lo)):null,hi:priced?units(String(hi)):null});
    }
  }
  return {source:paid?"Paid head + public continuation":"Public index",lastProbeAt,size,head,peers};
}

export function compare(index,owner,target,price) {
  const rows=index.peers.filter(s=>s.payTo!==owner);
  const need=(target+price-1n)/price;
  const peers=rows.filter(s=>s.lo!==null && s.lo<=price && price<=s.hi);
  const reaches=s=>BigInt(s.calls)>=need;
  return {
    price:dollars(price),callsNeeded:String(need),sellers:rows.length,
    withPayers:rows.filter(s=>s.payers>0).length,missingPrice:rows.filter(s=>s.lo===null).length,
    inRange:peers.length,cleared:peers.filter(reaches).length,
    multiplePayers:peers.filter(s=>reaches(s) && s.payers>=2).length,
    headInRange:peers.filter(s=>s.head).length,headCleared:peers.filter(s=>s.head && reaches(s)).length
  };
}
