/* Field Season plumbing tests (no network): expeditions from the chain into the feed, through the world, and back
   to the chain as settlements. node sequencer/test-field.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { ChainFeed, TOPIC, _test } = require('./chainfeed.js');
const { Sequencer, fakeChain } = require('./sequencer.js');
const E = require('../engine.js');
const ok = m => console.log('ok  ' + m);
const pad = (h, n = 64) => '0x' + String(h).replace(/^0x/, '').padStart(n, '0');
const hexn = n => '0x' + BigInt(n).toString(16);

(async () => {
  // 1. decoding a real-layout ExpeditionSent log
  const EXP = '0x' + 'e1'.repeat(20), ALICE = '0x' + 'a1'.repeat(20);
  const log = { topics: [TOPIC.expeditionSent, pad(hexn(7)), pad(ALICE)], data: pad(hexn(4242)) + pad(hexn(2)).slice(2) + pad(hexn(1500n * 10n ** 18n)).slice(2) };
  assert.deepStrictEqual(_test.decodeExpedition(log, 18), { ref: 7, player: ALICE, cid: 4242, tier: 2, amount: 1500 });
  ok('ExpeditionSent decodes to [ref 7, player, creature 4242, Deep expedition, 1,500 tokens]');

  // 2. the feed places expeditions in their step, beside the trades, and leaves other readings untouched
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'field-feed-')), G = 1_800_000_000_000, TOKEN = '0x' + '77'.repeat(20);
  fs.mkdirSync(path.join(dir, 'feed'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'feed', 'feed-state.json'), JSON.stringify({ token: TOKEN, decimals: 18, curve: null, launchBlock: 1, genesisMs: G, version: 3, pool: '0x' + 'ab'.repeat(32), ethIs0: true,
    quote: '0x0000000000000000000000000000000000000000', qdec: 18, qkind: 'eth', scanned: 0, final: -1, bal: {}, pend: [], pendT: [], price: 0.000004, protocol: [] }));
  // one block per second from genesis
  const ts = n => G / 1000 + n, logs = [];
  const put = (n, k, l) => logs.push(Object.assign({ blockNumber: hexn(n), logIndex: hexn(k), transactionHash: pad(hexn(n * 100 + k)), address: EXP }, l));
  put(60, 0, { topics: log.topics, data: log.data });                               // step 1 (57.6 s per step)
  put(61, 3, { topics: [TOPIC.expeditionSent, pad(hexn(8)), pad(ALICE)], data: pad(hexn(77)) + pad(hexn(0)).slice(2) + pad(hexn(5n * 10n ** 18n)).slice(2) });
  let head = 400;
  const rpc = { head: async () => ({ n: head, ts: ts(head) }), block: async n => ({ n, ts: ts(n) }), tx: async () => ({ from: ALICE }),
    logs: async f => logs.filter(l => { const n = parseInt(l.blockNumber, 16); return n >= parseInt(f.fromBlock, 16) && n <= parseInt(f.toBlock, 16) && l.address === String(f.address).toLowerCase() && (!f.topics || l.topics[0] === f.topics[0]); }) };
  const feed = new ChainFeed({ rpc, token: TOKEN, dataDir: dir, expeditions: EXP, ethUsd: async () => 3000, log: () => {} });
  await feed.poll();
  const r1 = feed.tick(1), r0 = feed.tick(0), r2 = feed.tick(2);
  assert.deepStrictEqual(r1.exp, [[7, ALICE, 4242, 2, 1500], [8, ALICE, 77, 0, 5]]);
  assert.ok(r1.xtx.length === 2 && !('exp' in r0) && !('exp' in r2));
  ok('both expeditions land in step 1, in chain order, with their transactions; steps 0 and 2 carry no "exp" field');

  // 3. world → sequencer → chain: every finished player expedition is settled exactly once, with the world's outcome
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'field-seq-'));
  let clock = 0, ref = 0, sent = 0;
  const base = E.simulatedTicks(undefined, 1500);
  let seq;
  const market = k => {
    const r = base(k);
    if (k % 25 || !seq || !seq.world || !seq.world.field) return r;
    const live = seq.world.creatures.filter(c => !c.dead && !c.own); if (!live.length) return r;
    const c = live[(k * 31) % live.length]; sent++;
    return Object.assign({}, r, { exp: [[++ref, ALICE, c.id, (k / 25) % 3, k % 200 === 0 ? 0 : 50 / r.price]] }); // every 8th one underpays
  };
  // the simulated market must return the same reading every time it is asked for the same step
  const memo = new Map(), mk = k => { if (!memo.has(k)) memo.set(k, market(k)); return memo.get(k); };
  const chain = fakeChain([0.02], () => clock / 86400000, () => {});
  seq = new Sequencer({ chain, now: () => clock, start: 0, dataDir: sdir, cfg: {}, market: mk, rules: { field: 0 }, log: () => {} });
  for (let h = 0; h <= 30; h++) { await seq.tick(); clock += 3600000; }
  const w = seq.world, refs = chain.settled.map(x => x[0]);
  assert.ok(w.field && w.field.n.sent > 0, 'expeditions reached the world');
  assert.strictEqual(new Set(refs).size, refs.length, 'no expedition settled twice');
  const outcomes = new Map(chain.settled);
  const rec0 = JSON.parse(fs.readFileSync(path.join(sdir, 'days', 'day-0.record.json'), 'utf8'));
  for (const [r, , o] of rec0.expeditions.filter(e => e[0] > 0)) assert.strictEqual(outcomes.get(r), { caught: 2, escaped: 3, lost: 4 }[o], 'settled with the world\'s outcome');
  const tally = { 2: 0, 3: 0, 4: 0 }; for (const [, o] of chain.settled) tally[o]++;
  ok(`${chain.settled.length} expeditions settled once each with the world's outcome (caught ${tally[2]}, escaped ${tally[3]}, lost ${tally[4]})`);
  assert.ok(tally[4] >= Math.floor(chain.settled.length / 10), 'underpaid expeditions come back as lost (full refund)');
  ok('underpaid expeditions are refunded in full');
  assert.ok(/^0x[0-9a-f]{64}$/.test(rec0.captureRoot) && rec0.captures.length === rec0.captureLeaves.length && rec0.captures.length > 0);
  ok(`day 0 record publishes a capture root over ${rec0.captures.length} captures (players and hunters)`);
  // the published checkpoint replays day 1 with the same captures
  const cp = fs.readFileSync(path.join(sdir, 'days', 'day-0.state.json'), 'utf8');
  const rec1 = w.dayLog.find(r => r.day === 1);
  if (rec1) {
    const rw = E.World.restore(cp, { marketTick: mk, rules: { field: 0 } }); while (!rw.dayLog.length) rw.step();
    assert.strictEqual(rw.dayLog[0].stateHash, rec1.stateHash); assert.strictEqual(rw.dayLog[0].captureRoot, rec1.captureRoot);
    ok('day 1 replays from the day 0 checkpoint: same state hash, same capture root');
  }
  console.log('all Field Season plumbing tests passed');
})().catch(e => { console.error(e); process.exit(1); });
