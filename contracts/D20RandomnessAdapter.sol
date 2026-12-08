// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The D20DAO VRF coordinator on Robinhood Chain (drand round + VRF proof, verified on chain).
///         Robinhood Chain mainnet 0xEc8b95B168c87294c45727Bd2ac903d09316D132, testnet 0x2f26513DE4Ed388947f5d22FD395D5E06f472f05.
interface ID20VRF {
    function quoteFee(uint32 callbackGasLimit) external view returns (uint256);
    function requestRandomness(bytes32 clientSeed, uint32 callbackGasLimit, address refundAddress) external payable returns (uint256 requestId);
}

interface IRecordFulfill {
    function fulfillRandomness(uint256 requestId, uint256 value) external;
}

/// @title D20RandomnessAdapter
/// @notice Lets FossilRecord use D20DAO VRF unchanged: FossilRecord calls requestRandomness() as before, this
///         adapter pays the VRF fee from its own ETH balance, and forwards the verified result back.
///         Fund it by sending ETH; the owner can withdraw what is left.
contract D20RandomnessAdapter {
    ID20VRF public immutable coordinator;
    address public immutable record;
    address public owner;
    uint32 public callbackGas = 150_000;
    uint256 private nonce;

    event Requested(uint256 indexed requestId, uint256 fee);
    event Forwarded(uint256 indexed requestId, bytes32 randomness);
    event Refunded(uint256 indexed requestId);

    error OnlyRecord();
    error OnlyCoordinator();
    error OnlyOwner();
    error NotFunded(uint256 fee, uint256 balance);
    error NoCode();

    constructor(address _coordinator, address _record) {
        if (_coordinator.code.length == 0 || _record.code.length == 0) revert NoCode();
        coordinator = ID20VRF(_coordinator);
        record = _record;
        owner = msg.sender;
    }

    receive() external payable {}

    /// @notice Called by FossilRecord.requestDayRandomness. Pays the VRF fee from this contract's balance.
    function requestRandomness() external returns (uint256 requestId) {
        if (msg.sender != record) revert OnlyRecord();
        uint256 fee = coordinator.quoteFee(callbackGas);
        if (address(this).balance < fee) revert NotFunded(fee, address(this).balance);
        requestId = coordinator.requestRandomness{value: fee}(keccak256(abi.encode(block.chainid, address(this), ++nonce)), callbackGas, owner);
        emit Requested(requestId, fee);
    }

    /// @notice The coordinator's callback, after it has verified the drand round and the VRF proof on chain.
    function rawFulfillRandomness(uint256 requestId, bytes32 randomness) external {
        if (msg.sender != address(coordinator)) revert OnlyCoordinator();
        IRecordFulfill(record).fulfillRandomness(requestId, uint256(randomness));
        emit Forwarded(requestId, randomness);
    }

    function onRefund(uint256 requestId) external {
        if (msg.sender != address(coordinator)) revert OnlyCoordinator();
        emit Refunded(requestId);
    }

    function setCallbackGas(uint32 g) external { if (msg.sender != owner) revert OnlyOwner(); callbackGas = g; }
    function setOwner(address o) external { if (msg.sender != owner) revert OnlyOwner(); owner = o; }
    function withdraw(uint256 amount) external {
        if (msg.sender != owner) revert OnlyOwner();
        (bool ok,) = owner.call{value: amount}("");
        require(ok, "withdraw failed");
    }
}
