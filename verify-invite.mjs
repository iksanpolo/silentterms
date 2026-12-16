import assert from 'node:assert/strict';
import {
  buildInviteUrl,
  computeTermsCommitment,
  DEFAULT_INVITE_TERMS,
  normalizeInviteTerms,
  parseInviteSearch,
  verifyInviteCommitment,
} from './invite-terms.ts';

const instance = '0x4a74464b72aa36fcdb514652e14ca02d556ec6c5';
const buyer = '0x1111111111111111111111111111111111111111';
const supplier = '0x2222222222222222222222222222222222222222';
const deadline = 1_800_000_000n;

// 1. Roundtrip build & parse invite link
const urlString = buildInviteUrl('https://silentterms.example/testnet.html', instance, DEFAULT_INVITE_TERMS);
const parsed = parseInviteSearch(new URL(urlString).search);
assert.equal(parsed.malformedTerms, false);
assert.equal(parsed.instance?.toLowerCase(), instance.toLowerCase());
assert.deepEqual(parsed.terms, DEFAULT_INVITE_TERMS);

// 2. Commitment matches on-chain parameters
const commitment = computeTermsCommitment(DEFAULT_INVITE_TERMS, buyer, supplier, deadline);
assert.equal(verifyInviteCommitment(parsed.terms, buyer, supplier, deadline, commitment), true);

// 3. Tamper detection: altered discount option fails commitment check
const tamperedOptionUrl = new URL(urlString);
tamperedOptionUrl.searchParams.set('o2', '24 Dec 2026 · 9%');
const tamperedOption = parseInviteSearch(tamperedOptionUrl.search);
assert.equal(tamperedOption.malformedTerms, false);
assert.equal(verifyInviteCommitment(tamperedOption.terms, buyer, supplier, deadline, commitment), false);

// 4. Tamper detection: altered invoice ref fails commitment check
const tamperedRefUrl = new URL(urlString);
tamperedRefUrl.searchParams.set('ref', 'ST-999');
const tamperedRef = parseInviteSearch(tamperedRefUrl.search);
assert.equal(verifyInviteCommitment(tamperedRef.terms, buyer, supplier, deadline, commitment), false);

// 5. Tamper detection: different buyer, supplier, auditor, or deadline fails commitment check
const auditor = '0x4444444444444444444444444444444444444444';
const commitmentWithAuditor = computeTermsCommitment(DEFAULT_INVITE_TERMS, buyer, supplier, deadline, auditor);
assert.equal(verifyInviteCommitment(parsed.terms, buyer, supplier, deadline, commitmentWithAuditor, auditor), true);
assert.equal(verifyInviteCommitment(parsed.terms, buyer, supplier, deadline, commitmentWithAuditor), false);
assert.equal(verifyInviteCommitment(parsed.terms, '0x3333333333333333333333333333333333333333', supplier, deadline, commitment), false);
assert.equal(verifyInviteCommitment(parsed.terms, buyer, '0x3333333333333333333333333333333333333333', deadline, commitment), false);
assert.equal(verifyInviteCommitment(parsed.terms, buyer, supplier, deadline + 1n, commitment), false);

// 6. Legacy link (?instance=0x... only) stays valid without malformed flag
const legacy = parseInviteSearch(`?instance=${instance}`);
assert.equal(legacy.instance?.toLowerCase(), instance.toLowerCase());
assert.equal(legacy.terms, undefined);
assert.equal(legacy.malformedTerms, false);

// 7. Malformed/partial/duplicate invite URL is flagged
const partial = parseInviteSearch(`?instance=${instance}&ref=ST-001&o1=A&o2=B`);
assert.equal(partial.malformedTerms, true);
assert.equal(partial.terms, undefined);

const duplicateParam = parseInviteSearch(`?instance=${instance}&ref=ST-001&o1=A&o1=Z&o2=B&o3=C&o4=D`);
assert.equal(duplicateParam.malformedTerms, true);
assert.equal(duplicateParam.terms, undefined);

// 8. Delimiter-collision resistance (separate ABI fields, not '|' join)
const splitA = computeTermsCommitment(
  { ref: 'A|B', options: ['C', 'D', 'E', 'F'] },
  buyer,
  supplier,
  deadline,
);
const splitB = computeTermsCommitment(
  { ref: 'A', options: ['B|C', 'D', 'E', 'F'] },
  buyer,
  supplier,
  deadline,
);
assert.notEqual(splitA, splitB);

// 9. Input validation rejects empty ref/options and duplicate option labels
assert.throws(() => normalizeInviteTerms({ ref: '   ', options: ['a', 'b', 'c', 'd'] }));
assert.throws(() => normalizeInviteTerms({ ref: 'ST-1', options: ['a', '', 'c', 'd'] }));
assert.throws(() => normalizeInviteTerms({ ref: 'ST-1', options: ['a', 'A', 'c', 'd'] }));

console.log('Invite link QC passed: roundtrip, commitment match, tamper detection (option/ref/parties/deadline), delimiter-collision resistance, duplicate URL guard, legacy fallback, malformed URL guard, and input validation.');
