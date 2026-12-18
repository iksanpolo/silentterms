import {
  createPublicClient, createWalletClient, custom, encodeDeployData, formatEther,
  getAddress, http, isAddress, parseAbi, zeroAddress, type Address, type EIP1193Provider,
  type Hash, type Hex,
} from 'viem';
import { bscTestnet as chain } from 'viem/chains';
import baseArtifact from './.generated/SilentTerms.json';
import settlementArtifact from './.generated/SilentTermsSettlement.json';
import {
  buildInviteUrl, computeTermsCommitment, normalizeInviteTerms, type InviteTerms,
} from './invite-terms';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

const rpc = 'https://bsc-testnet.bnbchain.org';
const publicClient = createPublicClient({ chain, transport: http(rpc) });

const baseAbi = parseAbi([
  'constructor(address payer, address vendor, address reviewer, bytes32 commitment, uint256 cutoff)',
  'function buyer() view returns (address)',
  'function supplier() view returns (address)',
  'function auditor() view returns (address)',
  'function termsCommitment() view returns (bytes32)',
  'function deadline() view returns (uint256)',
]);

const settlementAbi = parseAbi([
  'constructor(address payer, address vendor, address reviewer, address confidentialToken, uint64[4] payouts, bytes32 commitment, uint256 cutoff)',
  'function buyer() view returns (address)',
  'function supplier() view returns (address)',
  'function auditor() view returns (address)',
  'function token() view returns (address)',
  'function termsCommitment() view returns (bytes32)',
  'function deadline() view returns (uint256)',
]);

const cusdtAbi = parseAbi([
  'function setOperator(address operator, uint48 until)',
  'function isOperator(address holder, address spender) view returns (bool)',
]);

const buyerInput = document.querySelector<HTMLInputElement>('#buyer')!;
const supplierInput = document.querySelector<HTMLInputElement>('#supplier')!;
const auditorInput = document.querySelector<HTMLInputElement>('#auditor')!;
const refInput = document.querySelector<HTMLInputElement>('#invoice-ref')!;
const optionInputs = [
  document.querySelector<HTMLInputElement>('#opt-1')!,
  document.querySelector<HTMLInputElement>('#opt-2')!,
  document.querySelector<HTMLInputElement>('#opt-3')!,
  document.querySelector<HTMLInputElement>('#opt-4')!,
];
const enableSettlement = document.querySelector<HTMLInputElement>('#enable-settlement')!;
const settlementFields = document.querySelector<HTMLDivElement>('#settlement-fields')!;
const cusdtInput = document.querySelector<HTMLInputElement>('#cusdt-address')!;
const payoutInputs = [
  document.querySelector<HTMLInputElement>('#pay-1')!,
  document.querySelector<HTMLInputElement>('#pay-2')!,
  document.querySelector<HTMLInputElement>('#pay-3')!,
  document.querySelector<HTMLInputElement>('#pay-4')!,
];
const formInputs = [buyerInput, supplierInput, auditorInput, refInput, ...optionInputs, enableSettlement, cusdtInput, ...payoutInputs];

const network = document.querySelector<HTMLButtonElement>('#network')!;
const check = document.querySelector<HTMLButtonElement>('#check')!;
const deploy = document.querySelector<HTMLButtonElement>('#deploy')!;
const preflight = document.querySelector<HTMLOutputElement>('#preflight')!;
const transaction = document.querySelector<HTMLOutputElement>('#transaction')!;
const inviteBox = document.querySelector<HTMLDivElement>('#invite-box')!;
const inviteUrlInput = document.querySelector<HTMLInputElement>('#invite-url')!;
const copyInviteButton = document.querySelector<HTMLButtonElement>('#copy-invite')!;
const approveOperatorButton = document.querySelector<HTMLButtonElement>('#approve-operator')!;
const resetDeployButton = document.querySelector<HTMLButtonElement>('#reset-deploy')!;
const copyStatus = document.querySelector<HTMLOutputElement>('#copy-status')!;
const openTest = document.querySelector<HTMLAnchorElement>('#open-test')!;

const storageKey = 'silentterms-testnet-deploy-v4';

type BaseArgs = readonly [Address, Address, Address, Hex, bigint];
type SettlementArgs = readonly [Address, Address, Address, Address, readonly [bigint, bigint, bigint, bigint], Hex, bigint];

interface PreparedBase {
  mode: 'base';
  args: BaseArgs;
  terms: InviteTerms;
}

interface PreparedSettlement {
  mode: 'settlement';
  args: SettlementArgs;
  terms: InviteTerms;
}

type PreparedDeploy = PreparedBase | PreparedSettlement;

interface SavedDeploy {
  hash: Hash;
  mode: 'base' | 'settlement';
  terms: InviteTerms;
}

let prepared: PreparedDeploy | undefined;
let savedDeploy = readSavedDeploy();
let deployedContract: { address: Address; buyer: Address; token: Address; deadline: bigint } | undefined;

function readSavedDeploy(): SavedDeploy | undefined {
  const raw = sessionStorage.getItem(storageKey);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedDeploy>;
    if (
      typeof parsed.hash === 'string'
      && /^0x[0-9a-f]{64}$/i.test(parsed.hash)
      && (parsed.mode === 'base' || parsed.mode === 'settlement')
      && parsed.terms
    ) {
      return { hash: parsed.hash as Hash, mode: parsed.mode, terms: normalizeInviteTerms(parsed.terms) };
    }
  } catch {
    sessionStorage.removeItem(storageKey);
  }
  return undefined;
}

function accountFrom(input: HTMLInputElement, label = 'public 0x address'): Address {
  const value = input.value.trim();
  if (!isAddress(value) || getAddress(value) === zeroAddress) throw new Error(`Enter a valid ${label}.`);
  return getAddress(value);
}

function optionalAuditor(): Address {
  const value = auditorInput.value.trim();
  if (!value) return zeroAddress;
  if (!isAddress(value)) throw new Error('Invalid auditor address. Leave blank for no auditor.');
  return getAddress(value);
}

function readFormTerms(): InviteTerms {
  return normalizeInviteTerms({
    ref: refInput.value,
    options: optionInputs.map(input => input.value),
  });
}

function parsePayouts(): readonly [bigint, bigint, bigint, bigint] {
  const values = payoutInputs.map((input, idx) => {
    const raw = input.value.trim();
    if (!/^\d+(\.\d{1,6})?$/.test(raw)) {
      throw new Error(`Option ${idx + 1} payout must be a positive number (max 6 decimals).`);
    }
    const [whole, frac = ''] = raw.split('.');
    const scaled = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'));
    if (scaled <= 0n || scaled > 18_446_744_073_709_551_615n) {
      throw new Error(`Option ${idx + 1} payout exceeds uint64 range.`);
    }
    return scaled;
  });
  return [values[0], values[1], values[2], values[3]];
}

function walletClient() {
  if (!window.ethereum) throw new Error('Open this page in a browser with a Web3 wallet installed.');
  return createWalletClient({ chain, transport: custom(window.ethereum) });
}

function invalidate() {
  prepared = undefined;
  deploy.disabled = true;
  preflight.textContent = 'Re-run balance check and deploy simulation.';
}

function message(error: unknown) {
  return error instanceof Error ? error.message.split('\n')[0] : 'An unexpected error occurred.';
}

async function simulate(candidate: PreparedDeploy) {
  if (await publicClient.getChainId() !== chain.id) throw new Error('RPC is not connected to BNB Testnet (Chain ID 97).');
  const buyer = candidate.args[0];
  const supplier = candidate.args[1];
  const cutoff = candidate.mode === 'settlement' ? candidate.args[6] : candidate.args[4];

  const [block, buyerBalance, supplierBalance] = await Promise.all([
    publicClient.getBlock(),
    publicClient.getBalance({ address: buyer }),
    publicClient.getBalance({ address: supplier }),
  ]);
  if (block.timestamp >= cutoff) throw new Error('Deadline has already passed. Re-run preflight.');
  preflight.textContent = 'Buyer ' + formatEther(buyerBalance) + ' tBNB\nSupplier ' + formatEther(supplierBalance) + ' tBNB';
  if (buyerBalance === 0n || supplierBalance === 0n) throw new Error('Fund both accounts with tBNB before simulating.');

  const data = candidate.mode === 'settlement'
    ? encodeDeployData({ abi: settlementAbi, bytecode: settlementArtifact.bytecode as Hex, args: candidate.args })
    : encodeDeployData({ abi: baseAbi, bytecode: baseArtifact.bytecode as Hex, args: candidate.args });

  const [gas, gasPrice] = await Promise.all([
    publicClient.estimateGas({ account: buyer, data }),
    publicClient.getGasPrice(),
  ]);
  const estimate = gas * gasPrice;
  if (buyerBalance <= estimate) throw new Error('Buyer balance is insufficient for the estimated deploy gas.');
  const label = candidate.mode === 'settlement' ? 'SilentTermsSettlement (cUSDT ERC-7984)' : 'SilentTerms (matching only)';
  preflight.textContent += `\nMode: ${label}`;
  preflight.textContent += '\nEstimated deploy gas: ' + formatEther(estimate) + ' tBNB. Submission gas is separate.';
  preflight.textContent += '\nDeadline (UTC): ' + new Date(Number(cutoff) * 1000).toISOString();
}

async function verifyReceipt(tx: Hash, mode: 'base' | 'settlement', terms: InviteTerms) {
  transaction.textContent = 'Waiting for receipt · ' + tx;
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx, timeout: 60_000 });
  if (receipt.status !== 'success' || !receipt.contractAddress) {
    sessionStorage.removeItem(storageKey);
    savedDeploy = undefined;
    throw new Error('Deployment failed. Inspect transaction ' + tx + ' before retrying.');
  }
  const address = getAddress(receipt.contractAddress);
  const contract = { address, abi: mode === 'settlement' ? settlementAbi : baseAbi };
  const [buyer, , deadline] = await Promise.all([
    publicClient.readContract({ ...contract, functionName: 'buyer' }),
    publicClient.readContract({ ...contract, functionName: 'supplier' }),
    publicClient.readContract({ ...contract, functionName: 'deadline' }),
  ]);
  const token = mode === 'settlement'
    ? await publicClient.readContract({ address, abi: settlementAbi, functionName: 'token' })
    : zeroAddress;

  deployedContract = { address, buyer, token, deadline };
  transaction.textContent = 'Contract ' + address + '\nTransaction ' + receipt.transactionHash;

  const baseUrl = new URL('./testnet.html', window.location.href).toString();
  const inviteUrl = buildInviteUrl(baseUrl, address, terms);
  inviteUrlInput.value = inviteUrl;
  openTest.href = inviteUrl;
  approveOperatorButton.hidden = token === zeroAddress;
  copyStatus.textContent = token !== zeroAddress
    ? 'cUSDT settlement contract is live. Click "Approve contract as cUSDT operator" from the buyer account before finalization.'
    : '';
  inviteBox.hidden = false;
}

async function perform(target: HTMLOutputElement, operation: () => Promise<void>) {
  for (const control of [network, check, deploy, approveOperatorButton, ...formInputs]) control.disabled = true;
  try {
    await operation();
  } catch (error) {
    target.textContent = [target.textContent, message(error)].filter(Boolean).join('\n');
  } finally {
    for (const control of [network, check, approveOperatorButton, ...formInputs]) control.disabled = false;
    deploy.disabled = !prepared || Boolean(savedDeploy);
  }
}

enableSettlement.addEventListener('change', () => {
  settlementFields.hidden = !enableSettlement.checked;
  invalidate();
});

for (const input of formInputs) {
  if (input !== enableSettlement) input.addEventListener('input', invalidate);
}
window.ethereum?.on('accountsChanged', invalidate);
window.ethereum?.on('chainChanged', invalidate);

network.addEventListener('click', () => void perform(preflight, async () => {
  preflight.textContent = '';
  const wallet = walletClient();
  if (await wallet.getChainId() !== chain.id) {
    await wallet.addChain({
      chain: {
        ...chain,
        nativeCurrency: { name: 'Test BNB', symbol: 'tBNB', decimals: 18 },
        rpcUrls: { default: { http: [rpc] } },
      },
    });
    if (await wallet.getChainId() !== chain.id) await wallet.switchChain({ id: chain.id });
  }
  preflight.textContent = 'Wallet connected to BNB Smart Chain Testnet (97).';
}));

check.addEventListener('click', () => void perform(preflight, async () => {
  prepared = undefined;
  preflight.textContent = '';
  const buyer = accountFrom(buyerInput, 'buyer address');
  const supplier = accountFrom(supplierInput, 'supplier address');
  const auditor = optionalAuditor();
  if (buyer === supplier) throw new Error('Buyer and supplier must use different addresses.');
  if (auditor !== zeroAddress && (auditor === buyer || auditor === supplier)) {
    throw new Error('Auditor address must differ from both buyer and supplier.');
  }
  const terms = readFormTerms();
  const cutoff = (await publicClient.getBlock()).timestamp + 7200n;
  const commitment = computeTermsCommitment(terms, buyer, supplier, cutoff, auditor);

  let candidate: PreparedDeploy;
  if (enableSettlement.checked) {
    const token = accountFrom(cusdtInput, 'cUSDT token address');
    const payouts = parsePayouts();
    candidate = {
      mode: 'settlement',
      args: [buyer, supplier, auditor, token, payouts, commitment, cutoff],
      terms,
    };
  } else {
    candidate = {
      mode: 'base',
      args: [buyer, supplier, auditor, commitment, cutoff],
      terms,
    };
  }

  await simulate(candidate);
  prepared = candidate;
}));

deploy.addEventListener('click', () => void perform(transaction, async () => {
  const ready = prepared;
  if (!ready || savedDeploy) return;
  transaction.textContent = '';
  const wallet = walletClient();
  if (await wallet.getChainId() !== chain.id) throw new Error('Switch your wallet to BNB Testnet (97).');
  const [account] = await wallet.requestAddresses();
  if (!account || getAddress(account) !== ready.args[0]) throw new Error('Select the buyer account in your wallet.');
  await simulate(ready);
  const hash = ready.mode === 'settlement'
    ? await wallet.deployContract({ abi: settlementAbi, account, bytecode: settlementArtifact.bytecode as Hex, args: ready.args })
    : await wallet.deployContract({ abi: baseAbi, account, bytecode: baseArtifact.bytecode as Hex, args: ready.args });
  savedDeploy = { hash, mode: ready.mode, terms: ready.terms };
  sessionStorage.setItem(storageKey, JSON.stringify(savedDeploy));
  await verifyReceipt(hash, ready.mode, ready.terms);
}));

approveOperatorButton.addEventListener('click', () => void perform(copyStatus, async () => {
  if (!deployedContract || deployedContract.token === zeroAddress) return;
  copyStatus.textContent = '';
  const wallet = walletClient();
  if (await wallet.getChainId() !== chain.id) throw new Error('Switch your wallet to BNB Testnet (97).');
  const [account] = await wallet.requestAddresses();
  if (!account || getAddress(account) !== deployedContract.buyer) {
    throw new Error('Select the buyer account in your wallet to approve the cUSDT operator.');
  }
  const now = (await publicClient.getBlock()).timestamp;
  const base = now > deployedContract.deadline ? now : deployedContract.deadline;
  const until = Number(base + 86_400n);
  const txHash = await wallet.writeContract({
    address: deployedContract.token,
    abi: cusdtAbi,
    account,
    functionName: 'setOperator',
    args: [deployedContract.address, until],
  });
  copyStatus.textContent = 'Submitting cUSDT operator approval · ' + txHash;
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
  copyStatus.textContent = receipt.status === 'success'
    ? 'Contract approved as cUSDT operator: ' + txHash
    : 'Operator approval failed: ' + txHash;
}));

copyInviteButton.addEventListener('click', async () => {
  const url = inviteUrlInput.value;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    copyStatus.textContent = 'Invite link copied. Share it with your counterparty.';
  } catch {
    inviteUrlInput.focus();
    inviteUrlInput.select();
    copyStatus.textContent = 'Link selected. Press Ctrl+C / Cmd+C to copy.';
  }
});

resetDeployButton.addEventListener('click', () => {
  sessionStorage.removeItem(storageKey);
  savedDeploy = undefined;
  deployedContract = undefined;
  prepared = undefined;
  inviteBox.hidden = true;
  inviteUrlInput.value = '';
  transaction.textContent = '';
  copyStatus.textContent = '';
  preflight.textContent = 'Ready for a new invoice deployment. Run balance check and deploy simulation.';
  deploy.disabled = true;
});

if (savedDeploy) {
  void perform(transaction, () => verifyReceipt(savedDeploy!.hash, savedDeploy!.mode, savedDeploy!.terms));
}
