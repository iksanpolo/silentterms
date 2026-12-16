import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { NotEntitledError, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import {
  ContractFunctionRevertedError, createPublicClient, createWalletClient,
  encodeDeployData, encodeFunctionData, http, parseAbi, zeroHash,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as chain } from 'viem/chains';
import { computeTermsCommitment, DEFAULT_INVITE_TERMS, verifyInviteCommitment } from './invite-terms.ts';

const directory = '/var/lib/openbot/.local/state/silentterms-testnet';
const rpc = 'https://bsc-testnet.bnbchain.org';
const publicClient = createPublicClient({ chain, transport: http(rpc, { timeout: 20000 }) });
assert.equal(await publicClient.getChainId(), 97);

const artifact = JSON.parse(readFileSync(new URL('.generated/SilentTerms.json', import.meta.url), 'utf8'));
const abi = parseAbi([
  'constructor(address payer, address vendor, address reviewer, bytes32 commitment, uint256 cutoff)',
  'function buyer() view returns (address)',
  'function supplier() view returns (address)',
  'function auditor() view returns (address)',
  'function termsCommitment() view returns (bytes32)',
  'function deadline() view returns (uint256)',
  'function finalized() view returns (bool)',
  'function submitted(address) view returns (bool)',
  'function result() view returns (bytes32)',
  'function submit(bytes32,bytes)',
]);

const accountFor = role => privateKeyToAccount(readFileSync(`${directory}/${role}`, 'utf8').trim());
const buyer = accountFor('buyer');
const supplier = accountFor('supplier');
const observer = accountFor('observer');
const auditorKeyPath = `${directory}/auditor`;
if (!existsSync(auditorKeyPath)) {
  writeFileSync(auditorKeyPath, generatePrivateKey() + '\n', { mode: 0o600 });
}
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

// 1. Deploy new SilentTerms instance with auditor + v1 invite termsCommitment
const block = await publicClient.getBlock();
const cutoff = block.timestamp + 3600n;
const commitment = computeTermsCommitment(DEFAULT_INVITE_TERMS, buyer.address, supplier.address, cutoff, auditor.address);
const deployData = encodeDeployData({
  abi,
  bytecode: artifact.bytecode,
  args: [buyer.address, supplier.address, auditor.address, commitment, cutoff],
});
const { wallet: buyerWallet } = withAccount(buyer);
const deployHash = await buyerWallet.sendTransaction({ data: deployData });
const deployReceipt = await publicClient.waitForTransactionReceipt({ hash: deployHash, timeout: 60000 });
assert.equal(deployReceipt.status, 'success');
const address = deployReceipt.contractAddress;
assert(address);

const contract = { address, abi };
const [onBuyer, onSupplier, onAuditor, onCommitment, onDeadline] = await Promise.all([
  publicClient.readContract({ ...contract, functionName: 'buyer' }),
  publicClient.readContract({ ...contract, functionName: 'supplier' }),
  publicClient.readContract({ ...contract, functionName: 'auditor' }),
  publicClient.readContract({ ...contract, functionName: 'termsCommitment' }),
  publicClient.readContract({ ...contract, functionName: 'deadline' }),
]);
assert.equal(onBuyer.toLowerCase(), buyer.address.toLowerCase());
assert.equal(onSupplier.toLowerCase(), supplier.address.toLowerCase());
assert.equal(onAuditor.toLowerCase(), auditor.address.toLowerCase());
assert.equal(verifyInviteCommitment(DEFAULT_INVITE_TERMS, onBuyer, onSupplier, onDeadline, onCommitment, onAuditor), true);

// 2. Verify auditor cannot submit (read-only simulation)
let auditorSubmitReverted = false;
try {
  await publicClient.simulateContract({
    ...contract,
    account: auditor.address,
    functionName: 'submit',
    args: ['0x' + '11'.repeat(32), '0x01'],
  });
} catch (error) {
  auditorSubmitReverted = error instanceof ContractFunctionRevertedError || String(error).includes('revert');
}
assert.equal(auditorSubmitReverted, true, 'Auditor must be rejected on submit()');

// 3. Submit supplier first (options 2,3 => mask 6), then buyer (options 1,2,3 => mask 7)
async function submitChoice(role, account, mask) {
  const { wallet, sdk } = withAccount(account);
  const { encryptedValues, inputProof } = await sdk.encrypt({
    values: [{ type: 'euint8', value: mask }],
    contractAddress: address,
    userAddress: account.address,
  });
  assert(encryptedValues[0] && encryptedValues[0] !== zeroHash);
  const data = encodeFunctionData({ abi, functionName: 'submit', args: [encryptedValues[0], inputProof] });
  const txHash = await wallet.sendTransaction({ to: address, data });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 60000 });
  assert.equal(receipt.status, 'success');
  return { role, txHash, blockNumber: Number(receipt.blockNumber), gasUsed: Number(receipt.gasUsed) };
}

const supplierTx = await submitChoice('supplier', supplier, 6n);
assert.equal(await publicClient.readContract({ ...contract, functionName: 'finalized' }), false);
const buyerTx = await submitChoice('buyer', buyer, 7n);
assert.equal(await publicClient.readContract({ ...contract, functionName: 'finalized' }), true);
const handle = await publicClient.readContract({ ...contract, functionName: 'result' });
assert.notEqual(handle, zeroHash);

// 4. Decrypt for buyer, supplier, auditor (all must get 2) and observer (must fail with NotEntitledError)
async function decryptFor(account) {
  const { sdk } = withAccount(account);
  const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: address }]);
  return Number(values[handle]);
}

const buyerResult = await decryptFor(buyer);
const supplierResult = await decryptFor(supplier);
const auditorResult = await decryptFor(auditor);
assert.equal(buyerResult, 2);
assert.equal(supplierResult, 2);
assert.equal(auditorResult, 2);

let observerRejected = false;
try {
  await decryptFor(observer);
} catch (error) {
  observerRejected = error instanceof NotEntitledError || String(error).includes('NotEntitled');
}
assert.equal(observerRejected, true, 'Observer must be rejected with NotEntitledError');

console.log(JSON.stringify({
  chainId: 97,
  instance: address,
  deployTx: deployHash,
  deployBlock: Number(deployReceipt.blockNumber),
  auditor: auditor.address,
  auditorSubmitReverted,
  supplierTx,
  buyerTx,
  decrypted: { buyer: buyerResult, supplier: supplierResult, auditor: auditorResult },
  observerRejected,
}, null, 2));
process.exit(0);
