import { mkdir, readdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { keccak256, toHex, padHex } from "viem";

export const ENDPOINT = "https://www.blockchainiq.co/api/x402/v1/x402-market";
const network = "eip155:8453";
const asset = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const merchant = "0x617da9383fba67e86137bc4924b8b7e400fb7c9e";
const amount = "20000";
const limit = 300;
const hash = /^0x[0-9a-f]{64}$/i;
const options = {method:"GET",redirect:"error"};

export async function quote(fetcher=fetch) {
  const res = await fetcher(ENDPOINT,{...options,headers:{Accept:"application/json"},signal:AbortSignal.timeout(12000)});
  if (res.status !== 402) throw Error("Quote unavailable. HTTP "+res.status);
  const c = decodePaymentRequiredHeader(res.headers.get("payment-required"));
  if (c.x402Version!==2 || c.resource?.url!==ENDPOINT || !Array.isArray(c.accepts))
    throw Error("Unexpected x402 resource");
  const offers = c.accepts.filter(a => a.network===network);
  const a=offers[0];
  if (offers.length!==1 || a.scheme!=="exact" || a.amount!==amount ||
      a.asset?.toLowerCase()!==asset || a.payTo?.toLowerCase()!==merchant ||
      !Number.isInteger(a.maxTimeoutSeconds) || a.maxTimeoutSeconds<1 || a.maxTimeoutSeconds>limit ||
      a.extra?.name!=="USD Coin" || a.extra?.version!=="2" ||
      (a.extra.assetTransferMethod ?? "eip3009")!=="eip3009") throw Error("Unexpected Base offer");
  // Rebuild the accepted terms rather than forwarding server-provided extensions.
  return {scheme:"exact",network,asset:a.asset,payTo:a.payTo,amount,
    maxTimeoutSeconds:a.maxTimeoutSeconds,extra:{name:"USD Coin",version:"2"}};
}

export async function capture(dir, signer, fetcher=fetch) {
  const day = new Date().toISOString().slice(0,10);
  await mkdir(dir,{recursive:true,mode:0o700});
  const lock=join(dir,"pending.json");
  try {
    await writeFile(lock,JSON.stringify({day,network,merchant,asset,amount,payer:signer.address}),
      {flag:"wx",mode:0o600});
  } catch (error) {
    if (error.code==="EEXIST") throw Error("Unresolved payment. Check the wallet before retrying.");
    throw error;
  }
  const file="purchase.json";
  let signedSent=false;
  try {
    if ((await readdir(dir)).includes(file)) throw Error("Purchase already saved. Run the report again without paying.");
    const accepted=await quote(fetcher);
    const client=new x402Client().register(network,new ExactEvmScheme(signer));
    const payload=await client.createPaymentPayload({x402Version:2,resource:{url:ENDPOINT},accepts:[accepted]});
    const auth=payload.payload.authorization;
    if (auth.from.toLowerCase()!==signer.address.toLowerCase() ||
        auth.to.toLowerCase()!==merchant || auth.value!==amount || !hash.test(auth.nonce) ||
        !Number.isSafeInteger(Number(auth.validBefore)) || Number(auth.validBefore)<=Date.now()/1000 ||
        Number(auth.validBefore)>Math.ceil(Date.now()/1000)+accepted.maxTimeoutSeconds)
      throw Error("Unexpected payment authorization");
    const encoded=encodePaymentSignatureHeader(payload);
    // Retain just enough to trace a timeout to one AuthorizationUsed event.
    await writeFile(lock,JSON.stringify({day,network,merchant,asset,amount,payer:signer.address,
      nonce:auth.nonce,validBefore:auth.validBefore}),{mode:0o600});
    signedSent=true;
    const response=await fetcher(ENDPOINT,{
      ...options, headers:{Accept:"application/json","PAYMENT-SIGNATURE":encoded},
      signal:AbortSignal.timeout(30000)
    });
    const paid=decodePaymentResponseHeader(response.headers.get("payment-response"));
    if (paid.success!==true || paid.network!==network || !hash.test(paid.transaction) ||
        (paid.payer && paid.payer.toLowerCase()!==signer.address.toLowerCase()))
      throw Error("Invalid settlement response");
    const receipt={transaction:paid.transaction,payer:signer.address,nonce:auth.nonce,network,asset,merchant,amount};
    await writeFile(lock,JSON.stringify(receipt),{mode:0o600});
    if (!response.ok) throw Error("HTTP "+response.status+" after settlement");
    const body=await response.text();
    // Preserve the response even when parsing fails, so the user need not pay twice.
    await writeFile(join(dir,file),JSON.stringify({receipt,capturedAt:new Date().toISOString(),body}),
      {flag:"wx",mode:0o600});
    const doc=JSON.parse(body);
    if (!Array.isArray(doc?.data?.sellers) || !doc.data.sellers.length) throw Error("Missing roster");
    await unlink(lock);
    return receipt;
  } catch (error) {
    if (signedSent) throw Error("Payment may have settled. Inspect local/pending.json and Base. Do not pay again.");
    await unlink(lock);
    throw error;
  }
}

export function verifyReceipt(receipt, tx) {
  const payer = padHex(receipt.payer).toLowerCase();
  const transfer = keccak256(toHex("Transfer(address,address,uint256)"));
  const used = keccak256(toHex("AuthorizationUsed(address,bytes32)"));
  const has = (event, third, data) => tx.logs.some(l =>
    !l.removed && l.address.toLowerCase()===asset && l.topics.length===3 &&
    l.topics[0]===event && l.topics[1]===payer && l.topics[2]===third && l.data===data);
  if (receipt.network!==network || receipt.asset!==asset || receipt.merchant!==merchant ||
      receipt.amount!==amount || !/^0x[0-9a-f]{40}$/i.test(receipt.payer) ||
      !hash.test(receipt.nonce) || !hash.test(receipt.transaction) ||
      tx?.transactionHash!==receipt.transaction || tx.status!=="0x1" ||
      !/^0x[0-9a-f]+$/.test(tx.blockNumber) ||
      !has(transfer,padHex(merchant),toHex(BigInt(amount),{size:32})) ||
      !has(used,receipt.nonce,"0x")) throw Error("Base events do not verify this payment");
  return Number(tx.blockNumber);
}
