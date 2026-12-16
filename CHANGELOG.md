# Changelog

All notable changes to SilentTerms are documented in this file.

## [1.0.0] - 2026-12-16

First launch-ready release for the **BNB Chain Privacy Hackathon (Zama Track)**.

### Added
- **Confidential early-payment negotiation (`SilentTerms.sol`)**: Two-party encrypted bitmask matching (max-3-option rule) computing the earliest mutually accepted date/discount under Zama FHE with identical match vs. no-match public traces (26 FHE events, 356-byte calldata, 14-gas delta on BNB Testnet).
- **One-click invite links with on-chain commitment (`invite-terms.ts`)**: ABI-encoded `termsCommitment` binding invoice reference, 4 options, parties, optional auditor, and deadline; automatic URL tamper/duplicate detection and submission blocking.
- **Optional selective auditor access**: Read-only FHE decryption entitlement for a bound auditor/accountant address; write/submission blocked on-chain.
- **Confidential cUSDT (ERC-7984) settlement (`ConfidentialUSDT.sol`, `SilentTermsSettlement.sol`)**: Encrypted payout transfer on match and encrypted zero-transfer on no-match (63 identical FHE events), protected with `nonReentrant`, `FHE.ge` balance guard, and idempotent `retrySettlement()` for underfunded-buyer recovery.
- **Web interface (`index.html`, `SilentTerms-demo.html`, `setup-testnet.html`, `testnet.html`, `styles.css`)**: Full English institutional dark-mode UI with wallet-free interactive demo, "Who Can See What?" privacy matrix, live BNB Testnet parity table, cUSDT operator approval, and settlement decryption.
- **Verification suite & CI**: `verify.mjs`, `verify-demo.mjs`, `verify-invite.mjs`, `verify-bscscan-parity.mjs`, `verify-auditor-testnet.mjs`, `verify-settlement-testnet.mjs`, `verify-underfunded-retry.mjs`, and GitHub Actions CI.
