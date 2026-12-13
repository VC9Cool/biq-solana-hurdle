import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import bs58 from "bs58";
import { USDC, units } from "./market.mjs";
import { accountFor } from "./settlements.mjs";

// All keys, volumes and transactions here are artificial. Nothing is signed.
export const key=n=>new PublicKey(new Uint8Array(32).fill(n)).toBase58();
export const owner=key(2);
export const stamp="2026-01-31T12:00:00.000Z";
export const until=Date.parse(stamp)/1000;
export const claim={transaction:bs58.encode(new Uint8Array(64).fill(77)),payer:key(3),usdc:"1.25"};

export function transaction(c=claim) {
  const amount=units(c.usdc),tokenAmount={amount:String(amount),decimals:6};
  const source=accountFor(c.payer),destination=accountFor(owner);
  const accountKeys=[c.payer,source,destination].map((pubkey,i)=>({pubkey:new PublicKey(pubkey),signer:i===0,writable:true}));
  const transfer={programId:TOKEN_PROGRAM_ID,parsed:{type:"transferChecked",info:{
    authority:c.payer,source,destination,mint:USDC,tokenAmount
  }}};
  const balances=(a,b)=>[a,b].map((v,i)=>({accountIndex:i+1,mint:USDC,owner:[c.payer,owner][i],
    uiTokenAmount:{decimals:6,amount:String(v)}}));
  return {blockTime:until-600,transaction:{signatures:[c.transaction],message:{accountKeys,instructions:[transfer]}},
    meta:{err:null,preTokenBalances:balances(5000000n,0n),postTokenBalances:balances(5000000n-amount,amount)}};
}

export function demoIndex() {
  const peers=[0,3,280,12,0,40,0,510,492,2,0,7,45,1800,91,140,0,215,90,37]
    .map((calls,i)=>({payTo:key(i+8),head:i<6,calls,payers:Math.min(calls,i%5+1),
      lo:units(i%4?"0.01":"0.05"),hi:units(i%3?"0.10":"0.50")}));
  return {source:"Synthetic demo",lastProbeAt:stamp,size:peers.length,head:6,peers};
}
