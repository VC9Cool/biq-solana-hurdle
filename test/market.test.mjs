import test from "node:test";
import assert from "node:assert/strict";
import { compare, units, dollars, market, SOLANA, USDC } from "../market.mjs";
import { demoIndex, stamp } from "../sample.mjs";

test("USDC math stays exact from one atomic unit to large integer targets",()=>{
  for(const s of ["0.00","0.01","0.02","0.000001","12.10","999999999999.999999"]) assert.equal(dollars(units(s)),s);
  for(const s of ["",0.01,"-1","01","0.0000001","1e-6","1."," 1"]) assert.throws(()=>units(s));
  assert.equal(compare(demoIndex(),null,units("999999999999.999999"),1n).callsNeeded,"999999999999999999");
});

test("peer volume is distinct from revenue, range endpoints inclusive, owner excluded",()=>{
  const idx=demoIndex();
  const r=compare(idx,null,units("10"),units("0.02"));
  assert.deepEqual([r.inRange,r.cleared,r.headInRange,r.headCleared],[15,2,4,0]);
  assert.equal(compare(idx,idx.peers[7].payTo,10000000n,20000n).cleared,1);
  assert.equal(compare(idx,null,10000000n,100000n).inRange,20);
  assert.equal(compare(idx,null,10000000n,9999999n).inRange,0);
});

const now=Date.parse(stamp);
function page(start=0) {
  const sellers=Array.from({length:start?2:1000},(_,n)=>({network:SOLANA,asset:USDC,scheme:"exact",
    testnet:false,minPriceUsd:0.01,maxPriceUsd:0.02,payTo:"merchant-"+(start+n),rank:start+n+1,l30Calls:500,l30Payers:2}));
  return {status:"ok",total:1002,count:sellers.length,stale:false,lastProbeAt:stamp,probeDay:"2026-01-31",
    summary:{sellers:1002,probeDay:"2026-01-31"},sellers};
}
const serve=p=>async(url,options)=>{
  assert.equal(url,"https://www.blockchainiq.co/api/x402/index.json?offset=1000&limit=1000");
  assert.equal(options.redirect,"error");
  assert.equal(options.headers,undefined);
  return Response.json(p);
};

test("complete the same probe for free, ignore server-supplied next URL and filter rails",async()=>{
  const p=page();
  p.next="https://unrelated.invalid";
  p.sellers[0].testnet=true;
  p.sellers[1].network="solana:devnet";
  p.sellers[2].asset="other";
  p.sellers[3].scheme="upto";
  p.sellers[4].minPriceUsd=null;
  const index=await market(p,serve(page(1000)),now);
  const r=compare(index,null,10000000n,20000n);
  assert.deepEqual([r.sellers,r.missingPrice,r.cleared,r.headCleared],[998,1,997,995]);
});

test("reject overlap, mixed snapshots, skipped ranks, broken counts and stale pages",async()=>{
  for(const mutate of [
    p=>p.lastProbeAt="2026-01-31T13:00:00.000Z",p=>p.sellers.pop(),p=>p.stale=true,
    p=>p.sellers[0].rank++,p=>p.sellers[1].payTo="merchant-1",
    p=>p.sellers[0].l30Calls=-3,p=>p.sellers[0].l30Payers=999,p=>p.count=7
  ]){
    const p=page(1000);mutate(p);await assert.rejects(market(page(),serve(p),now));
  }
  await assert.rejects(market(page(),serve(page(1000)),now+48*3600000+1),/expired/);
  await assert.rejects(market(page(),serve(page(1000)),now-61000),/expired/);
});
