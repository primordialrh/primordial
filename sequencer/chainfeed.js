/* Primordial live market feed: Robinhood Chain → one reading per world step.

   The world takes one market reading per step (57.6 s): { price, holders, buy, sell, trades }, where each
   trade is [side 'b'|'s', usd, wallet, position-in-step 0..0.999, attributed 1|0]. This module builds those
   readings from the token's real trades and publishes them, so the sequencer and every viewer replay the
   exact same inputs. A step is released only once the chain is safely past its end.

   Sources, in order of a Pons V2 token's life:
     1. its bonding curve: CurveBuy / CurveSell (one curve contract per launch)
     2. after graduation: its Uniswap v4 pool on the chain-wide PoolManager, found by the Initialize event
        whose hook is the Pons meme hook and whose currency is the token; trades are Swap events on that pool
   Holders come from the token's Transfer events (balances > 0, excluding protocol contracts).

   Everything about the chain is configurable; addresses below are the published Pons V2 / Uniswap v4 ones
   on Robinhood Chain (chain 4663) and are re-checked against the chain at start-up. */
'use strict';
const fs = require('fs'), path = require('path');

const TOPIC = {
  curveBuy: '0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455',
  curveSell: '0x8113d738abdcb6b38357e9d53a54a7157861a09031b453651f0fe7fe151f59df',
  tokenLaunched: '0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607',
  // Pons V3: no curve; the token launches straight into a locked Uniswap v4 pool on its meme hook
  tokenLaunchedInstant: '0x842c5bda411a0e2bd89d5c6ff6127908991b5ace838b8ffea29341800846f331',
  launchHook: '0x85233385d7c2d337976a76494ae7c60c53442ad0843d53bbbcbe028bdc35c851',
  v4Initialize: '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438',
  v4Swap: '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f',
  transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
  // Field Season: ExpeditionSent(uint256 indexed ref, address indexed player, uint32 creature, uint8 tier, uint256 amount)
  expeditionSent: '0xd1f248bfeac3244d37824e2fb6ccb5ce6d23b46e3e3f5202d0026aa2feaadd16',
  // Chainlink aggregators: AnswerUpdated(int256 indexed current, uint256 indexed roundId, uint256 updatedAt)
  answerUpdated: '0x0559884fd3a460db3073b7fc896cc77986f16e378210ded43186175bf646fc5f'
};
const DEFAULTS = {
  chainId: 4663,
  ponsFactory: '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e',        // V2
  ponsV3Factory: '0x134216de473810945cd63d6c874e7a5c42e64ced',      // V3 (proxy)
  // V3 contracts that hold or route tokens and are not holders (docs.ponsfamily.com/v3/contracts)
  ponsV3Protocol: ['0xb496109611aafb4f4b3792fff19f7bc80e5d65cc', '0x28d15a7238b814f5b04e7a5f87ac498ba511f199', '0xf4448c66031f84937c3393a046e003fc96fac03e',
    '0xbb7cfc31ce0f041d8c63c6a21d8c1076e29ee95c', '0xa147624fd91da5586ed01506ddf598888e7a4631', '0x18cdff81e5ae2a3ea6833f4b67450c6fdce6e980', '0x6a01d2e83c153e098aef56814240393bb689ca13'],
  ponsHook: '0xe5e702641ea86f4ae6cc3cdaed2b886f976be044',
  ponsLocker: '0x267444d099b10fb5ed7c3cc7b7c767adca574952',
  poolManager: '0x8366a39cc670b4001a1121b8f6a443a643e40951',
  stepMs: 86400000 / 1500,
  safetyMs: 20000,          // a step is final once the chain is this far past its end
  maxRange: 5000,           // blocks per eth_getLogs call
  minUsd: 1,                // trades below this still count toward volume but are rounded up to $1
  // pricing assets a Pons launch can use (from TokenLaunched): native ETH (zero address) or a dollar stablecoin
  stables: { '0x5fc5360d0400a0fd4f2af552add042d716f1d168': 'USDG' }
};
const ZERO = '0x0000000000000000000000000000000000000000', DEAD = '0x000000000000000000000000000000000000dead';

// ---------- pure helpers (unit-tested) ----------
const lc = a => (a || '').toLowerCase();
const word = (data, i) => '0x' + data.slice(2 + i * 64, 2 + (i + 1) * 64);
const addrOf = w => '0x' + w.slice(-40);
const u256 = w => BigInt(w);
const i128 = w => { let v = BigInt('0x' + w.slice(-32)); if (v >= (1n << 127n)) v -= (1n << 128n); return v; };
// an event's fields in order, whatever was indexed: topics[1..] first, then the data words
function fields(log, n) {
  const out = log.topics.slice(1);
  for (let i = 0; out.length < n; i++) out.push(word(log.data, i));
  return out;
}
const ethOf = wei => Number(wei) / 1e18;
const tokOf = (raw, dec) => Number(raw) / 10 ** dec;

/* Amounts of the pricing asset are returned as `eth` for historical reasons: it is ETH for native launches and
   dollars for USDG launches; _release converts with the right price. qdec = the pricing asset's decimals. */
function decodeCurve(log, dec, qdec = 18) {
  const f = fields(log, 6), q = w => Number(u256(w)) / 10 ** qdec;
  if (log.topics[0] === TOPIC.curveBuy) // buyer (often a router), recipient, quoteIn, tokensOut, fee, tax
    return { side: 'b', wallet: lc(addrOf(f[1])) !== ZERO ? lc(addrOf(f[1])) : lc(addrOf(f[0])), eth: q(f[2]), tokens: tokOf(u256(f[3]), dec) };
  if (log.topics[0] === TOPIC.curveSell) // seller, recipient, tokensIn, quoteOut, fee, tax
    return { side: 's', wallet: lc(addrOf(f[0])), eth: q(f[3]), tokens: tokOf(u256(f[2]), dec) };
  return null;
}
// v4 Swap(id indexed, sender indexed, amount0, amount1, sqrtPriceX96, liquidity, tick, fee); amounts are the
// swapper's balance change: negative = paid in. The trader is the transaction's sender (routers sit between).
function decodeSwap(log, ethIs0, dec, qdec = 18) {
  const a0 = i128(word(log.data, 0)), a1 = i128(word(log.data, 1));
  const ethD = ethIs0 ? a0 : a1, tokD = ethIs0 ? a1 : a0;
  if (tokD === 0n) return null;
  const side = tokD > 0n ? 'b' : 's';
  return { side, eth: Number(ethD < 0n ? -ethD : ethD) / 10 ** qdec, tokens: tokOf(tokD < 0n ? -tokD : tokD, dec) };
}
// an expedition as the world reads it: [ref, player, creature, tier, amount in whole-token units]
function decodeExpedition(log, dec) {
  return { ref: Number(u256(log.topics[1])), player: lc(addrOf(log.topics[2])), cid: Number(u256(word(log.data, 0))), tier: Number(u256(word(log.data, 1))), amount: tokOf(u256(word(log.data, 2)), dec) };
}
const round3 = x => Math.min(0.999, Math.max(0, Math.round(x * 1000) / 1000));
const sig = x => x ? Number(x.toPrecision(8)) : 0;

/* Build the reading for step k from this step's trades (already in chain order). */
function reading(k, trades, ctx) {
  const list = trades.map(t => [t.side, Math.max(1, Math.round(t.usd)), t.wallet || '', round3(t.frac), t.wallet ? 1 : 0]);
  let buy = 0, sell = 0; for (const t of list) { if (t[0] === 'b') buy += t[1]; else sell += t[1]; }
  return { k, price: sig(ctx.price), holders: ctx.holders, buy, sell, trades: list };
}

// ---------- JSON-RPC ----------
/* urls: one RPC URL or several, comma-separated; on failure the next one is tried. A provider's refusal of a
   query's size (block range or result count) is not retried here: the caller narrows the query instead. */
const TOO_BIG = /range|limit|exceed|too many|10 block|more than/i;
function rpcClient(urls, { fetchImpl } = {}) {
  const list = (Array.isArray(urls) ? urls : String(urls).split(',')).map(u => u.trim()).filter(Boolean);
  if (!list.length) throw new Error('no RPC URL');
  let id = 0, at = 0; const F = fetchImpl || fetch;
  const call = async (method, params) => {
    for (let attempt = 0; ; attempt++) {
      const url = list[at % list.length];
      try {
        const r = await F(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
        const j = await r.json();
        if (j.error) { const e = new Error(method + ': ' + (j.error.message || JSON.stringify(j.error))); e.tooBig = method === 'eth_getLogs' && TOO_BIG.test(e.message); throw e; }
        return j.result;
      } catch (e) {
        if (e.tooBig) throw e;
        if (attempt >= 3 * list.length + 2) throw e;
        at++; await new Promise(res => setTimeout(res, 300 * 2 ** Math.min(attempt, 5)));
      }
    }
  };
  return {
    call,
    chainId: async () => parseInt(await call('eth_chainId', []), 16),
    head: async () => { const b = await call('eth_getBlockByNumber', ['latest', false]); return { n: parseInt(b.number, 16), ts: parseInt(b.timestamp, 16) }; },
    block: async n => { const b = await call('eth_getBlockByNumber', ['0x' + n.toString(16), false]); return { n, ts: parseInt(b.timestamp, 16) }; },
    logs: (filter) => call('eth_getLogs', [filter]),
    tx: h => call('eth_getTransactionByHash', [h]),
    ethCall: (to, data) => call('eth_call', [{ to, data }, 'latest']),
    code: a => call('eth_getCode', [a, 'latest'])
  };
}

// ---------- the feed ----------
class ChainFeed {
  /* opts: { rpc, token, dataDir, genesisMs?, ethUsd: async () => number, cfg } */
  constructor(opts) {
    this.rpc = opts.rpc; this.ethUsd = opts.ethUsd; this.cfg = Object.assign({}, DEFAULTS, opts.cfg);
    this.expeditions = opts.expeditions ? lc(opts.expeditions) : null; // Field Season: the Expeditions contract, once deployed
    // ETH/USD from Chainlink on Robinhood Chain, from a given step on: { proxy, fromStep }. Before it, ethUsd() as before.
    this.chainlink = opts.chainlink && opts.chainlink.proxy ? { proxy: lc(opts.chainlink.proxy), fromStep: +opts.chainlink.fromStep || 0 } : null;
    this.dir = path.join(opts.dataDir, 'feed'); fs.mkdirSync(this.dir, { recursive: true });
    this.stateFile = path.join(this.dir, 'feed-state.json');
    const st = fs.existsSync(this.stateFile) ? JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) : null;
    this.s = st || { token: lc(opts.token), decimals: 18, curve: null, launchBlock: null, genesisMs: opts.genesisMs || null,
      version: null, pool: null, ethIs0: true, quote: ZERO, qdec: 18, qkind: 'eth', scanned: null, final: -1, bal: {}, pend: [], pendT: [], price: 0, protocol: [] };
    if (lc(opts.token) !== this.s.token) throw new Error('data folder belongs to another token: ' + this.s.token);
    if (!this.s.pendX) this.s.pendX = [];
    // an Expeditions contract added later: its events are scanned from the next unscanned block (it only accepts expeditions after it opens)
    this.byDay = new Map(); this.blockTs = new Map(); this.txFrom = new Map();
    this.log = opts.log || console.log;
  }
  _save() { fs.writeFileSync(this.stateFile, JSON.stringify(this.s)); }
  get genesisMs() { return this.s.genesisMs; }
  get finalThrough() { return this.s.final; }

  /* Find the launch, the token's curve, its decimals and (if not given) genesis = the launch block's time. */
  async init() {
    const c = this.cfg, s = this.s;
    const cid = await this.rpc.chainId();
    if (cid !== c.chainId) throw new Error(`RPC is chain ${cid}, expected ${c.chainId}`);
    if (s.launchBlock === null) {
      const head = await this.rpc.head();
      // TokenLaunched has the token as its first indexed field; search backwards in windows
      // find the launch: Pons V3 (TokenLaunchedInstant) or V2 (TokenLaunched), on their own factories only
      const tokTopic = '0x' + s.token.slice(2).padStart(64, '0');
      let hit = null, win = 50000, to = head.n;
      const floor = Math.max(0, head.n - (c.searchBlocks || 3000000)); // ~3.5 days of blocks; launch is expected to be recent
      while (to > floor && !hit) {
        const from = Math.max(floor, to - win + 1), F = n => '0x' + n.toString(16);
        let v3, v2;
        try {
          v3 = await this.rpc.logs({ address: c.ponsV3Factory, fromBlock: F(from), toBlock: F(to), topics: [TOPIC.tokenLaunchedInstant, tokTopic] });
          v2 = v3.length ? [] : await this.rpc.logs({ address: c.ponsFactory, fromBlock: F(from), toBlock: F(to), topics: [TOPIC.tokenLaunched, tokTopic] });
        } catch (e) { if (e.tooBig && win > 1) { win = Math.max(1, Math.floor(win / 4)); continue; } throw e; }
        if (v3.length) { hit = v3[0]; s.version = 3; } else if (v2.length) { hit = v2[0]; s.version = 2; }
        to = from - 1;
      }
      if (!hit) throw new Error('no Pons V3 or V2 launch found for ' + s.token);
      s.launchBlock = parseInt(hit.blockNumber, 16);
      if (s.version === 3) {
        // TokenLaunchedInstant(token, deployer, pairToken; launchConfigId, positionId, startTick): no curve, the pool
        // is created and locked in the launch transaction, on the hook named by LaunchHook(token, hook)
        s.curve = null; s.quote = lc(addrOf(hit.topics[3]));
        const B = hit.blockNumber, lh = await this.rpc.logs({ address: c.ponsV3Factory, fromBlock: B, toBlock: B, topics: [TOPIC.launchHook, tokTopic] });
        const hook = lh.length ? lc(addrOf(lh[0].topics[2])) : lc(c.ponsV3Protocol[0]);
        const inits = [];
        for (const pos of [2, 3]) { const t = [TOPIC.v4Initialize, null, null, null]; t[pos] = tokTopic; inits.push(...await this.rpc.logs({ address: c.poolManager, fromBlock: B, toBlock: B, topics: t })); }
        const init = inits.find(l => lc(addrOf(word(l.data, 2))) === hook && l.transactionHash === hit.transactionHash) || inits.find(l => lc(addrOf(word(l.data, 2))) === hook);
        if (!init) throw new Error('no Pons V3 pool found for ' + s.token + ' on hook ' + hook);
        s.pool = init.topics[1]; s.ethIs0 = lc(addrOf(init.topics[3])) === s.token;
        s.protocol = [lc(c.ponsV3Factory), hook, ...c.ponsV3Protocol.map(lc), lc(c.poolManager), ZERO, DEAD];
      } else {
      // V2: TokenLaunched(token, curve, creator; quote, -, graduationThreshold): quote 0x0 = native ETH, else an ERC-20
      s.curve = lc(addrOf(hit.topics[2]));
      s.quote = lc(addrOf(word(hit.data, 0)));
      }
      if (s.quote === ZERO) { s.qdec = 18; s.qkind = 'eth'; }
      else if (c.stables[s.quote]) { s.qdec = parseInt(await this.rpc.ethCall(s.quote, '0x313ce567'), 16); s.qkind = 'usd'; }
      else throw new Error('launch is priced in an unsupported asset ' + s.quote);
      // V2 cross-check: the whole supply is minted to the curve in the launch transaction
      if (s.version === 2) {
        const mints = await this.rpc.logs({ address: s.token, fromBlock: hit.blockNumber, toBlock: hit.blockNumber, topics: [TOPIC.transfer, '0x' + '0'.repeat(64)] });
        if (mints.length && !mints.some(l => lc(addrOf(l.topics[2])) === s.curve)) throw new Error('launch mint did not go to the curve ' + s.curve);
      }
      const dec = await this.rpc.ethCall(s.token, '0x313ce567'); s.decimals = parseInt(dec, 16) || 18;
      if (!s.genesisMs) s.genesisMs = (await this.rpc.block(s.launchBlock)).ts * 1000;
      s.scanned = s.launchBlock - 1;
      if (s.version === 2) s.protocol = [s.curve, lc(c.ponsLocker), lc(c.poolManager), lc(c.ponsHook), ZERO, DEAD];
      this._save();
      this.log(`feed: Pons V${s.version} token ${s.token} launched in block ${s.launchBlock}; ${s.version === 3 ? 'pool ' + s.pool : 'curve ' + s.curve}; priced in ${s.qkind === 'eth' ? 'ETH' : c.stables[s.quote]}; genesis ${new Date(s.genesisMs).toISOString()}`);
    }
    return this;
  }

  /* A log's block time. Some providers return blockTimestamp as "0x0" (present but empty), so a missing or zero value
     means: look the block up. Lookups are cached and done 8 at a time. */
  async _stamp(logs) {
    const need = [...new Set(logs.filter(l => !(l.blockTimestamp && parseInt(l.blockTimestamp, 16) > 0)).map(l => parseInt(l.blockNumber, 16)))].filter(n => !this.blockTs.has(n));
    for (let i = 0; i < need.length; i += 8) await Promise.all(need.slice(i, i + 8).map(n => this._ts(n)));
    for (const l of logs) l._ts = l.blockTimestamp && parseInt(l.blockTimestamp, 16) > 0 ? parseInt(l.blockTimestamp, 16) : this.blockTs.get(parseInt(l.blockNumber, 16));
  }
  async _ts(n) { if (!this.blockTs.has(n)) { this.blockTs.set(n, (await this.rpc.block(n)).ts); if (this.blockTs.size > 20000) this.blockTs.delete(this.blockTs.keys().next().value); } return this.blockTs.get(n); }
  async _from(h) { if (!this.txFrom.has(h)) { const t = await this.rpc.tx(h); this.txFrom.set(h, lc(t.from)); if (this.txFrom.size > 20000) this.txFrom.delete(this.txFrom.keys().next().value); } return this.txFrom.get(h); }

  /* Scan new blocks, then release every step that is now safely in the past. Returns steps released. */
  async poll() {
    const c = this.cfg, s = this.s;
    if (this.chainlink) await this._clSetup();
    const head = await this.rpc.head();
    this.range = this.range || c.maxRange;
    while (s.scanned < head.n) {
      const from = s.scanned + 1, to = Math.min(head.n, from + this.range - 1);
      try { await this._scan(from, to); }
      catch (e) {
        if (e.tooBig && this.range > 1) { this.range = Math.max(1, Math.floor(this.range / 2)); this.log(`feed: provider refused ${to - from + 1} blocks, narrowing to ${this.range}`); continue; }
        throw e;
      }
      s.scanned = to;
      if (this.range < c.maxRange) this.range = Math.min(c.maxRange, this.range * 2);
    }
    // price: the latest trade's price; usd from ETH/USD at release time
    const safeMs = head.ts * 1000 - c.safetyMs;
    const lastFinal = Math.floor((safeMs - s.genesisMs) / c.stepMs) - 1;
    let released = 0;
    if (lastFinal > s.final) {
      const offChain = s.qkind === 'eth' && !(s.cl && s.cl.from !== null && s.final + 1 >= s.cl.from); // after the switch, no off-chain price is needed
      const ethUsd = offChain ? await this.ethUsd() : 0;
      for (let k = s.final + 1; k <= lastFinal; k++) { this._release(k, ethUsd); released++; }
    }
    this._save();
    return released;
  }

  async _scan(from, to) {
    const s = this.s, c = this.cfg, F = n => '0x' + n.toString(16), ev = [], tr = [];
    let pool = s.pool, ethIs0 = s.ethIs0;
    // 1. curve trades
    if (s.curve) for (const l of await this.rpc.logs({ address: s.curve, fromBlock: F(from), toBlock: F(to), topics: [[TOPIC.curveBuy, TOPIC.curveSell]] })) {
      const d = decodeCurve(l, s.decimals, s.qdec); if (d) ev.push({ l, d });
    }
    // 2. graduation: the v4 pool appears (Initialize with the Pons hook and our token as a currency)
    if (!pool) {
      const tokTopic = '0x' + s.token.slice(2).padStart(64, '0');
      for (const pos of [2, 3]) {
        const topics = [TOPIC.v4Initialize, null, null, null]; topics[pos] = tokTopic;
        for (const l of await this.rpc.logs({ address: c.poolManager, fromBlock: F(from), toBlock: F(to), topics })) {
          // Initialize(id, currency0, currency1, fee, tickSpacing, hooks, sqrtPriceX96, tick): hooks is data word 2
          const hooks = lc(addrOf(word(l.data, 2)));
          if (hooks !== lc(c.ponsHook)) continue;
          pool = l.topics[1]; ethIs0 = lc(addrOf(l.topics[3])) === s.token; // the pricing asset is the other currency
          this.log(`feed: graduated to Uniswap v4 pool ${s.pool} in block ${parseInt(l.blockNumber, 16)}`);
        }
      }
    }
    // 3. pool trades
    // 4. the token's transfers: holder balances (applied when their step is released, so each step's holder
    //    count is as of that step), and who really bought or sold in each pool trade
    const xfers = await this.rpc.logs({ address: s.token, fromBlock: F(from), toBlock: F(to), topics: [TOPIC.transfer] });
    await this._stamp(xfers);
    const net = new Map(); // tx -> Map(address -> net token change)
    for (const l of xfers) {
      const ts = l._ts;
      const a = lc(addrOf(l.topics[1])), b = lc(addrOf(l.topics[2])), v = u256(l.data);
      tr.push({ k: Math.max(0, Math.floor((ts * 1000 - s.genesisMs) / c.stepMs)), a, b, v: v.toString() });
      const m = net.get(l.transactionHash) || new Map(); net.set(l.transactionHash, m);
      m.set(a, (m.get(a) || 0n) - v); m.set(b, (m.get(b) || 0n) + v);
    }
    if (pool) {
      const sw = (await this.rpc.logs({ address: c.poolManager, fromBlock: F(from), toBlock: F(to), topics: [TOPIC.v4Swap, pool] }))
        .map(l => ({ l, d: decodeSwap(l, ethIs0, s.decimals, s.qdec) })).filter(x => x.d);
      // The trader is whoever ends up with the tokens (buy) or gave them up (sell) in that transaction. The
      // transaction's sender is wrong for trades through smart wallets and aggregators, so it is only a fallback.
      const skip = new Set(s.protocol.concat([lc(c.poolManager), ZERO]));
      for (const x of sw) {
        const m = net.get(x.l.transactionHash); let best = null, bv = 0n;
        if (m) for (const [a, v] of m) { if (skip.has(a)) continue; const g = x.d.side === 'b' ? v : -v; if (g > bv) { bv = g; best = a; } }
        x.d.wallet = best || await this._from(x.l.transactionHash);
        ev.push(x);
      }
    }
    // 5. Field Season: expeditions sent this window, placed in the step their block falls in, like trades
    const xs = [];
    if (this.expeditions) {
      const xl = await this.rpc.logs({ address: this.expeditions, fromBlock: F(from), toBlock: F(to), topics: [TOPIC.expeditionSent] });
      await this._stamp(xl);
      xl.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));
      for (const l of xl) { const at = (l._ts * 1000 - s.genesisMs) / c.stepMs; if (at < 0) continue; const x = decodeExpedition(l, s.decimals); x.k = Math.floor(at); x.tx = l.transactionHash; xs.push(x); }
    }
    // 6. Chainlink ETH/USD answers published in this window (deduplicated, so a retried window is harmless)
    if (s.cl && s.cl.seeded) await this._clLogs(s.cl.aggs, from, to);
    // nothing above changed the saved state except the pool discovery; commit this window's results together
    s.pendT.push(...tr); s.pendX.push(...xs);
    if (pool && !s.pool) { s.pool = pool; s.ethIs0 = ethIs0; }
    // place each trade in its step, in chain order
    ev.sort((x, y) => parseInt(x.l.blockNumber, 16) - parseInt(y.l.blockNumber, 16) || parseInt(x.l.logIndex, 16) - parseInt(y.l.logIndex, 16));
    await this._stamp(ev.map(x => x.l));
    for (const { l, d } of ev) {
      const ts = l._ts;
      const at = (ts * 1000 - s.genesisMs) / c.stepMs, k = Math.max(0, Math.floor(at));
      if (at < 0) continue; // a trade from before this world began (genesis set later than the launch): balances count, the trade does not
      s.pend.push({ k, frac: at < 0 ? 0 : at - k, side: d.side, eth: d.eth, tokens: d.tokens, wallet: d.wallet, tx: l.transactionHash });
    }
  }

  _holders() { const p = new Set(this.s.protocol); let n = 0; for (const [a, v] of Object.entries(this.s.bal)) if (!p.has(a) && BigInt(v) > 0n) n++; return n; }

  _release(k, ethUsd) {
    const s = this.s, mine = s.pend.filter(t => t.k === k);
    for (const t of s.pendT.filter(t => t.k <= k)) {
      const v = BigInt(t.v);
      if (t.a !== ZERO) { const x = BigInt(s.bal[t.a] || 0) - v; if (x > 0n) s.bal[t.a] = x.toString(); else delete s.bal[t.a]; }
      s.bal[t.b] = (BigInt(s.bal[t.b] || 0) + v).toString();
    }
    s.pendT = s.pendT.filter(t => t.k > k);
    s.pend = s.pend.filter(t => t.k > k); // anything for an earlier step was already released (cannot happen once safe)
    // From the switch step on, ETH/USD is Chainlink's: the latest answer published on-chain before this step ends,
    // exactly as reported (answer / 10^decimals). Anyone can rebuild it from the aggregator's AnswerUpdated events.
    const onChain = s.qkind === 'eth' && s.cl && s.cl.from !== null && k >= s.cl.from;
    if (onChain) ethUsd = this._clPrice(k);
    const px = s.qkind === 'usd' ? 1 : ethUsd; // dollars per unit of the pricing asset
    for (const t of mine) { t.usd = t.eth * px; if (t.tokens > 0) s.price = t.eth * px / t.tokens; }
    const r = reading(k, mine, { price: s.price, holders: this._holders() });
    if (s.qkind === 'eth') r.ethUsd = onChain ? ethUsd : Math.round(ethUsd * 100) / 100;
    if (mine.length) r.tx = [...new Set(mine.map(t => t.tx))];
    const xm = s.pendX.filter(x => x.k === k); s.pendX = s.pendX.filter(x => x.k > k);
    if (xm.length) { r.exp = xm.map(x => [x.ref, x.player, x.cid, x.tier, x.amount]); r.xtx = xm.map(x => x.tx); } // only present when there are any: older readings are unchanged
    const day = Math.floor(k / 1500), f = path.join(this.dir, `day-${day}.json`);
    const arr = this.byDay.get(day) || (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []);
    arr[k - day * 1500] = r; this.byDay.set(day, arr);
    fs.writeFileSync(f, JSON.stringify(arr));
    fs.writeFileSync(path.join(this.dir, 'latest.json'), JSON.stringify({ final: k, genesisMs: s.genesisMs, token: s.token, pool: s.pool, at: Date.now() }));
    s.final = k;
    if (onChain) this._clPrune(k + 1);
  }

  // ---------- Chainlink ETH/USD ----------
  async _clSetup() {
    const C = this.chainlink, s = this.s;
    if (!s.cl || s.cl.proxy !== C.proxy) s.cl = { proxy: C.proxy, from: null, aggs: [], pts: [], phase: 0, dec: 8, seeded: false };
    const cl = s.cl;
    if (cl.from === null && s.final >= -1 && s.scanned !== null) cl.from = Math.max(C.fromStep, s.final + 1); // never rewrite steps already published
    cl.dec = parseInt(await this.rpc.ethCall(C.proxy, '0x313ce567'), 16);
    // every aggregator the proxy has pointed at (phases), so an upgrade on Chainlink's side is followed
    const phase = parseInt(await this.rpc.ethCall(C.proxy, '0x58303b10'), 16);
    for (let p = cl.phase + 1; p <= phase; p++) {
      const a = lc('0x' + (await this.rpc.ethCall(C.proxy, '0xc1597304' + p.toString(16).padStart(64, '0'))).slice(-40));
      if (!cl.aggs.includes(a)) { cl.aggs.push(a); if (cl.seeded) await this._clLogs([a], Math.max(0, s.scanned - 300000), s.scanned); }
    }
    cl.phase = phase;
    if (!cl.seeded) {
      // the last answer published at or before the last scanned block, so the first switched step has a price
      let to = s.scanned, found = false;
      for (let i = 0; i < 150 && !found && to >= 0; i++) { const from = Math.max(0, to - 19999), n = cl.pts.length; await this._clLogs(cl.aggs, from, to); found = cl.pts.length > n; to = from - 1; }
      if (!found) throw new Error('no Chainlink ETH/USD answer found on-chain');
      cl.seeded = true;
      this.log(`feed: ETH/USD from Chainlink ${C.proxy} from step ${cl.from}`);
    }
    this._save();
  }
  async _clLogs(aggs, from, to) {
    const cl = this.s.cl, F = n => '0x' + n.toString(16);
    for (const a of aggs) for (let lo = from, range = 20000; lo <= to;) {
      const hi = Math.min(to, lo + range - 1);
      let got;
      try { got = await this.rpc.logs({ address: a, fromBlock: F(lo), toBlock: F(hi), topics: [TOPIC.answerUpdated] }); }
      catch (e) { if (e.tooBig && range > 100) { range = Math.floor(range / 4); continue; } throw e; }
      for (const l of got) {
        let v = BigInt(l.topics[1]); if (v >= (1n << 255n)) v -= 1n << 256n;
        const ts = parseInt(l.data.slice(0, 66), 16), p = [ts, v.toString()];
        if (!cl.pts.some(q => q[0] === p[0] && q[1] === p[1])) cl.pts.push(p);
      }
      lo = hi + 1;
    }
    cl.pts.sort((x, y) => x[0] - y[0]);
  }
  _clPrice(k) {
    const s = this.s, cl = s.cl, end = s.genesisMs + (k + 1) * this.cfg.stepMs;
    let p = null; for (const q of cl.pts) { if (q[0] * 1000 < end) p = q; else break; }
    if (!p) throw new Error('no Chainlink ETH/USD answer before step ' + k);
    return Number(BigInt(p[1])) / 10 ** cl.dec;
  }
  _clPrune(k) { // keep the answer in force at step k and everything after it
    const cl = this.s.cl, start = this.s.genesisMs + k * this.cfg.stepMs;
    let keep = 0; for (let i = 0; i < cl.pts.length; i++) if (cl.pts[i][0] * 1000 < start) keep = i;
    if (keep > 0) cl.pts = cl.pts.slice(keep);
  }

  /* The world's marketTick: the released reading for step k (throws if not final yet). */
  tick(k) {
    const day = Math.floor(k / 1500); let arr = this.byDay.get(day);
    if (!arr) { const f = path.join(this.dir, `day-${day}.json`); if (fs.existsSync(f)) { arr = JSON.parse(fs.readFileSync(f, 'utf8')); this.byDay.set(day, arr); } }
    const r = arr && arr[k - day * 1500];
    if (!r) throw new Error('market reading for step ' + k + ' is not final yet');
    if (this.byDay.size > 3) this.byDay.delete(this.byDay.keys().next().value);
    return r;
  }
}

/* ETH/USD: a Chainlink-style aggregator (latestRoundData) if configured, else a public spot price. */
function ethUsdSource({ rpc, aggregator, url, fetchImpl }) {
  let last = 0, at = 0;
  return async () => {
    if (Date.now() - at < 30000 && last) return last;
    try {
      if (aggregator) {
        const r = await rpc.ethCall(aggregator, '0xfeaf968c'); const dec = parseInt(await rpc.ethCall(aggregator, '0x313ce567'), 16);
        last = Number(BigInt('0x' + r.slice(66, 130))) / 10 ** dec;
      } else {
        const j = await (await (fetchImpl || fetch)(url || 'https://api.coinbase.com/v2/prices/ETH-USD/spot')).json();
        last = +j.data.amount;
      }
      at = Date.now();
    } catch (e) { if (!last) throw e; }
    return last;
  };
}

module.exports = { ChainFeed, rpcClient, ethUsdSource, TOPIC, DEFAULTS, _test: { decodeCurve, decodeSwap, decodeExpedition, reading, fields, i128 } };
