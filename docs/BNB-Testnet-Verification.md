# SilentTerms · BNB Smart Chain Testnet Verification Report

All live on-chain verification runs below were executed on **BNB Smart Chain Testnet (Chain ID 97)** using Zama FHE (`@fhevm/solidity` + `@zama-fhe/sdk`).

## 1. Base Matching Contract & Access Control

- **Instance:** [`0x4a74464b72aa36fcdb514652e14ca02d556ec6c5`](https://testnet.bscscan.com/address/0x4a74464b72aa36fcdb514652e14ca02d556ec6c5) · [Deploy tx (block 148854613)](https://testnet.bscscan.com/tx/0x428746e8760234d6584f34e0cac9ebf8bd8cc5a6c323c86518a6da452c174c42)
- **Buyer submission (Options 1/2/3, block 148855159):** [`0x839b0fcc…fccacdb0`](https://testnet.bscscan.com/tx/0x839b0fcc9b53235b7bebac7795c30250e0c0f87c74ef98c93c3f1d96fccacdb0)
- **Supplier submission (Options 2/3, block 148855205):** [`0xbf2d3c43…8b08c7c`](https://testnet.bscscan.com/tx/0xbf2d3c43e884eab8385744b1e4983603b515d7001f66f5356009491a68b08c7c)
- **Decryption & ACL:** Both buyer and supplier decrypted **Option 2**. An unauthorized observer wallet was rejected with `NotEntitledError`. Duplicate submissions by buyer, supplier, or observer all reverted in read-only RPC simulation.

## 2. No-Match Case & Match vs. No-Match BscScan Parity

- **No-match instance (Supplier submits 3/4 first, Buyer submits 1/2):** [`0xd3facad9…24ceb83fe`](https://testnet.bscscan.com/address/0xd3facad9952e686bc5ed441deabc1f824ceb83fe) · [Deploy tx](https://testnet.bscscan.com/tx/0x527ae8bfe0a1b093bf867200c99794f3559e8b1f0a23eae3295adbc7aa142657)
- **Supplier tx (block 148857190):** [`0x347c60cf…79c6616e`](https://testnet.bscscan.com/tx/0x347c60cf968d64bab72d6884baa8f5bde85efe901e6127a70657244979c6616e)
- **Buyer finalizing tx (block 148857238):** [`0xf676db32…5d67141`](https://testnet.bscscan.com/tx/0xf676db3230a101ee285fc631ea0b3728e9621c39e6d99601fdb584bfe5d67141)
- **Decryption:** Both buyer and supplier decrypted `0` (No agreement); observer rejected with `NotEntitledError`.

Verified via `verify-bscscan-parity.mjs`:

| On-chain public signal | Match (Option 2) | No match (0) |
|---|---|---|
| Transaction status | `success` | `success` |
| Calldata size | `356 bytes` | `356 bytes` |
| FHE event count & order | 26 events (identical order) | 26 events (identical order) |
| Gas used | `735,218` | `735,204` (14-gas delta from random zero bytes) |
| `result()` value | Non-zero 32-byte encrypted handle | Non-zero 32-byte encrypted handle |

## 3. Optional Selective Auditor Access (Supplier-First)

- **Instance:** [`0x3e3ddd35…5425506b`](https://testnet.bscscan.com/address/0x3e3ddd35f0c093051ea07b9ab1ff57855425506b) · [Deploy tx (block 148859518)](https://testnet.bscscan.com/tx/0x3d689d8cef37fc7738064a1be558956e226804af399b91f7dc216fdb580226ae)
- **Bound auditor:** `0xf7814e9aeb89547c739609473d3Df9B4CeCdcEc9`
- **Supplier tx (first, block 148859568):** [`0xce055255…7cd129c5`](https://testnet.bscscan.com/tx/0xce055255bbd64b0158ee17104f6b78bc23a6b085da53de7874901db27cd129c5)
- **Buyer tx (second, block 148859611):** [`0x19691095…e884598`](https://testnet.bscscan.com/tx/0x1969109517d9559947ceb1f1af824f1fd519f5176c1618ad02757dc7fe884598)
- **Result:** Buyer, supplier, and auditor all decrypted **Option 2**; auditor `submit()` reverted; 4th wallet (observer) rejected with `NotEntitledError`.

## 4. Confidential cUSDT (ERC-7984) Settlement & Zero-Transfer Parity

Verified via `verify-settlement-testnet.mjs` using `ConfidentialUSDT.sol` and `SilentTermsSettlement.sol` (`nonReentrant` + `FHE.ge` balance guard):

- **cUSDT Token:** [`0xd7cfd91a…9e0a7e8a`](https://testnet.bscscan.com/address/0xd7cfd91af02a31ad9149bca4b2a2d28b9e0a7e8a) · [Deploy](https://testnet.bscscan.com/tx/0xc4ac9eba591d964b367fc9e10d36458806393a4c04e62d47529c495565df378f) · [Mint 10,000 cUSDT](https://testnet.bscscan.com/tx/0xf8bc1039bef511e75f80354fb146225cc9179fdf23e5dbfdcf49279858963f9a)
- **Match (Option 2 -> 9,700 cUSDT):** [Instance](https://testnet.bscscan.com/address/0x5ee0abccbb57a9166174dc057ee42e6e2c95b55d) · [Finalizing tx](https://testnet.bscscan.com/tx/0x6b6d8cc77bf63dd974a9c1359bff5f62a30c1b5f4ac2b08106fc7411575dfa2e) (**63 FHE events**, `1,515,331` gas). Buyer, supplier, and auditor decrypted `9,700 cUSDT`; observer rejected with `NotEntitledError`.
- **Anti-double-spend:** [`retrySettlement()` tx](https://testnet.bscscan.com/tx/0x6e38862ff7a61c6108598521d3c3faf83091997a8b5f28278c508d0126b204ce) kept balances unchanged at `300 cUSDT` (buyer) and `9,700 cUSDT` (supplier).
- **No-match (0 -> encrypted 0 cUSDT transfer):** [Instance](https://testnet.bscscan.com/address/0x95ca6109ea08c633dda3ad01cf82c5f3cbd404a8) · [Finalizing tx](https://testnet.bscscan.com/tx/0x2f742ee12ee65ede06c94567f644e5fb327d9e7208859204a6dea4547d101af8) (**63 FHE events in identical order**, `1,515,319` gas — 12-gas delta from random zero bytes).

## 5. Underfunded Buyer -> Top-Up -> `retrySettlement()` Recovery

Verified via `verify-underfunded-retry.mjs`:

- **cUSDT Token:** [`0x033bfee7…8ccf140`](https://testnet.bscscan.com/address/0x033bfee7e7605cf3161758ca94b7727628ccf140) · [Initial mint 2,000 cUSDT](https://testnet.bscscan.com/tx/0x9e3019f3a25583b102ca191dba8653ca09d7f7a5e7e0a275c3f3ea634c795b7b)
- **Settlement Instance:** [`0x9195ee96…b444db1`](https://testnet.bscscan.com/address/0x9195ee96e91df5be3bae57ba9aa03ee35b444db1) · [Operator approval](https://testnet.bscscan.com/tx/0x7d34123c1b5fb8a52b258d98e750fab92cda7b85c4f7055bf1711fa1ffa50afc)
- **Stage 1 (Underfunded: 2,000 < 9,700 cUSDT):** [Finalizing tx](https://testnet.bscscan.com/tx/0x55e64eae3274dedea4562dedc01e61ce0380b2378e59926814b422e4e55243b4) succeeded without reverting. Decrypted: Option `2`, `dueAmount = 9,700 cUSDT`, `settledAmount = 0 cUSDT`; buyer kept `2,000 cUSDT`, supplier `0 cUSDT`.
- **Stage 2 (Top-up +8,000 cUSDT & `retrySettlement()` #1):** [Top-up tx](https://testnet.bscscan.com/tx/0x7aa236ac681d7afdf248a040e61c9c07a79a8f28d36e70eb508c73150f564daf) · [`retrySettlement()` #1](https://testnet.bscscan.com/tx/0x4c6c9f7240fb5c8bc9c01bbd5a2cc73b4204af83c0fb89a0fa8646dbb9d73f32). Buyer, supplier, and auditor decrypted `settledAmount = 9,700 cUSDT`; balances updated to `300` / `9,700 cUSDT`.
- **Stage 3 (Anti-double-spend `retrySettlement()` #2 by supplier):** [`retrySettlement()` #2](https://testnet.bscscan.com/tx/0x826cf83e9e2a83d6464e733dcfc06a1b72b2745975f8b8f7d26a81f0af873f0c) kept balances unchanged at `300` / `9,700 cUSDT`; observer rejected with `NotEntitledError`.

## 6. Exact Deadline Cutoff Boundary

- **Deadline instance:** [`0x54cb1cd8…69854f5`](https://testnet.bscscan.com/address/0x54cb1cd88f4de9f775fb2d249a5e4cd5e69854f5) · [Deploy tx](https://testnet.bscscan.com/tx/0x7e7ea277d1031064429ca1799b43fb7429fa0fba6ec64e4cf8535c6591c2a7b5)
- Read-only simulation with identical Zama input proof succeeded on block `148856408` and reverted on block `148856409` (exact cutoff timestamp `2026-12-16T18:10:53Z`).

## 6. v1.1.0 Security Hardening Proof (2026-12-18)

Executed via [`verify-v11-hardening.mjs`](../verify-v11-hardening.mjs) on BNB Smart Chain Testnet (Chain ID 97):

- **Hardened `ConfidentialUSDT` (`0x45fc709230d9155525c60d41fa266d251d22c82b`):** Direct `confidentialTransferFrom(buyer, buyer, amount)` reverts with `"Self-transfer"`, preventing balance inflation.
- **Anti-griefing `SilentTermsSettlement` (`0x0df9f2c875b422ff3fa93fd39aab9e87c6e03610`):** Both buyer and supplier submitted encrypted bitmasks **without** prior `setOperator` approval. Finalization succeeded without reverting (`finalized = true`, `result = Option 2`, `dueAmount = 9,700 cUSDT`, `settledAmount = 0 cUSDT`).
- **Late operator approval + `retrySettlement()`:** After buyer called `setOperator` (`0x681a0c04b0beb05c2097cd32a87aff84d30a60fd350d36fbabdcaaadbf36e7eb`), supplier called `retrySettlement()` ([`0x19869d49…70cc8092`](https://testnet.bscscan.com/tx/0x19869d49eee0d953cb5c65fa35a18880c6b3075be3cad8c7babff04670cc8092)), settling `9,700 cUSDT` and updating supplier balance to `9,700 cUSDT`.

## 7. v2.0.0 Blind Escrow & Self-Serve Faucet Proof (2026-12-18)

Executed via [`verify-escrow-testnet.mjs`](../verify-escrow-testnet.mjs) on BNB Smart Chain Testnet (Chain ID 97):

- **v2.0 `ConfidentialUSDT` with Public Faucet (`0x52dce08fe67745f4861b72eee52c86ae3fd6a8ad`):** `claimTestTokens()` ([`0x6e39fedf…9ae9784f`](https://testnet.bscscan.com/tx/0x6e39fedf9d65b25c055a9f097ada5f7678723f47275764ada3d3e0f49ae9784f)) minted `25,000 cUSDT` confidentially.
- **Blind Escrow Match (`0xd0fa014833dd7f8d01e1070229a91518b100998a`):** Buyer locked `9,900 cUSDT` via `fundEscrow()` (`0x22116564…d4eb9919`). Finalizing tx ([`0x7a1a71ff…1db8e771`](https://testnet.bscscan.com/tx/0x7a1a71ff3ca07a3d50f8b8d58b7ee76fbe23c39052b86f865d09086f1db8e771)) emitted **87 FHE events** (`2,022,951` gas), settled **`9,700 cUSDT`** to supplier, and automatically refunded **`200 cUSDT`** to buyer. Auditor decrypted `9,700 cUSDT`; unauthorized observer rejected with `NotEntitledError`.
- **Blind Escrow No-Match (`0x646b86a0dd6008abf9d12317d9767cc58f778009`):** Buyer locked `9,900 cUSDT` via `fundEscrow()` (`0xe420fe4f…1f2a8d02`). Finalizing tx ([`0x18a59cb5…90c9b5a6`](https://testnet.bscscan.com/tx/0x18a59cb5da2ca01c061f16dfcc745bd55116a1bbb3de7017b9b74f1b90c9b5a6)) emitted **87 FHE events** (`2,022,951` gas — **0-gas delta**), settled **`0 cUSDT`** to supplier, and automatically refunded **`9,900 cUSDT` (100%)** to buyer.
