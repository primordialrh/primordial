<p align="center"><img src="assets/icon.png" width="120" alt="Primordial"></p>

<h1 align="center">Primordial</h1>

<p align="center"><b>A living world on Robinhood Chain, kept alive by its holders.</b><br>
Real-time evolution. The market is the weather. Every day proven on-chain.</p>

<p align="center"><a href="https://primordialrh.com">primordialrh.com</a> · <a href="https://x.com/primordialrh">@primordialrh</a></p>

<p align="center"><a href="https://heyresearch.xyz/project/primordial"><img src="https://heyresearch.xyz/api/badge/primordial" width="330" alt="Primordial on HEY Research Lab"></a></p>

![Primordial](assets/banner.png)

---

## What it is

Primordial is one world. It started at the token's launch block and has never been paused, rewound or restarted, by anyone, including us.

- **Creatures evolve.** Bodies grow from genomes (size, speed, senses, legs, wings, armour, and more). Each creature thinks with an evolving brain of 96 numbers. Nothing is designed and nothing is trained: births copy the parent with small mutations, and what survives, survives.
- **The market is the weather.** Every swap of the token reaches the world within minutes. Net buying over roughly six hours sets the sunlight (70–130%), holders set the fertility, and big moves become weather: blooms, famines, golden ages. Floors keep selling from ever wiping out life.
- **Holders are in the world.** A single buy of $100+ hatches a founder in that wallet's colours, and its descendants carry the line. Hold, and the line lives or dies by evolution. Sell, and it starves.
- **From day 4, it's playable (Field Season).** Anyone can send an expedition after a living creature by locking PRIMORDIAL in the `Expeditions` contract. The creature's own genes set its chance to escape; a catch removes it from the world for good, and the tokens go to the Wild Reserve for specimen holders. Six AI hunters inside the engine hunt the same creatures, and hunting becomes selection pressure.
- **Every day is proven.** At each world sunrise the full state is hashed and committed to the `FossilRecord` contract, with fresh VRF randomness seeding the next day. Anyone can replay a day and land on the same hash, bit for bit.

Age I runs 90 days: eleven eras, five catastrophes, land rising on day 30. Then Age II continues with the same creatures. The world has no end date.

## Verify it yourself

```bash
git clone <this repo> && cd primordial
node verify-live.js              # replay every committed day and compare with Robinhood Chain
node verify-live.js --day 0      # one day
node verify-live.js --check-feed # also check the trade feed against the pool's swaps on-chain
```

Node 18+ and nothing else. The verifier reads each day's randomness and committed hashes straight from the contract, pulls the trades from the public feed, replays from genesis with this repo's `engine.js`, and prints `MATCH` or `MISMATCH`. Change a single trade and the hash changes.

With `--check-feed` it also checks the feed itself against the chain: every trade in it is a real swap in the token's pool, in the right step, with the right side and size, and no swap is left out. From day 2, the ETH/USD price behind every dollar amount is Chainlink's on-chain feed, and the check rebuilds it from the feed's events too, so every input to the world is on-chain.

Day 0 was committed at block 133,565,154 with state hash `0xac7f24db…a27b8f18`. Replayed independently: `MATCH`, and all 450 of its trades match the pool on-chain.

The full scheme (seeds, state hashes, species and fossil Merkle roots, disputes) is in **[PROOF.md](PROOF.md)**.

## On-chain

| | Address |
|---|---|
| Token ($PRIMORDIAL) | `0x8737ca3d8395833124253c6657b296d8086b639e` |
| FossilRecord (`primordial-age-1`) | `0x68e69a54d12dFD11087729A21EBB9040287Ea421` |
| Randomness adapter (D20DAO VRF) | `0x1B6716A58ce1b27b070793411b59cc86c2c0122a` |
| Chainlink ETH/USD (the world's dollar price from day 2) | `0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9` |
| Expeditions (Field Season, opens 12 Dec 2026 02:51:19 UTC) | `0x7e61f0e88C81cCb2846f4fF0546ae22f2357b27e` |

Robinhood Chain mainnet. The token trades in a Uniswap v4 pool (Pons V3, paired with ETH).

## How it fits together

```
 token swaps ──► sequencer/chainfeed.js ──► feed: one reading per 57.6 s step (trades, price, holders)
                                                  │
 VRF randomness ◄── FossilRecord ◄── sequencer ◄──┤  engine.js steps the world, 1,500 steps per day
                         ▲                        │
                         └── commitDay(stateHash, speciesRoot, fossilRoot) every sunrise
                                                  │
 primordialrh.com ◄── server/server.js ◄──────────┘  the site replays the same world in your browser
```

| Path | What it does |
|---|---|
| `engine.js` | The world: genomes, brains, food, eras, species, holder lines, the market climate. Deterministic. |
| `proof.js` | Canonical state hashing and Merkle leaves, shared by the engine, the site and the contracts. |
| `creatures.js`, `parts/`, `build.js` | The 3D site. `npm run build` assembles it into `dist/index.html`. |
| `sequencer/` | Runs the one official world: reads the token's swaps, buys randomness, commits each day. Includes the gas policy. |
| `server/` | Serves the site and the public world data, and keeps the sequencer running. |
| `contracts/` | `FossilRecord`, the D20 randomness adapter, `SpeciesRegistry`, `Expeditions` (Field Season escrow and the Wild Reserve), the deploy scripts and tests. |
| `verify-live.js` | Independent replay of the live world against the chain. |
| `feedcheck.js` | Checks the published trade feed against the token's pool swaps on-chain (`verify-live.js --check-feed`). |
| `verify.js`, `rehearse.js` | Replay and rehearse the preview world (simulated market) from any seed. |

## Run it locally

```bash
npm install
npm run build               # builds dist/index.html (and test/index.html with a local three.js)
npm run test:feed           # chain feed decoding, attribution, resume, safety margins
npm run test:policy         # gas policy
npm run test:contracts      # FossilRecord against an 80-day engine transcript
npm run test:adapter        # VRF adapter
npm run test:expeditions    # Expeditions: escrow, every settlement, reclaim, the reserve's daily limit
npm run test:field          # Field Season plumbing: chain → feed → world → settlement
npm run test:chainlink      # ETH/USD from Chainlink: the feed's prices and the verifier's rebuild
npm run sequencer:rehearse  # a simulated 12-day run of the sequencer
```

Open `test/index.html` to watch the preview world. Served next to a sequencer (see `server/`), the same page switches to the live world.

## License

MIT. Not affiliated with Robinhood. Nothing here is financial advice.
