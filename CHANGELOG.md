# Changelog

All notable changes to Primordial. Dates are UTC.

## 1.1.0 — 2026-12-09

- `verify-live.js --check-feed` and `feedcheck.js`: checks the published trade feed against the token's pool on Robinhood Chain. Every trade must be a real swap in the pool, in the right step, with the right side and dollar size, and every swap in the day's window must be in the feed.
- Day 0 committed at world sunrise: `commitDay(0)` in block 133,565,154 (02:51:42 UTC), state hash `0xac7f24db6d358d1f1ba46514ac1898b2a7dfdaea6854bee816b1851da27b8f18`, species root `0xb87032e2b558c4b86355d677c58ad8bca5855be23046c4bbf85aae84c27f16d0`, fossil root empty (no species lost). Independent replay: MATCH. Feed check: 450 of 450 trades match the pool.
- README: HEY Research Lab badge, feed check usage and the day 0 result.

## 1.0.1 — 2026-12-08

- Site: a "Sources & contracts" section linking the source code, changelog, releases, the proof write-up, the live verifier and every on-chain contract on Blockscout.
- Site: a GitHub button in the token bar.
- Site: the page footer now describes the live world instead of the pre-launch preview.

## 1.0.0 — 2026-12-08

- Open-source release: engine, proof library, 3D site, sequencer and live chain feed, server, contracts and tests (MIT).
- `verify-live.js`: replays any committed day from the on-chain randomness and the public trade feed, and compares the state hash, species root and fossil root with the FossilRecord contract.
- PROOF.md updated for the live world: deployed addresses, real VRF randomness, the live trade feed.

## 0.9.0 — 2026-12-08: Genesis

- The world went live at the $PRIMORDIAL launch block on Robinhood Chain (Pons V3, Uniswap v4 pool paired with ETH), 02:51 UTC.
- FossilRecord `0x68e69a54d12dFD11087729A21EBB9040287Ea421` deployed (world tag `primordial-age-1`) with the D20DAO VRF randomness adapter `0x1B6716A58ce1b27b070793411b59cc86c2c0122a`.
- The sequencer reads every swap in the token's pool, requests daily randomness and commits each day at world sunrise.
