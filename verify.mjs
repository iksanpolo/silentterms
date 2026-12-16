import assert from 'node:assert/strict';
import solc from 'solc';
import { compileSilentTerms } from './compile-contract.mjs';

const contract = compileSilentTerms();
const constructor = contract.abi.find(entry => entry.type === 'constructor');
assert.deepEqual(constructor?.inputs.map(input => input.type), ['address', 'address', 'address', 'bytes32', 'uint256']);
const auditor = contract.abi.find(entry => entry.type === 'function' && entry.name === 'auditor');
assert.deepEqual(auditor?.outputs.map(value => value.type), ['address']);
const submit = contract.abi.find(entry => entry.type === 'function' && entry.name === 'submit');
const result = contract.abi.find(entry => entry.type === 'function' && entry.name === 'result');
assert.deepEqual(submit?.inputs.map(input => input.type), ['bytes32', 'bytes']);
assert.deepEqual(result?.outputs.map(value => value.type), ['bytes32']);
console.log('Compiled SilentTerms', solc.version());

// Plaintext reference only. This does not execute the compiled contract.
function choose(left, right) {
  const common = left & right;
  let selected = 0;
  for (let slot = 4; slot > 0; slot--) {
    if (common & (1 << (slot - 1))) selected = slot;
  }
  return selected;
}
let matches = 0;
for (let buyer = 0; buyer < 16; buyer++) {
  for (let supplier = 0; supplier < 16; supplier++) {
    const expected = [1, 2, 3, 4].find(slot => {
      const bit = 2 ** (slot - 1);
      return (buyer & bit) && (supplier & bit);
    }) ?? 0;
    assert.equal(choose(buyer, supplier), expected);
    assert.equal(choose(buyer | 240, supplier | 240), expected);
    if (expected) matches++;
  }
}
console.log('256 pairs checked:', matches, 'matched,', 256 - matches, 'no deal');

// Given my choices and our result, how many peer profiles remain possible?
function possiblePeers(myChoices, observedResult) {
  return Array.from({ length: 16 }, (_, index) => index)
    .filter(peer => choose(myChoices, peer) === observedResult);
}
assert.deepEqual(possiblePeers(7, 2), [2, 6, 10, 14]);
assert.deepEqual(possiblePeers(15, 0), [0]);
assert.deepEqual(possiblePeers(15, 4), [8]);
let fullyRevealing = 0;
for (let own = 0; own < 16; own++) {
  for (let peer = 0; peer < 16; peer++) {
    if (possiblePeers(own, choose(own, peer)).length === 1) fullyRevealing++;
  }
}
assert.equal(fullyRevealing, 2);
console.log('Exact peer inference possible in', fullyRevealing, 'ordered cases');

// Reference outcomes from the independent QA specification.
for (const [buyer, supplier, expected] of [[5, 14, 3], [11, 14, 2], [14, 11, 2], [3, 12, 0], [0, 1, 0]]) {
  assert.equal(choose(buyer, supplier), expected);
}
console.log('QA-01 to QA-03: reference outcomes verified only');

// The guarded policy maps a forbidden all-four selection to an empty set.
function guardedChoice(input) {
  const mask = input & 15;
  return mask === 15 ? 0 : mask;
}
const allowed = Array.from({ length: 15 }, (_, i) => i);
for (let left = 0; left < 16; left++) {
  for (let right = 0; right < 16; right++) {
    const a = guardedChoice(left);
    const b = guardedChoice(right);
    const result = choose(a, b);
    assert.equal(result, left === 15 || right === 15 ? 0 : choose(left, right));
    const candidates = allowed.filter(peer => choose(a, peer) === result);
    assert(candidates.length >= 2);
  }
}
console.log('Guarded model: 256 inputs checked, at least two possible peer sets per outcome');

for (const [mask, expected] of [[7, 2], [15, 0], [255, 0]]) {
  assert.equal(choose(guardedChoice(mask), guardedChoice(14)), expected);
  assert.equal(choose(guardedChoice(14), guardedChoice(mask)), expected);
}
console.log('Elma: input boundary cases verified in both orders, reference model only');
