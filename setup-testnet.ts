import {
  createPublicClient, createWalletClient, custom, encodeDeployData, formatEther,
  getAddress, http, isAddress, parseAbi, zeroAddress, type Address, type EIP1193Provider,
  type Hash, type Hex,
} from 'viem';
import { bscTestnet as chain } from 'viem/chains';
import baseArtifact from './.generated/SilentTerms.json';
import settlementArtifact from './.generated/SilentTermsSettlement.json';
import escrowArtifact from './.generated/SilentTermsEscrow.json';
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

const escrowAbi = parseAbi([
  'constructor(address payer, address vendor, address reviewer, address confidentialToken, uint64[4] payouts, bytes32 commitment, uint256 cutoff)',
  'function buyer() view returns (address)',
  'function supplier() view returns (address)',
  'function auditor() view returns (address)',
  'function token() view returns (address)',
  'function escrowCap() view returns (uint64)',
  'function escrowFunded() view returns (bool)',
  'function termsCommitment() view returns (bytes32)',
  'function deadline() view returns (uint256)',
  'function fundEscrow()',
]);

const cusdtAbi = parseAbi([
  'function claimTestTokens()',
  'function setOperator(address operator, uint48 until)',
  'function isOperator(address holder, address spender) view returns (bool)',
]);

type DeployMode = 'escrow' | 'settlement' | 'base';

const modeRadios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="deploy-mode"]'));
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
const settlementFields = document.querySelector<HTMLDivElement>('#settlement-fields')!;
const cusdtInput = document.querySelector<HTMLInputElement>('#cusdt-address')!;
const payoutInputs = [
  document.querySelector<HTMLInputElement>('#pay-1')!,
  document.querySelector<HTMLInputElement>('#pay-2')!,
  document.querySelector<HTMLInputElement>('#pay-3')!,
  document.querySelector<HTMLInputElement>('#pay-4')!,
];
const templateRadios = [...document.querySelectorAll<HTMLInputElement>('input[name="deal-template"]')];
const baseAmountInput = document.querySelector<HTMLInputElement>('#base-amount');
const applyTemplateBtn = document.querySelector<HTMLButtonElement>('#apply-template');
const vaultCapPreview = document.querySelector<HTMLElement>('#vault-cap-preview');
const templateExplainer = document.querySelector<HTMLElement>('#template-explainer');
const formInputs = [...modeRadios, ...templateRadios, ...(baseAmountInput ? [baseAmountInput] : []), buyerInput, supplierInput, auditorInput, refInput, ...optionInputs, cusdtInput, ...payoutInputs];

const connectWalletBtn = document.querySelector<HTMLButtonElement>('#connect-wallet')!;
const faucetBtn = document.querySelector<HTMLButtonElement>('#faucet-btn')!;
const walletAddressEl = document.querySelector<HTMLElement>('#wallet-address')!;
const faucetStatus = document.querySelector<HTMLOutputElement>('#faucet-status')!;
const network = document.querySelector<HTMLButtonElement>('#network')!;
const check = document.querySelector<HTMLButtonElement>('#check')!;
const deploy = document.querySelector<HTMLButtonElement>('#deploy')!;
const preflight = document.querySelector<HTMLOutputElement>('#preflight')!;
const transaction = document.querySelector<HTMLOutputElement>('#transaction')!;
const inviteBox = document.querySelector<HTMLDivElement>('#invite-box')!;
const inviteUrlInput = document.querySelector<HTMLInputElement>('#invite-url')!;
const copyInviteButton = document.querySelector<HTMLButtonElement>('#copy-invite')!;
const approveOperatorButton = document.querySelector<HTMLButtonElement>('#approve-operator')!;
const fundEscrowButton = document.querySelector<HTMLButtonElement>('#fund-escrow')!;
const resetDeployButton = document.querySelector<HTMLButtonElement>('#reset-deploy')!;
const copyStatus = document.querySelector<HTMLOutputElement>('#copy-status')!;
const openTest = document.querySelector<HTMLAnchorElement>('#open-test')!;

const stepEls = [
  document.querySelector<HTMLElement>('#step-1')!,
  document.querySelector<HTMLElement>('#step-2')!,
  document.querySelector<HTMLElement>('#step-3')!,
  document.querySelector<HTMLElement>('#step-4')!,
];

const storageKey = 'silentterms-testnet-deploy-v5';

type BaseArgs = readonly [Address, Address, Address, Hex, bigint];
type TokenArgs = readonly [Address, Address, Address, Address, readonly [bigint, bigint, bigint, bigint], Hex, bigint];

type PreparedDeploy =
  | { mode: 'base'; args: BaseArgs; terms: InviteTerms }
  | { mode: 'settlement' | 'escrow'; args: TokenArgs; terms: InviteTerms };

interface SavedDeploy {
  hash: Hash;
  mode: DeployMode;
  terms: InviteTerms;
}

let prepared: PreparedDeploy | undefined;
let savedDeploy = readSavedDeploy();
let deployedContract: { address: Address; mode: DeployMode; buyer: Address; token: Address; deadline: bigint } | undefined;

function setStepper(activeStep: number) {
  stepEls.forEach((el, idx) => {
    const stepNum = idx + 1;
    el.classList.toggle('done', stepNum < activeStep);
    el.classList.toggle('active', stepNum === activeStep);
  });
}

function selectedMode(): DeployMode {
  const checked = modeRadios.find(r => r.checked)?.value;
  return checked === 'settlement' || checked === 'base' ? checked : 'escrow';
}

type DealTemplate = 'discount' | 'price-tiers' | 'milestone';

const DEAL_TEMPLATES: Record<DealTemplate, {
  defaultBase: number;
  refPrefix: string;
  labels: readonly [string, string, string, string];
  ratios: readonly [number, number, number, number];
  explain: (base: number, cap: number, opt2: number) => string;
}> = {
  discount: {
    defaultBase: 10000,
    refPrefix: 'INV-DISC-001',
    labels: ['17 Dec 2026 · 5% discount', '24 Dec 2026 · 3% discount', '31 Dec 2026 · 2% discount', '16 Jan 2027 · 1% discount'],
    ratios: [0.95, 0.97, 0.98, 0.99],
    explain: (base, cap, opt2) =>
      `Early-Payment Discount on a ${base.toLocaleString()} cUSDT invoice: Buyer sets aside ${cap.toLocaleString()} cUSDT (highest option) in the Match Vault. If Option 2 (${opt2.toLocaleString()} cUSDT) matches, ${opt2.toLocaleString()} goes to supplier and ${(cap - opt2).toLocaleString()} returns automatically to buyer.`,
  },
  'price-tiers': {
    defaultBase: 50000,
    refPrefix: 'RFQ-PRICE-001',
    labels: ['Tier 1 · 84% of ask', 'Tier 2 · 90% of ask', 'Tier 3 · 96% of ask', 'Tier 4 · 100% of ask'],
    ratios: [0.84, 0.90, 0.96, 1.00],
    explain: (base, cap, opt2) =>
      `Sealed Price Tiers on a ${base.toLocaleString()} cUSDT wholesale or asset deal: Buyer locks ${cap.toLocaleString()} cUSDT ceiling. If both sides overlap at Tier 2 (${opt2.toLocaleString()} cUSDT), seller receives ${opt2.toLocaleString()} and buyer automatically receives ${(cap - opt2).toLocaleString()} back.`,
  },
  milestone: {
    defaultBase: 20000,
    refPrefix: 'MS-DELIV-001',
    labels: ['Early Delivery · 100%', 'On-Time Delivery · 98%', 'Grace Window · 95%', 'Extended Window · 92%'],
    ratios: [1.00, 0.98, 0.95, 0.92],
    explain: (base, cap, opt2) =>
      `Milestone Incentive on a ${base.toLocaleString()} cUSDT contract (target vault cap: ${cap.toLocaleString()} cUSDT): Both sides privately select acceptable payout options. The vault selects the first shared option in the agreed order—it does not verify milestone completion.`,
  },
};

function selectedTemplate(): DealTemplate {
  const checked = templateRadios.find(r => r.checked)?.value;
  return checked === 'price-tiers' || checked === 'milestone' ? checked : 'discount';
}

function updateVaultCapPreview() {
  if (!vaultCapPreview) return;
  const nums = payoutInputs.map(i => Number(i.value)).filter(n => Number.isFinite(n) && n > 0);
  const cap = nums.length ? Math.max(...nums) : 0;
  vaultCapPreview.textContent = cap > 0 ? `Vault Cap: ${cap.toLocaleString()} cUSDT` : 'Vault Cap: —';
}

function applyDealTemplate(useDefaultBase = false) {
  const tpl = DEAL_TEMPLATES[selectedTemplate()];
  if (baseAmountInput && (useDefaultBase || !Number(baseAmountInput.value))) {
    baseAmountInput.value = String(tpl.defaultBase);
  }
  const base = Math.max(10, Number(baseAmountInput?.value) || tpl.defaultBase);
  const payouts = tpl.ratios.map(r => Math.round(base * r * 100) / 100);
  const cap = Math.max(...payouts);

  optionInputs.forEach((input, idx) => { input.value = tpl.labels[idx]; });
  payoutInputs.forEach((input, idx) => { input.value = String(payouts[idx]); });
  if (refInput && (!refInput.value || refInput.value.startsWith('ST-') || refInput.value.startsWith('INV-') || refInput.value.startsWith('RFQ-') || refInput.value.startsWith('MS-'))) {
    refInput.value = tpl.refPrefix;
  }
  if (templateExplainer) {
    templateExplainer.textContent = tpl.explain(base, cap, payouts[1]);
  }
  updateVaultCapPreview();
}

templateRadios.forEach(r => r.addEventListener('change', () => applyDealTemplate(true)));
baseAmountInput?.addEventListener('input', () => applyDealTemplate(false));
applyTemplateBtn?.addEventListener('click', () => applyDealTemplate(false));
payoutInputs.forEach(i => i.addEventListener('input', updateVaultCapPreview));

function applyUrlPrefill() {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  if (mode === 'escrow' || mode === 'settlement' || mode === 'base') {
    modeRadios.forEach(r => { r.checked = r.value === mode; });
  }
  const tpl = params.get('template');
  if (tpl === 'discount' || tpl === 'price-tiers' || tpl === 'milestone') {
    templateRadios.forEach(r => { r.checked = r.value === tpl; });
    applyDealTemplate(true);
  }
  const amount = Number(params.get('amount'));
  if (Number.isFinite(amount) && amount > 0 && baseAmountInput) {
    baseAmountInput.value = String(amount);
    applyDealTemplate(false);
  }
  updateVaultCapPreview();
  settlementFields.hidden = selectedMode() === 'base';
}

function readSavedDeploy(): SavedDeploy | undefined {
  const raw = sessionStorage.getItem(storageKey);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedDeploy>;
    if (
      typeof parsed.hash === 'string'
      && /^0x[0-9a-f]{64}$/i.test(parsed.hash)
      && (parsed.mode === 'base' || parsed.mode === 'settlement' || parsed.mode === 'escrow')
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
  if (!deployedContract) setStepper(1);
}

function message(error: unknown) {
  return error instanceof Error ? error.message.split('\n')[0] : 'An unexpected error occurred.';
}

async function simulate(candidate: PreparedDeploy) {
  if (await publicClient.getChainId() !== chain.id) throw new Error('RPC is not connected to BNB Testnet (Chain ID 97).');
  const buyer = candidate.args[0];
  const supplier = candidate.args[1];
  const cutoff = candidate.mode === 'base' ? candidate.args[4] : candidate.args[6];

  const [block, buyerBalance, supplierBalance] = await Promise.all([
    publicClient.getBlock(),
    publicClient.getBalance({ address: buyer }),
    publicClient.getBalance({ address: supplier }),
  ]);
  if (block.timestamp >= cutoff) throw new Error('Deadline has already passed. Re-run preflight.');
  preflight.textContent = 'Buyer ' + formatEther(buyerBalance) + ' tBNB\nSupplier ' + formatEther(supplierBalance) + ' tBNB';
  if (buyerBalance === 0n || supplierBalance === 0n) throw new Error('Fund both accounts with tBNB before simulating.');

  const data = candidate.mode === 'base'
    ? encodeDeployData({ abi: baseAbi, bytecode: baseArtifact.bytecode as Hex, args: candidate.args })
    : candidate.mode === 'escrow'
      ? encodeDeployData({ abi: escrowAbi, bytecode: escrowArtifact.bytecode as Hex, args: candidate.args })
      : encodeDeployData({ abi: settlementAbi, bytecode: settlementArtifact.bytecode as Hex, args: candidate.args });

  const [gas, gasPrice] = await Promise.all([
    publicClient.estimateGas({ account: buyer, data }),
    publicClient.getGasPrice(),
  ]);
  const estimate = gas * gasPrice;
  if (buyerBalance <= estimate) throw new Error('Buyer balance is insufficient for the estimated deploy gas.');
  const label = candidate.mode === 'escrow'
    ? 'SilentTerms Match Vault (Lock cUSDT + Automatic Return)'
    : candidate.mode === 'settlement'
      ? 'SilentTermsSettlement (Direct cUSDT ERC-7984)'
      : 'SilentTerms (Matching Only)';
  preflight.textContent += `\nMode: ${label}`;
  preflight.textContent += '\nEstimated deploy gas: ' + formatEther(estimate) + ' tBNB. Submission gas is separate.';
  preflight.textContent += '\nDeadline (UTC): ' + new Date(Number(cutoff) * 1000).toISOString();
}

async function verifyReceipt(tx: Hash, mode: DeployMode, terms: InviteTerms) {
  transaction.textContent = 'Waiting for receipt · ' + tx;
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx, timeout: 60_000 });
  if (receipt.status !== 'success' || !receipt.contractAddress) {
    sessionStorage.removeItem(storageKey);
    savedDeploy = undefined;
    throw new Error('Deployment failed. Inspect transaction ' + tx + ' before retrying.');
  }
  const address = getAddress(receipt.contractAddress);
  const readAbi = mode === 'escrow' ? escrowAbi : mode === 'settlement' ? settlementAbi : baseAbi;
  const [buyer, , deadline] = await Promise.all([
    publicClient.readContract({ address, abi: readAbi, functionName: 'buyer' }),
    publicClient.readContract({ address, abi: readAbi, functionName: 'supplier' }),
    publicClient.readContract({ address, abi: readAbi, functionName: 'deadline' }),
  ]);
  const token = mode === 'base'
    ? zeroAddress
    : await publicClient.readContract({ address, abi: settlementAbi, functionName: 'token' });

  deployedContract = { address, mode, buyer, token, deadline };
  transaction.textContent = 'Contract ' + address + '\nTransaction ' + receipt.transactionHash;

  const baseUrl = new URL('./testnet.html', window.location.href).toString();
  const inviteUrl = buildInviteUrl(baseUrl, address, terms);
  inviteUrlInput.value = inviteUrl;
  openTest.href = inviteUrl;
  approveOperatorButton.hidden = token === zeroAddress;
  fundEscrowButton.hidden = mode !== 'escrow';
  copyStatus.textContent = mode === 'escrow'
    ? 'Match Vault deployed. Next: (1) Approve cUSDT operator, (2) Lock cUSDT in Match Vault, then share the invite link.'
    : mode === 'settlement'
      ? 'cUSDT settlement contract is live. Click "Approve cUSDT operator" from the buyer account before finalization.'
      : 'Matching contract deployed. Share the verified invite link with your counterparty.';
  inviteBox.hidden = false;
  setStepper(token === zeroAddress ? 4 : 3);
}

async function perform(target: HTMLOutputElement, operation: () => Promise<void>) {
  const controls = [connectWalletBtn, faucetBtn, network, check, deploy, approveOperatorButton, fundEscrowButton, ...formInputs];
  for (const control of controls) control.disabled = true;
  try {
    await operation();
  } catch (error) {
    target.textContent = [target.textContent, message(error)].filter(Boolean).join('\n');
  } finally {
    for (const control of controls) control.disabled = false;
    deploy.disabled = !prepared || Boolean(savedDeploy);
  }
}

modeRadios.forEach(radio => radio.addEventListener('change', () => {
  settlementFields.hidden = selectedMode() === 'base';
  invalidate();
}));

for (const input of formInputs) {
  if (!modeRadios.includes(input)) input.addEventListener('input', invalidate);
}
window.ethereum?.on('accountsChanged', invalidate);
window.ethereum?.on('chainChanged', invalidate);

connectWalletBtn.addEventListener('click', () => void perform(faucetStatus, async () => {
  faucetStatus.textContent = '';
  const wallet = walletClient();
  const [account] = await wallet.requestAddresses();
  if (!account) throw new Error('Wallet did not return an account.');
  const addr = getAddress(account);
  walletAddressEl.textContent = `Wallet: ${addr.slice(0, 6)}…${addr.slice(-4)}`;
  if (!buyerInput.value.trim()) buyerInput.value = addr;
}));

faucetBtn.addEventListener('click', () => void perform(faucetStatus, async () => {
  faucetStatus.textContent = '';
  const token = accountFrom(cusdtInput, 'cUSDT token address');
  const wallet = walletClient();
  if (await wallet.getChainId() !== chain.id) throw new Error('Switch your wallet to BNB Testnet (97) first.');
  const [account] = await wallet.requestAddresses();
  if (!account) throw new Error('Connect a wallet first.');
  const hash = await wallet.writeContract({
    address: token,
    abi: cusdtAbi,
    account,
    functionName: 'claimTestTokens',
    args: [],
  });
  faucetStatus.textContent = 'Minting 25,000 test cUSDT via faucet · ' + hash;
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
  faucetStatus.textContent = receipt.status === 'success'
    ? 'Minted 25,000 confidential test cUSDT to ' + getAddress(account) + ' · ' + hash
    : 'Faucet mint failed: ' + hash;
}));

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
  const mode = selectedMode();

  let candidate: PreparedDeploy;
  if (mode === 'base') {
    candidate = { mode: 'base', args: [buyer, supplier, auditor, commitment, cutoff], terms };
  } else {
    const token = accountFrom(cusdtInput, 'cUSDT token address');
    const payouts = parsePayouts();
    candidate = { mode, args: [buyer, supplier, auditor, token, payouts, commitment, cutoff], terms };
  }

  await simulate(candidate);
  prepared = candidate;
  setStepper(2);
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
  const hash = ready.mode === 'base'
    ? await wallet.deployContract({ abi: baseAbi, account, bytecode: baseArtifact.bytecode as Hex, args: ready.args })
    : ready.mode === 'escrow'
      ? await wallet.deployContract({ abi: escrowAbi, account, bytecode: escrowArtifact.bytecode as Hex, args: ready.args })
      : await wallet.deployContract({ abi: settlementAbi, account, bytecode: settlementArtifact.bytecode as Hex, args: ready.args });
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
  if (receipt.status === 'success' && deployedContract.mode === 'settlement') setStepper(4);
}));

fundEscrowButton.addEventListener('click', () => void perform(copyStatus, async () => {
  if (!deployedContract || deployedContract.mode !== 'escrow') return;
  copyStatus.textContent = '';
  const wallet = walletClient();
  if (await wallet.getChainId() !== chain.id) throw new Error('Switch your wallet to BNB Testnet (97).');
  const [account] = await wallet.requestAddresses();
  if (!account || getAddress(account) !== deployedContract.buyer) {
    throw new Error('Select the buyer account in your wallet to lock cUSDT in the Match Vault.');
  }
  const txHash = await wallet.writeContract({
    address: deployedContract.address,
    abi: escrowAbi,
    account,
    functionName: 'fundEscrow',
    args: [],
  });
  copyStatus.textContent = 'Locking encrypted cUSDT into Match Vault · ' + txHash;
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
  copyStatus.textContent = receipt.status === 'success'
    ? 'Match Vault funded & locked! Share the invite link with your supplier: ' + txHash
    : 'Match Vault funding failed: ' + txHash;
  if (receipt.status === 'success') setStepper(4);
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
  setStepper(1);
});

applyUrlPrefill();
if (savedDeploy) {
  void perform(transaction, () => verifyReceipt(savedDeploy!.hash, savedDeploy!.mode, savedDeploy!.terms));
}
