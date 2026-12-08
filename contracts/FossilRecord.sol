// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Anything that can deliver verifiable randomness (an adapter around the VRF service on
///         Robinhood Chain). The adapter calls back `fulfillRandomness` on the record.
interface IRandomnessSource {
    function requestRandomness() external returns (uint256 requestId);
}

/// @title Primordial FossilRecord
/// @notice Proof of Evolution for the one official world. It has no end date: days are committed for as long as the world runs.
///         - Every simulated day starts from seed = sha256(previous state hash, VRF randomness for that day).
///         - At the end of every day the sequencer commits the SHA-256 fingerprint of the full world state,
///           plus Merkle roots of the living species and of the species that went extinct that day.
///         - Anyone can replay a day from the open-source engine and compare fingerprints.
///         - Anyone can excavate a fossil (an extinct species) with a Merkle proof; the first finder is credited.
contract FossilRecord {
    struct Day {
        bytes32 seed;         // sha256(prevStateHash, randomness[day]) - computed here, not trusted
        bytes32 stateHash;    // sha256 of the canonical world state at the end of the day
        bytes32 speciesRoot;  // Merkle root of living species leaves
        bytes32 fossilRoot;   // Merkle root of species that went extinct during the day
        uint32 pop;
        uint32 living;
        uint32 fossils;
        uint64 committedAt;
    }

    struct DayInput {
        uint16 day;
        bytes32 stateHash;
        bytes32 speciesRoot;
        bytes32 fossilRoot;
        uint32 pop;
        uint32 living;
        uint32 fossils;
    }

    struct Fossil {
        uint16 day;
        uint32 parent;
        uint32 bornTick;
        uint32 diedTick;
        uint32 peak;
        bytes11 genome;
        address finder;
    }

    address public owner;
    address public sequencer;
    IRandomnessSource public randomnessSource;

    string public worldTag;
    bytes32 public genesisHash;
    uint16 public nextDay;
    uint16 public ageCount;

    mapping(uint16 => bytes32) public randomness;
    mapping(uint256 => uint16) public requestDay;
    mapping(uint16 => bool) public requested;
    mapping(uint16 => Day) public days_;
    mapping(uint32 => Fossil) public fossils;

    event WorldStarted(string tag, bytes32 genesisHash);
    event RandomnessRequested(uint16 indexed day, uint256 requestId);
    event RandomnessFulfilled(uint16 indexed day, bytes32 randomness);
    event DayCommitted(uint16 indexed day, bytes32 seed, bytes32 stateHash, bytes32 speciesRoot, bytes32 fossilRoot, uint32 pop, uint32 living, uint32 fossils);
    event Disputed(uint16 indexed day, address indexed by, bytes32 replayedStateHash, string evidence);
    event Excavated(uint32 indexed speciesId, uint16 indexed day, address indexed finder, bytes11 genome, uint32 peak);
    event AgeBegan(uint16 indexed age, string name, uint16 fromDay, bytes32 stateHash);

    error NotOwner();
    error NotSequencer();
    error NotRandomnessSource();
    error AlreadyStarted();
    error NotStarted();
    error WrongDay(uint16 expected);
    error NoRandomness(uint16 day);
    error AlreadyRequested(uint16 day);
    error BadProof();
    error AlreadyExcavated();
    error UnknownDay();

    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }
    modifier onlySequencer() { if (msg.sender != sequencer) revert NotSequencer(); _; }

    constructor(address sequencer_, IRandomnessSource source_) {
        owner = msg.sender;
        sequencer = sequencer_;
        randomnessSource = source_;
    }

    // ---------------------------------------------------------------- world lifecycle

    function startWorld(string calldata tag, bytes32 genesis) external onlyOwner {
        if (genesisHash != bytes32(0)) revert AlreadyStarted();
        worldTag = tag;
        genesisHash = genesis;
        emit WorldStarted(tag, genesis);
    }

    /// @notice Ask the VRF for the randomness that will seed `day`. Requested ahead of time so the
    ///         simulation never waits on the chain.
    function requestDayRandomness(uint16 day) external onlySequencer {
        if (genesisHash == bytes32(0)) revert NotStarted();
        if (requested[day]) revert AlreadyRequested(day);
        requested[day] = true;
        uint256 id = randomnessSource.requestRandomness();
        requestDay[id] = day;
        emit RandomnessRequested(day, id);
    }

    function fulfillRandomness(uint256 requestId, uint256 value) external {
        if (msg.sender != address(randomnessSource)) revert NotRandomnessSource();
        uint16 day = requestDay[requestId];
        bytes32 r = bytes32(value);
        randomness[day] = r;
        emit RandomnessFulfilled(day, r);
    }

    /// @notice The seed the simulation must use for `day`: sha256(previous state hash, VRF output).
    function seedFor(uint16 day) public view returns (bytes32) {
        bytes32 r = randomness[day];
        if (r == bytes32(0)) revert NoRandomness(day);
        bytes32 prev = day == 0 ? genesisHash : days_[day - 1].stateHash;
        return sha256(abi.encodePacked(prev, r));
    }

    function commitDay(
        uint16 day,
        bytes32 stateHash,
        bytes32 speciesRoot,
        bytes32 fossilRoot,
        uint32 pop,
        uint32 living,
        uint32 fossilCount
    ) external onlySequencer {
        _commit(day, stateHash, speciesRoot, fossilRoot, pop, living, fossilCount);
    }

    /// @notice Gas guard: when gas is expensive the sequencer holds sealed days and posts several in one
    ///         transaction. Same checks per day, in order; if any day fails the whole batch reverts.
    function commitDays(DayInput[] calldata batch) external onlySequencer {
        for (uint256 i = 0; i < batch.length; i++) {
            DayInput calldata d = batch[i];
            _commit(d.day, d.stateHash, d.speciesRoot, d.fossilRoot, d.pop, d.living, d.fossils);
        }
    }

    function _commit(uint16 day, bytes32 stateHash, bytes32 speciesRoot, bytes32 fossilRoot, uint32 pop, uint32 living, uint32 fossilCount) internal {
        if (genesisHash == bytes32(0)) revert NotStarted();
        if (day != nextDay) revert WrongDay(nextDay);
        bytes32 seed = seedFor(day);
        days_[day] = Day(seed, stateHash, speciesRoot, fossilRoot, pop, living, fossilCount, uint64(block.timestamp));
        nextDay = day + 1;
        emit DayCommitted(day, seed, stateHash, speciesRoot, fossilRoot, pop, living, fossilCount);
    }

    /// @notice Public, permanent objection: anyone whose replay disagrees can say so on-chain.
    function dispute(uint16 day, bytes32 replayedStateHash, string calldata evidence) external {
        if (day >= nextDay) revert UnknownDay();
        emit Disputed(day, msg.sender, replayedStateHash, evidence);
    }

    /// @notice Marks the start of a new age (a new chapter of the same world). Nothing resets: the age simply
    ///         begins from the last committed day's state, so the timeline stays one unbroken chain.
    function beginAge(string calldata name) external onlyOwner {
        if (nextDay == 0) revert UnknownDay();
        ageCount += 1;
        emit AgeBegan(ageCount, name, nextDay, days_[nextDay - 1].stateHash);
    }

    // ---------------------------------------------------------------- proofs

    function speciesLeaf(uint16 day, uint32 id, uint32 parent, uint32 pop, bytes11 genome) public pure returns (bytes32) {
        return sha256(abi.encodePacked(bytes1(0x00), day, id, parent, pop, genome));
    }

    function fossilLeaf(uint32 id, uint32 parent, uint32 bornTick, uint32 diedTick, uint32 peak, bytes11 genome) public pure returns (bytes32) {
        return sha256(abi.encodePacked(bytes1(0x01), id, parent, bornTick, diedTick, peak, genome));
    }

    /// @notice True if species `id` was alive with `pop` members at the end of `day`.
    function isAlive(uint16 day, uint32 id, uint32 parent, uint32 pop, bytes11 genome, bytes32[] calldata proof) external view returns (bool) {
        if (day >= nextDay || pop == 0) return false;
        return _verify(proof, days_[day].speciesRoot, speciesLeaf(day, id, parent, pop, genome));
    }

    function excavate(
        uint16 day,
        uint32 id,
        uint32 parent,
        uint32 bornTick,
        uint32 diedTick,
        uint32 peak,
        bytes11 genome,
        bytes32[] calldata proof
    ) external {
        if (day >= nextDay) revert UnknownDay();
        if (fossils[id].finder != address(0)) revert AlreadyExcavated();
        if (!_verify(proof, days_[day].fossilRoot, fossilLeaf(id, parent, bornTick, diedTick, peak, genome))) revert BadProof();
        fossils[id] = Fossil(day, parent, bornTick, diedTick, peak, genome, msg.sender);
        emit Excavated(id, day, msg.sender, genome, peak);
    }

    function getDay(uint16 day) external view returns (Day memory) { return days_[day]; }

    // Sorted-pair Merkle verification with SHA-256 (same as proof.js).
    function _verify(bytes32[] calldata proof, bytes32 root, bytes32 leaf) internal pure returns (bool) {
        bytes32 h = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 p = proof[i];
            h = h <= p ? sha256(abi.encodePacked(h, p)) : sha256(abi.encodePacked(p, h));
        }
        return h == root;
    }

    // ---------------------------------------------------------------- admin

    function setSequencer(address s) external onlyOwner { sequencer = s; }
    function setRandomnessSource(IRandomnessSource s) external onlyOwner { randomnessSource = s; }
    function transferOwnership(address o) external onlyOwner { owner = o; }
}
