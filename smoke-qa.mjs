import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { NotEntitledError, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { ContractFunctionRevertedError, createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, parseAbi, zeroHash } from 'viem';
import { setTimeout as delay } from 'node:timers/promises';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as chain } from 'viem/chains';

const directory = '/var/lib/openbot/.local/state/silentterms-testnet';
const scenario = process.argv.find(arg => arg.startsWith('--scenario='))?.slice(11) ?? 'match';
assert(['match', 'no-match', 'expiry'].includes(scenario), 'Unknown test scenario');
const journal = scenario === 'match' ? '/deployment.json' : '/deployment-' + scenario + '.json';
const deployment = JSON.parse(readFileSync(directory + journal, 'utf8'));
const publicKeyDirectory = process.env.SILENTTERMS_PUBLIC_FHE_ASSETS;
let fheEncryptionKey;
if (publicKeyDirectory) {
  const { metadata, keyId, crsId, capacity } = JSON.parse(readFileSync(publicKeyDirectory + '/metadata.json', 'utf8'));
  fheEncryptionKey = {
    metadata,
    publicKeyBytes: { id: keyId, bytes: readFileSync(publicKeyDirectory + '/key') },
    crsBytes: { id: crsId, capacity, bytes: readFileSync(publicKeyDirectory + '/crs') },
  };
}
const rpc = 'https://bsc-testnet.bnbchain.org';
const publicClient = createPublicClient({ chain, transport: http(rpc, { timeout: 12000, retryCount: 0 }) });
assert.equal(await publicClient.getChainId(), 97);
const receipt = await publicClient.getTransactionReceipt({ hash: deployment.hash });
assert.equal(receipt.status, 'success');
const address = receipt.contractAddress;
assert(address);
const abi = parseAbi([
  'function buyer() view returns (address)',
  'function supplier() view returns (address)',
  'function deadline() view returns (uint256)',
  'function finalized() view returns (bool)',
  'function submitted(address) view returns (bool)',
  'function result() view returns (bytes32)',
  'function submit(bytes32,bytes)',
]);
const contract = { address, abi };
const accountFor = role => privateKeyToAccount(readFileSync(directory + '/' + role, 'utf8').trim());
const buyer = accountFor('buyer');
const supplier = accountFor('supplier');
const observer = accountFor('observer');
const [onchainBuyer, onchainSupplier] = await Promise.all(
  ['buyer', 'supplier'].map(functionName => publicClient.readContract({ ...contract, functionName })),
);
assert.equal(onchainBuyer.toLowerCase(), buyer.address.toLowerCase());
assert.equal(onchainSupplier.toLowerCase(), supplier.address.toLowerCase());
const clients = new Map();
function withAccount(account) {
  if (!clients.has(account.address)) {
    const wallet = createWalletClient({ chain, account, transport: http(rpc) });
    const sdk = new ZamaSDK(createConfig({
      chains: [bscTestnet], publicClient, walletClient: wallet,
      relayers: { [chain.id]: node({ fheEncryptionKey }) },
    }));
    clients.set(account.address, { wallet, sdk });
  }
  return clients.get(account.address);
}

async function submit(role, account, mask) {
  const file = directory + '/submit-' + role + '-' + address;
  let hash;
  try { hash = readFileSync(file, 'utf8').trim(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!hash) {
    const block = await publicClient.getBlock();
    const deadline = await publicClient.readContract({ ...contract, functionName: 'deadline' });
    assert(block.timestamp < deadline, 'Test instance has expired');
    assert.equal(await publicClient.readContract({ ...contract, functionName: 'submitted', args: [account.address] }), false);
    const { wallet, sdk } = withAccount(account);
    console.log('Enkripsi pilihan fiktif:', role);
    const { encryptedValues, inputProof } = await sdk.encrypt({
      values: [{ type: 'euint8', value: mask }],
      contractAddress: address,
      userAddress: account.address,
    });
    assert(encryptedValues[0] && encryptedValues[0] !== zeroHash);
    const data = encodeFunctionData({ abi, functionName: 'submit', args: [encryptedValues[0], inputProof] });
    const gas = await publicClient.estimateGas({ to: address, account: account.address, data });
    const gasPrice = await publicClient.getGasPrice();
    const nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });
    const raw = await wallet.signTransaction({
      account, chain, type: 'legacy', to: address, data, gas, gasPrice, nonce,
    });
    hash = keccak256(raw);
    writeFileSync(file, hash, { flag: 'wx', mode: 0o600 });
    assert.equal(await publicClient.sendRawTransaction({ serializedTransaction: raw }), hash);
  }
  const result = await publicClient.waitForTransactionReceipt({ hash, timeout: 60000 });
  assert.equal(result.status, 'success');
  assert.equal(await publicClient.readContract({ ...contract, functionName: 'submitted', args: [account.address] }), true);
  console.log('Pengajuan tercatat:', role, hash);
}

if (scenario === 'expiry') {
  const archive = createPublicClient({
    chain, transport: http('https://bsc-testnet-rpc.publicnode.com', { timeout: 15000 }),
  });
  const deadline = await publicClient.readContract({ ...contract, functionName: 'deadline' });
  const before = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
  assert(before.timestamp < deadline, 'Deployment block must be before expiry');
  const { sdk } = withAccount(buyer);
  const { encryptedValues, inputProof } = await sdk.encrypt({
    values: [{ type: 'euint8', value: 1n }],
    contractAddress: address,
    userAddress: buyer.address,
  });
  assert(encryptedValues[0] && encryptedValues[0] !== zeroHash);
  const request = {
    ...contract, account: buyer.address, functionName: 'submit', args: [encryptedValues[0], inputProof],
  };
  await archive.simulateContract({ ...request, blockNumber: before.number });
  console.log('Identical input accepted before expiry:', String(before.number), String(before.timestamp));
  let block = await publicClient.getBlock();
  const stopAt = Date.now() + 120_000;
  while (block.timestamp < deadline) {
    assert(Date.now() < stopAt, 'RPC did not reach expiry within the observation window');
    await delay(1000);
    block = await publicClient.getBlock();
  }
  let lastOpen = before.number;
  let firstClosed = block.number;
  while (lastOpen + 1n < firstClosed) {
    const midpoint = (lastOpen + firstClosed) / 2n;
    const candidate = await archive.getBlock({ blockNumber: midpoint });
    if (candidate.timestamp < deadline) lastOpen = midpoint;
    else firstClosed = midpoint;
  }
  block = await archive.getBlock({ blockNumber: firstClosed });
  await archive.simulateContract({ ...request, blockNumber: lastOpen });
  await assert.rejects(archive.simulateContract({ ...request, blockNumber: firstClosed }),
    error => error.walk?.(cause => cause instanceof ContractFunctionRevertedError) instanceof ContractFunctionRevertedError);
  for (const account of [buyer, supplier]) {
    assert.equal(await publicClient.readContract({ ...contract, functionName: 'submitted', args: [account.address] }), false);
  }
  assert.equal(await publicClient.readContract({ ...contract, functionName: 'finalized' }), false);
  assert.equal(await publicClient.readContract({ ...contract, functionName: 'result' }), zeroHash);
  console.log('Identical input accepted at last open block', String(lastOpen), 'and reverted at first expired block',
    String(firstClosed), String(block.timestamp), 'deadline', String(deadline), 'state unchanged');
  process.exit(0);
}

const expected = scenario === 'no-match' ? 0 : 2;
if (scenario === 'no-match') {
  await submit('supplier', supplier, 12n);
  await submit('buyer', buyer, 3n);
} else {
  await submit('buyer', buyer, 7n);
  await submit('supplier', supplier, 6n);
}
assert.equal(await publicClient.readContract({ ...contract, functionName: 'finalized' }), true);
const handle = await publicClient.readContract({ ...contract, functionName: 'result' });
assert.notEqual(handle, zeroHash);
for (const [role, account] of [['buyer', buyer], ['supplier', supplier]]) {
  const { sdk } = withAccount(account);
  const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: address }]);
  assert(['number', 'bigint'].includes(typeof values[handle]), 'SDK result is not numeric');
  assert.equal(Number(values[handle]), expected);
  console.log('Dekripsi lulus:', role, expected);
}
const { sdk } = withAccount(observer);
try {
  await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: address }]);
} catch (error) {
  console.log('Observer wallet check response:', error.name, String(error.message).split('\n')[0]);
  if (error instanceof NotEntitledError) {
    process.exit(0);
  }
  throw error;
}
throw new Error('QC failed: unauthorized observer wallet received decryption result');
