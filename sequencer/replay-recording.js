/* Replays a recorded real Pons token (logs captured from Robinhood Chain mainnet) through the live feed and the
   world, exactly as the server would see it, advancing the chain head block by block.
     node sequencer/replay-recording.js recording.json.gz */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { ChainFeed } = require('./chainfeed.js');
const E = require('../engine.js');

const rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(process.argv[2])).toString());
const un = a => ({ address: a[0], topics: a[1], data: a[2], blockNumber: '0x' + a[3].toString(16), logIndex: '0x' + a[4].toString(16), transactionHash: a[5], blockTimestamp: '0x' + a[6].toString(16) });
const logs = [...rec.launch, ...rec.curveLogs, ...rec.init, ...rec.swaps, ...rec.transfers].map(un);
const L0 = rec.launch[0][3], T0 = rec.launch[0][6], END = rec.head.n, TEND = rec.head.ts;
const tsOf = n => T0 + (n - L0) * (TEND - T0) / (END - L0); // blocks between logs: interpolate (only the head uses it)
let headN = L0;
let calls = 0, logCalls = 0;
const rpc = {
  chainId: async () => 4663,
  head: async () => { calls++; return { n: headN, ts: Math.floor(tsOf(headN)) }; },
  block: async n => { calls++; const l = logs.find(x => parseInt(x.blockNumber, 16) === n); return { n, ts: l ? parseInt(l.blockTimestamp, 16) : Math.floor(tsOf(n)) }; },
  tx: async h => { calls++; return { from: rec.txFrom[h] }; },
  ethCall: async (to, data) => { calls++; if (data === '0x313ce567') return '0x' + (to.toLowerCase() === rec.token ? rec.decimals : 6).toString(16); throw new Error('unexpected eth_call'); },
  logs: async f => {
    calls++; logCalls++;
    const from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16);
    if (to > headN) throw new Error('query beyond head');
    return logs.filter(l => {
      const n = parseInt(l.blockNumber, 16);
      if (n < from || n > to || l.address !== f.address.toLowerCase()) return false;
      return (f.topics || []).every((t, i) => t === null || t === undefined || (Array.isArray(t) ? t.includes(l.topics[i]) : l.topics[i] === t));
    });
  }
};

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-'));
  const feed = new ChainFeed({ rpc, token: rec.token, dataDir: dir, ethUsd: async () => { throw new Error('a USDG launch must not need ETH/USD'); }, log: m => console.log('  ' + m) });
  headN = L0 + 50; await feed.init();
  // advance the chain like real time: ~10 s of blocks per poll
  const perPoll = Math.round(10 * (END - L0) / (TEND - T0));
  let polls = 0;
  for (headN = L0 + 50; headN < END; headN = Math.min(END, headN + perPoll)) { await feed.poll(); polls++; }
  headN = END; await feed.poll();

  // what the world saw
  let trades = 0, buys = 0, sells = 0, vol = 0, wallets = new Set(), maxTr = 0, pool = 0, curve = 0;
  const gradStep = Math.floor(((rec.init.find(a => a[1][1] === rec.pool) || [])[6] * 1000 - feed.genesisMs) / (86400000 / 1500));
  for (let k = 0; k <= feed.finalThrough; k++) {
    const r = feed.tick(k);
    for (const t of r.trades) { trades++; vol += t[1]; t[0] === 'b' ? buys++ : sells++; wallets.add(t[2]); if (k >= gradStep) pool++; else curve++; }
    maxTr = Math.max(maxTr, r.trades.length);
  }
  const expectCurve = rec.curveLogs.length, expectPool = rec.swaps.length;
  console.log(`\nrecorded: ${expectCurve} curve trades, ${expectPool} official-pool swaps, ${rec.init.length} pools created (${rec.init.length - 1} decoys), ${rec.transfers.length} transfers`);
  console.log(`feed:     ${feed.finalThrough + 1} steps released over ${polls} polls (${logCalls} log queries, ${calls} RPC calls in all)`);
  console.log(`          ${trades} trades (${curve} on the curve, ${pool} after graduation at step ${gradStep}); ${buys} buys / ${sells} sells; $${vol.toLocaleString()} volume; ${wallets.size} wallets; busiest step ${maxTr} trades`);
  console.log(`          holders at the end: ${feed.tick(feed.finalThrough).holders}; last price $${feed.tick(feed.finalThrough).price}`);
  const ok = trades === expectCurve + expectPool;
  console.log(ok ? 'CHECK every recorded trade reached the world exactly once' : `CHECK FAILED: ${trades} vs ${expectCurve + expectPool}`);

  // run the world on it
  const w = new E.World({ seed: 7, ticksPerDay: 1500, marketTick: k => feed.tick(k) });
  while (w.tick < feed.finalThrough + 1) w.step();
  const own = w.mkt.own || {}, lines = Object.values(own);
  console.log(`world:    day ${w.day().toFixed(2)}, ${w.creatures.length} alive, ${w.livingSpecies().length} species; sunlight ${(w.mkt.mul * 100).toFixed(0)}%`);
  console.log(`          ${lines.length} holder lines: ${lines.reduce((a, o) => a + o.n, 0)} founders hatched, ${lines.filter(o => o.hold === 0).length} lines starving after a sell, ${(w.mkt.q || []).length} still queued; ${w.creatures.filter(c => c.line).length} creatures carry a holder line`);
  // determinism: a second world from the published readings gives the same state hash
  const w2 = new E.World({ seed: 7, ticksPerDay: 1500, marketTick: k => JSON.parse(JSON.stringify(feed.tick(k))) });
  while (w2.tick < w.tick) w2.step();
  console.log(w2.stateJSON() === w.stateJSON() ? 'CHECK a viewer replaying the published readings gets the identical world' : 'CHECK FAILED: replay diverged');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
