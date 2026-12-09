/* Primordial simulation engine: creatures, genomes, species, terrain. The world has no end date; its first 90 days (Age I) are scripted eras. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.Primordial = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const PF = typeof module === 'object' && module.exports ? require('./proof.js') : root.PrimordialProof;

  // Seeded RNG whose state can be read and replaced (needed for checkpoints and daily reseeding).
  function mulberry32(a) {
    const f = function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.get = () => a | 0; f.set = v => { a = v | 0; };
    return f;
  }

  // ---------- token climate ----------
  // The world's weather comes from its own token. Every hour the sequencer reads the trading pool on
  // Robinhood Chain (price, buy volume, sell volume, holders); those readings become sunlight, fertility
  // and occasional market events. Readings are part of the state, so each day's hash covers them.
  // Before launch, a simulated feed stands in: deterministic, so every viewer sees the same market.
  const hh32 = n => { let h = Math.imul((n | 0) ^ 0x6b43a9b5, 0x2f6b3c47); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15; return (h >>> 0) / 4294967296; };
  // scripted regimes for the preview: launch pump, chop, a dump, recovery to new highs, a crash, a long grind
  const REGIMES = [[0, 0.012], [3, 0.0], [8, -0.03], [10, 0.004], [16, 0.009], [21, -0.002], [31, -0.045], [33, 0.003], [44, 0.01], [52, -0.004], [60, 0.006], [70, -0.012], [76, 0.002], [84, 0.008]];
  const HOLDER_MIN_USD = 100;           // a single buy of at least this much hatches a creature
  const HOLDER_PER_HOUR = 6;            // the Hatchery: at most this many founders hatch per hourly reading, first come first served
  const fakeAddr = k => '0x' + [1, 2, 3, 4, 5].map(j => Math.floor(hh32(k * 7919 + j * 104729) * 4294967296).toString(16).padStart(8, '0')).join('');
  function simulatedFeed(scenario) {
    const cache = [];
    let price = 1, holders = 400, nextWallet = 0;
    const holding = [], left = [];         // simulated wallets currently qualified / that sold out
    return hour => {
      while (cache.length <= hour) {
        const hr = cache.length, d = hr / 24;
        let drift = 0;
        if (scenario === 'bear') drift = -0.004; else if (scenario === 'bull') drift = 0.004;
        else if (scenario === 'crash') drift = (hr % 240 < 24) ? -0.035 : 0.0005;
        else for (const [start, dr] of REGIMES) if (d >= start) drift = dr;
        const noise = (hh32(hr * 3 + 1) + hh32(hr * 3 + 2) + hh32(hr * 3 + 3) - 1.5) * 0.04;
        const r = Math.max(-0.25, Math.min(0.25, drift + noise));
        price = Math.max(0.0001, price * (1 + r));
        const vol = 1000 * (1 + Math.abs(r) * 25) * (0.7 + hh32(hr * 7 + 5) * 0.6);
        const tilt = Math.max(-0.45, Math.min(0.45, r * 9));
        const buy = vol * (0.5 + tilt), sell = vol * (0.5 - tilt);
        holders = Math.max(50, Math.round(holders + (buy - sell) * 0.06 + 4 + (hh32(hr * 11) - 0.5) * 6));
        // wallets: a buy of $100+ qualifies a wallet (joins); selling below it un-qualifies it (leaves)
        const joins = [], leaves = [];
        const nj = Math.min(8, Math.round(buy / 330 * hh32(hr * 13 + 1))), nl = Math.min(6, Math.round(sell / 520 * hh32(hr * 13 + 2)));
        for (let i = 0; i < nl && holding.length; i++) { const k = Math.floor(hh32(hr * 17 + i) * holding.length); const a = holding.splice(k, 1)[0]; left.push(a); leaves.push(a); }
        for (let i = 0; i < nj; i++) {
          let a;
          if (left.length && hh32(hr * 19 + i) < 0.3) a = left.splice(Math.floor(hh32(hr * 23 + i) * left.length), 1)[0]; else a = fakeAddr(nextWallet++);
          if (!holding.includes(a)) holding.push(a);
          const u = hh32(hr * 29 + i);
          joins.push([a, HOLDER_MIN_USD + Math.round(u * u * u * 4900)]);
        }
        cache.push({ price: Math.round(price * 1e6) / 1e6, buy: Math.round(buy), sell: Math.round(sell), holders, joins, leaves });
      }
      return cache[hour];
    };
  }
  // Live trading: the world takes in trades every step (57.6 s), one step late so every browser has the data.
  // A reading for step k is { price, holders, buy, sell, trades: [[side 'b'|'s', usd, wallet|'', fraction of the step, flag]] }.
  // flag 1 on a buy: a qualifying buy (>= $100) from that wallet. flag 1 on a sell: that wallet sold below its qualifying amount.
  // The fraction is when inside the step it landed (used only to show it on screen at the right moment).
  // Before launch the trades are simulated from the hourly market above, deterministically.
  function simulatedTicks(scenario, tpd) {
    const hourly = simulatedFeed(scenario), tph = tpd / 24, byHour = new Map();
    const hourTrades = h => {
      if (h < 0) return [];
      if (byHour.has(h)) return byHour.get(h);
      const r = hourly(h), list = [];
      let jb = 0;
      r.joins.forEach(([a, usd], i) => { jb += usd; list.push(['b', usd, a, hh32(h * 31 + i * 7 + 101), 1]); });
      r.leaves.forEach((a, i) => list.push(['s', 60 + Math.round(hh32(h * 37 + i * 3 + 7) * 900), a, hh32(h * 41 + i * 5 + 202), 1]));
      // small anonymous trades fill the rest of the hour's volume (volumes read as dollars x10)
      const fill = (side, total, salt) => {
        const n = 3 + Math.floor(hh32(h * 43 + salt) * 10);
        for (let i = 0; i < n && total > 1; i++) { const u = i === n - 1 ? total : Math.round(total * (0.05 + hh32(h * 47 + salt + i * 3) * 0.3)); const usd = Math.max(1, Math.min(99, u > 99 ? 20 + Math.round(hh32(h * 53 + salt + i) * 79) : u)); total -= u; list.push([side, usd, '', hh32(h * 59 + salt + i * 11), 0]); if (u > 99) { let rest = u - usd, j = 0; while (rest > 0) { const c = Math.min(rest, 8 + Math.round(hh32(h * 67 + salt * 13 + j) * 91)); list.push([side, c, '', hh32(h * 61 + salt + j * 17 + rest), 0]); rest -= c; j++; } } }
      };
      fill('b', Math.max(0, r.buy * 10 - jb), 1); fill('s', r.sell * 10, 2);
      for (const t of list) { const at = (h + t[3]) * tph; t.k = Math.floor(at); t[3] = Math.min(0.999, Math.round((at - t.k) * 1000) / 1000); } // t[3]: when inside its step it landed
      byHour.set(h, list);
      if (byHour.size > 80) byHour.delete(byHour.keys().next().value);
      return list;
    };
    return k => {
      const x = k * 24 / tpd, h = Math.floor(x), f = x - h;
      const p0 = h > 0 ? hourly(h - 1).price : hourly(0).price, p1 = hourly(h).price;
      const trades = [];
      for (const hh of [h - 1, h, h + 1]) for (const t of hourTrades(hh)) if (t.k === k) trades.push([t[0], t[1], t[2], t[3], t[4]]);
      trades.sort((a, b) => a[3] - b[3] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
      let buy = 0, sell = 0; for (const t of trades) { if (t[0] === 'b') buy += t[1]; else sell += t[1]; }
      return { price: Math.round((p0 + (p1 - p0) * f) * 1e6) / 1e6, holders: hourly(h).holders, buy, sell, trades };
    };
  }
  const MKT_PROTECT = 150; // a market die-off never takes the world below this

  // ---------- evolving brains ----------
  // Every creature carries a tiny neural network in its genes: 12 senses in, 3 actions out, with 4 hidden
  // neurons for conditional behaviour ("flee, unless I'm bigger"). Weights are small integers, inherited and
  // mutated at birth, never trained. Pure integer/float arithmetic with a softsign activation, so replays are exact.
  const BRAIN = { IN: 12, HID: 4, OUT: 3 };
  BRAIN.DIRECT = BRAIN.OUT * BRAIN.IN; BRAIN.IH = BRAIN.HID * BRAIN.IN; BRAIN.HO = BRAIN.OUT * BRAIN.HID;
  BRAIN.LEN = BRAIN.DIRECT + BRAIN.IH + BRAIN.HO;
  BRAIN.INPUTS = ['food x', 'food y', 'prey x', 'prey y', 'threat x', 'threat y', 'kin x', 'kin y', 'prey near', 'energy', 'daylight', 'bias'];
  BRAIN.OUTPUTS = ['move x', 'move y', 'sprint'];
  const W = 32; // weight scale: 32 = 1.0
  const soft = x => x / (1 + (x < 0 ? -x : x));
  // instinct: the old hand-written behaviour, expressed as direct weights (food, prey, threat, kin all pull at 1.0)
  function instinctBrain(rng) {
    const b = new Array(BRAIN.LEN).fill(0);
    for (const [o, i] of [[0, 0], [1, 1], [0, 2], [1, 3], [0, 4], [1, 5], [0, 6], [1, 7]]) b[o * BRAIN.IN + i] = W;
    for (let k = 0; k < BRAIN.IH; k++) b[BRAIN.DIRECT + k] = Math.round((rng() - 0.5) * 32);
    return b;
  }
  function think(b, inp, out) {
    const h = [0, 0, 0, 0];
    for (let j = 0; j < BRAIN.HID; j++) { let a = 0; const o = BRAIN.DIRECT + j * BRAIN.IN; for (let i = 0; i < BRAIN.IN; i++) a += b[o + i] * inp[i]; h[j] = soft(a / W); }
    for (let k = 0; k < BRAIN.OUT; k++) {
      let a = 0; const o = k * BRAIN.IN; for (let i = 0; i < BRAIN.IN; i++) a += b[o + i] * inp[i];
      const q = BRAIN.DIRECT + BRAIN.IH + k * BRAIN.HID; for (let j = 0; j < BRAIN.HID; j++) a += b[q + j] * h[j];
      out[k] = a / W;
    }
    return out;
  }
  const INP = new Array(12).fill(0), OUTB = [0, 0, 0];
  // Named behaviours. A species earns one when the median of its members' brains crosses the line.
  const BEHAVIOURS = [
    { id: 'forager', name: 'Driven foragers', test: (p, m) => m.diet < 0.45 && p.food >= 2.0, text: 'now chase food twice as hard as their ancestors did' },
    { id: 'hunger', name: 'Hunger drive', test: p => p.hungerDrive >= 0.45, text: 'forage harder the hungrier they get' },
    { id: 'cautious', name: 'Caution', test: (p, m) => m.diet < 0.45 && p.caution >= 0.5, text: 'hold back from food when a hunter is near' },
    { id: 'freeze', name: 'Freezing', test: p => p.panic <= -0.6, text: 'slow down and keep still when a hunter is close' },
    { id: 'bolt', name: 'Bolting', test: p => p.panic >= 0.6, text: 'sprint away the moment a hunter appears' },
    { id: 'skittish', name: 'Skittish', test: p => p.flee >= 1.5, text: 'flee from hunters half again as hard as instinct says' },
    { id: 'fearless', name: 'Fearless', test: (p, m) => p.flee <= 0.15 && m.diet < 0.45, text: 'no longer flee from hunters at all' },
    { id: 'nightforage', name: 'Night foragers', test: (p, m) => m.diet < 0.45 && p.nightForage >= 0.35, text: 'feed harder in the dark than in daylight' },
    { id: 'dayforage', name: 'Day foragers', test: (p, m) => m.diet < 0.45 && p.nightForage <= -0.35, text: 'feed hard by day and rest at night' },
    { id: 'tightherd', name: 'Tight herds', test: (p, m) => m.herd > 0.2 && p.herd >= 1.6, text: 'pull together into tight herds' },
    { id: 'loner', name: 'Loners', test: (p, m) => m.herd > 0.25 && p.herd <= 0.2, text: 'have stopped seeking their own kind' },
    { id: 'ambush', name: 'Ambush', test: (p, m) => m.diet >= 0.45 && p.ambush >= 0.8, text: 'burst into a sprint when prey comes close' },
    { id: 'relentless', name: 'Relentless hunters', test: (p, m) => m.diet >= 0.45 && p.hunt >= 1.6, text: 'chase prey harder than any instinct' },
    { id: 'nighthunt', name: 'Night hunters', test: (p, m) => m.diet >= 0.45 && p.night >= 0.35, text: 'hunt harder in the dark' }
  ];
  // Behaviour probes: show a brain a few simple situations and measure what it does. Display only.
  function probeBrain(b) {
    const out = [0, 0, 0], run = (set, sun) => { const i = new Array(12).fill(0); i[10] = sun === undefined ? 0.5 : sun; i[11] = 1; i[9] = 0.2; for (const k in set) i[k] = set[k]; return think(b, i, out).slice(); };
    const base = run({}), night = run({}, -0.5);
    const d = (r, b0) => r[0] - b0[0];
    const food = d(run({ 0: 1 }), base), foodScared = d(run({ 0: 1, 5: 1.5 }), run({ 5: 1.5 }));
    const huntDay = d(run({ 2: 1, 8: 0.8 }), base), huntNight = d(run({ 2: 1, 8: 0.8 }, -0.5), night);
    const foodNight = d(run({ 0: 1 }, -0.5), night);
    return { nightForage: foodNight - food,
      food, hunt: huntDay, flee: d(run({ 4: 1 }), base), herd: d(run({ 6: 1 }), base),
      night: huntNight - huntDay, caution: food - foodScared, // caution > 0: eats less boldly when a hunter is near
      ambush: run({ 2: 1, 8: 1 })[2] - base[2], panic: run({ 4: 1.5 })[2] - base[2], hungerDrive: d(run({ 0: 1, 9: -0.5 }), run({ 9: -0.5 })) - food
    };
  }

  // 32 fixed headings as literals: no Math.sin/cos in the simulation, so every JS engine replays identically.
  const DIRS = [1,0,0.980785,0.19509,0.92388,0.382683,0.83147,0.55557,0.707107,0.707107,0.55557,0.83147,0.382683,0.92388,0.19509,0.980785,0,1,-0.19509,0.980785,-0.382683,0.92388,-0.55557,0.83147,-0.707107,0.707107,-0.83147,0.55557,-0.92388,0.382683,-0.980785,0.19509,-1,0,-0.980785,-0.19509,-0.92388,-0.382683,-0.83147,-0.55557,-0.707107,-0.707107,-0.55557,-0.83147,-0.382683,-0.92388,-0.19509,-0.980785,0,-1,0.19509,-0.980785,0.382683,-0.92388,0.55557,-0.83147,0.707107,-0.707107,0.83147,-0.55557,0.92388,-0.382683,0.980785,-0.19509];

  const TRAITS = ['size', 'speed', 'sense', 'diet', 'armor', 'cells', 'legs', 'wings', 'herd', 'cold', 'hue'];
  const WEIGHTS = { size: 1, speed: 1, sense: 1, diet: 2, armor: 1.2, cells: 1.5, legs: 1.5, wings: 1.5, herd: 1, cold: 1, hue: 0.6 };
  const BASE_GATES = { size: 0.3, speed: 0.5, sense: 0.3, diet: 0.3, armor: 0, cells: 0, legs: 0, wings: 0, herd: 0, cold: 0.3, hue: 1 };
  const SPLIT = 0.55;
  const T = { WATER: 0, LAND: 1, DEEP: 2, ROCK: 3, BARRIER: 4 };

  // Age I: the scripted opening 90 days (the world carries on afterwards). Every era has a window [start, end] in days.
  const SEASON = {
    days: 90,
    eras: [
      { id: 'first_life', name: 'First Life', act: 1, start: 0, end: 1, cond: 'firstLife', blurb: 'The first organism survives by copying itself.' },
      { id: 'divergence', name: 'Divergence', act: 1, start: 0.4, end: 2.5, gates: { size: 0.5, sense: 0.5 }, trait: 'size', cond: 'divergence', blurb: 'The tree of life starts branching.' },
      { id: 'predator', name: 'First Predator', act: 1, start: 1.2, end: 2.8, gates: { diet: 1 }, trait: 'diet', cond: 'predator', blurb: 'Something has learned to eat the others.' },
      { id: 'bodies', name: 'Bodies', act: 1, start: 5, end: 12, gates: { cells: 1, armor: 0.6, size: 0.7 }, trait: 'cells', cond: 'bodies', blurb: 'Cells bond into bodies. Shells appear.' },
      { id: 'senses', name: 'Senses', act: 2, start: 22, end: 28, gates: { sense: 1, speed: 0.8 }, trait: 'sense', cond: 'senses', blurb: 'Eyes and tiny brains: hunt or flee.' },
      { id: 'shore', name: 'The Shore', act: 2, start: 30, end: 40, gates: { legs: 1 }, trait: 'legs', cond: 'shore', world: 'openLand', blurb: 'Land rises. The race to colonize it begins.' },
      { id: 'herds', name: 'Herds', act: 2, start: 45, end: 50, gates: { herd: 1 }, trait: 'herd', cond: 'herds', blurb: 'Signals, groups, safety in numbers.' },
      { id: 'isolation', name: 'Isolation', act: 3, start: 55, end: 65, cond: 'isolation', blurb: 'Split populations become strangers.' },
      { id: 'deep', name: 'The Deep', act: 3, start: 60, end: 70, gates: { armor: 1 }, trait: 'armor', cond: 'deep', world: 'openDeep', blurb: 'The trench opens. Vents feed strange life.' },
      { id: 'flight', name: 'Flight', act: 3, start: 68, end: 75, gates: { wings: 1, speed: 1 }, trait: 'wings', cond: 'flight', blurb: 'The first creatures leave the ground.' },
      { id: 'recovery', name: 'Recovery', act: 3, start: 78, end: 88, cond: 'recovery', blurb: 'Survivors explode into new forms.' }
    ],
    events: [
      { id: 'red_tide', name: 'The Red Tide', start: 6, end: 7.5, world: 'redtide', tide: true, blurb: 'Toxic algae bloom across the shallows. Grazers starve.' },
      { id: 'long_night', name: 'The Long Night', start: 14, end: 16, light: 0.3, blurb: 'The light fades for two days.' },
      { id: 'cold_prep', name: null, start: 36, gates: { cold: 1 } },
      { id: 'ice_age', name: 'Ice Age', start: 40, end: 47, coldness: 1, blurb: 'Seven days of cold.' },
      { id: 'split', name: 'The Split', start: 52, world: 'split', blurb: 'The world breaks in two.' },
      { id: 'meteor', name: 'The Meteor', start: 77, end: 79, world: 'meteor', light: 0.4, blurb: 'Impact. Mass extinction.' }
    ]
  };

  const GENUS = {
    diet: ['Carno', 'Raptor', 'Dento'], armor: ['Testa', 'Cono', 'Scuta'], cells: ['Poly', 'Corpo', 'Multi'],
    legs: ['Repto', 'Pedi', 'Ambula'], wings: ['Ptero', 'Ala', 'Volo'], herd: ['Grega', 'Socia', 'Turba'],
    sense: ['Ocul', 'Visi', 'Lumi'], speed: ['Velo', 'Cursi', 'Rapi'], size: ['Magn', 'Grandi', 'Maxi'],
    cold: ['Cryo', 'Gelo', 'Frigo'], none: ['Proto', 'Prima', 'Archa']
  };
  const SUFFIX = ['ix', 'ara', 'odon', 'ella', 'us', 'ops', 'ina', 'oma', 'yx', 'ites'];
  const SYL = ['ka', 'lo', 'mi', 'ru', 've', 'zo', 'ta', 'ne', 'pi', 'sa', 'do', 'li', 'fu', 'qe', 'ri', 'bo'];

  function World(opts) {
    opts = opts || {};
    this.seed = opts.seed || 1;
    this.rng = mulberry32(this.seed);
    this.ticksPerDay = opts.ticksPerDay || 3000;
    this.GW = 96; this.GH = 60; this.CS = 10;
    this.W = this.GW * this.CS; this.H = this.GH * this.CS;
    this.landX = Math.floor(this.GW * 0.64);
    this.trenchY = Math.floor(this.GH * 0.8);
    this.splitX = Math.floor(this.GW * 0.42);
    this.terrain = new Uint8Array(this.GW * this.GH);
    this.food = new Float32Array(this.GW * this.GH);
    this.vent = new Uint8Array(this.GW * this.GH);
    this.tick = 0;
    this.creatures = [];
    this.species = [];
    this.events = [];
    this.gates = Object.assign({}, BASE_GATES);
    this.pressure = {};
    this.light = 1; this.coldness = 0; this.tide = 0;
    this.marketTick = opts.marketTick || simulatedTicks(opts.marketScenario, this.ticksPerDay);
    this.rules = opts.rules || {}; // rule versions that switch on at a fixed day (e.g. { field: 4 }); not part of the state until they do
    this.dayTrades = [];
    this.mkt = { hour: -1, price: 0, buy: 0, sell: 0, holders: 0, flow: 0, ath: 0, sunMul: 1, fert: 1, mul: 1, famine: -1, bloom: -1, golden: -1, last: {}, today: [], own: {}, q: [], B: 0, S: 0, hb: 0, hs: 0, ph: [], ih: '' };
    this.eraState = SEASON.eras.map(e => ({ id: e.id, opened: false, achieved: null, forced: false, pressured: false, forceAt: e.start + (e.end - e.start) * (0.75 + this.rng() * 0.23) }));
    this.eventState = SEASON.events.map(() => ({ started: false, ended: false }));
    this.flags = { land: false, deep: false, split: false };
    this.splitTick = null; this.meteorTick = null;
    this.stats = null;
    this.nextId = 1;
    this.maxPop = opts.maxPop || 520;
    this.records = { oldestSpecies: null, biggest: 0, totalSpecies: 0, extinctions: 0 };
    // telemetry: lifetime counters and a ring buffer of recent notable activity
    this.counters = { births: 0, deaths: 0, starved: 0, eaten: 0, oldAge: 0, impact: 0, speciations: 0 };
    this.feed = [];
    this.bucketSize = 40;
    this.BW = Math.ceil(this.W / this.bucketSize); this.BH = Math.ceil(this.H / this.bucketSize);
    this.buckets = Array.from({ length: this.BW * this.BH }, () => []);
    this._initTerrain();
    this._seedSoup();
    // Proof of Evolution: a fingerprint of the whole world every day, and fresh outside randomness each day.
    this.seasonTag = opts.seasonTag || 'primordial/season-1';
    this.vrf = opts.vrf || (d => PF.sha256(PF.utf8('simulated-vrf/' + this.seasonTag + '/' + this.seed + '/' + d)));
    this.keepCheckpoints = opts.keepCheckpoints || 0;
    this.dayLog = [];
    this.checkpoints = new Map();
    this.discoveries = [];
    const gj = this.stateJSON(), genesis = PF.sha256(PF.utf8(gj));
    this.genesisHash = PF.hex(genesis);
    if (this.keepCheckpoints) this.checkpoints.set(0, gj);
    this._beginDay(0, genesis);
  }

  const P = World.prototype;

  P.day = function () { return this.tick / this.ticksPerDay; };

  P.log = function (type, text, extra) {
    const e = Object.assign({ tick: this.tick, day: this.day(), type, text }, extra || {});
    this.events.push(e);
    if (this.events.length > 4000) this.events.splice(0, 1000);
    if (this.onEvent) this.onEvent(e);
  };

  P._initTerrain = function () {
    for (let y = 0; y < this.GH; y++) for (let x = 0; x < this.GW; x++) {
      const i = y * this.GW + x;
      let t = T.WATER;
      if (y >= this.trenchY) t = T.ROCK;
      else if (x >= this.landX) t = T.ROCK;
      this.terrain[i] = t;
      this.food[i] = t === T.WATER ? 0.5 + this.rng() * 0.3 : 0;
    }
  };

  P._randGenome = function () {
    const g = {};
    for (const k of TRAITS) g[k] = this.rng() * this.gates[k];
    return g;
  };

  P._seedSoup = function () {
    const archetypes = [];
    for (let a = 0; a < 6; a++) archetypes.push(this._randGenome());
    for (let a = 0; a < 6; a++) this._newSpecies(archetypes[a], null);
    for (let n = 0; n < 260; n++) {
      const a = n % 6;
      const g = Object.assign({}, archetypes[a]);
      for (const k of TRAITS) g[k] = Math.max(0, Math.min(this.gates[k], g[k] + (this.rng() - 0.5) * 0.04));
      const pos = this._randomWaterPos();
      this._spawn(g, pos.x, pos.y, 6 + this.rng() * 6, this.species[a].id);
    }
    this.log('era', 'The Soup: random chemistry. Almost everything dies.', { eraId: 'soup' });
  };

  P._randomWaterPos = function () {
    for (let k = 0; k < 200; k++) {
      const x = this.rng() * this.W, y = this.rng() * this.H;
      if (this.terrain[this._cellIdx(x, y)] === T.WATER) return { x, y };
    }
    return { x: 50, y: 50 };
  };

  P._cellIdx = function (x, y) {
    let cx = Math.floor(x / this.CS), cy = Math.floor(y / this.CS);
    if (cx < 0) cx = 0; if (cy < 0) cy = 0; if (cx >= this.GW) cx = this.GW - 1; if (cy >= this.GH) cy = this.GH - 1;
    return cy * this.GW + cx;
  };

  P._name = function (g) {
    let best = 'none', bv = 0.35;
    const cand = { diet: g.diet, armor: g.armor * 1.1, cells: g.cells, legs: g.legs * 1.2, wings: g.wings * 1.3, herd: g.herd, sense: g.sense * 0.9, speed: g.speed * 0.8, size: g.size * 0.8, cold: g.cold * 0.9 };
    for (const k in cand) if (cand[k] > bv) { bv = cand[k]; best = k; }
    const pick = arr => arr[Math.floor(this.rng() * arr.length)];
    const genus = pick(GENUS[best]) + pick(SUFFIX);
    const ep = pick(SYL) + pick(SYL) + pick(['a', 'us', 'is', 'um', 'ae']);
    return genus.charAt(0).toUpperCase() + genus.slice(1) + ' ' + ep;
  };

  P._feed = function (type, data) {
    this.feed.push(Object.assign({ type, tick: this.tick, day: this.tick / this.ticksPerDay }, data));
    if (this.feed.length > 120) this.feed.splice(0, 40);
  };

  P._newSpecies = function (genome, parentId) {
    const id = this.species.length + 1;
    const rep = {}; for (const k of TRAITS) rep[k] = genome[k]; // body only; brains live in the creatures
    const sp = { id, name: this._name(genome), parent: parentId, born: this.tick, died: null, rep, pop: 0, peak: 0, mean: null, founder: 0 };
    this.species.push(sp);
    if (parentId !== null) { this.counters.speciations++; this._feed('species', { a: id, b: parentId }); }
    this.records.totalSpecies++;
    return sp;
  };

  P.dist = function (a, b) {
    let d = 0;
    for (const k of TRAITS) {
      let diff = Math.abs(a[k] - b[k]);
      if (k === 'hue') diff = Math.min(diff, 1 - diff);
      d += diff * WEIGHTS[k];
    }
    return d;
  };

  P.bodySize = function (g) { return 0.3 + g.size * 0.7 + g.cells * 0.8; };

  P._spawn = function (g, x, y, energy, spId, mom) {
    const bs = this.bodySize(g);
    // life record (born, kills, kids, mom) is bookkeeping for the journal; it never changes behaviour
    const c = { id: this.nextId++, g, x, y, vx: 0, vy: 0, energy, age: 0, sp: spId, bs, r: 2 + bs * 3.2, maxAge: 700 + bs * 600, dead: false, born: this.tick, kills: 0, kids: 0, mom: mom || 0 };
    this.creatures.push(c);
    const sp = this.species[spId - 1];
    if (!sp.founder) sp.founder = c.id;
    sp.pop++; if (sp.pop > sp.peak) sp.peak = sp.pop;
    return c;
  };

  P.canEnter = function (c, x, y) {
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return false;
    const t = this.terrain[this._cellIdx(x, y)];
    const g = c.g;
    if (t === T.WATER) return true;
    if (t === T.LAND) return g.legs >= 0.35 || g.wings >= 0.4;
    if (t === T.DEEP) return g.armor >= 0.4;
    if (t === T.BARRIER) return g.wings >= 0.5;
    return false;
  };

  P._mutate = function (pg) {
    const g = {};
    for (const k of TRAITS) {
      let v = pg[k];
      const pr = this.pressure[k] || 0;
      if (this.rng() < 0.3 + pr * 0.5 + (this.mkt.hour < this.mkt.golden ? 0.1 : 0)) {
        const sigma = 0.04 * (1 + pr * 2);
        v += (this.rng() + this.rng() + this.rng() - 1.5) * sigma * 1.4 + pr * 0.03;
      }
      if (k === 'hue') { v = ((v % 1) + 1) % 1; }
      else v = Math.max(0, Math.min(this.gates[k], v));
      g[k] = v;
    }
    const pb = pg.brain || instinctBrain(this.rng), b = pb.slice ? pb.slice() : Array.from(pb);
    for (let i = 0; i < b.length; i++) {
      if (this.rng() < 0.05) b[i] = Math.max(-127, Math.min(127, Math.round(b[i] + (this.rng() + this.rng() + this.rng() - 1.5) * 14)));
      else if (this.rng() < 0.0015) b[i] = Math.round((this.rng() - 0.5) * 128);
    }
    g.brain = b;
    return g;
  };

  P._rebuildBuckets = function () {
    for (const b of this.buckets) b.length = 0;
    for (const c of this.creatures) {
      if (c.dead) continue;
      let bx = Math.floor(c.x / this.bucketSize), by = Math.floor(c.y / this.bucketSize);
      if (bx < 0) bx = 0; if (by < 0) by = 0; if (bx >= this.BW) bx = this.BW - 1; if (by >= this.BH) by = this.BH - 1;
      this.buckets[by * this.BW + bx].push(c);
    }
  };

  P._neighbors = function (x, y, r, out) {
    out.length = 0;
    const bs = this.bucketSize;
    const x0 = Math.max(0, Math.floor((x - r) / bs)), x1 = Math.min(this.BW - 1, Math.floor((x + r) / bs));
    const y0 = Math.max(0, Math.floor((y - r) / bs)), y1 = Math.min(this.BH - 1, Math.floor((y + r) / bs));
    const r2 = r * r;
    for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) {
      const b = this.buckets[by * this.BW + bx];
      for (let i = 0; i < b.length; i++) {
        const o = b[i];
        const dx = o.x - x, dy = o.y - y;
        if (dx * dx + dy * dy <= r2) out.push(o);
      }
    }
    return out;
  };

  // Day and night. Each simulated day: sunrise at 0, noon at 0.3, sunset at 0.6, then night until the next day.
  // Pure arithmetic on the tick (no trig), so replays stay exact. During the Long Night the sun never rises.
  const SUNSET = 0.6;
  P.sunAt = function (tick) {
    const p = (tick % this.ticksPerDay) / this.ticksPerDay;
    if (p >= SUNSET) return 0;
    const q = (p - SUNSET / 2) / (SUNSET / 2);
    return 1 - q * q;
  };
  P._market = function () {
    const m = this.mkt, tpd = this.ticksPerDay, hour = Math.floor(this.tick * 24 / tpd), k = this.tick - 2;
    // hourly bookkeeping: a summary row for the charts and a price ring for the 24-hour change
    if (hour !== m.hour) {
      if (m.hour >= 0) { m.today.push([m.hour, m.price, Math.round(m.hb), Math.round(m.hs), m.holders]); m.ph.push(m.price); if (m.ph.length > 25) m.ph.shift(); }
      m.hb = 0; m.hs = 0; m.hour = hour;
    }
    if (k < 0) { if (!m.price) { const r0 = this.marketTick(0); m.price = r0.price; m.holders = r0.holders; m.ath = 0; } }
    else {
      // the trades of step k (one step late, so everyone has them): smoothed into buying and selling pressure
      const r = this.marketTick(k);
      m.price = r.price; m.holders = r.holders;
      const D = 1 - 4 / tpd;                 // about six hours of memory: one big trade can't swing the world
      m.B = m.B * D + r.buy; m.S = m.S * D + r.sell; m.hb += r.buy; m.hs += r.sell;
      if (r.trades.length) { m.ih = PF.hex(PF.sha256(PF.utf8(m.ih + '|' + k + '|' + PF.canon(r.trades)))); this.dayTrades.push([k, r.trades]); }
      this._holders(r);
    }
    m.buy = Math.round(m.B * 24 / (tpd * 0.25 + 1)); m.sell = Math.round(m.S * 24 / (tpd * 0.25 + 1)); // ~hourly rates, for display
    m.flow = (m.B - m.S) / (m.B + m.S + 1);
    m.sunMul = 1 + 0.3 * m.flow;           // 0.7 (heavy selling) to 1.3 (heavy buying)
    m.fert = 0.85 + 0.35 * m.holders / (m.holders + 3000); // more holders, more fertile ground
    const p24 = m.ph.length >= 24 ? m.ph[m.ph.length - 24] : (m.ph[0] || m.price);
    const ch = p24 ? m.price / p24 - 1 : 0, ready = key => hour - (m.last[key] === undefined ? -999 : m.last[key]) >= 36;
    const fire = (key, name, text) => { m.last[key] = hour; this.log('market', `${name}: ${text}`, { kind: key }); };
    if ((ch <= -0.5) && ready('dieoff')) {
      // a crash thins the world, but never below a protected minimum
      const keep = Math.max(MKT_PROTECT, Math.ceil(this.creatures.length * 0.8));
      let kill = Math.max(0, this.creatures.length - keep), n = 0;
      for (const c of this.creatures) { if (n >= kill) break; if (!c.dead && this.rng() < 0.3) { c.dead = true; n++; this.counters.deaths++; this.counters.starved++; } }
      m.famine = hour + 18;
      fire('dieoff', 'Die-off', `the token fell ${Math.round(-ch * 100)}% in a day. ${n} creatures perished and famine follows.`);
    } else if ((ch <= -0.3 || m.flow < -0.45) && hour >= 6 && ready('famine')) {
      m.famine = hour + 12;
      fire('famine', 'Famine', `heavy selling dims the world. Food grows slowly for half a day.`);
    }
    if ((ch >= 0.3 || m.flow > 0.45) && hour >= 6 && ready('bloom')) {
      m.bloom = hour + 8;
      for (let i = 0; i < this.food.length; i++) if (this.terrain[i] !== T.ROCK && this.terrain[i] !== T.BARRIER && this.rng() < 0.25) this.food[i] = Math.min(1, this.food[i] + 0.35);
      fire('bloom', 'Bloom', `buyers bring light. Food bursts across the world.`);
    }
    if (m.price > m.ath * 1.0001) {
      if (m.ath > 0 && hour >= 48 && hour - (m.last.golden === undefined ? -999 : m.last.golden) >= 168 && m.price >= (m.goldenAth || 0) * 1.15) { m.goldenAth = m.price; m.golden = hour + 24; fire('golden', 'Golden age', `the token set a new all-time high. For a day, life mutates and branches faster.`); }
      m.ath = m.price;
    }
    const mul = m.sunMul * m.fert * (hour < m.famine ? 0.65 : 1) * (hour < m.bloom ? 1.3 : 1) * (hour < m.golden ? 1.1 : 1);
    m.mul = Math.max(0.5, Math.min(1.6, mul)); // selling can hurt, never starve the world outright
  };
  // ---------- holder lines: "buy, and something is born; hold, and it lives" ----------
  // Readings carry joins (a single buy of $100+) and leaves (the wallet sold below its qualifying amount).
  // A qualifying buy puts the wallet in the Hatchery queue (unless its line is alive or it is already queued).
  // Founders hatch first come, first served, a few per hour: a variant of a living species, styled by the wallet,
  // so it always fits the era. Offspring carry the wallet's line. One line per wallet; when a line dies out, a new
  // qualifying buy queues a new founder. No special powers. If the wallet sells, its line starves (gently, and
  // never while the world is near its protected minimum).
  P._holders = function (r) {
    const m = this.mkt, own = m.own || (m.own = {}), q = m.q || (m.q = []);
    for (const t of r.trades) if (t[0] === 's' && t[4] === 1 && t[2] && own[t[2]]) own[t[2]].hold = 0;
    for (const t of r.trades) {
      if (t[0] !== 'b' || t[4] !== 1 || !t[2]) continue;
      const a = t[2], usd = t[1];
      if (usd < HOLDER_MIN_USD) continue;
      const o = own[a] || (own[a] = { hold: 1, alive: 0, n: 0, kids: 0, founded: 0, peak: 0, first: m.hour, since: -1, best: 0, usd: 0 });
      o.hold = 1; o.usd = usd;
      if (!o.alive && !q.includes(a)) q.push(a); // into the Hatchery, in the order the buys arrived
    }
    // the Hatchery hatches one founder every few steps (about HOLDER_PER_HOUR an hour)
    const every = Math.max(1, Math.round(this.ticksPerDay / 24 / HOLDER_PER_HOUR));
    if (this.tick % every) return;
    let made = 0;
    while (q.length && made < 1 && this.creatures.length < Math.floor(this.maxPop * 1.15)) {
      const a = q.shift(), o = own[a];
      if (!o || !o.hold || o.alive) continue;
      if (this._hatch(a, o)) made++; else { q.unshift(a); break; }
    }
  };
  P._hatch = function (a, o) {
    const live = this.creatures.filter(c => !c.dead);
    if (!live.length) return false;
    const p = live[Math.floor(this.rng() * live.length)];
    const g = this._mutate(p.g);
    // the wallet styles it: colour and small trait nudges, always inside the era's limits
    const hb = PF.sha256(PF.utf8(a)), nud = i => (hb[i] / 255 - 0.5);
    g.hue = (((g.hue + nud(0) * 0.1) % 1) + 1) % 1;
    for (const [k, i] of [['size', 1], ['speed', 2], ['sense', 3]]) g[k] = Math.max(0, Math.min(this.gates[k], g[k] + nud(i) * 0.03));
    let spId = p.sp; const sp = this.species[p.sp - 1];
    if (this.dist(g, sp.rep) > SPLIT) { spId = this._newSpecies(g, sp.id).id; this.species[spId - 1].by = a; o.founded++; }
    // bigger buys give a stronger start, in fixed tiers (no log/exp: those can differ between JS engines in the last bit)
    const boost = o.usd >= 5000 ? 1.5 : o.usd >= 1000 ? 1.25 : o.usd >= 300 ? 1.12 : 1;
    const c = this._spawn(g, p.x + (this.rng() - 0.5) * 6, p.y + (this.rng() - 0.5) * 6, 12 * boost, spId, 0);
    if (!this.canEnter(c, c.x, c.y)) { c.x = p.x; c.y = p.y; }
    c.own = a; c.line = a; o.alive = 1; o.n++; o.since = this.tick; o.peak = Math.max(o.peak, 1);
    this.log('holder', `${a.slice(0, 6)}…${a.slice(-4)} hatched a ${this.species[spId - 1].name}.`, { addr: a, cid: c.id });
    return true;
  };

  P._regrow = function () {
    // food grows by daylight; the cycle averages out to the same daily total as constant light
    const dayF = this.longNight ? 1 : (0.5 + 0.5 * this.sun) / 0.7;
    const base = 0.00032 * this.light * dayF * this.mkt.mul;
    const n = this.food.length;
    for (let i = 0; i < n; i++) {
      const t = this.terrain[i];
      if (t === T.ROCK || t === T.BARRIER) continue;
      let rate = base;
      if (t === T.LAND) rate *= 1.1;
      else if (t === T.DEEP) rate *= this.vent[i] ? 6 : 0.25;
      if (this.coldness > 0 && t !== T.DEEP) rate *= 1 - 0.5 * this.coldness;
      if (this.tide && t === T.WATER) rate *= 0.45;
      this.food[i] += rate * (1 - this.food[i]);
    }
  };

  const NB = [];

  P.step = function () {
    this.tick++;
    if (!this.field && this.rules.field != null && this.tick > this.rules.field * this.ticksPerDay) this._fieldOpen();
    this._season();
    this._market();
    this.longNight = this.light < 0.35;
    this.sun = this.longNight ? 0 : this.sunAt(this.tick);
    this._regrow();
    this._rebuildBuckets();
    const rng = this.rng;
    const born = [];
    for (let ci = 0; ci < this.creatures.length; ci++) {
      const c = this.creatures[ci];
      if (c.dead) continue;
      const g = c.g;
      c.age++;
      // in the dark, only creatures with evolved senses keep their full range
      const senseR = (12 + g.sense * 90) * (this.sun + (1 - this.sun) * (0.8 + 0.2 * g.sense));
      const nbs = this._neighbors(c.x, c.y, senseR, NB);
      const hungry = c.energy < (14 + c.bs * 16) * 0.85;
      let ax = 0, ay = 0;
      // threats and prey
      let prey = null, preyD = 1e9, threatX = 0, threatY = 0, threats = 0, hx = 0, hy = 0, hn = 0;
      for (let i = 0; i < nbs.length; i++) {
        const o = nbs[i];
        if (o === c || o.dead) continue;
        const dx = o.x - c.x, dy = o.y - c.y, d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
        if (o.sp === c.sp) { hx += o.x; hy += o.y; hn++; continue; }
        if (hungry && g.diet > 0.45 && o.bs < c.bs * 1.25 && d < preyD) { prey = o; preyD = d; }
        if (o.g.diet > 0.45 && c.bs < o.bs * 1.25 && g.sense > 0.05) { threatX -= dx / d; threatY -= dy / d; threats++; }
      }
      // ---- senses (scaled by body traits, as before) ----
      for (let i = 0; i < 12; i++) INP[i] = 0;
      if (threats > 0) { INP[4] = threatX * (1 + g.sense) * 1.5; INP[5] = threatY * (1 + g.sense) * 1.5; }
      if (prey) {
        const dx = prey.x - c.x, dy = prey.y - c.y, d = preyD;
        INP[2] = dx / d * 2 * g.diet; INP[3] = dy / d * 2 * g.diet; INP[8] = 1 - Math.min(1, d / senseR);
        if (d < c.r + prey.r + 1.5) {
          let herdShield = 0;
          if (prey.g.herd > 0.2) {
            const pn = this._neighbors(prey.x, prey.y, 25, []);
            let same = 0; for (const q of pn) if (q.sp === prey.sp) same++;
            herdShield = Math.min(0.75, same * prey.g.herd * 0.12);
          }
          const chance = 0.45 * g.diet * (1 - prey.g.armor * 0.75) * (1 - herdShield) * (prey.g.wings > 0.5 && g.wings < 0.5 ? 0.3 : 1);
          if (rng() < chance) {
            prey.dead = true;
            this.counters.eaten++; this.counters.deaths++;
            c.kills++;
            if (rng() < 0.08) this._feed('kill', { a: c.sp, b: prey.sp, ca: c.id, cb: prey.id });
            c.energy += (prey.energy * 0.35 + prey.bs * 7) * g.diet;
          }
        }
      }
      const herb = 1 - g.diet;
      if (herb > 0.15) {
        let bestF = this.food[this._cellIdx(c.x, c.y)], bx = 0, by = 0;
        for (let s = 0; s < 2 + Math.round(g.sense * 4); s++) {
          const di = ((rng() * 32) | 0) * 2, rr = senseR * (0.4 + rng() * 0.6);
          const sx = c.x + DIRS[di] * rr, sy = c.y + DIRS[di + 1] * rr;
          if (!this.canEnter(c, sx, sy)) continue;
          const f = this.food[this._cellIdx(sx, sy)];
          if (f > bestF + 0.05) { bestF = f; bx = DIRS[di]; by = DIRS[di + 1]; }
        }
        INP[0] = bx * herb; INP[1] = by * herb;
      }
      if (hn > 0 && g.herd > 0.05) {
        const mx = hx / hn - c.x, my = hy / hn - c.y, md = Math.sqrt(mx * mx + my * my) + 1e-6;
        if (md > 8) { INP[6] = mx / md * g.herd * 1.2; INP[7] = my / md * g.herd * 1.2; }
      }
      INP[9] = Math.min(2, c.energy / (14 + c.bs * 16)) - 0.5; INP[10] = this.sun - 0.5; INP[11] = 1;
      // ---- the brain decides ----
      if (!g.brain) g.brain = instinctBrain(rng);
      think(g.brain, INP, OUTB);
      ax = OUTB[0]; ay = OUTB[1];
      const sprint = 1 + 0.35 * soft(OUTB[2]);
      ax += (rng() - 0.5) * 0.8; ay += (rng() - 0.5) * 0.8;
      // velocity
      const ci0 = this._cellIdx(c.x, c.y), here = this.terrain[ci0];
      let maxV = (0.35 + g.speed * 1.5) * (1 - g.armor * 0.4) * (1 + g.wings * 0.5) * sprint;
      if (here === T.LAND) maxV *= 0.3 + g.legs * 0.7;
      else maxV *= 1 - g.legs * 0.25;
      c.vx = c.vx * 0.6 + ax * 0.4 * maxV; c.vy = c.vy * 0.6 + ay * 0.4 * maxV;
      const vm = Math.sqrt(c.vx * c.vx + c.vy * c.vy);
      if (vm > maxV) { c.vx *= maxV / vm; c.vy *= maxV / vm; }
      const nx = c.x + c.vx, ny = c.y + c.vy;
      if (this.canEnter(c, nx, ny)) { c.x = nx; c.y = ny; }
      else { c.vx = -c.vx * 0.5 + (rng() - 0.5); c.vy = -c.vy * 0.5 + (rng() - 0.5); }
      // eat plants
      if (herb > 0.05) {
        const fi = this._cellIdx(c.x, c.y);
        const bite = Math.min(this.food[fi], 0.08 + g.size * 0.08 + g.cells * 0.06);
        this.food[fi] -= bite;
        c.energy += bite * 14 * herb;
      }
      // metabolism
      const moving = Math.min(1, vm / (maxV + 1e-6));
      let cost = 0.014 + 0.018 * c.bs + 0.02 * g.speed * g.speed * moving + 0.004 * g.sense + 0.008 * g.armor + 0.008 * g.wings + 0.004 * g.legs + 0.003 * g.herd + 0.003 * g.cold;
      if (this.coldness > 0) cost += this.coldness * (1 - g.cold) * 0.035;
      if (sprint > 1) cost += (sprint - 1) * 0.05 * moving;
      if (c.line && !this.mkt.own[c.line].hold && this.creatures.length > MKT_PROTECT) cost = cost * 1.6 + 0.004; // its holder sold: the line starves
      c.energy -= cost;
      if (c.energy <= 0 || c.age > c.maxAge) {
        c.dead = true; this.counters.deaths++;
        if (c.energy <= 0) this.counters.starved++; else this.counters.oldAge++;
        continue;
      }
      // reproduce
      const thresh = 14 + c.bs * 16;
      if (c.energy > thresh && this.creatures.length + born.length < this.maxPop && c.age > 60) {
        c.energy *= 0.5;
        const cg = this._mutate(g);
        let spId = c.sp;
        const sp = this.species[c.sp - 1];
        if (this.dist(cg, sp.rep) > SPLIT) { spId = this._newSpecies(cg, sp.id).id; if (c.line) { this.species[spId - 1].by = c.line; this.mkt.own[c.line].founded++; } }
        born.push([cg, c.x + (rng() - 0.5) * 4, c.y + (rng() - 0.5) * 4, c.energy, spId, c.id, c.line || 0]);
        c.kids++;
        this.counters.births++;
      }
    }
    if (this.field) this._field();
    // cleanup
    let w = 0;
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.dead) {
        this.species[c.sp - 1].pop--;
        if (c.line) {
          const o = this.mkt.own[c.line]; o.alive--;
          if (o.alive <= 0) {
            o.alive = 0; const days = (this.tick - o.since) / this.ticksPerDay; o.best = Math.max(o.best, days);
            this.log('holder', `${c.line.slice(0, 6)}…${c.line.slice(-4)}'s line died out after ${days.toFixed(1)} days (peak ${o.peak})${!o.hold ? ': its holder sold' : ''}.`, { addr: c.line, died: 1 });
          }
        }
        continue;
      }
      this.creatures[w++] = c;
    }
    this.creatures.length = w;
    for (const b of born) {
      const c = this._spawn(b[0], b[1], b[2], b[3], b[4], b[5]);
      if (b[6]) { const o = this.mkt.own[b[6]]; c.line = b[6]; o.kids++; o.alive++; if (o.alive > o.peak) o.peak = o.alive; }
      if (!this.canEnter(c, c.x, c.y)) { c.x = b[1]; c.y = b[2]; }
    }
    this._checkExtinctions();
    if (this.tick % Math.max(1, Math.floor(this.ticksPerDay / 24)) === 0) this._computeStats();
    if (this.tick % Math.max(1, Math.floor(this.ticksPerDay / 6)) === 0) this._discover();
    if (this.creatures.length < 75 && this.tick % 50 === 0) this._reseed();
    if (this.tick % this.ticksPerDay === 0) this._closeDay();
  };

  // ---------- Proof of Evolution ----------
  // Everything that drives the simulation, in canonical form. Logs and feeds are presentation only.
  P.state = function () {
    return {
      v: 1, seed: this.seed, seasonTag: this.seasonTag, ticksPerDay: this.ticksPerDay, maxPop: this.maxPop,
      tick: this.tick, rng: this.rng.get(), nextId: this.nextId, light: this.light, coldness: this.coldness, tide: this.tide || 0, mkt: this.mkt,
      gates: this.gates, pressure: this.pressure, flags: this.flags, splitTick: this.splitTick, meteorTick: this.meteorTick,
      eraState: this.eraState, eventState: this.eventState, records: this.records, counters: this.counters, discoveries: this.discoveries,
      terrain: this.terrain, vent: this.vent, food: this.food,
      creatures: this.creatures, species: this.species,
      stats: this.stats ? { pop: this.stats.pop, top: this.stats.top, living: this.stats.living.map(s => s.id) } : null,
      ...(this.field ? { field: this.field } : {}) // Field Season: only in the state from its first day, so earlier days hash exactly as before
    };
  };
  P.stateJSON = function () { return PF.canon(this.state()); };
  P.stateHash = function () { return PF.sha256(PF.utf8(this.stateJSON())); };

  P._beginDay = function (d, prevHash) {
    const vrf = this.vrf(d);
    const seed = PF.sha256(PF.concat(prevHash, vrf));
    this.rng.set(((seed[0] << 24) | (seed[1] << 16) | (seed[2] << 8) | seed[3]) | 0);
    this.daySeed = { day: d, prev: PF.hex(prevHash), vrf: PF.hex(vrf), seed: PF.hex(seed) };
  };

  P._closeDay = function () {
    const d = this.tick / this.ticksPerDay - 1;
    const t0 = d * this.ticksPerDay, t1 = t0 + this.ticksPerDay;
    const json = this.stateJSON();
    const hash = PF.sha256(PF.utf8(json));
    // living species (sorted by id) and the species that went extinct today
    const alive = this.species.filter(s => s.pop > 0).sort((a, b) => a.id - b.id);
    const gl = s => PF.genomeBytes(s.mean || s.rep, TRAITS);
    const sLeaves = alive.map(s => PF.speciesLeaf(d, s.id, s.parent || 0, s.pop, gl(s)));
    const dead = this.species.filter(s => s.died !== null && s.died > t0 && s.died <= t1);
    const fLeaves = dead.map(s => PF.fossilLeaf(s.id, s.parent || 0, s.born, s.died, s.peak, gl(s)));
    const rec = Object.assign({}, this.daySeed, {
      day: d, stateHash: PF.hex(hash), speciesRoot: PF.hex(PF.merkleRoot(sLeaves)), fossilRoot: PF.hex(PF.merkleRoot(fLeaves)),
      pop: this.creatures.length, living: alive.length, fossils: dead.length, bytes: json.length,
      speciesIds: alive.map(s => s.id), fossilIds: dead.map(s => s.id), speciesLeaves: sLeaves, fossilLeaves: fLeaves,
      speciesData: alive.map(s => ({ id: s.id, parent: s.parent || 0, pop: s.pop, genome: PF.hex(gl(s)) }))
    });
    rec.market = this.mkt.today.slice(); this.mkt.today = [];
    rec.trades = this.dayTrades; this.dayTrades = []; // every trade the day took in, for anyone replaying it
    if (this.field) {
      // every creature captured today, by a player or a hunter: the leaves of the day's capture root (specimen proofs)
      const caps = this.field.today; this.field.today = [];
      rec.captures = caps; rec.captureLeaves = caps.map(c => PF.captureLeaf(d, c.cid, c.sp, c.by, PF.unhex(c.gb)));
      rec.captureRoot = PF.hex(PF.merkleRoot(rec.captureLeaves));
      rec.expeditions = this.field.done; this.field.done = [];
    }
    this.dayLog.push(rec);
    if (this.keepCheckpoints) {
      this.checkpoints.set(d + 1, json);
      for (const k of this.checkpoints.keys()) if (k < d + 1 - this.keepCheckpoints && k !== 0) this.checkpoints.delete(k);
    }
    if (this.onDay) this.onDay(rec);
    this._beginDay(d + 1, hash);
  };

  // Rebuild a world from a checkpoint (the canonical state JSON at the end of day d-1), then apply day d's seed.
  World.restore = function (json, opts) {
    const s = typeof json === 'string' ? JSON.parse(json) : json;
    const w = Object.create(World.prototype);
    Object.assign(w, {
      seed: s.seed, seasonTag: s.seasonTag, ticksPerDay: s.ticksPerDay, maxPop: s.maxPop, tick: s.tick, nextId: s.nextId,
      light: s.light, coldness: s.coldness, tide: s.tide || 0, mkt: s.mkt, gates: s.gates, pressure: s.pressure, flags: s.flags, splitTick: s.splitTick, meteorTick: s.meteorTick,
      eraState: s.eraState, eventState: s.eventState, records: s.records, counters: s.counters,
      creatures: s.creatures, species: s.species, events: [], feed: [], dayLog: [], checkpoints: new Map(), keepCheckpoints: 0, discoveries: s.discoveries || []
    });
    w.GW = 96; w.GH = 60; w.CS = 10; w.W = w.GW * w.CS; w.H = w.GH * w.CS;
    w.landX = Math.floor(w.GW * 0.64); w.trenchY = Math.floor(w.GH * 0.8); w.splitX = Math.floor(w.GW * 0.42);
    w.terrain = Uint8Array.from(s.terrain); w.vent = Uint8Array.from(s.vent); w.food = Float32Array.from(s.food);
    w.rng = mulberry32(s.rng);
    w.stats = s.stats ? { pop: s.stats.pop, top: s.stats.top, living: s.stats.living.map(id => w.species[id - 1]) } : null;
    w.bucketSize = 40; w.BW = Math.ceil(w.W / w.bucketSize); w.BH = Math.ceil(w.H / w.bucketSize);
    w.buckets = Array.from({ length: w.BW * w.BH }, () => []);
    w.marketTick = (opts && opts.marketTick) || simulatedTicks(opts && opts.marketScenario, w.ticksPerDay); w.dayTrades = [];
    w.rules = (opts && opts.rules) || {}; if (s.field) { w.field = s.field; w.field.today = []; w.field.done = []; } // like mkt.today: already sealed into that day
    if (w.mkt) w.mkt.today = []; // the checkpoint is end-of-day: its readings were already sealed into that day
    w.vrf = (opts && opts.vrf) || (d => PF.sha256(PF.utf8('simulated-vrf/' + w.seasonTag + '/' + w.seed + '/' + d)));
    const prev = PF.sha256(PF.utf8(typeof json === 'string' ? json : PF.canon(s)));
    w._beginDay(w.tick / w.ticksPerDay, prev);
    return w;
  };


  // ---------- Field Season (rules v2): expeditions and AI hunters ----------
  // From the sunrise of rules.field, creatures can be captured. Players send expeditions (on-chain, read from the
  // feed like trades); AI hunters inside the world run their own. An expedition tracks one creature for a fixed
  // number of steps; every step it may catch it, with a chance set by the expedition's tier and the creature's own
  // genes (fast, alert, armoured or winged creatures escape more). A caught creature leaves the world for good.
  // Hunters never chase a species at or below FIELD.floor, never chase holder lines, and never touch the token.
  const FIELD = {
    tiers: [{ name: 'Scout', steps: 125, base: 0.004, skill: 0.35 }, { name: 'Tracker', steps: 250, base: 0.004, skill: 0.6 }, { name: 'Deep expedition', steps: 500, base: 0.004, skill: 0.85 }],
    floor: 10,
    usd: [1, 3, 8],   // tier prices in dollars, paid in the token at that step's price; up to 3x for rare creatures
    slack: 1.05,      // the price may move between quote and arrival: 5% tolerance
    hunters: [['Rook', 'easy'], ['Tally', 'easy'], ['Marrow', 'herd'], ['Quill', 'herd'], ['Vesper', 'rare'], ['Warden', 'rare']],
    start: 90 // an idle hunter sets out on average once every this many steps
  };
  // how hard a creature is to catch, 0..0.95 (no exp/log/pow: plain arithmetic is identical in every JS engine)
  const evasion = g => Math.min(0.95, 0.5 * g.speed + 0.3 * g.sense + 0.4 * g.armor + (g.wings > 0.5 ? 0.2 : 0));
  // rarity price multiplier: 1x for a common species (200+ alive), rising to 3x as it nears the floor
  const rarityMul = pop => 1 + 2 * Math.min(1, Math.max(0, (200 - pop) / 190));
  const catchChance = (tier, g) => { const t = FIELD.tiers[tier], e = evasion(g); return t.base * (1 - e * (1 - t.skill)); };

  P._fieldOpen = function () {
    this.field = { opened: this.tick, hunters: FIELD.hunters.map(([name, strat], i) => ({ id: i + 1, name, strat, cid: 0, tier: 0, until: 0, caught: 0 })),
      exp: [], today: [], done: [], n: { sent: 0, caught: 0, escaped: 0, lost: 0, byHunters: 0, byPlayers: 0 } };
    this.log('era', 'Field Season opens. Expeditions can now capture creatures, and six AI hunters set out into the world.', { field: 1 });
  };

  P._fieldTarget = function (h, byId, taken) {
    const ok = c => !c.dead && !c.own && !taken.has(c.id) && this.species[c.sp - 1].pop > FIELD.floor;
    let best = null, bv = -1;
    if (h.strat === 'easy') { for (const c of this.creatures) if (ok(c)) { const v = 1 - evasion(c.g); if (v > bv) { bv = v; best = c; } } }
    else if (h.strat === 'rare') { for (const c of this.creatures) if (ok(c)) { const sp = this.species[c.sp - 1], v = this.dist(c.g, sp.rep) / sp.pop; if (v > bv) { bv = v; best = c; } } }
    else {
      let top = null; for (const sp of this.species) if (sp.pop > FIELD.floor && (!top || sp.pop > top.pop)) top = sp;
      if (top) { const pool = this.creatures.filter(c => c.sp === top.id && ok(c)); if (pool.length) best = pool[Math.floor(this.rng() * pool.length)]; }
    }
    return best;
  };

  P._fieldCatch = function (c, by, ref, kind) {
    const f = this.field, sp = this.species[c.sp - 1];
    c.dead = true; c.caught = by;
    f.today.push({ cid: c.id, sp: c.sp, by, ref, gb: PF.hex(PF.genomeBytes(c.g, TRAITS)), tick: this.tick });
    f.n.caught++; if (kind === 'h') f.n.byHunters++; else f.n.byPlayers++;
    return sp;
  };

  P._field = function () {
    const f = this.field, rng = this.rng, byId = new Map();
    for (const c of this.creatures) if (!c.dead) byId.set(c.id, c);
    // 1. new player expeditions, from the reading of step t-2 (sent on-chain, published in the feed)
    const k = this.tick - 2;
    if (k >= 0 && k >= f.opened - 2) {
      const r = this.marketTick(k);
      for (const e of (r && r.exp) || []) {
        const [ref, wallet, cid, tier, amount] = e, c = byId.get(cid);
        f.n.sent++;
        // not valid (no such creature, a protected founder, an unknown tier, or not enough paid at this step's price): refunded in full
        if (!c || c.own || !(tier >= 0 && tier < FIELD.tiers.length) || !(amount * FIELD.slack >= this.expeditionPrice(c, tier, r.price))) { f.done.push([ref, cid, 'lost', this.tick]); f.n.lost++; continue; }
        f.exp.push({ ref, by: wallet, cid, tier, until: this.tick + FIELD.tiers[tier].steps });
      }
    }
    // 2. every running expedition, players first (in the order they arrived), then the hunters
    const keep = [];
    for (const e of f.exp) {
      const c = byId.get(e.cid);
      if (!c || c.dead) { f.done.push([e.ref, e.cid, 'lost', this.tick]); f.n.lost++; continue; }
      if (rng() < catchChance(e.tier, c.g)) {
        const sp = this._fieldCatch(c, e.by, e.ref, 'p'); f.done.push([e.ref, e.cid, 'caught', this.tick]);
        this.log('field', `${e.by.slice(0, 6)}…${e.by.slice(-4)} captured a ${sp.name} (#${c.id}).`, { addr: e.by, cid: c.id, speciesId: sp.id });
        continue;
      }
      if (this.tick >= e.until) { f.done.push([e.ref, e.cid, 'escaped', this.tick]); f.n.escaped++; continue; }
      keep.push(e);
    }
    f.exp = keep;
    const taken = new Set(f.exp.map(e => e.cid));
    for (const h of f.hunters) if (h.cid) taken.add(h.cid);
    for (const h of f.hunters) {
      if (!h.cid) {
        if (rng() * FIELD.start >= 1) continue;
        const c = this._fieldTarget(h, byId, taken);
        if (!c) continue;
        h.cid = c.id; h.tier = h.strat === 'easy' ? 0 : h.strat === 'herd' ? 1 : 2; h.until = this.tick + FIELD.tiers[h.tier].steps; taken.add(c.id);
        continue;
      }
      const c = byId.get(h.cid);
      if (!c || c.dead || this.species[c.sp - 1].pop <= FIELD.floor) { h.cid = 0; continue; }
      if (rng() < catchChance(h.tier, c.g)) {
        const sp = this._fieldCatch(c, 'hunter:' + h.id, 0, 'h'); h.caught++; h.cid = 0;
        if (rng() < 0.25) this.log('field', `${h.name} captured a ${sp.name} (#${c.id}).`, { hunter: h.id, cid: c.id, speciesId: sp.id });
        continue;
      }
      if (this.tick >= h.until) h.cid = 0;
    }
  };
  // tokens an expedition costs at a given token price (dollars per token); the site quotes this, the engine checks it
  P.expeditionPrice = function (c, tier, price) { return price > 0 ? FIELD.usd[tier] * rarityMul(this.species[c.sp - 1].pop) / price : Infinity; };
  P.catchOdds = function (c, tier) { const t = FIELD.tiers[tier], p = catchChance(tier, c.g); let miss = 1; for (let i = 0; i < t.steps; i++) miss *= 1 - p; return 1 - miss; }; // for display only

  P._reseed = function () {
    // Safety net: life never fully dies; a few survivors drift in from the edge.
    // Safety net: if life crashes, grazers drift in from the edge of the world.
    const grazers = this.species.filter(s => s.peak >= 20 && s.rep.diet < 0.3);
    const base = grazers.length ? grazers[grazers.length - 1] : this.species[0];
    const g0 = Object.assign({}, base.rep); g0.diet = Math.min(g0.diet, 0.2);
    const sp = this._newSpecies(g0, base.id);
    for (let n = 0; n < 40; n++) {
      const pos = this._randomWaterPos();
      this._spawn(this._mutate(g0), pos.x, pos.y, 10, sp.id);
    }
    this.log('note', `Life clings on: ${sp.name} drift in from the edge of the world.`, { speciesId: sp.id });
  };

  P._checkExtinctions = function () {
    for (const sp of this.species) {
      if (sp.died === null && sp.pop <= 0 && sp.peak > 0) {
        sp.died = this.tick;
        this.records.extinctions++;
        if (sp.peak >= 15) {
          const days = ((sp.died - sp.born) / this.ticksPerDay).toFixed(1);
          this.log('extinct', `${sp.name} (#${sp.id}) is extinct after ${days} days. Peak population ${sp.peak}.`, { speciesId: sp.id });
        }
      }
    }
  };

  // Median behaviour of a species' brains (sampled evenly from its members). Read-only.
  P.speciesMind = function (spId, max) {
    const mem = this.creatures.filter(c => c.sp === spId); if (!mem.length) return null;
    const step = Math.max(1, Math.floor(mem.length / (max || 15))), ps = [];
    for (let i = 0; i < mem.length; i += step) ps.push(probeBrain(mem[i].g.brain || instinctBrain(() => 0.5)));
    const med = k => { const a = ps.map(p => p[k]).sort((x, y) => x - y); return a[a.length >> 1]; };
    const out = {}; for (const k of Object.keys(ps[0])) out[k] = med(k);
    return out;
  };
  P.behavioursOf = function (sp, mind) {
    const m = sp.mean || sp.rep; mind = mind || this.speciesMind(sp.id);
    return mind ? BEHAVIOURS.filter(b => b.test(mind, m)) : [];
  };
  P._discover = function () {
    const seen = new Set(this.discoveries.map(d => d.id));
    for (const sp of this.species) {
      if (sp.died !== null || sp.pop < 6) continue;
      for (const b of this.behavioursOf(sp)) {
        if (seen.has(b.id)) continue;
        seen.add(b.id);
        const n = this.discoveries.length + 1;
        this.discoveries.push({ n, id: b.id, sp: sp.id, tick: this.tick });
        this.log('discovery', `Discovery #${n}, ${b.name}: ${sp.name} ${b.text}.`, { speciesId: sp.id, behaviour: b.id });
      }
    }
  };

  P._computeStats = function () {
    const m = new Map();
    const tc = { diet: new Map(), cells: new Map(), sense: new Map(), herd: new Map(), wings: new Map(), land: new Map(), deep: new Map() };
    const bump = (mp, id) => mp.set(id, (mp.get(id) || 0) + 1);
    for (const c of this.creatures) {
      const tt = this.terrain[this._cellIdx(c.x, c.y)];
      if (c.g.diet > 0.6) bump(tc.diet, c.sp);
      if (c.g.cells > 0.5) bump(tc.cells, c.sp);
      if (c.g.sense > 0.6) bump(tc.sense, c.sp);
      if (c.g.herd > 0.5) bump(tc.herd, c.sp);
      if (c.g.wings > 0.5) bump(tc.wings, c.sp);
      if (tt === T.LAND) bump(tc.land, c.sp);
      if (tt === T.DEEP) bump(tc.deep, c.sp);
      let s = m.get(c.sp);
      if (!s) { s = { pop: 0, sum: {}, land: 0, deep: 0, left: 0, right: 0 }; for (const k of TRAITS) s.sum[k] = 0; m.set(c.sp, s); }
      s.pop++;
      for (const k of TRAITS) s.sum[k] += c.g[k];
      const t = this.terrain[this._cellIdx(c.x, c.y)];
      if (t === T.LAND) s.land++; if (t === T.DEEP) s.deep++;
      if (c.x < this.splitX * this.CS) s.left++; else s.right++;
    }
    const living = [];
    for (const [id, s] of m) {
      const sp = this.species[id - 1];
      const mean = {}; for (const k of TRAITS) mean[k] = s.sum[k] / s.pop;
      sp.mean = mean; sp.land = s.land; sp.deep = s.deep;
      for (const k of TRAITS) if (k !== 'hue') sp.rep[k] = sp.rep[k] * 0.7 + mean[k] * 0.3;
      living.push(sp);
      if (sp.pop >= 10 && sp.mean.size + sp.mean.cells > this.records.biggest) this.records.biggest = sp.mean.size + sp.mean.cells;
    }
    living.sort((a, b) => b.pop - a.pop);
    const top = {};
    for (const k in tc) {
      let total = 0, bestId = null, bestN = 0;
      for (const [id, n] of tc[k]) { total += n; if (n > bestN) { bestN = n; bestId = id; } }
      top[k] = { total, sp: bestId };
    }
    this.stats = { living, pop: this.creatures.length, top };
  };

  P.livingSpecies = function () { return this.stats ? this.stats.living.slice() : []; }; // a copy: callers may sort it freely without touching the hashed state

  P._cond = function (name) {
    // Returns a species id (or true) when the milestone has happened, else false.
    const L = this.livingSpecies();
    const top = this.stats.top;
    const big = () => (L[0] ? L[0].id : true);
    const has = (k, n) => (top[k].total >= n ? (top[k].sp || true) : false);
    switch (name) {
      case 'firstLife': { const s = L.find(s => s.pop >= 10 && this.tick - s.born >= this.ticksPerDay * 0.3); return s ? s.id : false; }
      case 'divergence': return L.filter(s => s.pop >= 5).length >= 6 ? big() : false;
      case 'predator': return has('diet', 15);
      case 'bodies': return has('cells', 15);
      case 'senses': return has('sense', 15);
      case 'shore': return has('land', 10);
      case 'herds': return has('herd', 15);
      case 'isolation': { const n = this.splitTick !== null ? L.filter(s => s.born > this.splitTick && s.pop >= 5) : []; return n.length >= 5 ? n[0].id : false; }
      case 'deep': return has('deep', 8);
      case 'flight': return has('wings', 10);
      case 'recovery': { const n = this.meteorTick !== null ? L.filter(s => s.born > this.meteorTick && s.pop >= 5) : []; return n.length >= 6 ? n[0].id : false; }
    }
    return false;
  };

  P._season = function () {
    const day = this.day();
    // events
    SEASON.events.forEach((ev, i) => {
      const st = this.eventState[i];
      if (!st.started && day >= ev.start) {
        st.started = true;
        if (ev.gates) Object.assign(this.gates, ev.gates);
        if (ev.light !== undefined) this.light = ev.light;
        if (ev.coldness) this.coldness = ev.coldness;
        if (ev.tide) this.tide = 1;
        if (ev.world) this._world(ev.world);
        if (ev.name) this.log('event', `${ev.name}: ${ev.blurb}`, { eventId: ev.id });
      }
      if (st.started && !st.ended && ev.end !== undefined && day >= ev.end) {
        st.ended = true;
        if (ev.light !== undefined) this.light = 1;
        if (ev.coldness) this.coldness = 0;
        if (ev.tide) this.tide = 0;
        if (ev.name) this.log('event', `${ev.name} ends.`, { eventId: ev.id });
      }
    });
    if (this.tick % 50 !== 0) return;
    SEASON.eras.forEach((era, i) => {
      const st = this.eraState[i];
      if (!st.opened && day >= era.start) {
        st.opened = true;
        if (era.gates) for (const k in era.gates) this.gates[k] = Math.max(this.gates[k], era.gates[k]);
        if (era.world) this._world(era.world);
      }
      if (!st.opened || st.achieved !== null) return;
      const hit = this.stats ? this._cond(era.cond) : false;
      if (hit) {
        st.achieved = day;
        if (era.trait) delete this.pressure[era.trait];
        const sp = typeof hit === 'number' ? this.species[hit - 1] : null;
        st.speciesId = sp ? sp.id : null;
        const who = sp ? ` First seen in ${sp.name} (#${sp.id}).` : '';
        this.log('era', `${era.name}: ${era.blurb}${who}`, { eraId: era.id, forced: st.forced, speciesId: st.speciesId });
        return;
      }
      const span = era.end - era.start;
      if (era.trait && day >= era.start + span * 0.3) {
        if (!st.pressured) st.pressured = true;
        this.pressure[era.trait] = Math.min(1, 0.3 + (day - (era.start + span * 0.3)) / (span * 0.7) * 0.7);
      }
      if (day >= st.forceAt && !st.forced) {
        st.forced = true;
        this._force(era);
      }
    });
  };

  P._force = function (era) {
    // Deadline reached: a few "hopeful monsters" appear with the needed trait.
    if (!era.trait) return;
    const pool = this.creatures.filter(c => !c.dead);
    for (let n = 0; n < 24 && pool.length; n++) {
      const c = pool[Math.floor(this.rng() * pool.length)];
      const g = Object.assign({}, c.g);
      g[era.trait] = this.gates[era.trait] * 0.8;
      if (era.trait === 'legs' || era.trait === 'armor') g.size = Math.min(this.gates.size, g.size);
      const sp = this._newSpecies(g, c.sp);
      let x = c.x, y = c.y;
      if (era.trait === 'legs') { x = (this.landX - 1) * this.CS; }
      if (era.trait === 'armor') { y = (this.trenchY - 1) * this.CS; }
      for (let k = 0, n = era.id === 'divergence' ? 6 : 2; k < n; k++) this._spawn(this._mutate(g), x + k, y, 20, sp.id);
    }
  };

  P._world = function (what) {
    const GW = this.GW, GH = this.GH;
    if (what === 'openLand') {
      for (let y = 0; y < this.trenchY; y++) for (let x = this.landX; x < GW; x++) {
        const i = y * GW + x; if (this.terrain[i] === T.ROCK) { this.terrain[i] = T.LAND; this.food[i] = 0.9; }
      }
      this.flags.land = true;
    } else if (what === 'openDeep') {
      for (let y = this.trenchY; y < GH; y++) for (let x = 0; x < GW; x++) {
        const i = y * GW + x; if (this.terrain[i] === T.ROCK) { this.terrain[i] = T.DEEP; this.food[i] = 0.2; }
      }
      for (let v = 0; v < 5; v++) {
        const vx = Math.floor(this.rng() * GW), vy = this.trenchY + 2 + Math.floor(this.rng() * (GH - this.trenchY - 3));
        for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) {
          const x = vx + dx, y = vy + dy; if (x < 0 || x >= GW || y >= GH) continue;
          const i = y * GW + x; if (this.terrain[i] === T.DEEP) { this.vent[i] = 1; this.food[i] = 1; }
        }
      }
      this.flags.deep = true;
    } else if (what === 'redtide') {
      for (let i = 0; i < this.food.length; i++) if (this.terrain[i] === T.WATER) this.food[i] *= 0.45;
    } else if (what === 'split') {
      for (let y = 0; y < GH; y++) for (let x = this.splitX; x < this.splitX + 2; x++) {
        const i = y * GW + x; this.terrain[i] = T.BARRIER; this.food[i] = 0;
      }
      for (const c of this.creatures) {
        if (this.terrain[this._cellIdx(c.x, c.y)] === T.BARRIER) c.x = (this.splitX + (this.rng() < 0.5 ? -1 : 3)) * this.CS;
      }
      this.flags.split = true; this.splitTick = this.tick;
    } else if (what === 'meteor') {
      let killed = 0;
      const maxKill = Math.max(0, this.creatures.length - 40); // the impact is brutal, but never below 40 survivors
      for (const c of this.creatures) if (this.rng() < 0.75 && killed < maxKill) { c.dead = true; killed++; this.counters.impact++; this.counters.deaths++; }
      for (let i = 0; i < this.food.length; i++) this.food[i] *= 0.2;
      this.meteorTick = this.tick;
      this.log('note', `The impact killed ${killed} creatures.`);
    }
  };

  P.snapshot = function () {
    return {
      day: this.day(), pop: this.creatures.length,
      living: this.livingSpecies().length, total: this.species.length, extinct: this.records.extinctions
    };
  };

  return { World, SEASON, TRAITS, T, FIELD, evasion, mulberry32, simulatedFeed, simulatedTicks, MKT_PROTECT, HOLDER_MIN_USD, HOLDER_PER_HOUR, Proof: PF, PARAMS: { SPLIT }, BRAIN, BEHAVIOURS, think, soft, probeBrain, instinctBrain };
});
