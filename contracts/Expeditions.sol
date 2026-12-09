// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @title Primordial Field Season: expeditions and the Wild Reserve
/// @notice A player locks PRIMORDIAL to send an expedition after one living creature. The world (replayable by
///         anyone) decides the outcome; the sequencer settles it here:
///           caught   50% burned, 50% to the Wild Reserve
///           escaped   5% burned, 95% back to the player
///           lost      100% back (the creature died, was caught first, or the expedition was not valid)
///         If an expedition is not settled within RECLAIM_AFTER, its player takes everything back.
///         Nobody can move escrowed tokens anywhere else: not the owner, not the sequencer. The reserve can only
///         leave through the rewards contract, at most DAILY_BPS of it per day.
contract Expeditions {
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant BPS = 10_000;
    uint256 public constant CAUGHT_BURN_BPS = 5_000;  // the rest goes to the Wild Reserve
    uint256 public constant ESCAPE_BURN_BPS = 500;    // the rest goes back to the player
    uint256 public constant DAILY_BPS = 200;          // the reserve pays out at most 2% a day
    uint64 public constant RECLAIM_AFTER = 3 days;    // the longest expedition is 8 hours
    uint8 public constant TIERS = 3;                  // Scout, Tracker, Deep expedition

    enum Status { None, Open, Caught, Escaped, Lost, Reclaimed }
    struct Expedition { address player; uint96 amount; uint32 creature; uint8 tier; uint64 sentAt; Status status; }

    IERC20Min public immutable token;
    uint64 public immutable opensAt;                  // sunrise of the Field Season's first day
    address public owner;
    address public sequencer;
    address public rewards;                           // set once; the only way out of the reserve
    uint64 public lastPull;

    uint256 public nextRef = 1;
    uint256 public reserve;                           // the Wild Reserve
    uint256 public escrowed;                          // tokens in open expeditions
    uint256 public burned;                            // total sent to the dead address by this contract
    mapping(uint256 => Expedition) public expeditions;

    event ExpeditionSent(uint256 indexed ref, address indexed player, uint32 creature, uint8 tier, uint256 amount);
    event ExpeditionSettled(uint256 indexed ref, Status outcome, uint256 burnedAmount, uint256 toReserve, uint256 refunded);
    event ExpeditionReclaimed(uint256 indexed ref, uint256 refunded);
    event ReservePaid(address indexed to, uint256 amount, uint256 reserveAfter);
    event SequencerChanged(address sequencer);
    event OwnerChanged(address owner);
    event RewardsSet(address rewards);

    error NotOpenYet();
    error BadTier();
    error ZeroAmount();
    error NotAuthorized();
    error NotOpen(uint256 ref);
    error BadOutcome();
    error TooEarly();
    error TransferFailed();
    error AlreadySet();
    error LengthMismatch();

    constructor(address token_, address sequencer_, uint64 opensAt_) {
        token = IERC20Min(token_);
        sequencer = sequencer_;
        opensAt = opensAt_;
        owner = msg.sender;
    }

    modifier only(address who) { if (msg.sender != who) revert NotAuthorized(); _; }

    // ---------------------------------------------------------------- players

    /// @notice Lock `amount` tokens to send a `tier` expedition after creature `creature`. Approve this contract first.
    function send(uint32 creature, uint8 tier, uint96 amount) external returns (uint256 ref) {
        if (block.timestamp < opensAt) revert NotOpenYet();
        if (tier >= TIERS) revert BadTier();
        if (amount == 0) revert ZeroAmount();
        uint256 before = token.balanceOf(address(this));
        if (!token.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        uint256 got = token.balanceOf(address(this)) - before; // what actually arrived
        if (got == 0) revert ZeroAmount();
        ref = nextRef++;
        expeditions[ref] = Expedition(msg.sender, uint96(got), creature, tier, uint64(block.timestamp), Status.Open);
        escrowed += got;
        emit ExpeditionSent(ref, msg.sender, creature, tier, got);
    }

    /// @notice If an expedition was never settled, its player takes everything back after RECLAIM_AFTER.
    function reclaim(uint256 ref) external {
        Expedition storage e = expeditions[ref];
        if (e.status != Status.Open) revert NotOpen(ref);
        if (msg.sender != e.player) revert NotAuthorized();
        if (block.timestamp < e.sentAt + RECLAIM_AFTER) revert TooEarly();
        e.status = Status.Reclaimed;
        uint256 a = e.amount;
        escrowed -= a;
        _send(e.player, a);
        emit ExpeditionReclaimed(ref, a);
    }

    // ---------------------------------------------------------------- the sequencer

    /// @notice Settle finished expeditions with the outcomes the world produced. Outcomes: 2 caught, 3 escaped, 4 lost.
    function settle(uint256[] calldata refs, Status[] calldata outcomes) external only(sequencer) {
        if (refs.length != outcomes.length) revert LengthMismatch();
        uint256 toBurn;
        for (uint256 i = 0; i < refs.length; i++) {
            Expedition storage e = expeditions[refs[i]];
            if (e.status != Status.Open) revert NotOpen(refs[i]);
            Status o = outcomes[i];
            uint256 a = e.amount; uint256 b; uint256 r; uint256 back;
            if (o == Status.Caught) { b = a * CAUGHT_BURN_BPS / BPS; r = a - b; }
            else if (o == Status.Escaped) { b = a * ESCAPE_BURN_BPS / BPS; back = a - b; }
            else if (o == Status.Lost) { back = a; }
            else revert BadOutcome();
            e.status = o;
            escrowed -= a;
            reserve += r;
            toBurn += b;
            if (back > 0) _send(e.player, back);
            emit ExpeditionSettled(refs[i], o, b, r, back);
        }
        if (toBurn > 0) { burned += toBurn; _send(DEAD, toBurn); }
    }

    // ---------------------------------------------------------------- the Wild Reserve

    /// @notice The rewards contract takes the day's payout: DAILY_BPS of the reserve, at most once per 24 hours.
    function pullDaily() external only(rewards) returns (uint256 amount) {
        if (block.timestamp < uint256(lastPull) + 1 days) revert TooEarly();
        lastPull = uint64(block.timestamp);
        amount = reserve * DAILY_BPS / BPS;
        reserve -= amount;
        _send(rewards, amount);
        emit ReservePaid(rewards, amount, reserve);
    }

    // ---------------------------------------------------------------- admin (no access to any tokens)

    function setRewards(address rewards_) external only(owner) {
        if (rewards != address(0)) revert AlreadySet();
        rewards = rewards_;
        emit RewardsSet(rewards_);
    }
    function setSequencer(address s) external only(owner) { sequencer = s; emit SequencerChanged(s); }
    function transferOwnership(address o) external only(owner) { owner = o; emit OwnerChanged(o); }

    function _send(address to, uint256 a) private {
        if (!token.transfer(to, a)) revert TransferFailed();
    }
}
