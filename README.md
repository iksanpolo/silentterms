# SilentTerms

**Confidential B2B Match Vault & Private Early-Payment Settlement on BNB Smart Chain Testnet (Zama FHE).**

Built for the **BNB Chain Privacy Hackathon (Zama Track)** — designed around the core principle: **"Make confidentiality essential to the use case."**

- **Live Marketing Site:** [https://iksanpolo.github.io/silentterms/](https://iksanpolo.github.io/silentterms/)
- **Interactive Motion Simulator (no wallet required):** [https://iksanpolo.github.io/silentterms/SilentTerms-demo.html](https://iksanpolo.github.io/silentterms/SilentTerms-demo.html)
- **Create & Fund a Match Vault (with built-in test cUSDT faucet):** [https://iksanpolo.github.io/silentterms/setup-testnet.html](https://iksanpolo.github.io/silentterms/setup-testnet.html)
- **Live Testnet Deal Room (v2.0 Match Vault instance):** [https://iksanpolo.github.io/silentterms/testnet.html?instance=0xd0fa014833dd7f8d01e1070229a91518b100998a](https://iksanpolo.github.io/silentterms/testnet.html?instance=0xd0fa014833dd7f8d01e1070229a91518b100998a)

---

## Why Confidentiality Is Essential

In B2B early-payment discounting, wholesale price negotiation, and milestone-based trade, exposing acceptable fallback terms breaks the deal:
- On a **public blockchain**, revealing that a supplier accepts a 5% discount exposes cash-flow urgency to competitors and future buyers.
- On a **centralized platform**, a third-party operator sees every bid and margin across the market.

**SilentTerms Match Vault** evaluates both sides' encrypted option bitmasks directly inside a smart contract using **Zama FHE**, then executes confidential **ERC-7984-style test `cUSDT`** transfers (supplier payout + automatic buyer remainder return) in one atomic step.

## Three Real-World B2B Deal Patterns Supported

1. **Early-Payment Discounting (Dynamic Discounting):** Four early-pay tiers (e.g., 5% / 3% / 2% / 1% off a $10,000 invoice -> `9,500`–`9,900 cUSDT`). Buyer sets aside the highest option (`9,900 cUSDT`) as the vault cap; on match, the agreed payout goes to the supplier and the discount remainder returns automatically to the buyer.
2. **Sealed Price Tiers (Wholesale & High-Value B2B):** Four private price levels (e.g., `$42k / $45k / $48k / $50k`) without disclosing walk-away floors or ceilings.
3. **Milestone & Delivery Incentives:** Both sides privately select acceptable payout options across four agreed schedule tiers (e.g., `100% / 98% / 95% / 92%`). The vault selects the first shared option in the agreed order; it does not verify milestone completion.

*(Note: All three patterns use the same FHE matching engine. Candidate payout tiers and the vault cap are public parameters; each party's selected subset of acceptable options, the match result, and actual transfer amounts remain encrypted.)*

## Key Capabilities (`v3.1.0`)

1. **SilentTerms Match Vault (`SilentTermsEscrow.sol`)**: Buyer locks up to `escrowCap` encrypted `cUSDT` up front. Both match and no-match execute identical branchless ERC-7984 transfers (payout to supplier + return to buyer). Includes `refundExpired()` if the deadline passes without finalization.
2. **Check Locked Balance Privately (UI Decrypt)**: Authorized wallets (buyer, supplier, or named auditor) can privately decrypt `fundedAmount` via EIP-712 to inspect the balance currently held in the vault before submitting preferences. This is a private client-side check rather than an on-chain submission gate; the contract still checks the `escrowFunded` flag on `submit()`.
3. **One-Click Verifiable Invite Links (`invite-terms.ts`)**: Anchors invoice reference, four candidate options, parties, optional auditor, and deadline into a collision-resistant ABI `termsCommitment`. Tampered URLs are blocked client-side before signing.
4. **Selective Read-Only Compliance Auditor**: Optional auditor address bound at deployment can decrypt the final outcome and settlement amounts without submitting choices. Unauthorized observers are rejected with `NotEntitledError`.
5. **Self-Serve Testnet Faucet (`ConfidentialUSDT.sol`)**: Built-in `claimTestTokens()` (BNB Testnet Chain ID 97 only, 25,000 test cUSDT per click) so judges can run a complete end-to-end vault deal directly in the UI.

## Live BNB Smart Chain Testnet (Chain ID 97) Proofs

Full transaction log and verification details: [BNB Testnet Verification Report](docs/BNB-Testnet-Verification.md) · [Acceptance QA Specification](QA.md).

- **Match Vault v2.0 Receipt Parity (Chain ID 97, ERC-7984-style test cUSDT):**
  - Test `cUSDT` token (faucet): [`0x52dce08f…3fd6a8ad`](https://testnet.bscscan.com/address/0x52dce08fe67745f4861b72eee52c86ae3fd6a8ad)
  - Match finalization (`0xd0fa…998a`, 9,700 payout + 200 buyer return): [`0x7a1a71ff…1db8e771`](https://testnet.bscscan.com/tx/0x7a1a71ff3ca07a3d50f8b8d58b7ee76fbe23c39052b86f865d09086f1db8e771) — **87 event signatures (`topic0`), 356-byte calldata, 2,022,951 gas**
  - No-match finalization (`0x646b…8009`, 0 payout + 9,900 buyer return): [`0x18a59cb5…90c9b5a6`](https://testnet.bscscan.com/tx/0x18a59cb5da2ca01c061f16dfcc745bd55116a1bbb3de7017b9b74f1b90c9b5a6) — **87/87 matching `topic0` sequence, 356-byte calldata, 2,022,951 gas (0-gas delta on the tested pair)**
- **Matching-Only & Direct Settlement Proofs:**
  - Matching-only parity: [`0xbf2d3c43…8b08c7c`](https://testnet.bscscan.com/tx/0xbf2d3c43e884eab8385744b1e4983603b515d7001f66f5356009491a68b08c7c) vs [`0xf676db32…5d67141`](https://testnet.bscscan.com/tx/0xf676db3230a101ee285fc631ea0b3728e9621c39e6d99601fdb584bfe5d67141) (26/26 event signatures)
  - Selective auditor access: [`0x3e3ddd35…5425506b`](https://testnet.bscscan.com/address/0x3e3ddd35f0c093051ea07b9ab1ff57855425506b)
  - `retrySettlement()` recovery: [`0x9195ee96…35b444db1`](https://testnet.bscscan.com/address/0x9195ee96e91df5be3bae57ba9aa03ee35b444db1)

## Local Verification & Development

Requires Node.js 22+ and npm:

```sh
npm ci --ignore-scripts
npm test
npm run build:testnet
npm run dev:testnet
```

- `/index.html` — Dedicated marketing landing page with trust illustrations, hero motion diagram, visibility boundary, and testnet proof.
- `/SilentTerms-demo.html` — Wallet-free animated Match Vault simulator across all 3 B2B patterns with Simulated BscScan X-Ray and 1-click presets.
- `/setup-testnet.html` — Auto-calculating Base Deal Amount setup, test cUSDT faucet, Match Vault deployment, and verifiable invite link generator.
- `/testnet.html` — Live Deal Room with quick-load testnet vaults, private proof-of-funds decryption, Zama FHE submission, and outcome decryption.

## Security & Threat Model

SilentTerms is engineered around the Zama fhEVM security model and explicitly documents both its cryptographic guarantees and its testnet trade-offs:

| Security Control | Implementation in SilentTerms | What It Prevents |
|---|---|---|
| **Side-Channel Parity (Branchless Execution)** | Match and no-match run the exact same FHE logic and execute both `confidentialTransferFrom` calls (supplier payout + buyer return). | Prevents observers on BscScan from distinguishing an agreement from a disagreement via gas usage, calldata length, or event logs (`87/87` identical `topic0`, `356`-byte calldata, `0-gas delta` on tested BNB Testnet pair). |
| **Anti-Probing (Max-3 Bitmask Rule)** | `FHE.ne(mask, uint8(15))` silently zeroes a 4-of-4 bitmask (`0b1111`) inside FHE without reverting. | Stops a counterparty from selecting all 4 options to probe the other side's earliest acceptable discount. Across all 256 input pairs, at least two valid peer subsets remain consistent with any outcome. |
| **Strict FHE ACL & Reentrancy Guards** | `nonReentrant` on `fundEscrow()`, `submit()`, and `refundExpired()`; `FHE.fromExternal(input, proof)` requires non-empty input proofs; `FHE.allowThis` / `FHE.allow` strictly limited to `buyer`, `supplier`, and optional read-only `auditor`. | Prevents reentrancy, forged ciphertexts, and unauthorized handle decryption (`NotEntitledError` for outside observers). |
| **Invite Link Integrity (`termsCommitment`)** | Off-chain invoice reference, 4 options, parties, optional auditor, and deadline are hashed into an on-chain `bytes32` commitment verified client-side before signing. | Blocks tampered or spoofed invite links from tricking a counterparty into signing mismatched terms. |
| **Underfunded ERC-7984 Vault Trade-Off** | Because ERC-7984 transfers return encrypted `0` instead of reverting when balance is insufficient (to avoid leaking balances), a buyer with insufficient `cUSDT` could still set `escrowFunded = true`. On finalization, `canPay = FHE.ge(lockedFunds, due)` prevents overdraft (`toSupplier = 0`), but `finalized` becomes `true`. | **Mitigation:** The Deal Room includes **Check Locked Balance Privately (Decrypt)** so the supplier or auditor can verify `fundedAmount >= escrowCap` via EIP-712 *before* submitting choices. |
| **Public Metadata vs. Encrypted State** | Wallet addresses, 4 candidate payout tiers, vault cap, deadline, and funded/finalized flags are public; individual option subsets, match outcome, and actual transfer amounts stay FHE-encrypted. | Avoids overclaiming privacy while protecting commercially sensitive negotiation limits and settled amounts. |
| **Testnet Token & Mainnet Path** | `ConfidentialUSDT.sol` is an ERC-7984-style BNB Testnet (Chain ID 97) test token with an open faucet (`25,000` test cUSDT) and wrapping `euint64` arithmetic. | Clearly scoped to testnet demonstrations; mainnet production would adopt audited OpenZeppelin Confidential Contracts and formal security review. |

*(Technical note: The product brand is **SilentTerms Match Vault**. The already-deployed BNB Testnet v2.0 contract file retains the technical name `SilentTermsEscrow.sol` so existing on-chain parity receipts remain reproducible without redeploying.)*

## About & Builder

- **Builder:** **Ikhsan Nur Akbar**
- **Track:** BNB Chain Privacy Hackathon — Zama Track (*Confidential Onchain Finance*)
- **Repository:** [github.com/iksanpolo/silentterms](https://github.com/iksanpolo/silentterms)
- **Live Demo:** [iksanpolo.github.io/silentterms](https://iksanpolo.github.io/silentterms/)
