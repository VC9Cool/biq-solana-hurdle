import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { privateKeyToAccount } from "viem/accounts";
import { quote, capture, ENDPOINT, verifyReceipt } from "./payment.mjs";

const dir=fileURLToPath(new URL("../local/", import.meta.url));
const args=process.argv.slice(2).join(" ");
const key=process.env.BCIQ_EVM_PRIVATE_KEY;
delete process.env.BCIQ_EVM_PRIVATE_KEY;

async function base(method, params=[]) {
  const r = await fetch("https://mainnet.base.org", {
    method:"POST", redirect:"error", headers:{"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(12000)
  });
  if (!r.ok) throw Error("Base RPC unavailable");
  const doc=await r.json();
  if (doc.error || doc.result == null) throw Error("Base data unavailable. Retry verify only.");
  return doc.result;
}

async function run() {
  if (args==="quote") return {endpoint:ENDPOINT, offer:await quote(), charged:false};
  if (args==="buy --pay 0.02" && process.argv.length===5) {
    if (!/^0x[0-9a-f]{64}$/i.test(key ?? "")) throw Error("Expected BCIQ_EVM_PRIVATE_KEY");
    let signer;
    try { signer=privateKeyToAccount(key); } catch { throw Error("Invalid key"); }
    const r=await capture(dir,signer);
    return {receipt:r.transaction, paidUSDC:"0.02", saved:"local/purchase.json", next:"node buyer/cli.mjs verify"};
  }
  if (args==="verify") {
    const {receipt}=JSON.parse(await readFile(dir+"purchase.json","utf8"));
    if (await base("eth_chainId")!=="0x2105") throw Error("Wrong network");
    const tx=await base("eth_getTransactionReceipt",[receipt.transaction]);
    const block=verifyReceipt(receipt,tx);
    const canonical=await base("eth_getBlockByNumber",[tx.blockNumber,false]);
    if (!canonical.hash || canonical.hash!==tx.blockHash) throw Error("Block mismatch");
    return {transaction:receipt.transaction, block, blockHash:tx.blockHash, paidUSDC:"0.02"};
  }
  throw Error("Use quote, buy --pay 0.02 or verify");
}

try { console.log(JSON.stringify(await run(),null,2)); }
catch (e) {
  // Never echo an RPC body, signer error, or authorization.
  console.error(/^(Use quote|Expected BCIQ|Invalid key|Purchase already|Unresolved payment|Payment may|Base RPC|Base data)/.test(e.message)
    ? e.message : "Stopped. Check local/pending.json and your wallet before any retry.");
  process.exitCode=1;
}
