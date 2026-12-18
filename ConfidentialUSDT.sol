// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";

interface IERC7984 {
    event ConfidentialTransfer(address indexed from, address indexed to, euint64 indexed amount);
    event OperatorSet(address indexed holder, address indexed operator, uint48 until);

    function confidentialBalanceOf(address account) external view returns (euint64);
    function setOperator(address operator, uint48 until) external;
    function isOperator(address holder, address spender) external view returns (bool);
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64 transferred);
}

/// Minimal ERC-7984 confidential stablecoin (cUSDT) for BNB Smart Chain Testnet (Chain ID 97).
/// Balances and transfer amounts stay FHE-encrypted; underfunded transfers execute encrypted zero transfers.
contract ConfidentialUSDT is IERC7984 {
    string public constant name = "Confidential USDT (Testnet)";
    string public constant symbol = "cUSDT";
    uint8 public constant decimals = 6;

    address public immutable owner;
    mapping(address => euint64) private balances;
    mapping(address => mapping(address => uint48)) private operators;

    constructor() {
        require(block.chainid == 97);
        CoprocessorConfig memory config = CoprocessorConfig({
            ACLAddress: 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36,
            CoprocessorAddress: 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08,
            KMSVerifierAddress: 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB
        });
        require(config.ACLAddress.code.length > 0 && config.CoprocessorAddress.code.length > 0
            && config.KMSVerifierAddress.code.length > 0);
        FHE.setCoprocessor(config);
        owner = msg.sender;
    }

    function mintTestTokens(address to, uint64 amount) external {
        require(msg.sender == owner && to != address(0));
        euint64 updated = FHE.add(balances[to], FHE.asEuint64(amount));
        balances[to] = updated;
        FHE.allowThis(updated);
        FHE.allow(updated, to);
    }

    /// Public BNB Testnet faucet (Chain ID 97 only): lets any judge or tester mint 25,000 test cUSDT in one click.
    function claimTestTokens() external {
        require(block.chainid == 97, "Testnet only");
        uint64 faucetAmount = 25_000_000_000; // 25,000 cUSDT (6 decimals)
        euint64 updated = FHE.add(balances[msg.sender], FHE.asEuint64(faucetAmount));
        balances[msg.sender] = updated;
        FHE.allowThis(updated);
        FHE.allow(updated, msg.sender);
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return balances[account];
    }

    function setOperator(address operator, uint48 until) external {
        require(operator != address(0));
        operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= operators[holder][spender];
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64 transferred) {
        require(from != address(0) && to != address(0));
        require(from != to, "Self-transfer");
        require(isOperator(from, msg.sender), "Not operator");
        require(FHE.isSenderAllowed(amount), "Amount not allowed");

        euint64 currentFrom = balances[from];
        ebool hasEnough = FHE.ge(currentFrom, amount);
        transferred = FHE.select(hasEnough, amount, FHE.asEuint64(0));

        euint64 nextFrom = FHE.sub(currentFrom, transferred);
        euint64 nextTo = FHE.add(balances[to], transferred);
        balances[from] = nextFrom;
        balances[to] = nextTo;

        FHE.allowThis(nextFrom);
        FHE.allow(nextFrom, from);
        FHE.allowThis(nextTo);
        FHE.allow(nextTo, to);

        FHE.allowThis(transferred);
        FHE.allow(transferred, msg.sender);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);

        emit ConfidentialTransfer(from, to, transferred);
    }
}
