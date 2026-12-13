import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverTypedDataAddress, toHex, keccak256, padHex } from "viem";
import { encodePaymentRequiredHeader, decodePaymentSignatureHeader, encodePaymentResponseHeader } from "@x402/core/http";
import { capture, verifyReceipt, quote, ENDPOINT } from "./payment.mjs";

const buyer = privateKeyToAccount(generatePrivateKey());
const tx = "0x"+"ac".repeat(32);
const offer = {
  scheme:"exact", network:"eip155:8453", amount:"20000",
  asset:"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  payTo:"0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e",
  maxTimeoutSeconds:300, extra:{name:"USD Coin",version:"2"}
};
function challenge(accepts=[offer], url=ENDPOINT) {
  const header = encodePaymentRequiredHeader({x402Version:2,resource:{url},accepts});
  return new Response(null,{status:402,headers:{"payment-required":header}});
}
function paid(extra={}, body=JSON.stringify({data:{sellers:[{}]}})) {
  const header = encodePaymentResponseHeader({
    success:true, network:offer.network, transaction:tx, payer:buyer.address, ...extra
  });
  return new Response(body,{headers:{"payment-response":header}});
}
async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(),"hurdle-test-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  return dir;
}

test("no signature on a free quote and only one exact Base offer",async () => {
  assert.equal((await quote(async () => challenge([{network:"solana:test"},offer]))).amount, "20000");
  for (const change of [
    {scheme:"upto"},{network:"eip155:1"},{amount:"20001"},{amount:"2e4"},
    {asset:buyer.address},{payTo:buyer.address},{maxTimeoutSeconds:306},
    {extra:{...offer.extra,assetTransferMethod:"permit2"}},{extra:{...offer.extra,version:"3"}}
  ]) await assert.rejects(quote(async () => challenge([{...offer,...change}])));
  await assert.rejects(quote(async () => challenge([offer,offer])));
  await assert.rejects(quote(async () => challenge([offer], ENDPOINT+"?other")));
  await assert.rejects(quote(async () => new Response(null,{status:503})));
});

test("real test signature, two concurrent buyers, one payment, offline replay protection", async t => {
  const dir = await folder(t);
  let signed, sends=0;
  const signer = {address:buyer.address,signTypedData(data) { signed=data; return buyer.signTypedData(data); }};
  async function server(url,options) {
    assert.equal(url,ENDPOINT);
    assert.equal(options.redirect,"error");
    const encoded = new Headers(options.headers).get("payment-signature");
    if (!encoded) return challenge();
    sends++;
    const {payload} = decodePaymentSignatureHeader(encoded);
    const pending = JSON.parse(await readFile(join(dir,"pending.json"),"utf8"));
    assert.equal(pending.nonce,payload.authorization.nonce);
    assert.equal(pending.validBefore,payload.authorization.validBefore);
    assert.ok(!JSON.stringify(pending).includes(payload.signature));
    assert.equal(await recoverTypedDataAddress({...signed,signature:payload.signature}),buyer.address);
    assert.equal(signed.domain.chainId,8453);
    assert.equal(signed.primaryType,"TransferWithAuthorization");
    assert.equal(signed.message.value,20000n);
    assert.equal(signed.message.to.toLowerCase(),offer.payTo.toLowerCase());
    return paid();
  }
  const attempts = await Promise.allSettled([capture(dir,signer,server),capture(dir,signer,server)]);
  assert.equal(attempts.filter(r => r.status==="fulfilled").length,1,attempts.map(x=>x.reason));
  const files = await readdir(dir);
  assert.equal(files.length,1);
  const copy = JSON.parse(await readFile(join(dir,files[0]),"utf8"));
  assert.equal(copy.receipt.transaction,tx);
  assert.equal(copy.receipt.nonce,signed.message.nonce);
  assert.ok(!JSON.stringify(copy).includes("signature"));
  await assert.rejects(capture(dir,signer,server));
  assert.equal(sends,1);
});

test("an ambiguous charge leaves a lock and cannot be retried",async t => {
  for (const result of [() => {throw Error("timeout");}, () => paid({network:"test"}),
    () => paid({payer:offer.payTo}), () => new Response("no receipt"), () => paid({}, "broken"), () => paid({}, "{}"),
    () => paid({transaction:"0x1234"}), () => paid({success:false})]) {
    const dir=await folder(t);
    let calls=0;
    const server=async () => ++calls===1 ? challenge() : result();
    await assert.rejects(capture(dir,buyer,server));
    await assert.rejects(capture(dir,buyer,server));
    assert.equal(calls,2);
    assert.ok((await readdir(dir)).includes("pending.json"));
  }
});

test("bind the exact Transfer and AuthorizationUsed events to the same Base receipt",async () => {
  const topic = x => keccak256(toHex(x));
  const account = x => padHex(x).toLowerCase();
  const nonce = "0x"+"ee".repeat(32);
  const receipt = {payer:buyer.address,transaction:tx,nonce,network:offer.network,amount:offer.amount,
    merchant:offer.payTo.toLowerCase(),asset:offer.asset.toLowerCase()};
  const logs = [
    {address:offer.asset,topics:[topic("Transfer(address,address,uint256)"),account(buyer.address),account(offer.payTo)],data:toHex(20000,{size:32})},
    {address:offer.asset,topics:[topic("AuthorizationUsed(address,bytes32)"),account(buyer.address),nonce],data:"0x"}
  ];
  const onchain = {status:"0x1",transactionHash:tx,blockNumber:"0x88",logs};
  assert.equal(verifyReceipt(receipt,onchain),136);
  for (const mutate of [
    r => r.status="0x0", r => r.transactionHash=nonce, r => r.logs[1].topics[2]=tx,
    r => r.logs[0].topics[2]=account(buyer.address), r => r.logs[0].data="0xab",
    r => r.logs[1].address=buyer.address, r => r.logs[0].removed=true
  ]) {
    const copy=structuredClone(onchain);
    mutate(copy);
    assert.throws(() => verifyReceipt(receipt,copy));
  }
});
