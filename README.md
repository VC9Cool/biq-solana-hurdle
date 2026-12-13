# Hurdle

**How many calls would it take to gross 10 USDC in 30 days? How common is that volume?**

A read-only [Solana Agent Kit](https://github.com/sendaifun/solana-agent-kit) plugin for people who sell APIs. Give it a price, a gross target and optionally your own settlement records. It checks recent USDC transfers, computes the remaining calls in integer units and compares the full target with sellers in the [Blockchain IQ x402 index](https://www.blockchainiq.co/x402/index).

The interesting question is who the first page leaves out. The index ranks protocol conformance before demand. Hurdle shows the first-page and full-index denominators side by side. Click a price to rerun both comparisons locally.

![Synthetic report showing how a repeated receipt is counted once](preview.png)

## Run a clean checkout

Use Node 22.14+ or 24 and npm. No model key, Solana signer or wallet extension is needed. Run these from the repository root with no private keys in the environment.

```sh
npm ci --ignore-scripts
npm --prefix buyer ci --ignore-scripts
npm test
npm run demo
npm run quote
```

Open `local/demo.html`. The synthetic example supplies one 1.25 USDC transfer twice. The gap is 8.75. At 0.02 per call that leaves 438 calls after rounding up. The separate quote command checks a live HTTP 402 with no signature. For the full public comparison without buying anything run `npm run free` and open `local/free.html`.

## One paid Blockchain IQ call

The [catalog](https://www.blockchainiq.co/api/x402/v1) offers the same ranked data via paid and free routes. For the paid integration, use a dedicated, low-balance **Base** account with at least 0.02 native USDC. Use your local secret manager to inject `BCIQ_EVM_PRIVATE_KEY` (0x and 64 hex digits) into the following process only. Keep the secret out of command arguments, files and the rest of the session.

```sh
node --no-addons buyer/cli.mjs buy --pay 0.02
```

The buyer pays exactly 20,000 atomic units once for `GET https://www.blockchainiq.co/api/x402/v1/x402-market`. It saves the response in `local/purchase.json`. Confirm the key is absent from your environment, then run

```sh
node --no-addons buyer/cli.mjs verify
npm run report
```

Open `local/report.html` or inspect `local/report.json`. Use `npm run report -- 25 0.05` to change the target to 25 and the unit price to 0.05 without another payment. The page buttons are fully offline. Account for your own costs separately.

* The dedicated buyer has its own lockfile and never loads Solana Agent Kit. It pins the origin, resource, Base chain 8453, Circle USDC contract, recipient, EIP-3009 method, amount and authorization lifetime. It rejects redirects and ambiguous offers and sends one signed request.
* An exclusive pending file and a saved purchase block duplicate buys in this checkout. If a response is ambiguous, **stop**. Check `local/pending.json` and your wallet. A timeout may have settled. Retry only the read-only verification or analysis. Verification checks chain, block hash, USDC Transfer and AuthorizationUsed events including the nonce. Allow time for the RPC to catch up.
* The paid call supplies up to 1,000 sellers. Hurdle fetches only the remaining pages from Blockchain IQ's fixed public index URL, with no payment headers. It rejects missing, repeated or mixed probe pages. After a new daily probe appears or the data passes 48 hours, use `npm run free` for a fresh comparison. Saved reports remain viewable.

## Add settlement evidence

Optional. Put your public merchant **owner** (x402 payTo) and up to 50 selected successful receipts in `local/claims.json`. Replace the placeholders with your own Base58 values. Use the Solana transaction signature from the settlement response and the expected amount from your own invoice. Treat this batch as a sample if your records are incomplete.

```json
{
  "owner": "<merchant public key>",
  "claims": [
    {"transaction":"<signature>","payer":"<buyer public key>","usdc":"0.02"}
  ]
}
```

Run `npm run reconcile -- 10 0.02` with the saved purchase. Signatures go to the public Solana mainnet RPC. Detailed results stay in `local/reconcile.json`. Only aggregates appear in the action output and HTML. Keep the entire local directory private.

Hurdle checks the genesis hash and requests finalized transactions in the 30 days ending at the index probe. It requires a matching first signature, successful execution, one checked transfer of [native Solana USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses), a signed payer, the merchant's derived associated token account, and equal and opposite owner-verified balance changes. It supports direct and inner transfers. Fresh accounts missing pre-balances, delegates, ambiguous transactions and unavailable RPC data get zero credit. Identical signatures count once and conflicting claims fail the run. A transfer alone cannot prove API delivery, x402 origin or payer independence.

## Use the plugin

```js
import { executeAction } from "solana-agent-kit";
import { market } from "./market.mjs";
import { hurdle } from "./hurdle.mjs";

// An existing SolanaAgentKit instance holds the merchant public key.
// Read the purchased document locally, or call market() for the free index.
const index = await market({ ...doc.data, count: doc.count });
const { plugin } = await hurdle(agent, index, claims);
agent.use(plugin);
const action = agent.actions.find(a => a.name === "MEASURE_SOLANA_X402_HURDLE");
const result = await executeAction(action, agent, { target: "10", price: "0.02" });
```

The operator supplies fixed evidence before registration. The action only takes positive decimal strings up to six places. It cannot sign, pay, read files, choose an RPC or submit signatures. The sample CLI installs a wallet whose signing methods always throw.

## Read the denominators

The hurdle is the ceiling of target divided by price. For your own remaining calls we subtract matched USDC first. For peers we always compare the full target and leave out your own merchant address. Eligible sellers use mainnet Solana, the exact scheme and native USDC. The price must lie inside the seller's reported range. Missing price ranges are excluded. No matches means no rate can be computed.

Calls span a seller's resources and may have settled at many prices. The payer count is the largest unique-payer count of any single resource. Listing age, traffic concentration, missing data and the observation window all matter. A volume comparison cannot establish earnings or predict a sale.

## Dependency and data notes

Install with scripts disabled and use the supplied `--no-addons` commands. Solana Agent Kit 2.0.10 pulls in [bigint-buffer](https://github.com/advisories/GHSA-3gc7-fjrx-p6mg) through SPL Token. npm can flag this chain. The pure JavaScript fallback warning is expected. Leave native bindings disabled. The lockfile pins newer adapter and RPC dependencies. Tests exercise the SDK plugin and actions directly, with no LLM adapter required.

Data: [x402-list.com](https://x402-list.com) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), Coinbase Bazaar and [Blockchain IQ](https://www.blockchainiq.co/x402/index). Hurdle filters, groups and compares these sources locally. The demo and preview are synthetic. The MIT license covers the code. Source data remains subject to the [provider's terms](https://www.blockchainiq.co/terms).
