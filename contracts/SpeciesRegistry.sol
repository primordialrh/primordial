// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Like {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IFossilRecord {
    function isAlive(uint16 day, uint32 id, uint32 parent, uint32 pop, bytes11 genome, bytes32[] calldata proof) external view returns (bool);
}

/// @title Primordial SpeciesRegistry
/// @notice Naming rights. Prove a species is alive (Merkle proof against the day's committed root),
///         burn the naming fee in the project token, and the name is written on-chain forever.
///         Gas can be sponsored by an ERC-4337 paymaster, so namers only need the token.
contract SpeciesRegistry {
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;

    struct Name {
        string name;
        address namer;
        uint16 day;
        uint64 at;
        bool veiled;
    }

    address public owner;
    IFossilRecord public immutable record;
    IERC20Like public immutable token;
    uint256 public fee;

    mapping(uint32 => Name) public names;
    uint256 public totalBurned;

    event Named(uint32 indexed speciesId, address indexed namer, string name, uint16 day, uint256 burned);
    event Veiled(uint32 indexed speciesId);
    event FeeChanged(uint256 fee);

    error NotOwner();
    error AlreadyNamed();
    error NotAlive();
    error BadName();
    error BurnFailed();

    constructor(IFossilRecord record_, IERC20Like token_, uint256 fee_) {
        owner = msg.sender;
        record = record_;
        token = token_;
        fee = fee_;
    }

    function name(
        uint16 day,
        uint32 id,
        uint32 parent,
        uint32 pop,
        bytes11 genome,
        bytes32[] calldata proof,
        string calldata newName
    ) external {
        if (bytes(names[id].name).length != 0) revert AlreadyNamed();
        if (!_validName(bytes(newName))) revert BadName();
        if (!record.isAlive(day, id, parent, pop, genome, proof)) revert NotAlive();
        if (fee > 0 && !token.transferFrom(msg.sender, BURN, fee)) revert BurnFailed();
        totalBurned += fee;
        names[id] = Name(newName, msg.sender, day, uint64(block.timestamp), false);
        emit Named(id, msg.sender, newName, day, fee);
    }

    /// @notice Moderation: hides an abusive name. The species stays named (nobody can re-buy it)
    ///         and the burn stays burned.
    function veil(uint32 id) external {
        if (msg.sender != owner) revert NotOwner();
        names[id].veiled = true;
        emit Veiled(id);
    }

    function displayName(uint32 id) external view returns (string memory) {
        Name storage n = names[id];
        return n.veiled ? "" : n.name;
    }

    function setFee(uint256 f) external {
        if (msg.sender != owner) revert NotOwner();
        fee = f;
        emit FeeChanged(f);
    }

    // 3-32 chars: letters, digits, space, hyphen, apostrophe. No leading/trailing space.
    function _validName(bytes calldata b) internal pure returns (bool) {
        if (b.length < 3 || b.length > 32 || b[0] == 0x20 || b[b.length - 1] == 0x20) return false;
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 c = b[i];
            bool ok = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c == 0x20 || c == 0x2D || c == 0x27;
            if (!ok) return false;
        }
        return true;
    }
}
