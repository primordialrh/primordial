#!/usr/bin/env node
/* Replay a day of the live Primordial world yourself and check it against Robinhood Chain.

   Usage:
     node verify-live.js                 verify every day that has been committed on-chain
     node verify-live.js --day 3         verify one day
     node verify-live.js --check-feed    also check the trade feed against the pool's swaps on-chain
   Options:
     --site   https://primordialrh.com             where the public trade feed is published
     --rpc    https://rpc.mainnet.chain.robinhood.com
     --record 0x68e69a54d12dFD11087729A21EBB9040287Ea421   the FossilRecord contract

   What it trusts and what it checks:
     - The world rules are this repo's engine.js. Read them.
     - Each day's randomness is read from the FossilRecord contract (not from our site).
     - The trades come from the published feed (one reading per step, with the ETH/USD price used),
       because the dollar price is not on-chain. Every trade in it is a real swap in the token's pool,
       with its transaction hash, so you can check any of them on-chain.
     - It replays the day from genesis and compares the full-state hash with the one committed on-chain.
   With --check-feed it also checks the feed itself against the chain (feedcheck.js): every trade in it is a real
   swap in the token's pool, in the right step, with the right side and size, and no swap is left out.
   Needs Node 18+ and nothing else. */
const E = require('./engine.js'), PF = require('./proof.js');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const SITE = arg('site', 'https://primordialrh.com').replace(/\/$/, '');
const RPC = arg('rpc', 'https://rpc.mainnet.chain.robinhood.com');
const RECORD = arg('record', '0x68e69a54d12dFD11087729A21EBB9040287Ea421');
const ONLY = arg('day') === undefined ? null : +arg('day');
const OFFCHAIN = process.argv.includes('--no-chain'); // testing only: compare with the site's published records instead
const CHECK_FEED = process.argv.includes('--check-feed');
const SEED = 7, TPD = 1500;

const getJSON = async p => { const r = await fetch(SITE + p); if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json(); };
let rpcId = 0;
const call = async (data) => {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'eth_call', params: [{ to: RECORD, data }, 'latest'] }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
};
const u16 = n => n.toString(16).padStart(64, '0');
const chainRandomness = async d => { const r = await call('0x550e4e7f' + u16(d)); return /^0x0+$/.test(r) ? null : r; };
const chainDay = async d => {
  const r = (await call('0x49911610' + u16(d))).slice(2); const w = i => '0x' + r.slice(i * 64, i * 64 + 64);
  const committedAt = parseInt(w(7), 16); if (!committedAt) return null;
  return { seed: w(0), stateHash: w(1), speciesRoot: w(2), fossilRoot: w(3), pop: parseInt(w(4), 16), living: parseInt(w(5), 16), fossils: parseInt(w(6), 16), committedAt };
};
const chainNextDay = async () => parseInt(await call('0x2d1558aa'), 16);

(async () => {
  console.log(`Primordial live verifier\n  feed:   ${SITE}\n  record: ${RECORD}${OFFCHAIN ? ' (skipped: --no-chain)' : ` on ${RPC}`}\n`);
  const world = await getJSON('/world/world.json');
  const committed = OFFCHAIN ? null : await chainNextDay();
  const days = ONLY !== null ? [ONLY] : OFFCHAIN ? [0] : [...Array(committed).keys()];
  if (!days.length) { console.log('No day has been committed on-chain yet. The first one seals 24 hours after launch.'); return; }
  const last = Math.max(...days);

  // the feed for every day up to the last one we check (a day's last step reads its own day's readings)
  const feed = new Map();
  for (let d = 0; d <= last; d++) feed.set(d, await getJSON(`/world/feed/day-${d}.json`));
  const marketTick = k => { const d = Math.floor(k / TPD), r = feed.get(d) && feed.get(d)[k - d * TPD]; if (!r) throw new Error(`feed reading ${k} is missing`); return r; };

  // the feed itself, against the token's pool on-chain
  let feedBad = 0;
  if (CHECK_FEED && !OFFCHAIN) {
    const FC = require('./feedcheck.js'), latest = await getJSON('/world/feed/latest.json');
    if (!latest.pool) throw new Error('the site does not publish the pool id yet');
    console.log(`Checking the feed against pool ${latest.pool}`);
    const frpc = FC.rpcClient(RPC);
    for (const d of days) {
      const r = await FC.checkDay({ rpc: frpc, feed: feed.get(d), day: d, genesisMs: world.genesisMs, pool: latest.pool, expeditions: world.expeditions || null,
        chainlink: world.ethUsd && world.ethUsd.source === 'chainlink' ? { proxy: world.ethUsd.feed, fromStep: world.ethUsd.fromStep } : null, log: console.log });
      console.log(`day ${String(d).padStart(2)}  ${r.ok ? 'FEED OK ' : 'FEED BAD'}  ${r.trades} trades in the feed, ${r.swaps} swaps in the pool${world.expeditions ? `, ${r.expeditions} expeditions` : ''}${r.ethUsdChecked ? `, ETH/USD = Chainlink on ${r.ethUsdChecked} steps` : ''}`);
      for (const p of r.problems.slice(0, 20)) console.log('          ' + p);
      if (r.problems.length > 20) console.log(`          ... and ${r.problems.length - 20} more`);
      if (!r.ok) feedBad++;
    }
    console.log('');
  }

  // randomness: from the chain (the site's copy is only compared, never used, unless --no-chain)
  const rand = {}, site = await getJSON('/world/rand.json').catch(() => ({}));
  for (let d = 0; d <= last + 1; d++) {
    const r = OFFCHAIN ? site[d] : await chainRandomness(d);
    if (!r) { if (d <= last) throw new Error(`no randomness for day ${d} yet`); continue; }
    if (site[d] && site[d].toLowerCase() !== r.toLowerCase()) console.log(`  ! the site's copy of day ${d}'s randomness differs from the chain; using the chain`);
    rand[d] = r;
  }

  const w = new E.World({ seed: SEED, ticksPerDay: TPD, keepCheckpoints: 1, marketTick, rules: world.rules || {}, // Field Season rules, from the day they switch on
    vrf: d => { if (!rand[d]) throw new Error(`randomness for day ${d} is not available`); return PF.unhex(rand[d]); } });
  if (w.genesisHash !== undefined) console.log(`  genesis ${w.genesisHash}  (token ${world.token})\n`);

  let ok = 0, bad = 0;
  for (const d of days) {
    while (w.dayLog.length <= d) w.step();
    const mine = w.dayLog[d];
    const theirs = OFFCHAIN ? await getJSON(`/world/days/day-${d}.record.json`) : await chainDay(d);
    if (!theirs) { console.log(`day ${d}: replayed ${mine.stateHash}, not committed yet`); continue; }
    const same = ['stateHash', 'speciesRoot', 'fossilRoot'].every(k => String(mine[k]).toLowerCase() === String(theirs[k]).toLowerCase());
    same ? ok++ : bad++;
    console.log(`day ${String(d).padStart(2)}  ${same ? 'MATCH   ' : 'MISMATCH'}  state ${mine.stateHash}  pop ${mine.pop}${same ? '' : `\n          on record ${theirs.stateHash}`}`);
  }
  console.log(`\n${ok} day(s) match${bad ? `, ${bad} DO NOT` : ''}.${CHECK_FEED && !OFFCHAIN ? (feedBad ? ` The feed does not match the chain on ${feedBad} day(s).` : ' The feed matches the chain.') : ''}`);
  process.exit(bad || feedBad ? 1 : 0);
})().catch(e => { console.error('error:', e.message); process.exit(2); });
