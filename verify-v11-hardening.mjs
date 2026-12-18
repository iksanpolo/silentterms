import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ZamaSDK } from '@zama-fhe/sdk';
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
const settleArtifact = JSON.parse(readFileSync(new URL('.generated/SilentTermsSettlement.json', import.meta.url), 'utf8'));

const cusdtAbi = parseAbi([
  'constructor()',
  'function mintTestTokens(address to, uint64 amount)',
  'function setOperator(address operator, uint48 until)',
  'function confidentialBalanceOf(address account) view returns (bytes32)',
  'function confidentialTransferFrom(address from, address to, bytes32 amount) returns (bytes32)',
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

// 1. Deploy hardened ConfidentialUSDT & mint 10,000 cUSDT to buyer
const cusdtDeploy = await sendAndWait(buyer, { data: cusdtArtifact.bytecode });
const cusdtAddress = cusdtDeploy.receipt.contractAddress;
assert(cusdtAddress);

await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'mintTestTokens', args: [buyer.address, 10_000_000_000n] }),
});

// 2. Verify self-transfer reverts with "Self-transfer"
const buyerBalHandle = await publicClient.readContract({
  address: cusdtAddress,
  abi: cusdtAbi,
  functionName: 'confidentialBalanceOf',
  args: [buyer.address],
});
let selfTransferBlocked = false;
try {
  await publicClient.simulateContract({
    address: cusdtAddress,
    abi: cusdtAbi,
    account: buyer.address,
    functionName: 'confidentialTransferFrom',
    args: [buyer.address, buyer.address, buyerBalHandle],
  });
} catch (err) {
  assert.match(String(err), /Self-transfer/i);
  selfTransferBlocked = true;
}
assert.equal(selfTransferBlocked, true, 'Self-transfer must revert');

// 3. Deploy hardened SilentTermsSettlement WITHOUT calling setOperator (anti-griefing test)
const payouts = [9_500_000_000n, 9_700_000_000n, 9_800_000_000n, 9_900_000_000n];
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

// Buyer submits (options 1,2,3 -> mask 7), then Supplier submits (options 2,3 -> mask 6) WITHOUT operator approval!
for (const [acct, mask] of [[buyer, 7n], [supplier, 6n]]) {
  const { sdk } = withAccount(acct);
  const { encryptedValues, inputProof } = await sdk.encrypt({
    values: [{ type: 'euint8', value: mask }],
    contractAddress: instance,
    userAddress: acct.address,
  });
  await sendAndWait(acct, {
    to: instance,
    data: encodeFunctionData({ abi: settleAbi, functionName: 'submit', args: [encryptedValues[0], inputProof] }),
  });
}

assert.equal(await publicClient.readContract({ address: instance, abi: settleAbi, functionName: 'finalized' }), true);
const [resHandle, dueHandle, settledBeforeHandle] = await Promise.all([
  publicClient.readContract({ address: instance, abi: settleAbi, functionName: 'result' }),
  publicClient.readContract({ address: instance, abi: settleAbi, functionName: 'dueAmount' }),
  publicClient.readContract({ address: instance, abi: settleAbi, functionName: 'settledAmount' }),
]);
assert.equal(await decryptHandle(buyer, instance, resHandle), 2n);
assert.equal(await decryptHandle(buyer, instance, dueHandle), 9_700_000_000n);
assert.equal(await decryptHandle(buyer, instance, settledBeforeHandle), 0n);

// 4. Buyer approves operator (+24h) and calls retrySettlement() -> full 9,700 cUSDT settles cleanly!
const now = (await publicClient.getBlock()).timestamp;
const until = Number((now > cutoff ? now : cutoff) + 86_400n);
await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'setOperator', args: [instance, until] }),
});
const retryTx = await sendAndWait(supplier, {
  to: instance,
  data: encodeFunctionData({ abi: settleAbi, functionName: 'retrySettlement', args: [] }),
});
const settledAfterHandle = await publicClient.readContract({ address: instance, abi: settleAbi, functionName: 'settledAmount' });
assert.equal(await decryptHandle(supplier, instance, settledAfterHandle), 9_700_000_000n);

const supBalHandle = await publicClient.readContract({ address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [supplier.address] });
assert.equal(await decryptHandle(supplier, cusdtAddress, supBalHandle), 9_700_000_000n);

console.log(JSON.stringify({
  cusdtAddress,
  instance,
  selfTransferBlocked,
  finalizedWithoutOperator: true,
  dueBeforeRetry: '9700 cUSDT',
  settledBeforeRetry: '0 cUSDT',
  retryTx: retryTx.hash,
  settledAfterRetry: '9700 cUSDT',
  supplierBalance: '9700 cUSDT',
}, null, 2));
process.exit(0);
