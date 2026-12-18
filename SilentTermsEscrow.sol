// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {IERC7984} from "./ConfidentialUSDT.sol";

/// SilentTerms Blind Escrow (ERC-7984 cUSDT):
/// 1. Buyer locks maxPayout cUSDT into this contract up front via fundEscrow(), proving funds exist before negotiation.
/// 2. Buyer and Supplier submit encrypted bitmasks (max 3 of 4 options).
/// 3. On second submission, the contract homomorphically computes the earliest mutual option, atomically releases
///    the encrypted net payout to Supplier, and refunds the remainder (or 100% on no-match) back to Buyer.
/// 4. Both match and no-match execute identical branchless FHE transfers (supplier + buyer refund) for BscScan parity.
/// 5. If the deadline passes without finalization, Buyer reclaims 100% of locked escrow via refundExpired().
contract SilentTermsEscrow {
    address public immutable buyer;
    address public immutable supplier;
    address public immutable auditor;
    IERC7984 public immutable token;
    bytes32 public immutable termsCommitment;
    uint256 public immutable deadline;
    uint64[4] public netPayouts;
    uint64 public immutable escrowCap;

    mapping(address => bool) public submitted;
    euint8 private firstChoice;
    euint8 public result;
    euint64 public dueAmount;
    euint64 public fundedAmount;
    euint64 public settledAmount;
    euint64 public refundedAmount;
    bool public escrowFunded;
    bool public finalized;
    bool public expiredRefunded;
    bool private locked;

    modifier nonReentrant() {
        require(!locked, "Reentrancy");
        locked = true;
        _;
        locked = false;
    }

    constructor(
        address payer,
        address vendor,
        address reviewer,
        address confidentialToken,
        uint64[4] memory payouts,
        bytes32 commitment,
        uint256 cutoff
    ) {
        require(block.chainid == 97);
        CoprocessorConfig memory config = CoprocessorConfig({
            ACLAddress: 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36,
            CoprocessorAddress: 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08,
            KMSVerifierAddress: 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB
        });
        require(payer != address(0) && vendor != address(0) && payer != vendor);
        require(reviewer != payer && reviewer != vendor);
        require(confidentialToken != address(0) && confidentialToken.code.length > 0);
        require(commitment != bytes32(0) && cutoff > block.timestamp);
        require(payouts[0] > 0 && payouts[1] > 0 && payouts[2] > 0 && payouts[3] > 0);
        require(config.ACLAddress.code.length > 0 && config.CoprocessorAddress.code.length > 0
            && config.KMSVerifierAddress.code.length > 0);

        FHE.setCoprocessor(config);
        buyer = payer;
        supplier = vendor;
        auditor = reviewer;
        token = IERC7984(confidentialToken);
        netPayouts = payouts;
        termsCommitment = commitment;
        deadline = cutoff;

        uint64 cap = payouts[0];
        for (uint8 i = 1; i < 4; i++) {
            if (payouts[i] > cap) cap = payouts[i];
        }
        escrowCap = cap;
    }

    /// Buyer locks escrowCap cUSDT into the Blind Escrow contract before negotiation finalizes.
    /// Safe to retry if buyer was underfunded on an earlier attempt (transfers remaining gap up to escrowCap).
    function fundEscrow() external nonReentrant {
        require(msg.sender == buyer, "Only buyer");
        require(!finalized && !expiredRefunded && block.timestamp < deadline, "Escrow closed");
        require(token.isOperator(buyer, address(this)), "Approve operator first");

        euint64 capEnc = FHE.asEuint64(escrowCap);
        euint64 currentFunded = escrowFunded ? fundedAmount : FHE.asEuint64(0);
        euint64 needed = FHE.select(
            FHE.ge(capEnc, currentFunded),
            FHE.sub(capEnc, currentFunded),
            FHE.asEuint64(0)
        );
        FHE.allowThis(needed);
        FHE.allowTransient(needed, address(token));
        euint64 pulled = token.confidentialTransferFrom(buyer, address(this), needed);
        euint64 nextFunded = FHE.add(currentFunded, pulled);
        fundedAmount = nextFunded;
        escrowFunded = true;

        FHE.allowThis(nextFunded);
        FHE.allow(nextFunded, buyer);
        FHE.allow(nextFunded, supplier);
        if (auditor != address(0)) {
            FHE.allow(nextFunded, auditor);
        }
    }

    function submit(externalEuint8 input, bytes calldata proof) external nonReentrant {
        require(msg.sender == buyer || msg.sender == supplier, "Unauthorized");
        require(escrowFunded, "Fund escrow first");
        require(block.timestamp < deadline && !submitted[msg.sender] && proof.length > 0, "Submission closed");
        submitted[msg.sender] = true;

        euint8 mask = FHE.and(FHE.fromExternal(input, proof), uint8(15));
        euint8 choice = FHE.select(FHE.ne(mask, uint8(15)), mask, FHE.asEuint8(0));
        address peer = msg.sender == buyer ? supplier : buyer;
        if (!submitted[peer]) {
            firstChoice = choice;
            FHE.allowThis(firstChoice);
            return;
        }

        euint8 common = FHE.and(firstChoice, choice);
        euint8 selected = FHE.asEuint8(0);
        for (uint8 slot = 4; slot > 0; slot--) {
            uint8 bit = uint8(1) << (slot - 1);
            selected = FHE.select(FHE.ne(FHE.and(common, bit), uint8(0)), FHE.asEuint8(slot), selected);
        }

        euint64 due = FHE.asEuint64(0);
        for (uint8 slot = 1; slot <= 4; slot++) {
            due = FHE.select(FHE.eq(selected, slot), FHE.asEuint64(netPayouts[slot - 1]), due);
        }

        euint64 lockedFunds = fundedAmount;
        ebool canPay = FHE.ge(lockedFunds, due);
        euint64 toSupplier = FHE.select(canPay, due, FHE.asEuint64(0));
        euint64 toBuyer = FHE.sub(lockedFunds, toSupplier);

        result = selected;
        dueAmount = due;
        fundedAmount = FHE.asEuint64(0);
        finalized = true;

        // Branchless atomic release: always transfer toSupplier + refund toBuyer (0 on no-match / 100% refund).
        FHE.allowThis(toSupplier);
        FHE.allowTransient(toSupplier, address(token));
        euint64 paid = token.confidentialTransferFrom(address(this), supplier, toSupplier);

        FHE.allowThis(toBuyer);
        FHE.allowTransient(toBuyer, address(token));
        euint64 refunded = token.confidentialTransferFrom(address(this), buyer, toBuyer);

        settledAmount = paid;
        refundedAmount = refunded;
        _grantAllReadAccess(selected, due, paid, refunded);
    }

    /// Reclaim 100% of locked cUSDT if deadline passes without finalization.
    function refundExpired() external nonReentrant {
        require(msg.sender == buyer, "Only buyer");
        require(!finalized && !expiredRefunded && block.timestamp >= deadline, "Refund unavailable");
        require(escrowFunded, "Nothing funded");

        expiredRefunded = true;
        euint64 lockedFunds = fundedAmount;
        fundedAmount = FHE.asEuint64(0);

        FHE.allowThis(lockedFunds);
        FHE.allowTransient(lockedFunds, address(token));
        euint64 refunded = token.confidentialTransferFrom(address(this), buyer, lockedFunds);
        refundedAmount = refunded;

        FHE.allowThis(refunded);
        FHE.allow(refunded, buyer);
        FHE.allow(refunded, supplier);
        if (auditor != address(0)) {
            FHE.allow(refunded, auditor);
        }
    }

    function _grantAllReadAccess(euint8 selected, euint64 due, euint64 paid, euint64 refunded) private {
        FHE.allowThis(selected);
        FHE.allow(selected, buyer);
        FHE.allow(selected, supplier);

        FHE.allowThis(due);
        FHE.allow(due, buyer);
        FHE.allow(due, supplier);

        FHE.allowThis(paid);
        FHE.allow(paid, buyer);
        FHE.allow(paid, supplier);

        FHE.allowThis(refunded);
        FHE.allow(refunded, buyer);
        FHE.allow(refunded, supplier);

        if (auditor != address(0)) {
            FHE.allow(selected, auditor);
            FHE.allow(due, auditor);
            FHE.allow(paid, auditor);
            FHE.allow(refunded, auditor);
        }
    }
}
