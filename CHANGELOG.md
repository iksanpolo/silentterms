# Changelog

All notable changes to SilentTerms are documented in this file.

## [3.1.0] - 2026-12-18

### Three Real-World Deal Patterns, Auto-Calculator UX & Private Proof-of-Funds
- **3 B2B Deal Templates + Base Amount Auto-Calculator (`setup-testnet.html`, `setup-testnet.ts`)**: Added one-click templates for **Early-Payment Discount**, **Sealed Price Tiers**, and **Milestone Incentive**, paired with a live **Total Invoice / Base Deal Amount** input that automatically recalculates all 4 options, payouts, and the live **Vault Cap** badge.
- **3-Pattern Animated Simulator + Auto-Play Presets (`SilentTerms-demo.html`)**: Added scenario switcher across all three real-world B2B patterns ($10k discount, $50k sealed price tiers, $20k milestone incentive) plus 1-click **Auto-Play Match** and **Auto-Play No-Match** buttons.
- **Check Locked Balance Privately & Quick-Load Finalized Vaults (`testnet.html`, `testnet.ts`)**: Added `Check Locked Balance Privately (Decrypt)` so authorized wallets can decrypt `fundedAmount` via EIP-712 before submitting preferences (distinguishing public `Funding recorded` status from private balance inspection), plus 1-click quick-load buttons for the finalized v2.0 BNB Testnet Match & No-Match vault examples.
- **Repository documentation sync (`README.md`, `docs/BNB-Testnet-Verification.md`)**: Updated to `v3.1.0` Match Vault branding with live GitHub Pages links and verified `87/87` topic0 parity proofs.

## [3.0.0] - 2026-12-18

### Complete Brand Separation, Dedicated Marketing Landing Page & Motion Simulator
- **SilentTerms Match Vault rebrand**: Replaced all user-facing "Escrow" / "Blind Escrow" terminology with **SilentTerms Match Vault** across `index.html`, `SilentTerms-demo.html`, `setup-testnet.html`, `testnet.html`, `setup-testnet.ts`, and `testnet.ts` while preserving full ABI compatibility with deployed BNB Testnet contracts.
- **Dedicated marketing landing page (`index.html`)**: Separated marketing from interactive tools. Added four custom editorial trust illustrations (`hero-vault-trust.jpg`, `auditor-peace-of-mind.jpg`, `privacy-shield-comfort.jpg`, `global-commerce-trust.jpg`), crisp inline SVG icons, authored hero sealed-match motion graphic, honest visibility breakdown, v2.0 testnet proof panel, and FAQ accordion.
- **Creative motion simulator (`SilentTerms-demo.html`)**: Separated into its own page with an animated **Match Vault Motion Stage** (rotating FHE rings, live encrypted packet beams, simultaneous payout + return settlement beams), interactive role tabs (`Supplier`, `Buyer`, `Auditor`, `Public Observer`), and live-flashing **Simulated BscScan X-Ray**.
- **Anti-slop craft**: Built with `impeccable`, `frontend-design`, and `ui-ux-pro-max` standards (zero ALL-CAPS eyebrows, zero gradient text, zero emoji icons, high-contrast institutional navy & emerald palette, `Plus Jakarta Sans` + `IBM Plex Mono`, full `prefers-reduced-motion` support).

## [2.0.0] - 2026-12-18

### Major Features ("Make Confidentiality Essential to the Use Case")
- **Full FHE Blind Escrow (`SilentTermsEscrow.sol`)**: Buyer locks encrypted `escrowCap` cUSDT into the contract up front (`fundEscrow()`). On second submission, the contract atomically releases the encrypted net payout to Supplier and refunds the discount remainder (or 100% on no-match) back to Buyer via two identical branchless ERC-7984 transfers — achieving **87/87 identical FHE events and 0-gas delta** (`2,022,951` vs `2,022,951`) on BNB Testnet. Includes `refundExpired()` if deadline passes without finalization.
- **Self-Serve Testnet Faucet (`ConfidentialUSDT.sol`)**: Added `claimTestTokens()` (BNB Testnet Chain 97 only, 25,000 test cUSDT per click) so judges and testers can mint cUSDT directly from the UI.
- **Escrow.com-Inspired Institutional Marketing UI (`styles.css`, `index.html`, `SilentTerms-demo.html`)**: Full-bleed navy hero with quick-start Blind Escrow calculator, trust proof strip, "Why Confidentiality Is Essential" breakdown, 5-step Blind Escrow flow, 6 global enterprise use-case cards, and centralized vs. ERC-20 vs. FHE Blind Escrow comparison table.
- **Live Split-Screen BscScan X-Ray Simulator**: Real-time public explorer view alongside Supplier/Buyer/Auditor/Observer controls proving zero margin/distress leakage.
- **Testnet Stepper, Wallet Role Auto-Detect & Faucet Bar (`setup-testnet.html/ts`, `testnet.html/ts`)**: 4-step live progress stepper, automatic role detection (`Buyer / Supplier / Auditor / Observer`), 3 deployment modes (`Blind Escrow`, `Direct Settlement`, `Matching Only`), and 1-click cUSDT faucet.

## [1.1.0] - 2026-12-18

### Security & Contract Hardening
- **`ConfidentialUSDT.sol`**: Reject self-transfers (`require(from != to, "Self-transfer")`) to prevent balance inflation if `confidentialTransferFrom(a, a, amount)` is called directly.
- **`SilentTermsSettlement.sol`**: Guard `submit()` with `token.isOperator(buyer, address(this))` so omitting or revoking operator approval never reverts or griefs finalization; `result` and `dueAmount` lock cleanly with `settledAmount = 0`, and payment completes via `retrySettlement()` once approved.

### Frontend & UX Improvements
- **`testnet.ts`**: Read and display verified on-chain `netPayouts[0..3]` next to Options 1–4 and in the settlement panel before counterparty confirmation.
- **`testnet.ts` & `setup-testnet.ts`**: Fix `setOperator` expiry calculation to `max(now, deadline) + 86400` so late `retrySettlement()` approvals never write a past timestamp.
- **`setup-testnet.html` & `setup-testnet.ts`**: Add **Deploy another invoice** button to reset `sessionStorage` without closing the tab.
- **`SilentTerms-demo.html` & `index.html`**: Add 3-step onboarding strip, **Auditor (Read-only)** view, and **Reset demo** button; expand `verify-demo.mjs` accordingly.
- **`package.json`**: Add `"type": "module"` to eliminate Node typeless-module warning.

## [1.0.0] - 2026-12-16

First launch-ready release for the **BNB Chain Privacy Hackathon (Zama Track)**.

### Added
- **Confidential early-payment negotiation (`SilentTerms.sol`)**: Two-party encrypted bitmask matching (max-3-option rule) computing the earliest mutually accepted date/discount under Zama FHE with identical match vs. no-match public traces (26 FHE events, 356-byte calldata, 14-gas delta on BNB Testnet).
- **One-click invite links with on-chain commitment (`invite-terms.ts`)**: ABI-encoded `termsCommitment` binding invoice reference, 4 options, parties, optional auditor, and deadline; automatic URL tamper/duplicate detection and submission blocking.
- **Optional selective auditor access**: Read-only FHE decryption entitlement for a bound auditor/accountant address; write/submission blocked on-chain.
- **Confidential cUSDT (ERC-7984) settlement (`ConfidentialUSDT.sol`, `SilentTermsSettlement.sol`)**: Encrypted payout transfer on match and encrypted zero-transfer on no-match (63 identical FHE events), protected with `nonReentrant`, `FHE.ge` balance guard, and idempotent `retrySettlement()` for underfunded-buyer recovery.
- **Web interface (`index.html`, `SilentTerms-demo.html`, `setup-testnet.html`, `testnet.html`, `styles.css`)**: Full English institutional dark-mode UI with wallet-free interactive demo, "Who Can See What?" privacy matrix, live BNB Testnet parity table, cUSDT operator approval, and settlement decryption.
- **Verification suite & CI**: `verify.mjs`, `verify-demo.mjs`, `verify-invite.mjs`, `verify-bscscan-parity.mjs`, `verify-auditor-testnet.mjs`, `verify-settlement-testnet.mjs`, `verify-underfunded-retry.mjs`, and GitHub Actions CI.
