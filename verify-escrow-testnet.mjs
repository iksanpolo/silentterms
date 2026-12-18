import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { NotEntitledError, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import {
  createPublicClient, createWalletClient, encodeDeployData, encodeFunctionData, http, parseAbi,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as chain } from 'viem/chains';
import { computeTermsCommitment, DEFAULT_INVITE_TERMS } from './invite-terms.ts';

const directory = '/var/lib/openbot/.local/state/silentterms-testnet';
const rpc = 'https://bsc-testnet.bnbchain.org';
const publicClient = createPublicClient({ chain, transport: http(rpc, { timeout: 20000 }) });
assert.equal(await publicClient.getChainId(), 97);

const cusdtArtifact = JSON.parse(readFileSync(new URL('.generated/ConfidentialUSDT.json', import.meta.url), 'utf8'));
const escrowArtifact = JSON.parse(readFileSync(new URL('.generated/SilentTermsEscrow.json', import.meta.url), 'utf8'));

const cusdtAbi = parseAbi([
  'constructor()',
  'function claimTestTokens()',
  'function mintTestTokens(address to, uint64 amount)',
  'function setOperator(address operator, uint48 until)',
  'function confidentialBalanceOf(address account) view returns (bytes32)',
]);

const escrowAbi = parseAbi([
  'constructor(address payer, address vendor, address reviewer, address confidentialToken, uint64[4] payouts, bytes32 commitment, uint256 cutoff)',
  'function fundEscrow()',
  'function submit(bytes32 input, bytes proof)',
  'function refundExpired()',
  'function escrowCap() view returns (uint64)',
  'function escrowFunded() view returns (bool)',
  'function finalized() view returns (bool)',
  'function result() view returns (bytes32)',
  'function dueAmount() view returns (bytes32)',
  'function fundedAmount() view returns (bytes32)',
  'function settledAmount() view returns (bytes32)',
  'function refundedAmount() view returns (bytes32)',
]);

const accountFor = role => privateKeyToAccount(readFileSync(`${directory}/${role}`, 'utf8').trim());
const buyer = accountFor('buyer');
const supplier = accountFor('supplier');
const auditor = accountFor('auditor');
const observer = accountFor('observer');

let fheEncryptionKey;
const publicKeyDirectory = process.env.SILENTTERMS_PUBLIC_FHE_ASSETS;
if (publicKeyDirectory && existsSync(`${publicKeyDirectory}/metadata.json`)) {
  const { metadata, keyId, crsId, capacity } = JSON.parse(readFileSync(`${publicKeyDirectory}/metadata.json`, 'utf8'));
  fheEncryptionKey = {
    metadata,
    publicKeyBytes: { id: keyId, bytes: readFileSync(`${publicKeyDirectory}/key`) },
    crsBytes: { id: crsId, capacity, bytes: readFileSync(`${publicKeyDirectory}/crs`) },
  };
}

const clients = new Map();
function withAccount(account) {
  if (!clients.has(account.address)) {
    const wallet = createWalletClient({ chain, account, transport: http(rpc, { timeout: 20000 }) });
    const sdk = new ZamaSDK(createConfig({
      chains: [bscTestnet],
      publicClient,
      walletClient: wallet,
      relayers: { [chain.id]: node({ fheEncryptionKey }) },
    }));
    clients.set(account.address, { wallet, sdk });
  }
  return clients.get(account.address);
}

async function sendAndWait(account, txParams) {
  const { wallet } = withAccount(account);
  const hash = await wallet.sendTransaction(txParams);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 60000 });
  assert.equal(receipt.status, 'success');
  return { hash, receipt };
}

async function decryptHandle(account, contractAddress, handle) {
  const { sdk } = withAccount(account);
  const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress }]);
  return BigInt(values[handle]);
}

// 1. Deploy v2.0 ConfidentialUSDT (with public testnet faucet)
const cusdtDeploy = await sendAndWait(buyer, { data: cusdtArtifact.bytecode });
const cusdtAddress = cusdtDeploy.receipt.contractAddress;
assert(cusdtAddress);

// 2. Test public faucet claimTestTokens() -> buyer gets 25,000 cUSDT
const faucetTx = await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'claimTestTokens', args: [] }),
});
const buyerBalAfterFaucet = await publicClient.readContract({
  address: cusdtAddress,
  abi: cusdtAbi,
  functionName: 'confidentialBalanceOf',
  args: [buyer.address],
});
assert.equal(await decryptHandle(buyer, cusdtAddress, buyerBalAfterFaucet), 25_000_000_000n);

// Initialize supplier balance to 0 so match & no-match event counts stay 100% identical
await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'mintTestTokens', args: [supplier.address, 0n] }),
});

const payouts = [9_500_000_000n, 9_700_000_000n, 9_800_000_000n, 9_900_000_000n]; // cap = 9,900 cUSDT

async function runEscrowScenario(label, buyerMask, supplierMask) {
  const block = await publicClient.getBlock();
  const cutoff = block.timestamp + 3600n;
  const commitment = computeTermsCommitment(DEFAULT_INVITE_TERMS, buyer.address, supplier.address, cutoff, auditor.address);
  const deployData = encodeDeployData({
    abi: escrowAbi,
    bytecode: escrowArtifact.bytecode,
    args: [buyer.address, supplier.address, auditor.address, cusdtAddress, payouts, commitment, cutoff],
  });
  const deployed = await sendAndWait(buyer, { data: deployData });
  const instance = deployed.receipt.contractAddress;
  assert(instance);
  assert.equal(await publicClient.readContract({ address: instance, abi: escrowAbi, functionName: 'escrowCap' }), 9_900_000_000n);

  // Approve escrow contract as operator & lock 9,900 cUSDT into Blind Escrow
  await sendAndWait(buyer, {
    to: cusdtAddress,
    data: encodeFunctionData({ abi: cusdtAbi, functionName: 'setOperator', args: [instance, Number(cutoff + 86_400n)] }),
  });
  const fundTx = await sendAndWait(buyer, {
    to: instance,
    data: encodeFunctionData({ abi: escrowAbi, functionName: 'fundEscrow', args: [] }),
  });
  assert.equal(await publicClient.readContract({ address: instance, abi: escrowAbi, functionName: 'escrowFunded' }), true);

  // Submit encrypted choices (buyer then supplier)
  let finalTx;
  for (const [acct, mask] of [[buyer, buyerMask], [supplier, supplierMask]]) {
    const { sdk } = withAccount(acct);
    const { encryptedValues, inputProof } = await sdk.encrypt({
      values: [{ type: 'euint8', value: mask }],
      contractAddress: instance,
      userAddress: acct.address,
    });
    finalTx = await sendAndWait(acct, {
      to: instance,
      data: encodeFunctionData({ abi: escrowAbi, functionName: 'submit', args: [encryptedValues[0], inputProof] }),
    });
  }

  assert.equal(await publicClient.readContract({ address: instance, abi: escrowAbi, functionName: 'finalized' }), true);
  const [resH, dueH, settledH, refundedH] = await Promise.all([
    publicClient.readContract({ address: instance, abi: escrowAbi, functionName: 'result' }),
    publicClient.readContract({ address: instance, abi: escrowAbi, functionName: 'dueAmount' }),
    publicClient.readContract({ address: instance, abi: escrowAbi, functionName: 'settledAmount' }),
    publicClient.readContract({ address: instance, abi: escrowAbi, functionName: 'refundedAmount' }),
  ]);
  const [resultVal, dueVal, settledVal, refundedVal] = await Promise.all([
    decryptHandle(buyer, instance, resH),
    decryptHandle(buyer, instance, dueH),
    decryptHandle(supplier, instance, settledH),
    decryptHandle(buyer, instance, refundedH),
  ]);
  const auditorSettled = await decryptHandle(auditor, instance, settledH);
  assert.equal(auditorSettled, settledVal);

  return {
    label,
    instance,
    fundTx: fundTx.hash,
    finalTx: finalTx.hash,
    gasUsed: Number(finalTx.receipt.gasUsed),
    eventCount: finalTx.receipt.logs.length,
    resultVal: Number(resultVal),
    dueCUSDT: Number(dueVal) / 1e6,
    settledCUSDT: Number(settledVal) / 1e6,
    refundedCUSDT: Number(refundedVal) / 1e6,
  };
}

// 3. Match scenario: Buyer {1,2,3} (7) vs Supplier {2,3} (6) -> Option 2 (9,700 cUSDT paid, 200 cUSDT refunded to buyer)
const matchRes = await runEscrowScenario('match', 7n, 6n);
assert.equal(matchRes.resultVal, 2);
assert.equal(matchRes.settledCUSDT, 9700);
assert.equal(matchRes.refundedCUSDT, 200);

// 4. No-match scenario: Buyer {1} (1) vs Supplier {4} (8) -> 0 (0 cUSDT paid, 9,900 cUSDT 100% refunded to buyer)
const noMatchRes = await runEscrowScenario('no-match', 1n, 8n);
assert.equal(noMatchRes.resultVal, 0);
assert.equal(noMatchRes.settledCUSDT, 0);
assert.equal(noMatchRes.refundedCUSDT, 9900);

// 5. Verify BscScan event parity between match and no-match Blind Escrow finalization!
assert.equal(matchRes.eventCount, noMatchRes.eventCount, 'Match and no-match Blind Escrow must emit identical event count');

// 6. Verify unauthorized observer is rejected on decrypt
const matchSettledH = await publicClient.readContract({ address: matchRes.instance, abi: escrowAbi, functionName: 'settledAmount' });
let observerRejected = false;
try {
  await decryptHandle(observer, matchRes.instance, matchSettledH);
} catch (err) {
  assert(err instanceof NotEntitledError || /NotEntitled/i.test(String(err)));
  observerRejected = true;
}
assert.equal(observerRejected, true);

console.log(JSON.stringify({
  cusdtV2Address: cusdtAddress,
  faucetTx: faucetTx.hash,
  match: matchRes,
  noMatch: noMatchRes,
  eventParity: `${matchRes.eventCount}/${noMatchRes.eventCount}`,
  gasDelta: Math.abs(matchRes.gasUsed - noMatchRes.gasUsed),
  observerRejected,
}, null, 2));
process.exit(0);
