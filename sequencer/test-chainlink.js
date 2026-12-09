/* ETH/USD from Chainlink on-chain (no network): the feed takes each step's price from the aggregator's
   AnswerUpdated events from the switch step on, and feedcheck.js rebuilds and checks it. node sequencer/test-chainlink.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { ChainFeed, TOPIC } = require('./chainfeed.js');
const FC = require('../feedcheck.js');
const ok = m => console.log('ok  ' + m);
const w = v => BigInt(v).toString(16).padStart(64, '0'), hexn = n => '0x' + BigInt(n).toString(16);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-')), G = 1_800_000_000_000, TOKEN = '0x' + '77'.repeat(20);
  const PROXY = '0x' + 'c1'.repeat(20), AGG1 = '0x' + 'a1'.repeat(20), AGG2 = '0x' + 'a2'.repeat(20);
  fs.mkdirSync(path.join(dir, 'feed'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'feed', 'feed-state.json'), JSON.stringify({ token: TOKEN, decimals: 18, curve: null, launchBlock: 1, genesisMs: G, version: 3, pool: '0x' + 'ab'.repeat(32), ethIs0: true,
    quote: '0x0000000000000000000000000000000000000000', qdec: 18, qkind: 'eth', scanned: 0, final: -1, bal: {}, pend: [], pendT: [], price: 0.000004, protocol: [] }));
  const ts = n => G / 1000 + n; // one block per second from genesis
  const logs = [];
  const answer = (agg, n, usd8, round) => logs.push({ address: agg, blockNumber: hexn(n), logIndex: '0x0', transactionHash: '0x' + w(n), topics: [TOPIC.answerUpdated, '0x' + w(usd8), '0x' + w(round)], data: '0x' + w(ts(n)) });
  answer(AGG1, 0, 300000000000n, 1);      // $3,000.00 in force before anything
  answer(AGG1, 100, 310012345678n, 2);    // $3,100.12345678 at 100 s (inside step 1, which ends at 115.2 s)
  answer(AGG1, 200, 290000000000n, 3);    // $2,900 at 200 s (step 3)
  answer(AGG2, 400, 295000000000n, 4);    // after a phase upgrade, the new aggregator reports
  let head = 300, phase = 1; // the upgrade (phase 2, block 400) hasn't happened yet
  const rpc = {
    head: async () => ({ n: head, ts: ts(head) }), block: async n => ({ n, ts: ts(n) }), blockTs: async n => ts(n), tx: async () => ({}),
    ethCall: async (to, data) => {
      if (to.toLowerCase() !== PROXY) throw new Error('unexpected call to ' + to);
      if (data === '0x313ce567') return '0x' + w(8);
      if (data === '0x58303b10') return '0x' + w(phase);
      if (data.startsWith('0xc1597304')) return '0x' + w(parseInt(data.slice(10), 16) === 1 ? AGG1 : AGG2);
      throw new Error('unexpected selector ' + data);
    },
    logs: async f => logs.filter(l => { const n = parseInt(l.blockNumber, 16); return n >= parseInt(f.fromBlock, 16) && n <= parseInt(f.toBlock, 16) && l.address === String(f.address).toLowerCase() && (!f.topics || l.topics[0] === f.topics[0]); })
  };
  let offChainCalls = 0;
  const feed = new ChainFeed({ rpc, token: TOKEN, dataDir: dir, ethUsd: async () => { offChainCalls++; return 3050.4567; }, chainlink: { proxy: PROXY, fromStep: 1 }, log: () => {} });
  await feed.poll();
  const r = k => feed.tick(k);
  assert.strictEqual(feed.s.cl.from, 1);
  assert.strictEqual(r(0).ethUsd, 3050.46);              // before the switch: the off-chain price, to the cent, as before
  assert.strictEqual(r(1).ethUsd, 3100.12345678);        // the answer published at 100 s, before step 1 ended
  assert.strictEqual(r(2).ethUsd, 3100.12345678);        // still in force
  assert.strictEqual(r(3).ethUsd, 2900);                 // the 200 s answer
  ok('step 0 keeps the off-chain price; from step 1 each step takes the latest Chainlink answer published before it ended, exactly');
  // a phase upgrade on Chainlink's side: the new aggregator is picked up, its answers included
  phase = 2; head = 900;
  const before = offChainCalls; await feed.poll();
  assert.ok(feed.s.cl.aggs.includes(AGG2.toLowerCase()) && r(6).ethUsd === 2950 && r(5).ethUsd === 2900);
  assert.strictEqual(offChainCalls, before);
  ok('a new aggregator (phase 2) is followed, and no off-chain price is fetched after the switch');
  // restart from the saved state: same answers, no re-seeding needed
  const feed2 = new ChainFeed({ rpc, token: TOKEN, dataDir: dir, ethUsd: async () => { throw new Error('off-chain price must not be needed'); }, chainlink: { proxy: PROXY, fromStep: 1 }, log: () => {} });
  head = 1200; await feed2.poll();
  assert.strictEqual(feed2.tick(15).ethUsd, 2950);
  ok('restarts from its saved state and keeps going on Chainlink alone');
  // the verifier: rebuild every step's ETH/USD from the events alone
  const day = [];
  head = 86400 + 700;
  for (let k = 0; k < 1500; k++) {
    const end = G + (k + 1) * 57600; let p = null;
    for (const l of logs.slice().sort((a, b) => parseInt(a.data, 16) - parseInt(b.data, 16))) if (parseInt(l.data, 16) * 1000 < end) p = l;
    day.push({ k, price: 1, holders: 1, buy: 0, sell: 0, trades: [], ethUsd: k === 0 ? 3050.46 : Number(BigInt(p.topics[1])) / 1e8 });
  }
  const vrpc = Object.assign({}, rpc, { head: async () => head }); // feedcheck's client returns the head as a number
  const chk = async feedDay => FC.checkDay({ rpc: vrpc, feed: feedDay, day: 0, genesisMs: G, pool: '0x' + 'ab'.repeat(32), chainlink: { proxy: PROXY, fromStep: 1 } });
  let res = await chk(day);
  assert.ok(res.ok, res.problems.join('\n')); assert.strictEqual(res.ethUsdChecked, 1499);
  for (let k = 1; k < 20; k++) assert.strictEqual(day[k].ethUsd, feed2.tick(k).ethUsd, 'feed and verifier agree at step ' + k);
  ok('feedcheck rebuilds ETH/USD for all 1,499 switched steps from the events and agrees with the feed');
  const bad = day.map(x => Object.assign({}, x)); bad[700].ethUsd = 2950.01;
  res = await chk(bad);
  assert.ok(!res.ok && /step 700: ETH\/USD is 2950.01/.test(res.problems[0]));
  ok('a price off by one cent at one step is caught');
  console.log('all Chainlink tests passed');
})().catch(e => { console.error(e); process.exit(1); });
