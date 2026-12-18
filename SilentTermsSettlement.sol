// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint8, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {IERC7984} from "./ConfidentialUSDT.sol";

/// SilentTerms with atomic ERC-7984 (cUSDT) confidential settlement and branchless zero-transfer on no-match.
/// Supports optional auditor selective read access and safe retrySettlement() without double payment.
contract SilentTermsSettlement {
    address public immutable buyer;
    address public immutable supplier;
    address public immutable auditor;
    IERC7984 public immutable token;
    bytes32 public immutable termsCommitment;
    uint256 public immutable deadline;
    uint64[4] public netPayouts;

    mapping(address => bool) public submitted;
    euint8 private firstChoice;
    euint8 public result;
    euint64 public dueAmount;
    euint64 public settledAmount;
    bool public finalized;
    bool private settling;

    modifier nonReentrant() {
        require(!settling, "Reentrancy");
        settling = true;
        _;
        settling = false;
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
    }

    function submit(externalEuint8 input, bytes calldata proof) external nonReentrant {
        require(msg.sender == buyer || msg.sender == supplier);
        require(block.timestamp < deadline && !submitted[msg.sender] && proof.length > 0);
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

        result = selected;
        dueAmount = due;
        finalized = true;

        // Execute confidentialTransferFrom (encrypted 0 on no-match) for uniform on-chain footprint.
        // If buyer omitted or revoked operator approval, finalize without reverting so buyer cannot grief finalization;
        // payment can be completed later via retrySettlement() once operator is approved.
        euint64 paid;
        if (token.isOperator(buyer, address(this))) {
            FHE.allowThis(due);
            FHE.allowTransient(due, address(token));
            paid = token.confidentialTransferFrom(buyer, supplier, due);
        } else {
            paid = FHE.asEuint64(0);
        }
        settledAmount = paid;

        _grantReadAccess(selected, due, paid);
    }

    /// Safe settlement retry if buyer was underfunded at finalization.
    /// Already-settled or no-match invoices compute remaining = 0 and transfer encrypted 0 (no double payment).
    function retrySettlement() external nonReentrant {
        require(finalized, "Not finalized");
        require(msg.sender == buyer || msg.sender == supplier, "Unauthorized");

        euint64 remaining = FHE.select(
            FHE.ge(dueAmount, settledAmount),
            FHE.sub(dueAmount, settledAmount),
            FHE.asEuint64(0)
        );
        FHE.allowThis(remaining);
        FHE.allowTransient(remaining, address(token));
        euint64 paid = token.confidentialTransferFrom(buyer, supplier, remaining);
        euint64 nextSettled = FHE.add(settledAmount, paid);
        settledAmount = nextSettled;

        _grantReadAccess(result, dueAmount, nextSettled);
    }

    function _grantReadAccess(euint8 selected, euint64 due, euint64 paid) private {
        FHE.allowThis(selected);
        FHE.allow(selected, buyer);
        FHE.allow(selected, supplier);

        FHE.allowThis(due);
        FHE.allow(due, buyer);
        FHE.allow(due, supplier);

        FHE.allowThis(paid);
        FHE.allow(paid, buyer);
        FHE.allow(paid, supplier);

        if (auditor != address(0)) {
            FHE.allow(selected, auditor);
            FHE.allow(due, auditor);
            FHE.allow(paid, auditor);
        }
    }
}
