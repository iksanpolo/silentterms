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

// 1. Deploy fresh ConfidentialUSDT (ERC-7984) and mint ONLY 2,000 cUSDT to buyer (underfunded for 9,700 cUSDT)
const cusdtDeploy = await sendAndWait(buyer, { data: cusdtArtifact.bytecode });
const cusdtAddress = cusdtDeploy.receipt.contractAddress;
assert(cusdtAddress);

const initialMintTx = await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'mintTestTokens', args: [buyer.address, 2_000_000_000n] }),
});
await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'mintTestTokens', args: [supplier.address, 0n] }),
});

// 2. Deploy SilentTermsSettlement with payouts [9500, 9700, 9800, 9900] cUSDT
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

// 3. Approve operator
const approveTx = await sendAndWait(buyer, {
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

// 4. Match Option 2 (9,700 cUSDT) while buyer only has 2,000 cUSDT
const buyerSubmit = await submit(buyer, 7n);
const supplierSubmit = await submit(supplier, 6n);

const contract = { address: instance, abi: settleAbi };
const [finalized, resultHandle, dueHandle, settledHandleBefore] = await Promise.all([
  publicClient.readContract({ ...contract, functionName: 'finalized' }),
  publicClient.readContract({ ...contract, functionName: 'result' }),
  publicClient.readContract({ ...contract, functionName: 'dueAmount' }),
  publicClient.readContract({ ...contract, functionName: 'settledAmount' }),
]);
assert.equal(finalized, true);

const optionDecrypted = await decryptHandle(buyer, instance, resultHandle);
const dueDecrypted = await decryptHandle(buyer, instance, dueHandle);
const settledBefore = await decryptHandle(buyer, instance, settledHandleBefore);
assert.equal(optionDecrypted, 2n);
assert.equal(dueDecrypted, 9_700_000_000n);
assert.equal(settledBefore, 0n, 'Underfunded finalization must NOT mark invoice settled');

const [buyerBalHandleBefore, supplierBalHandleBefore] = await Promise.all([
  publicClient.readContract({ address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [buyer.address] }),
  publicClient.readContract({ address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [supplier.address] }),
]);
const buyerBalBefore = await decryptHandle(buyer, cusdtAddress, buyerBalHandleBefore);
const supplierBalBefore = await decryptHandle(supplier, cusdtAddress, supplierBalHandleBefore);
assert.equal(buyerBalBefore, 2_000_000_000n);
assert.equal(supplierBalBefore, 0n);

// 5. Top up buyer with +8,000 cUSDT (total 10,000 cUSDT) and call retrySettlement()
const topUpTx = await sendAndWait(buyer, {
  to: cusdtAddress,
  data: encodeFunctionData({ abi: cusdtAbi, functionName: 'mintTestTokens', args: [buyer.address, 8_000_000_000n] }),
});
const retry1Tx = await sendAndWait(buyer, {
  to: instance,
  data: encodeFunctionData({ abi: settleAbi, functionName: 'retrySettlement', args: [] }),
});

const settledHandleAfter1 = await publicClient.readContract({ ...contract, functionName: 'settledAmount' });
const settledAfter1Buyer = await decryptHandle(buyer, instance, settledHandleAfter1);
const settledAfter1Supplier = await decryptHandle(supplier, instance, settledHandleAfter1);
const settledAfter1Auditor = await decryptHandle(auditor, instance, settledHandleAfter1);
assert.equal(settledAfter1Buyer, 9_700_000_000n);
assert.equal(settledAfter1Supplier, 9_700_000_000n);
assert.equal(settledAfter1Auditor, 9_700_000_000n);

const [buyerBalHandleAfter1, supplierBalHandleAfter1] = await Promise.all([
  publicClient.readContract({ address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [buyer.address] }),
  publicClient.readContract({ address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [supplier.address] }),
]);
const buyerBalAfter1 = await decryptHandle(buyer, cusdtAddress, buyerBalHandleAfter1);
const supplierBalAfter1 = await decryptHandle(supplier, cusdtAddress, supplierBalHandleAfter1);
assert.equal(buyerBalAfter1, 300_000_000n);
assert.equal(supplierBalAfter1, 9_700_000_000n);

// 6. Second retrySettlement() MUST be a no-op (encrypted 0 transfer, no double debit)
const retry2Tx = await sendAndWait(supplier, {
  to: instance,
  data: encodeFunctionData({ abi: settleAbi, functionName: 'retrySettlement', args: [] }),
});
const [buyerBalHandleAfter2, supplierBalHandleAfter2] = await Promise.all([
  publicClient.readContract({ address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [buyer.address] }),
  publicClient.readContract({ address: cusdtAddress, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [supplier.address] }),
]);
const buyerBalAfter2 = await decryptHandle(buyer, cusdtAddress, buyerBalHandleAfter2);
const supplierBalAfter2 = await decryptHandle(supplier, cusdtAddress, supplierBalHandleAfter2);
assert.equal(buyerBalAfter2, 300_000_000n);
assert.equal(supplierBalAfter2, 9_700_000_000n);

// 7. Observer stays rejected
let observerRejected = false;
try {
  await decryptHandle(observer, instance, settledHandleAfter1);
} catch (error) {
  observerRejected = error instanceof NotEntitledError || String(error).includes('NotEntitled');
}
assert.equal(observerRejected, true);

console.log(JSON.stringify({
  chainId: 97,
  cusdtAddress,
  cusdtDeployTx: cusdtDeploy.hash,
  initialMint2000Tx: initialMintTx.hash,
  instance,
  deployTx: deployed.hash,
  approveOperatorTx: approveTx.hash,
  buyerSubmitTx: buyerSubmit.hash,
  supplierFinalTx: supplierSubmit.hash,
  underfundedCheck: {
    decryptedOption: Number(optionDecrypted),
    dueCUSDT: Number(dueDecrypted) / 1e6,
    settledBeforeTopUpCUSDT: Number(settledBefore) / 1e6,
    buyerBalanceBeforeCUSDT: Number(buyerBalBefore) / 1e6,
    supplierBalanceBeforeCUSDT: Number(supplierBalBefore) / 1e6,
  },
  topUp8000Tx: topUpTx.hash,
  retry1Tx: retry1Tx.hash,
  afterRetry1: {
    settledBuyerCUSDT: Number(settledAfter1Buyer) / 1e6,
    settledSupplierCUSDT: Number(settledAfter1Supplier) / 1e6,
    settledAuditorCUSDT: Number(settledAfter1Auditor) / 1e6,
    buyerBalanceCUSDT: Number(buyerBalAfter1) / 1e6,
    supplierBalanceCUSDT: Number(supplierBalAfter1) / 1e6,
  },
  retry2Tx: retry2Tx.hash,
  afterRetry2: {
    buyerBalanceCUSDT: Number(buyerBalAfter2) / 1e6,
    supplierBalanceCUSDT: Number(supplierBalAfter2) / 1e6,
  },
  observerRejected,
}, null, 2));
process.exit(0);
