/* Primordial sequencer: runs the one official world in real time and keeps FossilRecord up to date.

   One simulated day = one real day (1,500 ticks, one every 57.6 s). The world has no end date:
   the first 90 days are Age I, then it carries straight on into the next age.
   At each day boundary it saves the end-of-day checkpoint (so anyone can replay), queues the day's hashes,
   and lets the gas guard (policy.js) decide what to send on-chain and when.

   Offline rehearsal against a fake chain (no keys, nothing sent):
     node sequencer/sequencer.js --simulate --days 12 --gas 0.02,0.02,6,6,6,6,40,40,40,40,40,40,0.3
   Live (Robinhood Chain), keys from the environment only:
     RPC_URL=https://... SEQUENCER_KEY=0x... RECORD=0x... WORLD_START=2027-01-10T17:00:00Z \
     node sequencer/sequencer.js --data ./world

   Never commit SEQUENCER_KEY to git or put it in this file. */
const fs = require('fs'), path = require('path');
const E = require('../engine.js');
const { decide, DEFAULTS } = require('./policy.js');
const PF = E.Proof;

const SEASON_SEED = 7, TPD = 1500, DAYS = Infinity, MS_PER_TICK = 86400000 / TPD;
const GAS = { commitDay: 146000, batchPerDay: 119000, batchBase: 27000, request: 100000, vrfOverhead: 405000, vrfCallback: 100000, vrfMinEth: 0.000025 };

const args = process.argv.slice(2), flag = n => args.includes('--' + n), opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };

class Sequencer {
  constructor({ chain, now, start, dataDir, cfg, log, market, marketFinal }) {
    // market: k -> reading (live feed); marketFinal: () -> last step whose reading is final. Both absent = simulated market.
    Object.assign(this, { chain, now, start, dataDir, market, marketFinal, cfg: Object.assign({}, DEFAULTS, cfg), log: log || console.log });
    fs.mkdirSync(path.join(dataDir, 'days'), { recursive: true });
    this.stateFile = path.join(dataDir, 'sequencer-state.json');
    const st = fs.existsSync(this.stateFile) ? JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) : { pending: [], lastRandomDay: -1 };
    this.pending = st.pending; this.lastRandomDay = st.lastRandomDay;
    this.rand = new Map();
    this.world = this._loadWorld();
  }
  _vrf(d) { const r = this.rand.get(d); if (!r) throw new Error('randomness for day ' + d + ' missing'); return PF.unhex(r); }
  _loadWorld() {
    // resume from the newest saved end-of-day checkpoint, else build genesis
    const files = fs.readdirSync(path.join(this.dataDir, 'days')).filter(f => /^day-\d+\.state\.json$/.test(f)).sort((a, b) => parseInt(a.slice(4)) - parseInt(b.slice(4)));
    let w;
    if (files.length) {
      const last = files[files.length - 1];
      this.resumeJSON = fs.readFileSync(path.join(this.dataDir, 'days', last), 'utf8');
      w = null; // restored lazily once the next day's randomness is known
      this.log(`resuming from ${last}`);
    } else {
      // placeholder randomness for construction; the real day-0 seed is applied when the VRF answers
      w = new E.World({ seed: SEASON_SEED, ticksPerDay: TPD, keepCheckpoints: 2, vrf: () => new Uint8Array(32), marketTick: this.market });
      fs.writeFileSync(path.join(this.dataDir, 'genesis.json'), JSON.stringify({ seed: SEASON_SEED, ticksPerDay: TPD, genesisHash: w.genesisHash }, null, 2));
      this.genesisPending = true; // day 0's seed is applied once its randomness arrives
    }
    if (w) this._hook(w);
    return w;
  }
  _hook(w) { w.vrf = d => this._vrf(d); w.keepCheckpoints = 2; w.onDay = rec => this._sealed(rec); }
  _sealed(rec) {
    const d = rec.day, w = this.world;
    const stateJSON = w.checkpoints.get(d + 1);
    fs.writeFileSync(path.join(this.dataDir, 'days', `day-${d}.state.json`), stateJSON);
    const pub = { day: d, seed: rec.seed, vrf: rec.vrf, prev: rec.prev, stateHash: rec.stateHash, speciesRoot: rec.speciesRoot, fossilRoot: rec.fossilRoot, pop: rec.pop, living: rec.living, fossils: rec.fossils,
      species: rec.speciesData, fossilIds: rec.fossilIds, fossilLeaves: rec.fossilLeaves.map(PF.hex) };
    fs.writeFileSync(path.join(this.dataDir, 'days', `day-${d}.record.json`), JSON.stringify(pub));
    this.pending.push(d);
    this.log(`  day ${d} sealed · ${rec.stateHash.slice(0, 14)}… · ${rec.pop} alive · ${rec.living} species`);
  }
  _save() { fs.writeFileSync(this.stateFile, JSON.stringify({ pending: this.pending, lastRandomDay: this.lastRandomDay })); }

  async tick() {
    const target = Math.min(DAYS * TPD, Math.max(0, Math.floor((this.now() - this.start) / MS_PER_TICK)));
    const currentDay = Math.min(DAYS - 1, Math.floor(target / TPD));
    // 1. gas guard decides
    const gas = await this.chain.gasGwei();
    const plan = decide({ gasGwei: gas, currentDay, lastRandomDay: this.lastRandomDay, pending: this.pending.slice(), lastDay: DAYS - 1 }, this.cfg);
    if (plan.requestRandomness.length || plan.commit.length) plan.reasons.forEach(r => this.log('  · ' + r));
    for (const d of plan.requestRandomness) { await this.chain.requestRandomness(d, gas); this.lastRandomDay = d; }
    if (plan.commit.length) {
      const recs = plan.commit.map(d => JSON.parse(fs.readFileSync(path.join(this.dataDir, 'days', `day-${d}.record.json`), 'utf8')));
      await this.chain.commit(recs, gas);
      this.pending = this.pending.filter(d => !plan.commit.includes(d));
    }
    this._save();
    // 2. learn which randomness has arrived on-chain (the VRF usually answers within a minute)
    { let got = false;
      for (let d = 0; d <= Math.min(DAYS - 1, this.lastRandomDay); d++) if (!this.rand.has(d)) { const r = await this.chain.randomness(d); if (r) { this.rand.set(d, r); got = true; } }
      // publish the randomness (it is public on-chain anyway) so pages can replay the same days
      if (got || !this._randPublished) { fs.writeFileSync(path.join(this.dataDir, 'rand.json'), JSON.stringify(Object.fromEntries(this.rand))); this._randPublished = true; } }
    // 3. bring the world forward to the real-time target, pausing at a day boundary if its randomness is missing
    if (!this.world) {
      const s = JSON.parse(this.resumeJSON), nextDay = s.tick / TPD;
      if (!this.rand.has(nextDay)) { this.log(`  waiting for day ${nextDay} randomness`); return; }
      this.world = E.World.restore(this.resumeJSON, { vrf: d => this._vrf(d), marketTick: this.market }); this._hook(this.world);
    }
    if (this.genesisPending) {
      if (!this.rand.has(0)) { this.log('  waiting for day 0 randomness'); return; }
      this.world._beginDay(0, PF.unhex(this.world.genesisHash)); this.genesisPending = false;
    }
    const w = this.world;
    while (w.tick < target) {
      if ((w.tick + 1) % TPD === 0) { const next = (w.tick + 1) / TPD; if (next < DAYS && !this.rand.has(next)) { this.log(`  holding at the end of day ${next - 1}: day ${next} randomness not here yet`); break; } }
      // live: step t applies the market reading of step t-2, so it waits until that reading is final
      if (this.marketFinal && w.tick - 1 > this.marketFinal()) break; // the next step reads reading (tick + 1) - 2
      w.step();
    }
    return { tick: w.tick, day: w.day() };
  }
}

// ---------------------------------------------------------------- chains

function fakeChain(gasSeries, clockDay, log) {
  const rand = new Map(), cost = { eth: 0, txs: 0, commitTxs: 0, days: 0 };
  const gasAt = () => gasSeries[Math.min(gasSeries.length - 1, Math.floor(clockDay()))];
  const pay = (gas, gwei) => { cost.eth += gas * gwei * 1e-9; cost.txs++; };
  return {
    cost,
    async gasGwei() { return gasAt(); },
    async randomness(d) { return rand.get(d) || null; },
    async requestRandomness(d, gwei) {
      pay(GAS.request, gwei);
      cost.eth += Math.max(GAS.vrfMinEth, 2 * gwei * 1e-9 * (GAS.vrfOverhead + GAS.vrfCallback));
      rand.set(d, PF.hex(PF.sha256(PF.utf8('simulated-vrf/primordial/season-1/' + SEASON_SEED + '/' + d))));
      log(`  → requestDayRandomness(${d}) at ${gwei} gwei`);
    },
    async commit(recs, gwei) {
      const gas = recs.length === 1 ? GAS.commitDay : GAS.batchBase + GAS.batchPerDay * recs.length;
      pay(gas, gwei); cost.commitTxs++; cost.days += recs.length;
      log(`  → ${recs.length === 1 ? 'commitDay' : 'commitDays'}(${recs.map(r => r.day).join(', ')}) at ${gwei} gwei`);
    }
  };
}

function liveChain() {
  const { ethers } = require('ethers');
  for (const k of ['RPC_URL', 'SEQUENCER_KEY', 'RECORD']) if (!process.env[k]) throw new Error(k + ' is not set');
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL.split(',')[0].trim()); // contract calls use the first endpoint
  const signer = new ethers.Wallet(process.env.SEQUENCER_KEY, provider);
  const rec = new ethers.Contract(process.env.RECORD, [
    'function requestDayRandomness(uint16)', 'function randomness(uint16) view returns (bytes32)', 'function nextDay() view returns (uint16)',
    'function requested(uint16) view returns (bool)',
    'function genesisHash() view returns (bytes32)',
    'function commitDay(uint16,bytes32,bytes32,bytes32,uint32,uint32,uint32)',
    'function commitDays((uint16,bytes32,bytes32,bytes32,uint32,uint32,uint32)[])'
  ], signer);
  const row = r => [r.day, r.stateHash, r.speciesRoot, r.fossilRoot, r.pop, r.living, r.fossils];
  return {
    async gasGwei() { const b = await provider.getBlock('latest'); return Number(ethers.formatUnits(b.baseFeePerGas, 'gwei')); },
    async randomness(d) { const r = await rec.randomness(d); return /^0x0+$/.test(r) ? null : r; },
    async requestRandomness(d) {
      // after a restart the local state may not know a day was already requested: the chain is the authority
      if (await rec.requested(d)) { console.log(`  → day ${d} randomness already requested on chain; skipping`); return; }
      const tx = await rec.requestDayRandomness(d); await tx.wait(); console.log(`  → requestDayRandomness(${d}) ${tx.hash}`);
    },
    async commit(recs) {
      const next = Number(await rec.nextDay());
      if (recs[0].day !== next) throw new Error(`chain expects day ${next}, sequencer has ${recs[0].day}`);
      const tx = recs.length === 1 ? await rec.commitDay(...row(recs[0])) : await rec.commitDays(recs.map(row));
      await tx.wait(); console.log(`  → commit ${recs.map(r => r.day).join(', ')} ${tx.hash}`);
    },
    async genesisHash() { return rec.genesisHash(); }
  };
}

// ---------------------------------------------------------------- main

async function main() {
  if (flag('simulate')) {
    const days = +opt('days', 10), gas = opt('gas', '0.02').split(',').map(Number);
    const dir = opt('data', path.join(require('os').tmpdir(), 'primordial-sim-' + Date.now()));
    let clock = 0; const start = 0, stepMs = 3600000; // advance one hour per loop
    const chain = fakeChain(gas, () => clock / 86400000, console.log);
    const seq = new Sequencer({ chain, now: () => clock, start, dataDir: dir, cfg: {} });
    console.log(`rehearsal: ${days} days, gas by day [${gas.join(', ')}] gwei, data in ${dir}`);
    for (let h = 0; h <= days * 24; h++) {
      if (h % 24 === 0) console.log(`day ${h / 24} · gas ${gas[Math.min(gas.length - 1, h / 24)]} gwei`);
      await seq.tick(); clock += stepMs;
    }
    const c = chain.cost;
    console.log(`\n${c.days} days committed in ${c.commitTxs} commit transaction(s); ${seq.pending.length} still held · ${c.txs} transactions in total`);
    console.log(`simulated spend ${c.eth.toFixed(6)} ETH (≈ $${(c.eth * +opt('eth', 2300)).toFixed(2)} at $${opt('eth', 2300)}/ETH, excluding L1 data fees)`);
    // the saved checkpoints must replay to the committed hashes
    const d = Math.max(1, Math.floor(days / 2));
    const cp = fs.readFileSync(path.join(dir, 'days', `day-${d - 1}.state.json`), 'utf8');
    const want = JSON.parse(fs.readFileSync(path.join(dir, 'days', `day-${d}.record.json`), 'utf8'));
    const r = E.World.restore(cp); while (!r.dayLog.length) r.step();
    console.log(`replay check: day ${d} from the saved checkpoint → ${r.dayLog[0].stateHash === want.stateHash ? 'MATCH' : 'MISMATCH'}`);
    return;
  }
  const chain = liveChain(), dataDir = opt('data', './world');
  // the live market: the token's real trades on Robinhood Chain (TOKEN), else the simulated preview market
  let feed = null;
  if (process.env.TOKEN) {
    const { ChainFeed, rpcClient, ethUsdSource } = require('./chainfeed.js');
    const rpc = rpcClient(process.env.RPC_URL);
    feed = await new ChainFeed({ rpc, token: process.env.TOKEN, dataDir, genesisMs: process.env.WORLD_START ? Date.parse(process.env.WORLD_START) : null,
      ethUsd: ethUsdSource({ rpc, aggregator: process.env.ETH_USD_FEED, url: process.env.ETH_USD_URL }) }).init();
    await feed.poll();
  }
  const start = feed ? feed.genesisMs : Date.parse(process.env.WORLD_START || process.env.SEASON_START || '');
  if (!start) throw new Error('WORLD_START is not set (ISO time), and no TOKEN to take genesis from');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'world.json'), JSON.stringify({ genesisMs: start, token: feed ? feed.s.token : null, msPerStep: MS_PER_TICK, showToken: process.env.SHOW_TOKEN === '1', trade: process.env.TRADE_URL || null }, null, 2));
  const seq = new Sequencer({ chain, now: Date.now, start, dataDir, cfg: {}, market: feed ? k => feed.tick(k) : undefined, marketFinal: feed ? () => feed.finalThrough : undefined });
  if (seq.world && seq.world.tick === 0) {
    const onchain = await chain.genesisHash();
    if (onchain.toLowerCase() !== seq.world.genesisHash) throw new Error(`genesis mismatch: chain ${onchain} vs engine ${seq.world.genesisHash}`);
  }
  for (let i = 0; ; i++) {
    try {
      if (feed) await feed.poll();
      const s = await seq.tick(); if (s && i % 6 === 0) console.log(new Date().toISOString(), `tick ${s.tick} · day ${s.day.toFixed(2)}${feed ? ` · market final through step ${feed.finalThrough}` : ''}`);
    } catch (e) { console.error(new Date().toISOString(), 'error:', e.message); }
    await new Promise(r => setTimeout(r, feed ? 10000 : 60000));
  }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { Sequencer, fakeChain };
