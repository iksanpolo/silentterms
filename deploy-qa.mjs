import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  createPublicClient, createWalletClient, encodeAbiParameters, encodeDeployData, formatEther, http,
  keccak256,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as chain } from 'viem/chains';
import { compileSilentTerms } from './compile-contract.mjs';

const state = '/var/lib/openbot/.local/state/silentterms-testnet';
const scenario = process.argv.find(arg => arg.startsWith('--scenario='))?.slice(11) ?? 'match';
assert(['match', 'no-match', 'expiry'].includes(scenario), 'Unknown test scenario');
const accountFor = role => privateKeyToAccount(readFileSync(state + '/' + role, 'utf8').trim());
const buyer = accountFor('buyer');
const supplier = accountFor('supplier');
const client = createPublicClient({
  chain,
  transport: http('https://bsc-testnet.bnbchain.org', { timeout: 12000, retryCount: 0 }),
});
assert.equal(await client.getChainId(), 97);
const contract = compileSilentTerms();
const { abi } = contract;
const bytecode = '0x' + contract.evm.bytecode.object;
const block = await client.getBlock();
const deadline = block.timestamp + (scenario === 'expiry' ? 90n : 7200n);
const commitment = keccak256(encodeAbiParameters(
  [{ type: 'string' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }],
  ['SilentTerms QA ' + scenario, buyer.address, supplier.address, deadline],
));
const args = [buyer.address, supplier.address, commitment, deadline];
const data = encodeDeployData({ abi, bytecode, args });
const simulated = await client.call({ data, blockNumber: block.number });
assert(simulated.data && simulated.data !== '0x', 'Constructor simulation returned no bytecode');
const [buyerBalance, supplierBalance, gasPrice] = await Promise.all([
  client.getBalance({ address: buyer.address }),
  client.getBalance({ address: supplier.address }),
  client.getGasPrice(),
]);
console.log('BNB testnet constructor simulation passed at block', String(block.number));
console.log('Buyer:', formatEther(buyerBalance), 'tBNB; supplier:', formatEther(supplierBalance), 'tBNB.');

if (!process.argv.includes('--broadcast')) process.exit(0);
const journal = state + (scenario === 'match' ? '/deployment.json' : '/deployment-' + scenario + '.json');
let saved;
try { saved = JSON.parse(readFileSync(journal, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if (!saved) {
  assert(buyerBalance > 0n && supplierBalance > 0n, 'Both test accounts need testnet gas');
  const gas = await client.estimateGas({ account: buyer.address, data });
  assert(buyerBalance > gas * gasPrice, 'Buyer needs enough testnet gas to deploy and submit');
  const wallet = createWalletClient({ chain, account: buyer, transport: http('https://bsc-testnet.bnbchain.org') });
  const nonce = await client.getTransactionCount({ address: buyer.address, blockTag: 'pending' });
  const raw = await wallet.signTransaction({
    account: buyer, chain, type: 'legacy', data, gas, gasPrice, nonce,
  });
  saved = { hash: keccak256(raw), args: args.map(String) };
  writeFileSync(journal, JSON.stringify(saved), { flag: 'wx', mode: 0o600 });
  assert.equal(await client.sendRawTransaction({ serializedTransaction: raw }), saved.hash);
}
console.log('Testnet deployment transaction:', saved.hash);
const receipt = await client.waitForTransactionReceipt({ hash: saved.hash, timeout: 60000 });
assert.equal(receipt.status, 'success');
assert(receipt.contractAddress);
const address = receipt.contractAddress;
const fields = ['buyer', 'supplier', 'termsCommitment', 'deadline'];
const values = await Promise.all(fields.map(functionName => client.readContract({ address, abi, functionName })));
assert.deepEqual(values.map(v => String(v).toLowerCase()), saved.args.map(v => v.toLowerCase()));
console.log('Deployment verified:', address, 'block', String(receipt.blockNumber));
