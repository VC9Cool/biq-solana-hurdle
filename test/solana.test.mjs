import { PublicKey } from "@solana/web3.js";
import { executeAction, SolanaAgentKit } from "solana-agent-kit";
import { claim, demoIndex, key, owner, transaction, until } from "../sample.mjs";
import { proof, reconcile } from "../settlements.mjs";
import { hurdle } from "../hurdle.mjs";
import { render } from "../report.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const genesis="5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const good=()=>transaction().transaction.message.instructions[0];
function kit(getParsedTransaction=async()=>transaction()) {
  const a=new SolanaAgentKit({publicKey:new PublicKey(owner)},"https://rpc.invalid",{});
  a.connection={getGenesisHash:async()=>genesis,getParsedTransaction};
  return a;
}

test("match an exact USDC amount to both balances and the merchant ATA",()=>{
  assert.equal(proof(transaction(),claim,owner,until),1250000n);
  const tx=transaction();tx.transaction.message.instructions=[];
  tx.meta.innerInstructions=[{instructions:[good()]}];
  assert.equal(proof(tx,claim,owner,until),1250000n);
});

test("refuse ambiguous, failed, stale and self transfers",()=>{
  for (const mutate of [
    t=>t.transaction.signatures[0]=key(9), t=>t.meta.err={InstructionError:[1,"failed"]},
    t=>t.blockTime=until-30*86400,t=>t.blockTime=until+1,t=>t.blockTime=null,
    t=>t.transaction.message.accountKeys[0].signer=false,
    t=>t.transaction.message.instructions.push(good()),
    t=>t.meta.innerInstructions=[{instructions:[good()]}],
    t=>t.meta.preTokenBalances=[],t=>t.meta.postTokenBalances[1].owner=key(7),
    t=>t.meta.postTokenBalances[1].uiTokenAmount.amount="1250001",
    t=>t.meta.postTokenBalances[0].uiTokenAmount.amount="0",
    t=>t.meta.postTokenBalances[1].uiTokenAmount.decimals=5,
    t=>t.meta.preTokenBalances[1].mint=key(9), t=>t.meta.preTokenBalances[0].programId=key(4)
  ]) { const tx=transaction();mutate(tx);assert.throws(()=>proof(tx,claim,owner,until)); }
  assert.throws(()=>proof(transaction(),claim,claim.payer,until),/payer/);
  assert.throws(()=>proof(transaction(),{...claim,usdc:"1.250001"},owner,until),/amount/);
  assert.throws(()=>proof(transaction(),claim,key(11),until),/destination/);
});

test("counterfeit programs, mints, decimals, recipients and authorities do not pass",()=>{
  for(const mutate of [
    i=>i.programId=new PublicKey(key(9)),i=>i.parsed.info.mint=key(9),
    i=>i.parsed.info.tokenAmount.decimals=5,i=>i.parsed.info.destination=owner,
    i=>i.parsed.info.authority=owner,i=>i.parsed.info.source=owner
  ]) {
    const tx=transaction();mutate(tx.transaction.message.instructions[0]);
    assert.throws(()=>proof(tx,claim,owner,until));
  }
});

test("malformed claims and conflicting duplicates fail before RPC",async()=>{
  const a=kit();
  a.connection.getGenesisHash=()=>assert.fail("unexpected RPC");
  for (const invalid of [[null],[{...claim,payer:"typo"}],[{...claim,transaction:"bad"}],
    [claim,{...claim,usdc:"99"}],[claim,{...claim,payer:key(12)}],Array(51).fill(claim)])
    await assert.rejects(reconcile(a,invalid,until),/claim|Invalid|50/);
  assert.equal((await reconcile(a,[],until)).matchedUSDC,"0.00");
});

test("check cluster, finality and duplicate handling before reusing evidence",async()=>{
  let requests=0;
  const a=kit(async(signature,config)=>{
    assert.equal(signature,claim.transaction);
    assert.deepEqual(config,{commitment:"finalized",maxSupportedTransactionVersion:0});
    requests++;return transaction();
  });
  const l=await reconcile(a,[claim,{...claim,usdc:"1.2500"}],until);
  assert.deepEqual([requests,l.duplicates,l.accepted,l.matchedUSDC],[1,1,1,"1.25"]);
  a.connection.getGenesisHash=async()=>"devnet";
  await assert.rejects(reconcile(a,[claim],until),/mainnet/);
});

test("missing RPC data produces unresolved evidence and zero credit",async()=>{
  for(const get of [async()=>null,async()=>{throw Error("offline");},async()=>({transaction:{}})]){
    const l=await reconcile(kit(get),[claim],until);
    assert.equal(l.accepted,0);assert.equal(l.details.length,1);
    assert.equal(l.matchedUSDC,"0.00");
  }
});

test("SDK .use, executeAction and repricing share one read-only receipt check",async()=>{
  let reads=0;
  const a=kit(async()=>{reads++;return transaction();});
  const {plugin}=await hurdle(a,demoIndex(),[claim,claim]);
  a.use(plugin);
  const input={target:"10",price:"0.02"};
  const r=await executeAction(a.actions[0],a,input);
  assert.equal(r.status,"success");
  assert.deepEqual([r.matchedUSDC,r.remainingUSDC,r.callsNeeded,r.extraCalls],["1.25","8.75","500","438"]);
  assert.equal(a.methods.estimateHurdle({...input,price:"0.10"}).extraCalls,"88");
  assert.equal(a.methods.estimateHurdle({...input,target:"1"}).extraCalls,"0");
  assert.equal(reads,1);
  for(const x of [{price:"0"},{target:"0.0000009"},{pay:"yes"},{rpc:"other"}])
    assert.equal((await executeAction(a.actions[0],a,{...input,...x})).status,"error");
  const html=render(r,[r]);
  assert.ok(html.includes("CC BY 4.0") && html.includes("Synthetic demo"));
  for(const privateData of [claim.transaction,claim.payer,owner]) {
    assert.ok(!JSON.stringify(r).includes(privateData) && !html.includes(privateData));
  }
});
