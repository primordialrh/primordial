# Proof of Evolution

Primordial's world is deterministic. The only outside input is one random value per day, so anyone can check that the world they watched is exactly what the rules produce.

## Each day

1. **Randomness.** Before day `d` starts, the sequencer calls `FossilRecord.requestDayRandomness(d)`. The VRF adapter on Robinhood Chain calls back `fulfillRandomness`, which stores `vrf[d]`.
2. **Seed.** `seed[d] = sha256(stateHash[d-1] ‖ vrf[d])`. For day 0, `stateHash[-1]` is the genesis hash. The engine loads the first 4 bytes of the seed into its RNG. The contract computes the same seed itself in `seedFor(d)`, so the sequencer cannot choose it.
3. **Simulate.** The engine runs `ticksPerDay` ticks. It uses no other randomness and no wall-clock input. Headings come from a fixed table of 32 literals, so the simulation calls no `sin`/`cos` that could differ between JS engines.
4. **Fingerprint.** At the last tick of the day, the engine writes the full state as canonical JSON (sorted keys, typed arrays as arrays). It then computes:
   - `stateHash = sha256(canonical JSON)`
   - `speciesRoot`: a Merkle root over living species, sorted by id. Each leaf is `sha256(0x00 ‖ uint16 day ‖ uint32 id ‖ uint32 parent ‖ uint32 pop ‖ bytes11 genome)`.
   - `fossilRoot`: a Merkle root over the species that went extinct that day. Each leaf is `sha256(0x01 ‖ uint32 id ‖ uint32 parent ‖ uint32 bornTick ‖ uint32 diedTick ‖ uint32 peak ‖ bytes11 genome)`.
   - Both trees use sorted-pair SHA-256 hashing, OpenZeppelin style.
5. **Commit.** The sequencer calls `commitDay(d, stateHash, speciesRoot, fossilRoot, pop, living, fossils)`. Days can't be skipped or rewritten.

## Gas guard

The sequencer (`sequencer/`) runs the one official world in real time. `sequencer/policy.js` decides what goes on-chain:

- **Tomorrow's randomness is always bought**, whatever gas costs, because a day can't start without it. When gas is cheap (≤ 0.1 gwei) it buys up to 3 days ahead.
- **Day hashes can wait.** Above 1 gwei they queue. They go out together in one `commitDays` batch once 3 are waiting. Above 25 gwei they hold until 7 are waiting. Verifiability is unaffected; only posting is delayed.
- Lookahead is capped at 3 days because randomness known early is a preview of the future. Every request is public, so anyone can see how far ahead it was bought.

## Checking it

- **In the journal:** Plate VII, *Verify*. The browser hashes the checkpoint and checks it against the previous day's committed hash. It then derives the seed, re-runs every tick and compares all three roots.
- **From the command line:** `node verify.js <seed> <days>` replays from genesis and prints each day's record.
- **Disagreeing:** `FossilRecord.dispute(day, replayedHash, evidence)` records a public objection on-chain.

## On-chain uses of the roots

- `FossilRecord.isAlive(...)` checks, with a Merkle proof, that a species was alive at the end of a given day.
- `SpeciesRegistry.name(...)` uses `isAlive`, burns the naming fee and stores the name. A species can only be named once.
- `FossilRecord.excavate(...)` permanently records an extinct species, and the first finder is credited.
- There is no end date. `beginAge(name)` marks a new chapter (Age II after day 90, and so on); nothing resets and days keep committing in one unbroken chain.

## Status

- **Live on Robinhood Chain since 8 December 2026 (UTC).**
  - FossilRecord: `0x68e69a54d12dFD11087729A21EBB9040287Ea421` (world tag `primordial-age-1`)
  - Randomness adapter: `0x1B6716A58ce1b27b070793411b59cc86c2c0122a`, using the D20DAO VRF coordinator `0xEc8b95B168c87294c45727Bd2ac903d09316D132`
  - Token: `0x8737ca3d8395833124253c6657b296d8086b639e` (Pons V3, Uniswap v4 pool paired with ETH)
- Randomness is real VRF: `FossilRecord.requestDayRandomness(d)` asks the adapter, which pays the coordinator and forwards the callback to `fulfillRandomness`. The contract computes each day's seed itself.
- The contracts compile with solc 0.8.24. Their tests run against a real 80-day transcript from the engine (`npm run test:contracts`, `npm run test:adapter`).
- Measured execution gas: `commitDay` up to about 122k, `commitDays` about 119k per day, `excavate` up to about 56k, `name` about 118k.
- Replays match across processes in V8 (Node and Chrome). The other major JS engines have not been tested yet.

## Verify the live world yourself

```
node verify-live.js            # every day committed so far
node verify-live.js --day 3    # one day
node verify-live.js --check-feed   # also check the feed against the pool on-chain
```

It reads each day's randomness and committed hashes from the FossilRecord contract, takes the trades from the public feed at `primordialrh.com/world/feed/`, replays from genesis with this repo's `engine.js`, and compares. The feed is needed because one input is not on-chain: the ETH/USD price used to value each step's trades (recorded in every reading). **ETH/USD from Chainlink (from day 2).** From the first step of day 2 (step 3000), the dollar price of ETH used for every trade is Chainlink's ETH/USD feed on Robinhood Chain ([`0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9`](https://robinhoodchain.blockscout.com/address/0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9)): for step k, the latest answer published on-chain before the step ended, exactly as reported (answer / 10^8). The verifier rebuilds it from the aggregator's `AnswerUpdated` events (every phase of the proxy), so from day 2 every input to the world is on-chain. Before day 2 the price was a public spot price recorded by the sequencer, the one input that had to be taken from the feed.

Every trade in the feed carries its transaction hash, so any of them can be checked against the pool on-chain, and `--check-feed` does exactly that for every trade of every day (`feedcheck.js`): it reads all Swap events of the token's Uniswap v4 pool over the day's time window and requires the feed to hold the same trades, in the same steps, with the same side and the same dollar size at the recorded ETH/USD price. Nothing can be added, left out or resized without failing it. Change a single trade and the day's hash no longer matches.

## Real time

The world runs at the speed of the clock: one simulated day per real day, one step every 57.6 seconds, with the world's first sunrise (06:00 world time) at the launch block. Nobody can pause, speed it up or start another world. Between steps, the page animates each creature gliding from its last position to its new one, plus a small roam that every viewer computes identically from the clock. That animation is presentation only and never touches the simulation or its hashes.

## Token climate

Every step (57.6 seconds) the world takes in its own token's trades on Robinhood Chain, one step late so that every replayer has the same data: a trade whose block time falls in step k is applied at step k + 2. Each step's reading lists the price, holders and every trade as `[side, usd, wallet, fraction of the step, flag]`. Buying and selling pressure are smoothed over about six hours (so one trade can't swing the world) and set the sunlight; holders set the fertility; big moves become weather (bloom, famine, golden age, die-off), checked every step with the same cooldowns. A running input hash in the state commits to every trade, and each day record publishes the day's trades for replay. Selling can hurt but never wipe out life: food growth has a floor of 50%, a die-off never takes the population below 150, the Meteor never below 40, and drifters arrive from the edge whenever life falls under 75. Before launch the preview used a deterministic simulated feed; the live world reads the token's real swaps. On screen, each trade also appears the moment it lands (a beam of sunlight for a buy); that layer is presentation only.

## Holder lines: buy, and something is born

Trades flagged `1` are the ones that matter for lines: a flagged buy is a **join** (a single buy of at least $100 from that wallet) and a flagged sell is a **leave** (the wallet's balance fell below the token amount of its qualifying buy, so a price drop never counts as selling; only selling does).

- A join puts the wallet in **the Hatchery**, a first-come, first-served queue, unless its line is alive or it is already queued. One founder hatches every 10 steps, about 6 an hour.
- A founder hatches as a variant of a living species (so it always fits the era), with its colour and small trait nudges seeded by the wallet address. It has no special powers.
- Its offspring carry the wallet's **line**. One line per wallet. When a line dies out, a new qualifying buy queues a new founder.
- If the wallet sells (a leave), its whole line starves gently (higher energy cost), and never while the world is at or below its protected minimum of 150.
- The Hatchery queue and every line's counters are part of the hashed state, the input hash covers every join and leave, and each day record publishes the trades, so anyone can replay exactly who hatched and when.

## Field Season: expeditions and hunters (from day 4)

The Field Season rules switch on at the sunrise of day 4 (`rules.field = 4`, published in `world.json`). Before that day the engine's state and every day hash are exactly what they were; the rules only enter the state from the day they open, so days 0 to 3 replay unchanged.

- **Expeditions are inputs, like trades.** `Expeditions.send(creature, tier, amount)` locks the tokens on-chain and emits `ExpeditionSent`. The chain feed places it in the step its block falls in (an `exp` entry in that reading), and the engine applies it two steps later. `--check-feed` checks every `exp` entry against the contract's events, field by field.
- **The world decides.** An expedition tracks one creature for 125, 250 or 500 steps (Scout, Tracker, Deep expedition). Each step it catches the creature with probability `base × (1 − evasion × (1 − skill))`, where `evasion = min(0.95, 0.5·speed + 0.3·sense + 0.4·armor + 0.2·[wings > 0.5])`, drawn from the day's VRF-seeded generator. An expedition is valid only if it paid the tier price ($1 / $3 / $8, up to 3× for rare species) at that step's token price, with 5% tolerance; otherwise it is refunded in full. Holders' hatched founders cannot be targeted.
- **AI hunters are world rules.** Six hunters (two each chasing easy catches, the most common species, and rare genomes) run their own expeditions inside the engine. They have no wallets, never touch the token and mint nothing, and they stop chasing a species at 10 individuals.
- **Settlement.** The sequencer settles each finished expedition on `Expeditions` with the world's outcome: caught (100% to the Wild Reserve), escaped (5% to the reserve, 95% back) or lost (100% back). Anyone replaying the world gets the same outcomes. An expedition left unsettled for 3 days can be reclaimed in full by its player. No one, including the owner, can withdraw escrow or the reserve; the reserve leaves only through a rewards contract, at most 2% a day.
- **Capture roots.** Each day record publishes every capture (player or hunter) and a capture root over leaves `sha256(0x02 | uint16 day | uint32 creature | uint32 species | sha256(lowercase capturer) | bytes11 genome)`. Specimen claims will prove against these roots.

