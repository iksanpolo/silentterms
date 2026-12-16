import assert from 'node:assert/strict';
import { createPublicClient, http, parseAbi, zeroHash } from 'viem';
import { bscTestnet as chain } from 'viem/chains';

const client = createPublicClient({ chain, transport: http('https://bsc-testnet.bnbchain.org', { timeout: 15000 }) });
const abi = parseAbi([
  'function finalized() view returns (bool)',
  'function result() view returns (bytes32)',
]);

const CASES = [
  {
    label: 'Match (encrypted result = Option 2)',
    instance: '0x4a74464b72aa36fcdb514652e14ca02d556ec6c5',
    finalTx: '0xbf2d3c43e884eab8385744b1e4983603b515d7001f66f5356009491a68b08c7c',
  },
  {
    label: 'Tidak cocok (hasil terenkripsi = 0)',
    instance: '0xd3facad9952e686bc5ed441deabc1f824ceb83fe',
    finalTx: '0xf676db3230a101ee285fc631ea0b3728e9621c39e6d99601fdb584bfe5d67141',
  },
];

assert.equal(await client.getChainId(), 97);

const summaries = [];
for (const item of CASES) {
  const [receipt, tx, finalized, resultHandle] = await Promise.all([
    client.getTransactionReceipt({ hash: item.finalTx }),
    client.getTransaction({ hash: item.finalTx }),
    client.readContract({ address: item.instance, abi, functionName: 'finalized' }),
    client.readContract({ address: item.instance, abi, functionName: 'result' }),
  ]);

  assert.equal(receipt.status, 'success');
  assert.equal(finalized, true);
  assert.notEqual(resultHandle, zeroHash);

  const topics = receipt.logs.map(log => log.topics[0] ?? 'none');
  summaries.push({
    label: item.label,
    instance: item.instance,
    finalTx: item.finalTx,
    blockNumber: Number(receipt.blockNumber),
    status: receipt.status,
    gasUsed: Number(receipt.gasUsed),
    logCount: receipt.logs.length,
    topicSignatureHash: topics.join(','),
    calldataBytes: (tx.input.length - 2) / 2,
    resultHandle,
  });
}

const [matched, noMatch] = summaries;
assert.equal(matched.status, noMatch.status, 'Status transaksi harus sama');
assert.equal(matched.logCount, noMatch.logCount, 'Jumlah log/event on-chain harus identik');
assert.equal(matched.topicSignatureHash, noMatch.topicSignatureHash, 'Urutan event FHE on-chain harus identik');
assert.equal(matched.calldataBytes, noMatch.calldataBytes, 'Ukuran calldata harus sama');

const gasDelta = Math.abs(matched.gasUsed - noMatch.gasUsed);
console.log(JSON.stringify({
  chainId: 97,
  gasDelta,
  exactGasMatch: gasDelta === 0,
  cases: summaries.map(({ topicSignatureHash, ...rest }) => rest),
}, null, 2));
