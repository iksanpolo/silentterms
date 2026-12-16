import { encodeAbiParameters, getAddress, isAddress, keccak256, zeroAddress, type Address, type Hex } from 'viem';

export interface InviteTerms {
  ref: string;
  options: readonly [string, string, string, string];
}

export const DEFAULT_INVITE_TERMS: InviteTerms = {
  ref: 'ST-001',
  options: [
    '17 Dec 2026 · 5%',
    '24 Dec 2026 · 3%',
    '31 Dec 2026 · 2%',
    '16 Jan 2027 · 1%',
  ],
};

export function normalizeInviteTerms(input: { ref: string; options: readonly string[] }): InviteTerms {
  const ref = input.ref.trim();
  if (!ref || ref.length > 64) {
    throw new Error('Invoice reference is required (max 64 characters).');
  }
  if (input.options.length !== 4) {
    throw new Error('Exactly four date and discount options are required.');
  }
  const cleaned = input.options.map(option => option.trim());
  if (cleaned.some(option => !option || option.length > 80)) {
    throw new Error('Each option is required (max 80 characters).');
  }
  if (new Set(cleaned.map(option => option.toLowerCase())).size !== 4) {
    throw new Error('All four options must be distinct.');
  }
  return {
    ref,
    options: [cleaned[0], cleaned[1], cleaned[2], cleaned[3]],
  };
}

export function computeTermsCommitment(
  terms: InviteTerms,
  buyer: Address,
  supplier: Address,
  cutoff: bigint,
  auditor: Address = zeroAddress,
): Hex {
  const normalized = normalizeInviteTerms(terms);
  return keccak256(encodeAbiParameters(
    [
      { type: 'string' },
      { type: 'string' },
      { type: 'string' },
      { type: 'string' },
      { type: 'string' },
      { type: 'string' },
      { type: 'address' },
      { type: 'address' },
      { type: 'address' },
      { type: 'uint256' },
    ],
    [
      'SilentTerms:v1',
      normalized.ref,
      normalized.options[0],
      normalized.options[1],
      normalized.options[2],
      normalized.options[3],
      getAddress(buyer),
      getAddress(supplier),
      getAddress(auditor),
      cutoff,
    ],
  ));
}

export function buildInviteUrl(baseUrl: string, instance: Address, terms: InviteTerms): string {
  const normalized = normalizeInviteTerms(terms);
  const url = new URL(baseUrl);
  url.search = '';
  url.searchParams.set('instance', getAddress(instance));
  url.searchParams.set('ref', normalized.ref);
  normalized.options.forEach((option, index) => {
    url.searchParams.set(`o${index + 1}`, option);
  });
  return url.toString();
}

export interface ParsedInvite {
  instance?: Address;
  terms?: InviteTerms;
  malformedTerms: boolean;
}

export function parseInviteSearch(search: string): ParsedInvite {
  const params = new URLSearchParams(search);
  const keys = ['instance', 'ref', 'o1', 'o2', 'o3', 'o4'] as const;
  const hasDuplicate = keys.some(key => params.getAll(key).length > 1);

  const rawInstance = params.get('instance')?.trim();
  const instance = !hasDuplicate && rawInstance && isAddress(rawInstance) ? getAddress(rawInstance) : undefined;

  if (hasDuplicate) {
    return { instance, terms: undefined, malformedTerms: true };
  }

  const rawRef = params.get('ref');
  const rawOptions = [params.get('o1'), params.get('o2'), params.get('o3'), params.get('o4')];
  const anyTermParam = rawRef !== null || rawOptions.some(value => value !== null);

  if (!anyTermParam) {
    return { instance, terms: undefined, malformedTerms: false };
  }
  if (rawRef === null || rawOptions.some(value => value === null)) {
    return { instance, terms: undefined, malformedTerms: true };
  }
  try {
    const terms = normalizeInviteTerms({
      ref: rawRef,
      options: rawOptions as string[],
    });
    return { instance, terms, malformedTerms: false };
  } catch {
    return { instance, terms: undefined, malformedTerms: true };
  }
}

export function verifyInviteCommitment(
  terms: InviteTerms,
  buyer: Address,
  supplier: Address,
  deadline: bigint,
  onChainCommitment: Hex,
  auditor: Address = zeroAddress,
): boolean {
  const expected = computeTermsCommitment(terms, buyer, supplier, deadline, auditor);
  return expected.toLowerCase() === onChainCommitment.toLowerCase();
}
