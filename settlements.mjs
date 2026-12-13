import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import bs58 from "bs58";
import { USDC, units, dollars } from "./market.mjs";

const mainnet="5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const token=TOKEN_PROGRAM_ID.toBase58();
export const accountFor=owner=>getAssociatedTokenAddressSync(new PublicKey(USDC),new PublicKey(owner),true).toBase58();
const valid=(s,n)=>typeof s==="string" && /^[1-9A-HJ-NP-Za-km-z]{32,88}$/.test(s) && bs58.decode(s).length===n;
function requireMatch(ok,reason) { if (!ok) throw Error(reason); }

function balance(list,index,owner) {
  const entries=list?.filter(row=>row.accountIndex===index);
  const row=entries?.[0], a=row?.uiTokenAmount;
  requireMatch(entries?.length===1 && row.mint===USDC && row.owner===owner &&
    (!row.programId || row.programId===token) && a?.decimals===6 && /^\d+$/.test(a.amount),"balance_evidence");
  return BigInt(a.amount);
}

// A conservative subset of settlement evidence. Require an existing USDC
// account on both sides, an unambiguous transfer and both net balance deltas.
export function proof(tx,claim,owner,until) {
  const {transaction,meta,blockTime}=tx??{};
  requireMatch(transaction?.signatures?.[0]===claim.transaction && meta?.err===null,"unconfirmed");
  requireMatch(Number.isInteger(blockTime) && blockTime<=until && blockTime>until-30*86400,"outside_window");
  const {accountKeys:keys,instructions}=transaction.message;
  const transfers=instructions.concat((meta.innerInstructions??[]).flatMap(g=>g.instructions))
    .filter(i=>i.programId.toString()===token && i.parsed?.type==="transferChecked" && i.parsed.info?.mint===USDC);
  requireMatch(transfers.length===1,"ambiguous_transfer");
  const info=transfers[0].parsed.info;
  const n=units(claim.usdc);
  requireMatch(n>0n && info.tokenAmount?.amount===String(n) && info.tokenAmount.decimals===6,"amount");
  requireMatch(info.authority===claim.payer && owner!==claim.payer &&
    keys.some(k=>k.signer && k.pubkey.toString()===claim.payer),"payer");
  requireMatch(info.destination===accountFor(owner),"destination");
  function delta(account,wallet) {
    const idx=keys.findIndex(k=>k.pubkey.toString()===account && k.writable);
    requireMatch(idx>=0,"account");
    return balance(meta.postTokenBalances,idx,wallet)-balance(meta.preTokenBalances,idx,wallet);
  }
  requireMatch(delta(info.source,claim.payer)===-n && delta(info.destination,owner)===n,"net_change");
  return n;
}

export async function reconcile(agent,claims,until) {
  const owner=agent.wallet.publicKey.toBase58();
  const rpc=agent.connection;
  const seen=new Map(), rows=[];
  if (!Array.isArray(claims) || claims.length>50) throw Error("Submit up to 50 selected receipts per run");
  for (const c of claims) {
    if (!valid(c?.payer,32) || !valid(c.transaction,64) || units(c.usdc)<=0n) throw Error("Invalid receipt record");
    const other=seen.get(c.transaction);
    if (other && (other.payer!==c.payer || units(other.usdc)!==units(c.usdc))) throw Error("Conflicting receipt claims");
    seen.set(c.transaction,c);
  }
  if (seen.size && await rpc.getGenesisHash()!==mainnet) throw Error("Solana mainnet required");
  let total=0n;
  for (const c of seen.values()) {
    let tx;
    try { tx=await rpc.getParsedTransaction(c.transaction,{commitment:"finalized",maxSupportedTransactionVersion:0}); }
    catch { rows.push({transaction:c.transaction,status:"rpc_unavailable"}); continue; }
    try {
      total+=proof(tx,c,owner,until);
      rows.push({transaction:c.transaction,status:"matched",usdc:c.usdc});
    } catch (e) {
      rows.push({transaction:c.transaction,status:e.name==="Error"?e.message:"unexpected_response"});
    }
  }
  return {matchedUSDC:dollars(total),accepted:rows.filter(r=>r.status==="matched").length,
    submitted:claims.length,duplicates:claims.length-seen.size,details:rows};
}
