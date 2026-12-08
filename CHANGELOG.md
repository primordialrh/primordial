# Changelog

All notable changes to Primordial. Dates are UTC.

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
