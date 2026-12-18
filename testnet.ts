import { ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import {
  createPublicClient, createWalletClient, custom, getAddress, http, isAddress, parseAbi, zeroAddress, zeroHash,
  type Address, type EIP1193Provider, type Hex,
} from 'viem';
import { bscTestnet as chain } from 'viem/chains';
import {
  buildInviteUrl, parseInviteSearch, verifyInviteCommitment, type InviteTerms,
} from './invite-terms';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

const abi = parseAbi([
  'function buyer() view returns (address)',
  'function supplier() view returns (address)',
  'function auditor() view returns (address)',
  'function token() view returns (address)',
  'function netPayouts(uint256) view returns (uint64)',
  'function termsCommitment() view returns (bytes32)',
  'function deadline() view returns (uint256)',
  'function finalized() view returns (bool)',
  'function submitted(address) view returns (bool)',
  'function result() view returns (bytes32)',
  'function dueAmount() view returns (bytes32)',
  'function settledAmount() view returns (bytes32)',
  'function submit(bytes32 input, bytes proof)',
  'function retrySettlement()',
]);

const cusdtAbi = parseAbi([
  'function setOperator(address operator, uint48 until)',
  'function isOperator(address holder, address spender) view returns (bool)',
  'function confidentialBalanceOf(address account) view returns (bytes32)',
]);

const publicClient = createPublicClient({ chain, transport: http('https://bsc-testnet.bnbchain.org') });
const addressInput = document.querySelector<HTMLInputElement>('#instance')!;
const actionStatus = document.querySelector<HTMLOutputElement>('#action-status')!;
const publicStatus = document.querySelector<HTMLOutputElement>('#public-status')!;
const copyInviteButton = document.querySelector<HTMLButtonElement>('#copy-invite')!;
const copyStatus = document.querySelector<HTMLOutputElement>('#copy-status')!;
const invitePanel = document.querySelector<HTMLElement>('#invite-panel')!;
const termsBadge = document.querySelector<HTMLDivElement>('#terms-badge')!;
const termsVerification = document.querySelector<HTMLOutputElement>('#terms-verification')!;
const termsSummary = document.querySelector<HTMLOutputElement>('#terms-summary')!;
const confirmWrap = document.querySelector<HTMLLabelElement>('#confirm-wrap')!;
const confirmTerms = document.querySelector<HTMLInputElement>('#confirm-terms')!;
const settlementPanel = document.querySelector<HTMLElement>('#settlement-panel')!;
const settlementMeta = document.querySelector<HTMLOutputElement>('#settlement-meta')!;
const settlementStatus = document.querySelector<HTMLOutputElement>('#settlement-status')!;
const optionLabels = [
  document.querySelector<HTMLSpanElement>('#opt-label-1')!,
  document.querySelector<HTMLSpanElement>('#opt-label-2')!,
  document.querySelector<HTMLSpanElement>('#opt-label-3')!,
  document.querySelector<HTMLSpanElement>('#opt-label-4')!,
];
const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-action]'));
const submitButton = document.querySelector<HTMLButtonElement>('button[data-action="submit"]')!;

const parsedInvite = parseInviteSearch(window.location.search);
let activeInviteTerms: InviteTerms | undefined = parsedInvite.terms;
let inviteBlocked = parsedInvite.malformedTerms;
let verifiedInviteUrl: string | undefined;
let generation = 0;

if (parsedInvite.instance) {
  addressInput.value = parsedInvite.instance;
}

function formatCUSDT(microUnits: bigint): string {
  const whole = microUnits / 1_000_000n;
  const frac = (microUnits % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

function setOptionLabels(
  options?: readonly [string, string, string, string],
  netPayouts?: readonly [bigint, bigint, bigint, bigint],
) {
  optionLabels.forEach((span, index) => {
    const base = options ? `Option ${index + 1}: ${options[index]}` : `Option ${index + 1}`;
    span.textContent = netPayouts
      ? `${base} — ${formatCUSDT(netPayouts[index])} cUSDT (on-chain)`
      : base;
  });
}

function renderMalformedInvite() {
  inviteBlocked = true;
  verifiedInviteUrl = undefined;
  copyInviteButton.hidden = true;
  confirmWrap.hidden = true;
  confirmTerms.checked = false;
  setOptionLabels(undefined);
  invitePanel.hidden = false;
  termsBadge.className = 'badge badge-warn';
  termsBadge.textContent = 'Incomplete invite link';
  termsVerification.textContent = 'WARNING: Invite link parameters are missing or malformed. Submission is blocked until you open an unmodified link.';
  termsSummary.textContent = '';
  submitButton.disabled = true;
}

function clearPrivateOutput() {
  generation += 1;
  actionStatus.textContent = '';
  settlementStatus.textContent = '';
  confirmTerms.checked = false;
  document.querySelectorAll<HTMLInputElement>('#choices input').forEach(input => { input.checked = false; });
}

function showInvoiceStatus(invoice: Awaited<ReturnType<typeof state>>) {
  const phase = invoice.finalized ? 'Finalized' : invoice.expired ? 'Expired' : 'Awaiting submissions';
  publicStatus.textContent = phase + ' · Deadline ' + new Date(Number(invoice.deadline) * 1000).toISOString();
  if (invoice.token !== zeroAddress) {
    settlementPanel.hidden = false;
    const payoutLine = invoice.netPayouts
      ? `\nOn-chain net payouts: Opt 1: ${formatCUSDT(invoice.netPayouts[0])} · Opt 2: ${formatCUSDT(invoice.netPayouts[1])} · Opt 3: ${formatCUSDT(invoice.netPayouts[2])} · Opt 4: ${formatCUSDT(invoice.netPayouts[3])} cUSDT`
      : '';
    settlementMeta.textContent = `cUSDT Token: ${invoice.token}\nBuyer cUSDT operator: ${invoice.operatorApproved ? 'Approved' : 'Not approved yet'}${payoutLine}`;
  } else {
    settlementPanel.hidden = true;
    settlementMeta.textContent = '';
    settlementStatus.textContent = '';
  }
}

function updateInvitePanel(address: Address, invoice: Awaited<ReturnType<typeof state>>) {
  if (parsedInvite.malformedTerms && parsedInvite.instance?.toLowerCase() === address.toLowerCase()) {
    renderMalformedInvite();
    return;
  }

  const sameAsUrlInstance = parsedInvite.instance?.toLowerCase() === address.toLowerCase();
  const terms = sameAsUrlInstance ? activeInviteTerms : undefined;

  if (!terms) {
    inviteBlocked = false;
    verifiedInviteUrl = undefined;
    copyInviteButton.hidden = true;
    confirmWrap.hidden = true;
    confirmTerms.checked = false;
    setOptionLabels(undefined, invoice.netPayouts);
    invitePanel.hidden = false;
    termsBadge.className = 'badge badge-info';
    termsBadge.textContent = 'Contract address only (no URL terms)';
    termsVerification.textContent = 'This link contains only the contract address. Make sure you and your counterparty use the same Option 1–4 schedule.';
    termsSummary.textContent = `Buyer: ${invoice.buyer}\nSupplier: ${invoice.supplier}\nAuditor: ${invoice.auditor === zeroAddress ? 'Not enabled' : invoice.auditor}`;
    submitButton.disabled = false;
    return;
  }

  const matches = verifyInviteCommitment(
    terms,
    invoice.buyer,
    invoice.supplier,
    invoice.deadline,
    invoice.termsCommitment,
    invoice.auditor,
  );
  invitePanel.hidden = false;

  if (!matches) {
    inviteBlocked = true;
    verifiedInviteUrl = undefined;
    copyInviteButton.hidden = true;
    confirmWrap.hidden = true;
    confirmTerms.checked = false;
    setOptionLabels(undefined);
    termsBadge.className = 'badge badge-warn';
    termsBadge.textContent = 'Invoice terms mismatch';
    termsVerification.textContent = 'Invoice details do not match the on-chain commitment. Do not proceed; request a fresh invite link directly from your counterparty.';
    termsSummary.textContent = `Link reference: ${terms.ref}\nOn-chain buyer: ${invoice.buyer}\nOn-chain supplier: ${invoice.supplier}\nOn-chain auditor: ${invoice.auditor === zeroAddress ? 'Not enabled' : invoice.auditor}`;
    submitButton.disabled = true;
    return;
  }

  inviteBlocked = false;
  setOptionLabels(terms.options, invoice.netPayouts);
  verifiedInviteUrl = buildInviteUrl(new URL('./testnet.html', window.location.href).toString(), address, terms);
  copyInviteButton.hidden = false;
  confirmWrap.hidden = false;
  termsBadge.className = 'badge badge-ok';
  termsBadge.textContent = 'Invoice terms verified on-chain';
  termsVerification.textContent = 'The invoice reference and all 4 options match the on-chain commitment.';
  termsSummary.textContent = `Invoice: ${terms.ref}\nBuyer: ${invoice.buyer}\nSupplier: ${invoice.supplier}\nAuditor: ${invoice.auditor === zeroAddress ? 'Not enabled' : invoice.auditor}`;
  submitButton.disabled = false;
}

window.ethereum?.on('accountsChanged', clearPrivateOutput);
window.ethereum?.on('chainChanged', clearPrivateOutput);
addressInput.addEventListener('input', () => {
  clearPrivateOutput();
  publicStatus.textContent = '';
  copyStatus.textContent = '';
  inviteBlocked = false;
  verifiedInviteUrl = undefined;
  copyInviteButton.hidden = true;
  invitePanel.hidden = true;
  settlementPanel.hidden = true;
  confirmWrap.hidden = true;
  confirmTerms.checked = false;
  setOptionLabels(undefined);
  submitButton.disabled = false;
});

copyInviteButton.addEventListener('click', async () => {
  if (!verifiedInviteUrl) return;
  try {
    await navigator.clipboard.writeText(verifiedInviteUrl);
    copyStatus.textContent = 'Verified invite link copied.';
  } catch {
    copyStatus.textContent = 'Automatic copy failed. Copy the URL from your browser address bar.';
  }
});

async function wallet() {
  if (!window.ethereum) throw new Error('Connect a Web3 browser wallet first.');
  const client = createWalletClient({ chain, transport: custom(window.ethereum) });
  if (await client.getChainId() !== chain.id) throw new Error('Switch your wallet to BNB Smart Chain Testnet (97).');
  const [account] = await client.requestAddresses();
  if (!account) throw new Error('Wallet did not expose an account.');
  return { client, account };
}

async function state(address: Address) {
  const contract = { address, abi };
  const [buyer, supplier, auditor, token, termsCommitment, deadline, finalized, block] = await Promise.all([
    publicClient.readContract({ ...contract, functionName: 'buyer' }),
    publicClient.readContract({ ...contract, functionName: 'supplier' }),
    publicClient.readContract({ ...contract, functionName: 'auditor' }).catch(() => zeroAddress),
    publicClient.readContract({ ...contract, functionName: 'token' }).catch(() => zeroAddress),
    publicClient.readContract({ ...contract, functionName: 'termsCommitment' }),
    publicClient.readContract({ ...contract, functionName: 'deadline' }),
    publicClient.readContract({ ...contract, functionName: 'finalized' }),
    publicClient.getBlock(),
  ]);
  const [operatorApproved, netPayouts] = token !== zeroAddress
    ? await Promise.all([
      publicClient.readContract({
        address: token,
        abi: cusdtAbi,
        functionName: 'isOperator',
        args: [buyer, address],
      }).catch(() => false),
      Promise.all([0n, 1n, 2n, 3n].map(idx => publicClient.readContract({
        ...contract,
        functionName: 'netPayouts',
        args: [idx],
      }))).then(values => [values[0], values[1], values[2], values[3]] as const).catch(() => undefined),
    ])
    : [false, undefined] as const;
  return {
    buyer,
    supplier,
    auditor,
    token,
    operatorApproved,
    netPayouts,
    termsCommitment: termsCommitment as Hex,
    deadline,
    finalized,
    expired: block.timestamp >= deadline,
  };
}

async function run(action: string | undefined) {
  const input = addressInput.value.trim();
  if (!isAddress(input)) throw new Error('Enter a valid BNB Testnet contract address.');
  const address = getAddress(input);
  const contract = { address, abi };
  const requestedGeneration = generation;
  if (await publicClient.getChainId() !== chain.id) throw new Error('RPC is not on BNB Testnet.');
  const invoice = await state(address);
  showInvoiceStatus(invoice);
  updateInvitePanel(address, invoice);
  if (action === 'read') return;

  const isSettlementAction = action === 'approve-operator' || action === 'retry-settlement' || action === 'decrypt-settlement';
  if (isSettlementAction && invoice.token === zeroAddress) {
    throw new Error('This instance is matching-only (no cUSDT settlement enabled).');
  }
  if ((action === 'decrypt' || action === 'retry-settlement' || action === 'decrypt-settlement') && !invoice.finalized) {
    throw new Error('This contract has not finalized an outcome yet.');
  }
  if (action === 'submit') {
    if (inviteBlocked) {
      throw new Error('Submission blocked: invite link details do not match the on-chain commitment.');
    }
    if (!confirmWrap.hidden && !confirmTerms.checked) {
      throw new Error('Check the box to confirm the invoice reference and 4 options first.');
    }
    if (invoice.finalized || invoice.expired) {
      throw new Error('This instance is no longer accepting submissions.');
    }
  }

  const { client, account } = await wallet();

  if (action === 'approve-operator') {
    if (account.toLowerCase() !== invoice.buyer.toLowerCase()) {
      throw new Error('Only the buyer account can approve the cUSDT operator.');
    }
    const now = (await publicClient.getBlock()).timestamp;
    const base = now > invoice.deadline ? now : invoice.deadline;
    const until = Number(base + 86_400n);
    const hash = await client.writeContract({
      address: invoice.token,
      abi: cusdtAbi,
      account,
      functionName: 'setOperator',
      args: [address, until],
    });
    if (generation === requestedGeneration) {
      settlementStatus.textContent = 'Submitting cUSDT operator approval: ' + hash;
    }
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (generation === requestedGeneration) {
      settlementStatus.textContent = (receipt.status === 'success' ? 'cUSDT operator approved: ' : 'Transaction failed: ') + hash;
    }
    showInvoiceStatus(await state(address));
    return;
  }

  if (action === 'retry-settlement') {
    if (account.toLowerCase() !== invoice.buyer.toLowerCase() && account.toLowerCase() !== invoice.supplier.toLowerCase()) {
      throw new Error('Only the buyer or supplier can call retrySettlement.');
    }
    const hash = await client.writeContract({
      ...contract,
      account,
      functionName: 'retrySettlement',
      args: [],
    });
    if (generation === requestedGeneration) {
      settlementStatus.textContent = 'Submitting retrySettlement: ' + hash;
    }
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (generation === requestedGeneration) {
      settlementStatus.textContent = (receipt.status === 'success'
        ? 'retrySettlement confirmed (protected against double-spend): '
        : 'retrySettlement failed: ') + hash;
    }
    showInvoiceStatus(await state(address));
    return;
  }

  const sdk = new ZamaSDK(createConfig({
    chains: [bscTestnet],
    publicClient,
    walletClient: client,
    relayers: { [chain.id]: web({ offloadEncrypt: true }) },
  }));

  if (action === 'decrypt-settlement') {
    const allowedReaders = [invoice.buyer, invoice.supplier, ...(invoice.auditor !== zeroAddress ? [invoice.auditor] : [])]
      .map(item => item.toLowerCase());
    const [dueHandle, settledHandle, balHandle] = await Promise.all([
      publicClient.readContract({ ...contract, functionName: 'dueAmount' }),
      publicClient.readContract({ ...contract, functionName: 'settledAmount' }),
      publicClient.readContract({ address: invoice.token, abi: cusdtAbi, functionName: 'confidentialBalanceOf', args: [account] }),
    ]);
    const requests: Array<{ encryptedValue: Hex; contractAddress: Address }> = [
      { encryptedValue: dueHandle as Hex, contractAddress: address },
      { encryptedValue: settledHandle as Hex, contractAddress: address },
    ];
    if (balHandle !== zeroHash) {
      requests.push({ encryptedValue: balHandle as Hex, contractAddress: invoice.token });
    }
    const values = await sdk.decryption.decryptValues(requests);
    if (!allowedReaders.includes(account.toLowerCase())) {
      throw new Error('QC failure: decryption service accepted an unauthorized observer wallet.');
    }
    const due = BigInt(values[dueHandle as Hex] as string | number | bigint);
    const settled = BigInt(values[settledHandle as Hex] as string | number | bigint);
    const balText = balHandle !== zeroHash
      ? `Connected wallet cUSDT balance: ${formatCUSDT(BigInt(values[balHandle as Hex] as string | number | bigint))} cUSDT`
      : 'Connected wallet cUSDT balance: 0 cUSDT';
    if (generation === requestedGeneration) {
      if (due === 0n) {
        settlementStatus.textContent = `No deal (0 cUSDT transferred).\n${balText}`;
      } else if (settled >= due) {
        settlementStatus.textContent = `Paid: ${formatCUSDT(settled)} cUSDT.\n${balText}`;
      } else {
        settlementStatus.textContent = `Unpaid (buyer had insufficient balance): due ${formatCUSDT(due)} cUSDT, settled ${formatCUSDT(settled)} cUSDT. Top up buyer cUSDT and click Retry settlement.\n${balText}`;
      }
    }
    return;
  }

  if (action === 'decrypt') {
    const handle = await publicClient.readContract({ ...contract, functionName: 'result' });
    if (handle === zeroHash) throw new Error('Encrypted result handle is not available yet.');
    const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: address }]);
    const rawResult = values[handle];
    const allowedReaders = [invoice.buyer, invoice.supplier, ...(invoice.auditor !== zeroAddress ? [invoice.auditor] : [])]
      .map(item => item.toLowerCase());
    if (!allowedReaders.includes(account.toLowerCase())) {
      throw new Error('QC failure: decryption service accepted an unauthorized observer wallet.');
    }
    if (typeof rawResult !== 'number' && typeof rawResult !== 'bigint') throw new Error('Decrypted result is not numeric.');
    const result = Number(rawResult);
    if (!Number.isInteger(result) || result < 0 || result > 4) throw new Error('Decrypted result is out of option range.');
    if (generation === requestedGeneration) {
      const label = verifiedInviteUrl && activeInviteTerms && result >= 1 && result <= 4
        ? `Option ${result} (${activeInviteTerms.options[result - 1]})`
        : String(result);
      actionStatus.textContent = result === 0 ? 'No agreement.' : 'Earliest mutual option: ' + label;
    }
    return;
  }

  if (account.toLowerCase() !== invoice.buyer.toLowerCase() && account.toLowerCase() !== invoice.supplier.toLowerCase()) {
    throw new Error('Connected account is neither the buyer nor the supplier for this instance.');
  }
  if (await publicClient.readContract({ ...contract, functionName: 'submitted', args: [account] })) {
    throw new Error('This account has already submitted its preferences.');
  }
  const checked = Array.from(document.querySelectorAll<HTMLInputElement>('#choices input:checked'));
  if (checked.length > 3) throw new Error('Select at most three options.');
  const mask = checked.reduce((value, option) => value | Number(option.value), 0);
  const { encryptedValues, inputProof } = await sdk.encrypt({
    values: [{ type: 'euint8', value: BigInt(mask) }],
    contractAddress: address,
    userAddress: account,
  });
  const encrypted = encryptedValues[0];
  if (!encrypted || encrypted === zeroHash) throw new Error('SDK did not return an encrypted handle.');
  const [activeAccount] = await client.getAddresses();
  if (generation !== requestedGeneration || activeAccount !== account || await client.getChainId() !== chain.id) {
    throw new Error('Account or network changed. Please start submission again.');
  }
  const hash = await client.writeContract({
    ...contract, account, functionName: 'submit', args: [encrypted, inputProof],
  });
  if (generation === requestedGeneration) {
    actionStatus.textContent = 'Submitted. Save tx hash for verification: ' + hash;
  }
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (generation === requestedGeneration) {
    actionStatus.textContent = (receipt.status === 'success' ? 'Submission confirmed: ' : 'Transaction failed: ') + hash;
  }
  showInvoiceStatus(await state(address));
}

async function triggerAction(action: string | undefined) {
  buttons.forEach(control => { control.disabled = true; });
  addressInput.disabled = true;
  const choices = document.querySelector<HTMLFieldSetElement>('#choices')!;
  choices.disabled = true;
  const requestedGeneration = generation;
  const targetOutput = (action === 'approve-operator' || action === 'retry-settlement' || action === 'decrypt-settlement')
    ? settlementStatus
    : actionStatus;
  targetOutput.textContent = '';
  try {
    await run(action);
  } catch (error) {
    if (generation === requestedGeneration) {
      const previous = targetOutput.textContent;
      const reason = error instanceof Error ? error.message.split('\n')[0] : 'Unknown error.';
      targetOutput.textContent = previous ? previous + ' · ' + reason : reason;
    }
  } finally {
    choices.disabled = false;
    addressInput.disabled = false;
    buttons.forEach(control => { control.disabled = false; });
    if (inviteBlocked) submitButton.disabled = true;
  }
}

for (const button of buttons) {
  button.addEventListener('click', () => void triggerAction(button.dataset.action));
}

if (parsedInvite.malformedTerms) {
  renderMalformedInvite();
}
if (parsedInvite.instance) {
  void triggerAction('read');
}
