import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { market, units } from "./market.mjs";
import { render } from "./report.mjs";

const root=fileURLToPath(new URL("./local/",import.meta.url));
const read=async file=>JSON.parse(await readFile(root+file,"utf8"));
const deny=async ()=>{ throw Error("Read-only account"); };
const [mode="demo",target="10",price="0.02",...rest]=process.argv.slice(2);

async function run() {
  if (process.env.BCIQ_EVM_PRIVATE_KEY) throw Error("Unset BCIQ_EVM_PRIVATE_KEY before starting the analysis process");
  if (rest.length || !["demo","free","report","reconcile"].includes(mode)) throw Error("Use demo, free, report or reconcile [target] [price]");
  if (!units(target) || !units(price)) throw Error("Target and price must be positive");
  const { PublicKey }=await import("@solana/web3.js");
  const { executeAction, SolanaAgentKit }=await import("solana-agent-kit");
  const { hurdle }=await import("./hurdle.mjs");
  const demo=mode==="demo";
  const sample=demo?await import("./sample.mjs"):null;
  const input=demo ? {owner:sample.owner,claims:[sample.claim,sample.claim]} :
    mode==="reconcile" ? await read("claims.json") : {owner:PublicKey.default,claims:[]};
  if (!input.owner || !Array.isArray(input.claims)) throw Error("Expected owner and claims");
  const wallet={publicKey:new PublicKey(input.owner),signTransaction:deny,signAllTransactions:deny,
    signAndSendTransaction:deny,sendTransaction:deny,signMessage:deny};
  const agent=new SolanaAgentKit(wallet,"https://api.mainnet-beta.solana.com",{});
  if (demo) agent.connection={getGenesisHash:async()=>"5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",getParsedTransaction:async()=>sample.transaction()};
  let index;
  if (demo) index=sample.demoIndex();
  else if (mode==="free") index=await market();
  else {
    const {body}=await read("purchase.json");
    const {data,count}=JSON.parse(body);
    if (!data) throw Error("Missing paid data");
    index=await market({...data,count});
  }
  const {plugin,ledger}=await hurdle(agent,index,input.claims);
  agent.use(plugin);
  const result=await executeAction(agent.actions[0],agent,{target,price});
  if (result.status!=="success") throw Error("Hurdle action rejected the inputs");
  const cases=[result.price,"0.01","0.02","0.05","0.10","0.50","1.00"];
  const scenarios=[...new Set(cases)].sort((a,b)=>Number(units(a)-units(b)))
    .map(p=>agent.methods.estimateHurdle({target,price:p}));
  await mkdir(root,{recursive:true,mode:0o700});
  await writeFile(root+mode+".html",render(result,scenarios),{mode:0o600});
  await writeFile(root+mode+".json",JSON.stringify({result,scenarios,ledger},null,2),{mode:0o600});
  console.log(JSON.stringify({...result,file:"local/"+mode+".html"},null,2));
}

run().catch(e=>{
  console.error(e.code==="ENOENT"?"Missing local input. See README. No payment attempted.":e.message);
  process.exitCode=1;
});
