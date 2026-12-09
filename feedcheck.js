/* Primordial feed check: is the published trade feed the token's real trading, no more and no less?

   For each day it compares the published feed (/world/feed/day-N.json) with the Swap events of the token's
   Uniswap v4 pool on Robinhood Chain, over exactly that day's time window:
     - every trade in the feed is a real swap in the pool, in the transaction the feed names, in the right step
     - every swap in the pool during that window is in the feed (nothing left out)
     - each trade's side (buy or sell) matches the chain
     - each trade's dollar size matches the swap's ETH amount at the ETH/USD price the feed recorded for that step
   The ETH/USD price itself is not on-chain; it is the one input you take from the feed. Every trade's ETH amount is.

   Used by verify-live.js --check-feed. Runs in Node 18+ or a browser (no dependencies). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PrimordialFeedCheck = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const POOL_MANAGER = '0x8366a39cc670b4001a1121b8f6a443a643e40951';
  const SWAP = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f';
  const TPD = 1500, STEP_MS = 86400000 / TPD;
  const word = (data, i) => '0x' + data.slice(2 + i * 64, 2 + (i + 1) * 64);
  const i128 = w => { let v = BigInt('0x' + w.slice(-32)); if (v >= (1n << 127n)) v -= (1n << 128n); return v; };
  const hex = n => '0x' + n.toString(16);

  function rpcClient(url, fetchImpl) {
    const F = fetchImpl || fetch; let id = 0;
    const call = async (method, params) => {
      for (let a = 0; ; a++) {
        try {
          const j = await (await F(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })).json();
          if (j.error) throw Object.assign(new Error(method + ': ' + j.error.message), { rpc: true });
          return j.result;
        } catch (e) { if (e.rpc || a >= 4) throw e; await new Promise(r => setTimeout(r, 400 * 2 ** a)); }
      }
    };
    return {
      head: async () => parseInt(await call('eth_blockNumber', []), 16),
      blockTs: async n => parseInt((await call('eth_getBlockByNumber', [hex(n), false])).timestamp, 16),
      logs: f => call('eth_getLogs', [f])
    };
  }

  /* The first block whose timestamp is >= ts (seconds). */
  async function blockAt(rpc, ts, lo, hi, cache) {
    const T = async n => { if (!cache.has(n)) cache.set(n, await rpc.blockTs(n)); return cache.get(n); };
    while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (await T(mid) < ts) lo = mid + 1; else hi = mid; }
    return lo;
  }

  /* opts: { rpc, feed (array of 1500 readings for the day), day, genesisMs, pool, launchBlock?, log? }
     Returns { ok, day, trades, swaps, problems: [..] }. */
  async function checkDay(opts) {
    const { rpc, feed, day, genesisMs, pool } = opts, log = opts.log || (() => {});
    const problems = [], cache = new Map();
    const t0 = Math.floor((genesisMs + day * TPD * STEP_MS) / 1000), t1 = Math.floor((genesisMs + (day + 1) * TPD * STEP_MS) / 1000);
    const head = await rpc.head(), lo0 = opts.launchBlock || 0;
    if (await rpc.blockTs(head) < t1) throw new Error(`day ${day} has not finished on-chain yet`);
    const b0 = await blockAt(rpc, t0, lo0, head, cache), b1 = await blockAt(rpc, t1, b0, head, cache) - 1;
    log(`  day ${day}: blocks ${b0} to ${b1}`);

    // every swap in the pool during the window
    const swaps = [];
    for (let from = b0, range = 5000; from <= b1;) {
      const to = Math.min(b1, from + range - 1);
      let got;
      try { got = await rpc.logs({ address: POOL_MANAGER, fromBlock: hex(from), toBlock: hex(to), topics: [SWAP, pool] }); }
      catch (e) { if (range > 100) { range = Math.floor(range / 2); continue; } throw e; }
      swaps.push(...got); from = to + 1;
    }
    for (const l of swaps) {
      const n = parseInt(l.blockNumber, 16);
      l._ts = l.blockTimestamp && parseInt(l.blockTimestamp, 16) > 0 ? parseInt(l.blockTimestamp, 16) : (cache.has(n) ? cache.get(n) : (cache.set(n, await rpc.blockTs(n)), cache.get(n)));
      const a0 = i128(word(l.data, 0)), a1 = i128(word(l.data, 1)); // currency0 = native ETH, currency1 = the token
      l._side = a1 > 0n ? 'b' : a1 < 0n ? 's' : null;
      l._eth = Number(a0 < 0n ? -a0 : a0) / 1e18;
      const at = (l._ts * 1000 - genesisMs) / STEP_MS; l._k = Math.floor(at);
    }
    const real = swaps.filter(l => l._side);

    // compare step by step: the feed's trades in a step against the chain's swaps in that step
    const byStep = new Map();
    for (const l of real) { const a = byStep.get(l._k) || []; a.push(l); byStep.set(l._k, a); }
    let feedTrades = 0;
    for (let i = 0; i < TPD; i++) {
      const k = day * TPD + i, r = feed[i];
      if (!r) { problems.push(`step ${k}: missing from the feed`); continue; }
      const mine = r.trades || [], chain = byStep.get(k) || [];
      feedTrades += mine.length;
      if (mine.length !== chain.length) { problems.push(`step ${k}: feed has ${mine.length} trade(s), the pool has ${chain.length}`); continue; }
      if (!mine.length) continue;
      const txs = new Set(chain.map(l => l.transactionHash.toLowerCase()));
      for (const h of r.tx || []) if (!txs.has(h.toLowerCase())) problems.push(`step ${k}: transaction ${h} has no swap in the pool in this step`);
      for (const h of txs) if (!(r.tx || []).map(x => x.toLowerCase()).includes(h)) problems.push(`step ${k}: swap in ${h} is not in the feed`);
      // same order (chain order), same side, same dollar size at the step's recorded ETH/USD
      chain.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));
      const px = r.ethUsd;
      chain.forEach((l, j) => {
        const t = mine[j];
        if (t[0] !== l._side) problems.push(`step ${k}: trade ${j + 1} is a ${t[0] === 'b' ? 'buy' : 'sell'} in the feed, a ${l._side === 'b' ? 'buy' : 'sell'} on-chain (${l.transactionHash})`);
        if (px) {
          const usd = Math.max(1, Math.round(l._eth * px));
          // the feed rounds ETH/USD to cents when it publishes it; allow that rounding plus a dollar
          if (Math.abs(usd - t[1]) > 1 + Math.ceil(l._eth * 0.01)) problems.push(`step ${k}: trade ${j + 1} is $${t[1]} in the feed, ${l._eth.toFixed(6)} ETH = $${usd} on-chain (${l.transactionHash})`);
        }
      });
    }
    const outside = swaps.length - real.length;
    return { ok: !problems.length, day, blocks: [b0, b1], trades: feedTrades, swaps: real.length, ignored: outside, problems };
  }

  return { checkDay, rpcClient, POOL_MANAGER, SWAP };
});
