import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { NotEntitledError, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import {
  createPublicClient, createWalletClient, encodeDeployData, encodeFunctionData, http, parseAbi, zeroHash,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as chain } from 'viem/chains';
import { computeTermsCommitment, DEFAULT_INVITE_TERMS } from './invite-terms.ts';

const directory = '/var/lib/openbot/.local/state/silentterms-testnet';
const rpc = 'https://bsc-testnet.bnbchain.org';
const publicClient = createPublicClient({ chain, transport: http(rpc, { timeout: 20000 }) });
assert.equal(await publicClient.getChainId(), 97);

const cusdtArtifact = JSON.parse(readFileSync(new URL('.generated/ConfidentialUSDT.json', import.meta.url), 'utf8'));
const settleArtifact = JSON.parse(readFileSync(new URL('.generated/SilentTermsSettlement.json', import.meta.url), 'utf8'));

const cusdtAbi = parseAbi([
  'constructor()',
  'function mintTestTokens(address to, uint64 amount)',
  'function setOperator(address operator, uint48 until)',
  'function confidentialBalanceOf(address account) view returns (bytes32)',
]);

const settleAbi = parseAbi([
  'constructor(address payer, address vendor, address reviewer, address confidentialToken, uint64[4] payouts, bytes32 commitment, uint256 cutoff)',
  'function submit(bytes32 input, bytes proof)',
  'function retrySettlement()',
  'function finalized() view returns (bool)',
  'function result() view returns (bytes32)',
  'function dueAmount() view returns (bytes32)',
  'function settledAmount() view returns (bytes32)',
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

// 1. Deploy ConfidentialUSDT (ERC-7984) and mint 10,000 cUSDT (6 decimals) to buyer
const cusdtDeploy = await sendAndWait(buyer, { data: cusdtArtifact.bytecode });
const cusdtAddress = cusdtDeploy.receipt.contractAddress;
assert(cusdtAddress);

const mintTx = await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'mintTestTokens', args: [buyer.address, 10_000_000_000n] }),
});
// Initialize supplier encrypted balance to 0 so first-ever receipt doesn't add a one-time TrivialEncrypt(0) event
await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'mintTestTokens', args: [supplier.address, 0n] }),
});

const payouts = [9_500_000_000n, 9_700_000_000n, 9_800_000_000n, 9_900_000_000n];

async function runSettlementScenario(label, buyerMask, supplierMask) {
  const block = await publicClient.getBlock();
  const cutoff = block.timestamp + 3600n;
  const commitment = computeTermsCommitment(DEFAULT_INVITE_TERMS, buyer.address, supplier.address, cutoff, auditor.address);
  const deployData = encodeDeployData({
    abi: settleAbi,
    bytecode: settleArtifact.bytecode,
    args: [buyer.address, supplier.address, auditor.address, cusdtAddress, payouts, commitment, cutoff],
  });
  const deployed = await sendAndWait(buyer, { data: deployData });
  const instance = deployed.receipt.contractAddress;
  assert(instance);

  // Approve settlement contract as ERC-7984 operator
  await sendAndWait(buyer, {
    to: cusdtAddress,
    data: encodeFunctionData({ abi: cusdtAbi, functionName: 'setOperator', args: [instance, Number(cutoff + 3600n)] }),
  });

  async function submit(account, mask) {
    const { sdk } = withAccount(account);
    const { encryptedValues, inputProof } = await sdk.encrypt({
      values: [{ type: 'euint8', value: mask }],
      contractAddress: instance,
      userAddress: account.address,
    });
    assert(encryptedValues[0] && encryptedValues[0] !== zeroHash);
    return sendAndWait(account, {
      to: instance,
      data: encodeFunctionData({ abi: settleAbi, functionName: 'submit', args: [encryptedValues[0], inputProof] }),
    });
  }

  const first = await submit(buyer, buyerMask);
  const second = await submit(supplier, supplierMask);
  const contract = { address: instance, abi: settleAbi };
  const [finalized, resultHandle, dueHandle, settledHandle] = await Promise.all([
    publicClient.readContract({ ...contract, functionName: 'finalized' }),
    publicClient.readContract({ ...contract, functionName: 'result' }),
    publicClient.readContract({ ...contract, functionName: 'dueAmount' }),
    publicClient.readContract({ ...contract, functionName: 'settledAmount' }),
  ]);
  assert.equal(finalized, true);
  assert.notEqual(settledHandle, zeroHash);

  return {
    label,
    instance,
    deployTx: deployed.hash,
    buyerTx: first.hash,
    finalTx: second.hash,
    finalGasUsed: Number(second.receipt.gasUsed),
    finalLogCount: second.receipt.logs.length,
    finalTopics: second.receipt.logs.map(l => l.topics[0] ?? 'none').join(','),
    resultHandle,
    dueHandle,
    settledHandle,
  };
}

// 2. Scenario A: Match (Option 2 => 9,700 cUSDT) + Anti-Double-Payment retry check
const matchRun = await runSettlementScenario('Match (Option 2 -> 9,700 cUSDT)', 7n, 6n);
const matchResultBuyer = await decryptHandle(buyer, matchRun.instance, matchRun.resultHandle);
const matchSettledBuyer = await decryptHandle(buyer, matchRun.instance, matchRun.settledHandle);
const matchSettledSupplier = await decryptHandle(supplier, matchRun.instance, matchRun.settledHandle);
const matchSettledAuditor = await decryptHandle(auditor, matchRun.instance, matchRun.settledHandle);
assert.equal(matchResultBuyer, 2n);
assert.equal(matchSettledBuyer, 9_700_000_000n);
assert.equal(matchSettledSupplier, 9_700_000_000n);
assert.equal(matchSettledAuditor, 9_700_000_000n);

// Observer must be rejected on settledAmount
let observerRejected = false;
try {
  await decryptHandle(observer, matchRun.instance, matchRun.settledHandle);
} catch (error) {
  observerRejected = error instanceof NotEntitledError || String(error).includes('NotEntitled');
}
assert.equal(observerRejected, true);

// Retry settlement on already-paid invoice MUST transfer encrypted 0 (no double payment)
const retryTx = await sendAndWait(buyer, {
  to: matchRun.instance,
  data: encodeFunctionData({ abi: settleAbi, functionName: 'retrySettlement', args: [] }),
});
const supplierBalHandleAfterRetry = await publicClient.readContract({
  address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [supplier.address],
});
const buyerBalHandleAfterRetry = await publicClient.readContract({
  address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [buyer.address],
});
const supplierBalAfterRetry = await decryptHandle(supplier, cusdtAddress, supplierBalHandleAfterRetry);
const buyerBalAfterRetry = await decryptHandle(buyer, cusdtAddress, buyerBalHandleAfterRetry);
assert.equal(supplierBalAfterRetry, 9_700_000_000n, 'Supplier must not be double-paid on retrySettlement()');
assert.equal(buyerBalAfterRetry, 300_000_000n, 'Buyer must be debited exactly once');

// 3. Scenario B: No-Match => Encrypted Zero-Transfer with uniform BscScan footprint
const noMatchRun = await runSettlementScenario('No-Match (0 -> 0 cUSDT encrypted zero-transfer)', 3n, 12n);
const noMatchResult = await decryptHandle(buyer, noMatchRun.instance, noMatchRun.resultHandle);
const noMatchSettled = await decryptHandle(buyer, noMatchRun.instance, noMatchRun.settledHandle);
assert.equal(noMatchResult, 0n);
assert.equal(noMatchSettled, 0n);

// Verify BscScan parity between paid match and encrypted zero-transfer no-match
assert.equal(matchRun.finalLogCount, noMatchRun.finalLogCount, 'Event count must match between paid and zero-transfer');
assert.equal(matchRun.finalTopics, noMatchRun.finalTopics, 'Event topic sequence must be identical');

console.log(JSON.stringify({
  chainId: 97,
  cusdtAddress,
  cusdtDeployTx: cusdtDeploy.hash,
  mintTx: mintTx.hash,
  match: {
    instance: matchRun.instance,
    finalTx: matchRun.finalTx,
    gasUsed: matchRun.finalGasUsed,
    logCount: matchRun.finalLogCount,
    decryptedOption: Number(matchResultBuyer),
    decryptedSettledCUSDT: Number(matchSettledBuyer) / 1e6,
    auditorDecryptedCUSDT: Number(matchSettledAuditor) / 1e6,
    observerRejected,
    retryTx: retryTx.hash,
    supplierBalanceAfterRetryCUSDT: Number(supplierBalAfterRetry) / 1e6,
    buyerBalanceAfterRetryCUSDT: Number(buyerBalAfterRetry) / 1e6,
  },
  noMatch: {
    instance: noMatchRun.instance,
    finalTx: noMatchRun.finalTx,
    gasUsed: noMatchRun.finalGasUsed,
    logCount: noMatchRun.finalLogCount,
    decryptedOption: Number(noMatchResult),
    decryptedSettledCUSDT: Number(noMatchSettled) / 1e6,
  },
  parityGasDelta: Math.abs(matchRun.finalGasUsed - noMatchRun.finalGasUsed),
  identicalEventSequence: matchRun.finalTopics === noMatchRun.finalTopics,
}, null, 2));
process.exit(0);
