# SilentTerms

**Confidential Early-Payment Invoice Negotiation & cUSDT (ERC-7984) Settlement on BNB Smart Chain Testnet (Zama FHE).**

Built for the **BNB Chain Privacy Hackathon (Zama Track)**.

SilentTerms lets a **buyer** and **supplier** negotiate early-payment discounts on an invoice without exposing their acceptable discount floor/ceiling to each other or to public observers. Both parties submit encrypted bitmasks over 4 mutually agreed date/discount options; the smart contract computes the earliest common option homomorphically under Zama FHE and optionally settles the net invoice payout in **confidential cUSDT (ERC-7984)** — executing an encrypted zero-transfer on no-match so public observers on BscScan cannot distinguish a deal from a no-deal.

## Key Capabilities

1. **One-click invite link with on-chain commitment (`invite-terms.ts`)**: The buyer locks the invoice reference, 4 date/discount options, parties, optional auditor, and deadline into a collision-resistant ABI `termsCommitment`. The supplier's browser automatically verifies URL parameters against the on-chain commitment and blocks submission if tampered.
2. **Match vs. no-match BscScan parity (`SilentTerms.sol`)**: Both outcomes execute the exact same FHE code path with zero reverts, identical calldata size (356 bytes), and 26 FHE events in identical order (14-gas delta from random zero bytes).
3. **Optional selective auditor access**: Both parties can bind a read-only auditor/accountant address at deployment. The auditor can decrypt only the final outcome (and settled amount) for bookkeeping and cannot submit preferences. Unauthorized observers are rejected with `NotEntitledError`.
4. **Confidential cUSDT (ERC-7984) settlement (`ConfidentialUSDT.sol`, `SilentTermsSettlement.sol`)**: Automatically transfers the encrypted net payout upon finalization (or encrypted 0 cUSDT on no-match, emitting 63 identical FHE events). Includes `nonReentrant`, `FHE.ge` balance guard, and idempotent `retrySettlement()` so an underfunded buyer can top up and complete payment later with zero double-spend risk.

## Live BNB Smart Chain Testnet (Chain ID 97) Proofs

Full transaction log and verification details: [BNB Testnet Verification Report](docs/BNB-Testnet-Verification.md) · [Acceptance QA Specification](QA.md).

- **Matching-only parity**:
  - Match (Option 2): [`0xbf2d3c43…8b08c7c`](https://testnet.bscscan.com/tx/0xbf2d3c43e884eab8385744b1e4983603b515d7001f66f5356009491a68b08c7c) — 26 FHE events, 735,218 gas
  - No-match (0): [`0xf676db32…5d67141`](https://testnet.bscscan.com/tx/0xf676db3230a101ee285fc631ea0b3728e9621c39e6d99601fdb584bfe5d67141) — 26 FHE events, 735,204 gas
- **Selective auditor access**:
  - Instance [`0x3e3ddd35…5425506b`](https://testnet.bscscan.com/address/0x3e3ddd35f0c093051ea07b9ab1ff57855425506b) — buyer, supplier, and auditor all decrypt Option 2; auditor `submit()` reverts; 4th wallet rejected with `NotEntitledError`.
- **Confidential cUSDT (ERC-7984) settlement parity**:
  - Token `cUSDT`: [`0xd7cfd91a…9e0a7e8a`](https://testnet.bscscan.com/address/0xd7cfd91af02a31ad9149bca4b2a2d28b9e0a7e8a)
  - Match (9,700 cUSDT): [`0x6b6d8cc7…5dfa2e`](https://testnet.bscscan.com/tx/0x6b6d8cc77bf63dd974a9c1359bff5f62a30c1b5f4ac2b08106fc7411575dfa2e) — 63 FHE events, 1,515,331 gas
  - No-match (0 cUSDT): [`0x2f742ee1…101af8`](https://testnet.bscscan.com/tx/0x2f742ee12ee65ede06c94567f644e5fb327d9e7208859204a6dea4547d101af8) — 63 FHE events, 1,515,319 gas
- **Underfunded -> top-up -> `retrySettlement()` recovery**:
  - Instance [`0x9195ee96…35b444db1`](https://testnet.bscscan.com/address/0x9195ee96e91df5be3bae57ba9aa03ee35b444db1) — finalized with 2,000 cUSDT balance (`due = 9,700`, `settled = 0`), topped up +8,000 cUSDT, `retrySettlement()` #1 settled 9,700 cUSDT, `retrySettlement()` #2 kept balances unchanged (0 double-spend).

## Local Verification & Development

Requires Node.js 22+ and npm:

```sh
npm ci --ignore-scripts
node verify.mjs
node verify-demo.mjs
node verify-invite.mjs
npm run build:testnet
```

Run the local web app with Vite:

```sh
npm run dev:testnet
```

- `/SilentTerms-demo.html` — Wallet-free interactive simulation + privacy matrix + BscScan parity table.
- `/setup-testnet.html` — Deploy `SilentTerms` or `SilentTermsSettlement` (cUSDT ERC-7984) on BNB Testnet and generate a verified one-click invite link.
- `/testnet.html` — Verify invite terms on-chain, encrypt and submit preferences via Zama SDK, approve cUSDT operator, decrypt outcome/balances, and trigger `retrySettlement()`.

## Privacy Model & Honest Trade-offs

- **Max-3-option rule**: Each party may select at most 3 of 4 options (4-option bitmask `0b1111` is silently zeroed on-chain without reverting). Across all 256 input pairs, at least two valid counterparty subsets always remain consistent with any outcome.
- **Inherent outcome inference**: If a buyer accepts Option 1 and Option 2, and the match is Option 2, the buyer can infer the supplier did not accept Option 1. SilentTerms explicitly discloses this in the UI ("Who can see what?") instead of over-claiming absolute secrecy.
- **Public metadata**: Contract address, buyer, supplier, optional auditor, deadline, and finalized flag are public on-chain; preferences, match/no-match result, and cUSDT amounts remain encrypted.
