# SilentTerms — Acceptance QA Specification

Acceptance test specification for confidential early-payment invoice negotiation. Run with sample invoices and test wallets only; never use real funds.

## Fixture and Rules

Use sample invoice `ST-001` with four ordered options: `A = 4 Jan 2027 / 4%`, `B = 8 Jan / 3%`, `C = 12 Jan / 2%`, `D = 18 Jan / 1%`. Each party privately selects a subset of at most 3 options (empty subset is valid). The contract computes the earliest mutually accepted option regardless of submission order. Once both parties submit, the outcome (match or no-match) is final for that invoice.

## Core Acceptance Cases

### QA-01 — Single Overlap
Buyer selects `{A, C}`; supplier selects `{B, C, D}`. Submit sequentially from two separate sessions. Passes if no result exists before the second submission, and afterward both parties decrypt only `C` (12 Jan / 2%) without seeing counterparty selections or overlap count.

### QA-02 — Multiple Overlaps (Order Independence)
Buyer selects `{A, B, D}`; supplier selects `{B, C, D}`. Run twice on fresh invoices with reversed submission order. Passes if both runs decrypt only `B` (8 Jan / 3%) and never expose `D`.

### QA-03 — No Overlap
Test `{A, B}` vs. `{C, D}`, and `{}` vs. `{A}` on separate invoices. Passes if both authorized parties decrypt "No agreement" (`0`), with no date, discount, or public distinction between the two no-match cases.

### QA-04 — Finalize Once & Replay Guard
After the first party submits, attempt to submit twice from the second party (including after reload) and attempt to overwrite after finalization. Passes if only the first submission succeeds, subsequent calls revert, and the finalized result handle remains unchanged.

### QA-05 — Selective Access Control (Auditor & Observer)
Verify that:
- Buyer, supplier, and optional bound auditor decrypt the exact same outcome.
- Optional auditor is rejected if attempting `submit()`.
- An unauthorized 4th wallet (observer) cannot submit and is rejected by Zama FHE ACL (`NotEntitledError`) on decryption.
- Match and no-match finalizing transactions emit identical FHE event counts and order on BscScan.

### QA-06 — Confidential cUSDT (ERC-7984) Settlement & Underfunded Recovery
Verify that:
- Match transfers the encrypted net payout and no-match executes an encrypted 0 transfer with identical FHE event count (63 events).
- When buyer cUSDT balance is insufficient at finalization, `dueAmount` records the agreed payout, `settledAmount` stays `0`, and no revert leaks the balance.
- After top-up, `retrySettlement()` transfers the exact due amount once; a second `retrySettlement()` call is a no-op with zero double-spend.

## Outcome Leakage & Disclosure Notes

- **Inherent inference**: If Option 2 wins and the buyer also selected Option 1, the buyer can infer the supplier rejected Option 1. Do not over-claim absolute secrecy; display the "Who can see what?" disclosure clearly in the UI.
- **One round per invoice**: Locking one finalized result per invoice (including no-match) prevents unilateral probing across repeated rounds.
- **Public metadata**: Contract addresses, deadlines, and finalized status are public on-chain; preferences, match/no-match outcomes, and cUSDT settlement amounts remain encrypted.
