import { z } from "zod";
import { compare, units, dollars, CREDIT } from "./market.mjs";
import { reconcile } from "./settlements.mjs";

const amount=z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/).refine(s=>units(s)>0n);
const schema=z.object({target:amount,price:amount}).strict();

export function estimate(index,owner,ledger,input) {
  const {price,target}=schema.parse(input);
  const goal=units(target), unit=units(price), paid=units(ledger.matchedUSDC);
  const gap=goal>paid?goal-paid:0n;
  const book=compare(index,owner,goal,unit);
  return {target:dollars(goal),...book,matchedUSDC:ledger.matchedUSDC,remainingUSDC:dollars(gap),
    extraCalls:String((gap+unit-1n)/unit),receipts:ledger.accepted,duplicates:ledger.duplicates,
    unverified:ledger.submitted-ledger.accepted-ledger.duplicates,source:index.source,
    asOf:index.lastProbeAt,rankedHead:index.head,indexSize:index.size,
    interpretation:"Volume hurdle only. Seller calls span all resources. Actual sales, fees and demand at this price are unknown.",
    credit:CREDIT};
}

// The operator provides the evidence once. No model-supplied RPC, file path,
// signature or spending instruction reaches the action.
export async function hurdle(agent,index,claims=[]) {
  const ledger=await reconcile(agent,claims,Math.floor(Date.parse(index.lastProbeAt)/1000));
  const owner=agent.wallet.publicKey.toBase58();
  const analyze=input=>estimate(index,owner,ledger,input);
  const plugin={
    name:"Hurdle",
    initialize(host) { if (host!==agent) throw Error("Create a new plugin for this agent"); },
    methods:{estimateHurdle:analyze},
    actions:[{
      name:"MEASURE_SOLANA_X402_HURDLE",
      description:"Compare a 30-day gross USDC goal with submitted Solana receipts and the observed volume of peer sellers. Never initiates payment.",
      similes:["CHECK_SELLER_VOLUME","ESTIMATE_REMAINING_CALLS"],
      examples:[[{input:{target:"10",price:"0.02"},output:{callsNeeded:"500"},
        explanation:"At two cents per call, grossing ten USDC would take 500 calls in total."}]],
      schema,handler:async (_agent,input)=>analyze(input)
    }]
  };
  return {plugin,ledger};
}
