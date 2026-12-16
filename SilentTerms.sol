// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";

/// One pre-agreed invoice per instance. Low bits represent dates in ascending order.
/// Optional auditor receives selective read access to the final result only, never to individual choices.
contract SilentTerms {
    address public immutable buyer;
    address public immutable supplier;
    address public immutable auditor;
    bytes32 public immutable termsCommitment;
    uint256 public immutable deadline;
    mapping(address => bool) public submitted;
    euint8 private firstChoice;
    euint8 public result;
    bool public finalized;

    constructor(address payer, address vendor, address reviewer, bytes32 commitment, uint256 cutoff) {
        require(block.chainid == 97);
        // Zama Chains and RPC, testnet / bnb_smart_chain_testnet
        CoprocessorConfig memory config = CoprocessorConfig({
            ACLAddress: 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36,
            CoprocessorAddress: 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08,
            KMSVerifierAddress: 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB
        });
        require(payer != address(0) && vendor != address(0) && payer != vendor);
        require(reviewer != payer && reviewer != vendor);
        require(commitment != bytes32(0) && cutoff > block.timestamp);
        require(config.ACLAddress.code.length > 0 && config.CoprocessorAddress.code.length > 0
            && config.KMSVerifierAddress.code.length > 0);
        FHE.setCoprocessor(config);
        buyer = payer;
        supplier = vendor;
        auditor = reviewer;
        deadline = cutoff;
        termsCommitment = commitment;
    }

    function submit(externalEuint8 input, bytes calldata proof) external {
        require(msg.sender == buyer || msg.sender == supplier);
        require(block.timestamp < deadline && !submitted[msg.sender] && proof.length > 0);
        submitted[msg.sender] = true;
        euint8 mask = FHE.and(FHE.fromExternal(input, proof), uint8(15));
        // Accept up to three slots. All four maps to an empty choice without a public revert.
        euint8 choice = FHE.select(FHE.ne(mask, uint8(15)), mask, FHE.asEuint8(0));
        address peer = msg.sender == buyer ? supplier : buyer;
        if (!submitted[peer]) {
            firstChoice = choice;
            FHE.allowThis(firstChoice);
            return;
        }
        euint8 common = FHE.and(firstChoice, choice);
        euint8 selected = FHE.asEuint8(0);
        // The earliest accepted slot overrides all later slots. Zero means no deal.
        for (uint8 slot = 4; slot > 0; slot--) {
            uint8 bit = uint8(1) << (slot - 1);
            selected = FHE.select(FHE.ne(FHE.and(common, bit), uint8(0)), FHE.asEuint8(slot), selected);
        }
        result = selected;
        FHE.allowThis(selected);
        FHE.allow(selected, buyer);
        FHE.allow(selected, supplier);
        if (auditor != address(0)) {
            FHE.allow(selected, auditor);
        }
        finalized = true;
    }
}
