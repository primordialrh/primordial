/* Tests for the live market feed against a simulated Robinhood Chain (no network). node sequencer/test-feed.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { ChainFeed, TOPIC, DEFAULTS, _test } = require('./chainfeed.js');
const E = require('../engine.js');

const pad = (h, n = 64) => '0x' + h.replace(/^0x/, '').padStart(n, '0');
const A = s => '0x' + s.repeat(40).slice(0, 40);
const TOKEN = A('7'), CURVE = A('c'), ROUTER = A('9'), POOL_ID = '0x' + 'ab'.repeat(32);
const W = { alice: A('1'), bob: A('2'), carol: A('3'), dave: A('4') };
const enc = (...words) => '0x' + words.map(w => (typeof w === 'bigint' ? (w < 0n ? (1n << 256n) + w : w).toString(16) : w.replace(/^0x/, '')).padStart(64, '0')).join('');
const eth = x => BigInt(Math.round(x * 1e6)) * 10n ** 12n, tok = x => BigInt(Math.round(x)) * 10n ** 18n;

// ---- a tiny fake chain: one block per second from t0 ----
function fakeChain(t0) {
  const logs = [], txs = {}; let headN = 100, li = 0;
  const ts = n => t0 + (n - 100);
  const add = (n, address, topics, data, from) => { const h = from ? '0x' + (n.toString(16) + from.slice(2)).padStart(64, '0') : '0x' + (logs.length + 1).toString(16).padStart(64, '0'); /* logs of one sender in one block share a transaction */ logs.push({ blockNumber: '0x' + n.toString(16), logIndex: '0x' + (li++).toString(16), address: address.toLowerCase(), topics, data, transactionHash: h }); txs[h] = { from: from || ROUTER }; return h; };
  const rpc = {
    chainId: async () => 4663,
    head: async () => ({ n: headN, ts: ts(headN) }),
    block: async n => ({ n, ts: ts(n) }),
    tx: async h => txs[h],
    ethCall: async () => '0x12',
    logs: async f => {
      const from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16);
      return logs.filter(l => {
        const n = parseInt(l.blockNumber, 16);
        if (n < from || n > to || l.address !== f.address.toLowerCase()) return false;
        return (f.topics || []).every((t, i) => t === null || t === undefined || (Array.isArray(t) ? t.includes(l.topics[i]) : l.topics[i] === t));
      });
    }
  };
  return { rpc, add, setHead: n => { headN = n; }, ts };
}

(async () => {
  // decoders
  const buy = { topics: [TOPIC.curveBuy, pad(ROUTER), pad(W.alice)], data: enc(eth(0.05), tok(1e6), eth(0.0005), 0n) };
  const d = _test.decodeCurve(buy, 18);
  assert.deepStrictEqual([d.side, d.wallet, d.eth, d.tokens], ['b', W.alice, 0.05, 1e6]);
  const sell = { topics: [TOPIC.curveSell], data: enc(pad(W.bob), pad(W.bob), tok(5e5), eth(0.02), 0n, 0n) }; // nothing indexed: still decodes
  const s2 = _test.decodeCurve(sell, 18);
  assert.deepStrictEqual([s2.side, s2.wallet, s2.eth, s2.tokens], ['s', W.bob, 0.02, 5e5]);
  const sw = { data: enc(-eth(0.1), tok(2e6), 0n, 0n, 0n, 0n) };
  assert.deepStrictEqual(_test.decodeSwap(sw, true, 18), { side: 'b', eth: 0.1, tokens: 2e6 });
  assert.deepStrictEqual(_test.decodeSwap({ data: enc(eth(0.03), -tok(1e6), 0n, 0n, 0n, 0n) }, true, 18), { side: 's', eth: 0.03, tokens: 1e6 });
  // real Pons V2 logs from Robinhood Chain mainnet (block ~132.52M): a router-routed buy and a direct sell
  const realBuy = { topics: [TOPIC.curveBuy, pad('0xe33e9e479df8802cb0866d5d05258bec4cf62948'), pad('0xcf77883f568e2aca569317ae5002ace65d7eb9e2')],
    data: enc(150000000000000000n, 80837094788674599917931883n, 1500000000000000n, 750000000000000n) };
  const rb = _test.decodeCurve(realBuy, 18);
  assert.deepStrictEqual([rb.side, rb.wallet, rb.eth], ['b', '0xcf77883f568e2aca569317ae5002ace65d7eb9e2', 0.15], 'credits the buyer (tx sender), not the router');
  assert.ok(Math.abs(rb.tokens - 80837094.79) < 1);
  const realSell = { topics: [TOPIC.curveSell, pad('0xe4a727d2cca580d95e52d55930f6aac12ec61075'), pad('0xe4a727d2cca580d95e52d55930f6aac12ec61075')],
    data: enc(1958837143610615299216725n, 3911861616086800n, 39714331127784n, 19857165563892n) };
  const rs = _test.decodeCurve(realSell, 18);
  assert.deepStrictEqual([rs.side, rs.wallet, rs.eth], ['s', '0xe4a727d2cca580d95e52d55930f6aac12ec61075', 0.0039118616160868]);
  // real swaps from a graduated USDG-priced Pons pool (token is currency1, USDG currency0, 6 decimals): the side
  // must match what really happened to the trader's token balance in that transaction
  const realSwaps = [
    ['0x00000000000000000000000000000000000000000000000000000000002a9884ffffffffffffffffffffffffffffffffffffffffffffef4c33d9e86f86f64899', 's', 2.79155],
    ['0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffc1ee36500000000000000000000000000000000000000000001efa09bbb5894f62d36e8', 'b', 65.08],
    ['0x0000000000000000000000000000000000000000000000000000000004fbb28efffffffffffffffffffffffffffffffffffffffffffcb33532d135a26381a000', 's', 83.6],
    ['0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffd273d800000000000000000000000000000000000000000000160035045b6fbe306d91', 'b', 2.98]];
  for (const [data, side, usd] of realSwaps) {
    const x = _test.decodeSwap({ data: data + '0'.repeat(64 * 4) }, true, 18, 6);
    assert.strictEqual(x.side, side); assert.ok(Math.abs(x.eth - usd) / usd < 0.01, x.eth + ' vs ' + usd);
  }
  console.log('ok  decoders (indexed and non-indexed fields, v4 signs, real Pons mainnet logs incl. a USDG pool)');

  // ---- a launch, curve trades, graduation, pool trades ----
  const T0 = 1800000000, ch = fakeChain(T0), stepS = DEFAULTS.stepMs / 1000;
  const blockAt = sec => 100 + Math.round(sec);
  ch.add(100, DEFAULTS.ponsFactory, [TOPIC.tokenLaunched, pad(TOKEN), pad(CURVE), pad(W.dave)], enc(pad('0'), pad('0'), 4200000000000000000n));
  ch.add(100, TOKEN, [TOPIC.transfer, pad('0'), pad(CURVE)], enc(tok(1e9)));
  const curveTrade = (sec, who, side, ethAmt, tokens) => {
    const n = blockAt(sec);
    if (side === 'b') { ch.add(n, CURVE, [TOPIC.curveBuy, pad(ROUTER), pad(who)], enc(eth(ethAmt), tok(tokens), 0n, 0n)); ch.add(n, TOKEN, [TOPIC.transfer, pad(CURVE), pad(who)], enc(tok(tokens))); }
    else { ch.add(n, CURVE, [TOPIC.curveSell, pad(who), pad(who)], enc(tok(tokens), eth(ethAmt), 0n, 0n)); ch.add(n, TOKEN, [TOPIC.transfer, pad(who), pad(CURVE)], enc(tok(tokens))); }
  };
  curveTrade(1, W.dave, 'b', 0.02, 2e6);          // creator's own buy in the launch: $60 at $3000, no founder
  curveTrade(10, W.alice, 'b', 0.05, 4e6);        // $150: a founder
  curveTrade(70, W.bob, 'b', 0.1, 7e6);           // step 1: $300
  curveTrade(130, W.carol, 'b', 0.01, 6e5);       // step 2: $30, too small
  curveTrade(131, W.bob, 's', 0.03, 2e6);         // step 2: bob sells, his line starves
  // graduation at t=200: Initialize on the PoolManager with the Pons hook, ETH as currency0
  ch.add(blockAt(200), DEFAULTS.poolManager, [TOPIC.v4Initialize, POOL_ID, pad('0'), pad(TOKEN)], enc(0n, 200n, pad(DEFAULTS.ponsHook), 0n, 0n));
  // a swap on someone else's pool (must be ignored) and two on ours, sent through a router
  ch.add(blockAt(250), DEFAULTS.poolManager, [TOPIC.v4Swap, '0x' + 'cd'.repeat(32), pad(ROUTER)], enc(-eth(5), tok(1), 0n, 0n, 0n, 0n), W.carol);
  ch.add(blockAt(250), DEFAULTS.poolManager, [TOPIC.v4Swap, POOL_ID, pad(ROUTER)], enc(-eth(0.2), tok(9e6), 0n, 0n, 0n, 0n), W.carol);
  ch.add(blockAt(250), TOKEN, [TOPIC.transfer, pad(DEFAULTS.poolManager), pad(W.carol)], enc(tok(9e6)));
  ch.add(blockAt(251), DEFAULTS.poolManager, [TOPIC.v4Swap, POOL_ID, pad(ROUTER)], enc(eth(0.05), -tok(3e6), 0n, 0n, 0n, 0n), W.dave);
  ch.add(blockAt(251), TOKEN, [TOPIC.transfer, pad(W.dave), pad(DEFAULTS.poolManager)], enc(tok(3e6)), W.dave);
  // a buy sent by a relayer for a smart wallet: the tokens land with the wallet, not the transaction's sender
  ch.add(blockAt(252), DEFAULTS.poolManager, [TOPIC.v4Swap, POOL_ID, pad(ROUTER)], enc(-eth(0.04), tok(1e6), 0n, 0n, 0n, 0n), A('5'));
  ch.add(blockAt(252), TOKEN, [TOPIC.transfer, pad(DEFAULTS.poolManager), pad(ROUTER)], enc(tok(1e6)), A('5'));
  ch.add(blockAt(252), TOKEN, [TOPIC.transfer, pad(ROUTER), pad(W.alice)], enc(tok(1e6)), A('5'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-'));
  const feed = new ChainFeed({ rpc: ch.rpc, token: TOKEN, dataDir: dir, ethUsd: async () => 3000, cfg: { maxRange: 50 }, log: () => {} });
  await feed.init();
  assert.strictEqual(feed.s.curve, CURVE.toLowerCase());
  assert.strictEqual(feed.genesisMs, T0 * 1000);
  // before the chain is past step 0 + safety, nothing is released
  ch.setHead(blockAt(stepS + 10)); await feed.poll();
  assert.strictEqual(feed.finalThrough, -1, 'step 0 must wait for the safety margin');
  assert.throws(() => feed.tick(0));
  ch.setHead(blockAt(330)); await feed.poll();
  const r0 = feed.tick(0), r1 = feed.tick(1), r2 = feed.tick(2), r4 = feed.tick(4);
  assert.deepStrictEqual(r0.trades.map(t => t.slice(0, 3)), [['b', 60, W.dave], ['b', 150, W.alice]]);
  assert.strictEqual(r0.buy, 210); assert.strictEqual(r0.sell, 0);
  assert.deepStrictEqual(r1.trades.map(t => t.slice(0, 3)), [['b', 300, W.bob]]);
  assert.deepStrictEqual(r2.trades.map(t => [t[0], t[1], t[2]]), [['b', 30, W.carol], ['s', 90, W.bob]]);
  assert.ok(r0.trades.every(t => t[3] >= 0 && t[3] < 1 && t[4] === 1));
  assert.strictEqual(r1.holders, 3, 'dave, alice, bob hold; the curve does not count');
  assert.deepStrictEqual(r4.trades.map(t => t.slice(0, 3)), [['b', 600, W.carol], ['s', 150, W.dave], ['b', 120, W.alice]], 'pool trades: ours only, credited to whoever got or gave the tokens');
  assert.strictEqual(feed.tick(3).trades.length, 0);
  console.log('ok  curve trades, graduation, v4 pool trades, holders, safety margin');

  // resume from disk gives the same readings
  const again = new ChainFeed({ rpc: ch.rpc, token: TOKEN, dataDir: dir, ethUsd: async () => 3000, log: () => {} });
  assert.deepStrictEqual(again.tick(4), r4);
  assert.throws(() => new ChainFeed({ rpc: ch.rpc, token: A('8'), dataDir: dir, ethUsd: async () => 1 }), /another token/);
  console.log('ok  resume from disk; refuses a different token');

  // a provider that refuses wide log queries (like a 10-block cap): the feed narrows its window and still gets everything
  {
    const capped = Object.assign({}, ch.rpc, { logs: async f => { if (parseInt(f.toBlock, 16) - parseInt(f.fromBlock, 16) + 1 > 10) { const e = new Error('eth_getLogs: up to a 10 block range'); e.tooBig = true; throw e; } return ch.rpc.logs(f); } });
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-cap-'));
    const f2 = new ChainFeed({ rpc: capped, token: TOKEN, dataDir: d2, ethUsd: async () => 3000, cfg: { maxRange: 64 }, log: () => {} });
    f2.s.launchBlock = 100; f2.s.curve = CURVE.toLowerCase(); f2.s.genesisMs = T0 * 1000; f2.s.scanned = 99; f2.s.protocol = feed.s.protocol.slice(0, 6);
    await f2.poll();
    for (const k of [0, 1, 2, 4]) assert.deepStrictEqual(f2.tick(k).trades, feed.tick(k).trades, 'same readings under a capped provider, step ' + k);
    console.log('ok  narrows its query window when a provider caps the block range');
  }

  // the real engine runs on these readings: alice's $150 buy queues a founder; bob's sell starves his line
  const quiet = k => { try { return feed.tick(k); } catch (e) { return { price: r4.price, holders: r4.holders, buy: 0, sell: 0, trades: [] }; } };
  const w = new E.World({ seed: 7, ticksPerDay: 1500, marketTick: quiet });
  for (let i = 0; i < 300; i++) w.step();
  const own = w.mkt.own || {};
  assert.ok(own[W.alice] && own[W.alice].n >= 1, 'alice\'s buy hatched a founder');
  assert.ok(own[W.bob] && own[W.bob].hold === 0, 'bob sold, his line is marked');
  assert.ok(!own[W.carol] || own[W.carol].usd >= 100, 'carol\'s $30 buy hatched nothing, her $600 pool buy counts');
  assert.ok(!own[W.dave], 'a $60 buy does not hatch');
  console.log('ok  engine: founders from real buys, sells starve lines');
  // the sequencer in live mode: never steps past the last final reading + 2, and waits rather than guessing
  const { Sequencer, fakeChain: fakeRecord } = require('./sequencer.js');
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'seq-'));
  let nowMs = T0 * 1000 + 3600e3; // an hour after genesis
  const seq = new Sequencer({ chain: fakeRecord([0.02], () => 0, () => {}), now: () => nowMs, start: T0 * 1000, dataDir: sdir, log: () => {},
    market: k => feed.tick(k), marketFinal: () => feed.finalThrough });
  await seq.tick(); await seq.tick();
  assert.strictEqual(seq.world.tick, feed.finalThrough + 2, 'stops where the market data stops');
  assert.strictEqual(seq.world.mkt.own[W.alice].usd, 120, 'her latest buy, the one routed through a smart wallet');
  console.log('ok  sequencer waits for final market data (world at step ' + seq.world.tick + ', market final through ' + feed.finalThrough + ')');
  // ---- Pons V3: instant launch into a locked Uniswap v4 pool (structure of a real mainnet launch transaction) ----
  {
    const T3 = 1800100000, c3 = fakeChain(T3), at = sec => 100 + Math.round(sec);
    const TOK3 = A('6'), HOOK3 = '0xb496109611aafb4f4b3792fff19f7bc80e5d65cc', LOCK3 = '0xa147624fd91da5586ed01506ddf598888e7a4631', EXEC3 = '0xf4448c66031f84937c3393a046e003fc96fac03e';
    const POOL3 = '0x' + 'd0'.repeat(32), DECOY = '0x' + 'ee'.repeat(32), CREATOR = W.dave;
    const V3F = DEFAULTS.ponsV3Factory;
    // the launch transaction (one sender: the creator)
    c3.add(100, TOK3, [TOPIC.transfer, pad('0'), pad(V3F)], enc(tok(1e9)), CREATOR);
    c3.add(100, V3F, [TOPIC.launchHook, pad(TOK3), pad(HOOK3)], '0x', CREATOR);
    c3.add(100, TOK3, [TOPIC.transfer, pad(V3F), pad(EXEC3)], enc(tok(1e9)), CREATOR);
    c3.add(100, DEFAULTS.poolManager, [TOPIC.v4Initialize, POOL3, pad('0'), pad(TOK3)], enc(0n, 200n, pad(HOOK3), 0n, 0n), CREATOR);
    c3.add(100, TOK3, [TOPIC.transfer, pad(EXEC3), pad(DEFAULTS.poolManager)], enc(tok(1e9)), CREATOR);
    // the creator's opening buy, routed through the hook: 0.02 ETH for 10M tokens
    c3.add(100, DEFAULTS.poolManager, [TOPIC.v4Swap, POOL3, pad(HOOK3)], enc(-eth(0.02), tok(1e7), 0n, 0n, 0n, 0n), CREATOR);
    c3.add(100, TOK3, [TOPIC.transfer, pad(DEFAULTS.poolManager), pad(HOOK3)], enc(tok(1e7)), CREATOR);
    c3.add(100, TOK3, [TOPIC.transfer, pad(HOOK3), pad(CREATOR)], enc(tok(1e7)), CREATOR);
    c3.add(100, V3F, [TOPIC.tokenLaunchedInstant, pad(TOK3), pad(CREATOR), pad('0')], enc(0n, 4450025n, 201000n), CREATOR);
    // someone makes a decoy pool for the same token without the hook, and trades in it: must be ignored
    c3.add(at(20), DEFAULTS.poolManager, [TOPIC.v4Initialize, DECOY, pad('0'), pad(TOK3)], enc(0n, 60n, pad('0'), 0n, 0n), W.carol);
    c3.add(at(25), DEFAULTS.poolManager, [TOPIC.v4Swap, DECOY, pad(ROUTER)], enc(-eth(3), tok(1), 0n, 0n, 0n, 0n), W.carol);
    // normal trades in the real pool
    c3.add(at(30), DEFAULTS.poolManager, [TOPIC.v4Swap, POOL3, pad(ROUTER)], enc(-eth(0.05), tok(2e7), 0n, 0n, 0n, 0n), W.alice);
    c3.add(at(30), TOK3, [TOPIC.transfer, pad(DEFAULTS.poolManager), pad(W.alice)], enc(tok(2e7)), W.alice);
    c3.add(at(80), DEFAULTS.poolManager, [TOPIC.v4Swap, POOL3, pad(ROUTER)], enc(eth(0.01), -tok(5e6), 0n, 0n, 0n, 0n), CREATOR);
    c3.add(at(80), TOK3, [TOPIC.transfer, pad(CREATOR), pad(DEFAULTS.poolManager)], enc(tok(5e6)), CREATOR);
    const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-v3-'));
    // the public Robinhood Chain RPC returns blockTimestamp "0x0" on logs: it must be treated as missing
    const zeroTs = Object.assign({}, c3.rpc, { logs: async f => (await c3.rpc.logs(f)).map(l => Object.assign({}, l, { blockTimestamp: '0x0' })) });
    const f3 = new ChainFeed({ rpc: zeroTs, token: TOK3, dataDir: d3, ethUsd: async () => 3000, log: () => {} });
    await f3.init();
    assert.strictEqual(f3.s.version, 3); assert.strictEqual(f3.s.pool, POOL3); assert.strictEqual(f3.s.curve, null);
    assert.strictEqual(f3.genesisMs, T3 * 1000);
    c3.setHead(at(200)); await f3.poll();
    const s0 = f3.tick(0), s1 = f3.tick(1);
    assert.deepStrictEqual(s0.trades.map(x => x.slice(0, 3)), [['b', 60, CREATOR], ['b', 150, W.alice]], 'opening buy credited to the creator, not the hook; decoy pool ignored');
    assert.deepStrictEqual(s1.trades.map(x => x.slice(0, 3)), [['s', 30, CREATOR]]);
    assert.strictEqual(s0.holders, 2, 'creator and alice; factory, executor, hook, pool manager and locker are not holders');
    console.log('ok  Pons V3: instant launch, opening buy via the hook, decoy pool ignored, holders, blockTimestamp "0x0" from the RPC');
  }
  console.log('all feed tests passed');
})().catch(e => { console.error(e); process.exit(1); });
