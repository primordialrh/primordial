  // ---------- HUD ----------
  let w, selSp = null, selC = null, follow = false, alertT = 0, visible = true, curSeed = 7;
  let logDirty = true, logFilter = 'all';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('en-US');
  const logItems = [], hist = [];
  let lastSample = -1;
  const GKEYS = ['size', 'speed', 'sense', 'diet', 'armor', 'cells', 'legs', 'wings', 'herd', 'cold', 'hue'];
  const genomeHex = g => '0x' + GKEYS.map(k => Math.round(Math.max(0, Math.min(1, g[k])) * 255).toString(16).padStart(2, '0')).join('');
  const shortHex = h => h.slice(0, 8) + '…' + h.slice(-4);
  const perf = { tps: 0, fps: 0, msTick: 0, ticksAcc: 0, framesAcc: 0, simMsAcc: 0, t0: performance.now() };

  // ---------- proof of evolution ----------
  const PF = Primordial.Proof;
  const sh = h => h.slice(0, 8) + '…' + h.slice(-6);
  const txq = [], verified = new Map();
  let verifying = null, ledgerDirty = true;
  const GAS_COMMIT = '≈ 146k gas';
  function onDay(rec) {
    ledgerDirty = true;
    $('sRoot').textContent = `d${rec.day} · ${sh(rec.stateHash)}`;
    if (LIVE.on) liveCheck(rec);
    const ch = $('rootChip'); ch.classList.remove('pulse'); void ch.offsetWidth; ch.classList.add('pulse'); setTimeout(() => ch.classList.remove('pulse'), 1200);
    txq.push({ day: rec.day, m: 'requestDayRandomness', a: `(${rec.day + 2})`, g: 'VRF fee', k: '' });
    txq.push({ day: rec.day, m: 'fulfillRandomness', a: `day ${rec.day + 1} ← ${sh(PF.hex(w.vrf(rec.day + 1)))}`, g: 'VRF callback', k: 'go' });
    txq.push({ day: rec.day, m: 'commitDay', a: `(${rec.day}, ${sh(rec.stateHash)}, ${sh(rec.speciesRoot)}, ${sh(rec.fossilRoot)}, ${rec.pop}, ${rec.living}, ${rec.fossils})`, g: GAS_COMMIT, k: 'cy' });
    if (txq.length > 150) txq.splice(0, 30);
  }
  const mark = (a, b) => a === b ? '<span class="ok">✓</span>' : '<span class="bad">✗ expected ' + sh(b) + '</span>';
  function verifyDay(k) {
    if (verifying) return;
    const cp = w.checkpoints.get(k), rec = w.dayLog[k], vlog = $('vlog');
    if (!rec) return;
    if (!cp) { vlog.innerHTML = `Day ${k}'s checkpoint has been pruned. This browser keeps the genesis world and the last 30 days; in production every checkpoint is published.`; return; }
    const lines = [`<b>Verifying day ${k}</b>`], out = () => { vlog.innerHTML = lines.join('\n'); };
    const t0 = performance.now();
    const prev = PF.hex(PF.sha256(PF.utf8(cp))), prevWant = k === 0 ? w.genesisHash : w.dayLog[k - 1].stateHash;
    lines.push(`1  start state   ${(cp.length / 1024).toFixed(0)} KB, sha256 ${sh(prev)}  ${mark(prev, prevWant)} ${k ? 'equals day ' + (k - 1) + "'s committed hash" : 'equals the genesis hash'}`);
    const seed = PF.hex(PF.sha256(PF.concat(PF.unhex(prev), PF.unhex(rec.vrf))));
    lines.push(`2  day seed      sha256(${sh(prev)} ‖ vrf ${sh(rec.vrf)}) = ${sh(seed)}  ${mark(seed, rec.seed)}`);
    const r = World.restore(cp, LIVE.on ? { vrf: w.vrf, marketTick: w.marketTick, rules: LIVE.rules } : undefined);
    verifying = { k, done: 0 };
    lines.push(`3  replay        0 / ${fmt(TPD)} ticks`); out(); renderLedger(true);
    const chunk = () => {
      const t = performance.now();
      while (!r.dayLog.length && performance.now() - t < 14) r.step();
      verifying.done = r.dayLog.length ? TPD : r.tick - k * TPD;
      if (!r.dayLog.length) { lines[3] = `3  replay        ${fmt(verifying.done)} / ${fmt(TPD)} ticks`; out(); renderLedger(true); setTimeout(chunk, 0); return; }
      const got = r.dayLog[0], ms = performance.now() - t0;
      const ok = got.stateHash === rec.stateHash && got.speciesRoot === rec.speciesRoot && got.fossilRoot === rec.fossilRoot && got.seed === rec.seed;
      lines[3] = `3  replay        ${fmt(TPD)} ticks re-simulated in ${(ms / 1000).toFixed(2)} s`;
      lines.push(`4  state hash    ${got.stateHash}  ${mark(got.stateHash, rec.stateHash)}`);
      lines.push(`   species root  ${got.speciesRoot}  ${mark(got.speciesRoot, rec.speciesRoot)}`);
      lines.push(`   fossil root   ${got.fossilRoot}  ${mark(got.fossilRoot, rec.fossilRoot)}`);
      lines.push(ok ? `<span class="ok">Day ${k} verified: ${fmt(got.pop)} creatures, ${got.living} species and ${got.fossils} new fossils, byte-for-byte what the rules produce from that seed.</span>` : `<span class="bad">Day ${k} does not match. In production this is a dispute: FossilRecord.dispute(${k}, replayedHash).</span>`);
      verified.set(k, { ok, ms }); verifying = null; out(); renderLedger(true); updateProof();
    };
    setTimeout(chunk, 30);
  }
  function renderLedger(force) {
    if (!force && !ledgerDirty) return;
    ledgerDirty = false;
    const rows = [], L = w.dayLog, cur = Math.floor(w.day());
    rows.push(`<tr class="cur"><td class="d">${cur}</td><td class="h">${sh(w.daySeed.seed)}</td><td colspan="6" style="color:var(--dim)">running · ${fmt(w.tick - cur * TPD)} / ${fmt(TPD)} ticks · sealed when the day ends</td><td></td></tr>`);
    for (let k = L.length - 1; k >= Math.max(0, L.length - 14); k--) {
      const r = L[k], v = verified.get(k);
      let cell;
      if (verifying && verifying.k === k) cell = `<span class="vbar"><i style="width:${(verifying.done / TPD * 100).toFixed(0)}%"></i></span><span class="vres run">replaying</span>`;
      else if (v) cell = `<span class="vres ${v.ok ? 'ok' : 'bad'}">${v.ok ? '✓ match' : '✗ mismatch'} · ${(v.ms / 1000).toFixed(1)} s</span>`;
      else if (w.checkpoints.has(k)) cell = `<button class="vbtn" data-v="${k}">Verify</button>`;
      else cell = '<span class="vres" style="color:var(--dim)">pruned</span>';
      if (LIVE.on && k in LIVE.checked) cell = (LIVE.checked[k] ? '<span class="vres ok" title="Same fingerprint as the one the sequencer published">✓ = published</span> ' : '<span class="vres bad">✗ differs from published</span> ') + cell;
      rows.push(`<tr><td class="d">${k}</td><td>${sh(r.seed)}</td><td class="h">${sh(r.stateHash)}</td><td>${sh(r.speciesRoot)}</td><td>${r.fossils ? sh(r.fossilRoot) : '<span style="color:var(--dim)">empty</span>'}</td><td>${fmt(r.pop)}</td><td>${r.living}</td><td>${r.fossils}</td><td>${cell}</td></tr>`);
    }
    $('ledger').innerHTML = rows.join('');
  }
  function updateProof() {
    const L = w.dayLog, last = L[L.length - 1];
    const vs = [...verified.values()], okN = vs.filter(v => v.ok).length;
    const fossilsTotal = L.reduce((a, r) => a + r.fossils, 0);
    $('pkg').innerHTML = [
      ['Days sealed', `${L.length}`, `<small>one hash chain from genesis</small>`],
      ['Latest state hash', last ? `<span style="font:600 17px var(--mono);color:var(--gold)">${sh(last.stateHash)}</span>` : '–', `<small>${last ? 'end of day ' + last.day : 'first day still running'}</small>`],
      ['State per day', last ? `${Math.round(last.bytes / 1024)} KB` : '–', `<small>canonical JSON, hashed whole</small>`],
      ['Replays verified', `${okN}${vs.length > okN ? ` <em style="font-style:normal;color:var(--coral)">/ ${vs.length}</em>` : ''}`, `<small>${vs.length ? 'in this browser, by you' : 'press Verify on any day'}</small>`],
      ['Species in root', last ? last.living : '–', `<small>each provable with a Merkle proof</small>`],
      ['Fossils sealed', fmt(fossilsTotal), `<small>extinctions anyone can excavate</small>`],
      ['Checkpoints held', w.checkpoints.size, `<small>genesis + last 30 days</small>`],
      ['Commit cost', '≈ 146k', `<small>gas per day, measured in tests</small>`]
    ].map(([k, v, s]) => `<div><span>${k}</span><b>${v}</b>${s}</div>`).join('');
    $('fVrf').textContent = 'vrf = ' + sh(w.daySeed.vrf);
    $('fSeed').textContent = 'seed = ' + sh(w.daySeed.seed);
    $('fSim').textContent = `${fmt(Math.min(TPD, w.tick - w.daySeed.day * TPD))} / ${fmt(TPD)} ticks`;
    $('fRoot').textContent = last ? 'root = ' + sh(last.stateHash) : 'waiting for day 0 to end';
    $('fCommit').textContent = last ? `commitDay(${last.day})` : 'commitDay(0) pending';
    $('txq').innerHTML = txq.length ? txq.slice().reverse().slice(0, 60).map(t => `<div class="fr"><span class="sw" style="background:var(--${t.k === 'cy' ? 'cyan' : t.k === 'go' ? 'gold' : 'violet'});color:var(--${t.k === 'cy' ? 'cyan' : t.k === 'go' ? 'gold' : 'violet'})"></span><span><span class="m">${t.m}</span><br><span class="a">${esc(t.a)}</span></span><span class="w">${t.g}</span></div>`).join('') : '<div class="empty">The first commit goes out when day 0 ends.</div>';
    const fos = [];
    for (let k = L.length - 1; k >= 0 && fos.length < 40; k--) L[k].fossilIds.forEach((id, i) => { const s = w.species[id - 1]; if (s.peak >= 8 && fos.length < 40) fos.push({ k, s, leaf: PF.hex(L[k].fossilLeaves[i]) }); });
    $('fosMeta').textContent = `${fmt(fossilsTotal)} fossils · ${L.length} roots`;
    $('fossils').innerHTML = fos.length ? fos.map(f => `<div class="fr"><span class="sw" style="background:var(--coral);color:var(--coral)"></span><span><span class="k co">FOSSIL</span><i>${esc(f.s.name)}</i> <span class="h">#${f.s.id} · peak ${f.s.peak}</span><br><span class="h">leaf ${sh(f.leaf)}</span></span><span class="w">day ${f.k}</span></div>`).join('') : '<div class="empty">No fossils sealed yet. Extinctions are sealed into the root at the end of each day.</div>';
    renderLedger();
  }
  function proofHtml(sp) {
    const L = w.dayLog, last = L[L.length - 1];
    if (!last) return '<b>On-chain</b> · this species enters the first species root when day 0 ends.';
    if (sp.died === null) {
      const i = last.speciesIds.indexOf(sp.id);
      if (i < 0) return `<b>On-chain</b> · not in a sealed root yet. If it survives until day ${last.day + 1} ends, it can be proven alive and named.`;
      const proof = PF.merkleProof(last.speciesLeaves, i);
      return `<b>Provably alive</b> in the day ${last.day} species root: leaf ${i + 1} of ${last.speciesIds.length}, ${proof.length} sibling hashes.<br><code>leaf ${PF.hex(last.speciesLeaves[i])}</code><div class="acts"><button class="vbtn" data-copy="${sp.id}">Copy naming proof</button><button class="vbtn" disabled title="Opens when the contracts launch on Robinhood Chain">Name it on-chain · after launch</button></div>`;
    }
    for (let k = L.length - 1; k >= 0; k--) { const i = L[k].fossilIds.indexOf(sp.id); if (i >= 0) return `<b>Fossilised</b> in the day ${k} fossil root. Anyone can excavate it with <code>FossilRecord.excavate()</code>; the first finder is credited on-chain.<br><code>leaf ${PF.hex(L[k].fossilLeaves[i])}</code>`; }
    return '<b>Extinct</b> · it will be sealed into the fossil root when the current day ends.';
  }
  $('ledger').addEventListener('click', ev => { const b = ev.target.closest('[data-v]'); if (b) verifyDay(+b.dataset.v); });
  $('verifyLatest').addEventListener('click', () => { if (w.dayLog.length) verifyDay(w.dayLog.length - 1); });
  $('dProof').addEventListener('click', ev => {
    const b = ev.target.closest('[data-copy]'); if (!b) return;
    const last = w.dayLog[w.dayLog.length - 1], id = +b.dataset.copy, i = last.speciesIds.indexOf(id); if (i < 0) return;
    const d = last.speciesData[i];
    const json = JSON.stringify({ contract: 'SpeciesRegistry.name', day: last.day, id: d.id, parent: d.parent, pop: d.pop, genome: d.genome, proof: PF.merkleProof(last.speciesLeaves, i).map(PF.hex), speciesRoot: last.speciesRoot }, null, 2);
    (navigator.clipboard ? navigator.clipboard.writeText(json) : Promise.reject()).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Copy failed'; });
  });
  const FN = (rows) => rows.map(([f, who, d, g]) => `<div class="fn"><div><code>${f}</code>${who ? `<span class="who">${who}</span>` : ''}<br><span>${d}</span></div><div class="g">${g}</div></div>`).join('');
  $('fnA').innerHTML = FN([
    ['requestDayRandomness(day)', 'SEQUENCER', 'Asks the VRF for day randomness ahead of time.', 'VRF fee'],
    ['fulfillRandomness(id, value)', 'VRF', 'Callback that stores the randomness for that day.', '–'],
    ['seedFor(day) → bytes32', 'VIEW', 'sha256(previous state hash ‖ randomness). Computed on-chain.', 'free'],
    ['commitDay(day, stateHash, speciesRoot, fossilRoot, …)', 'SEQUENCER', 'Seals a day. Days can’t be skipped or rewritten.', '≈ 122k'],
    ['commitDays(batch)', 'SEQUENCER', 'Gas guard: when gas is high, sealed days wait and go out together, up to 7 days late.', '≈ 119k / day'],
    ['isAlive(day, id, parent, pop, genome, proof)', 'VIEW', 'Merkle check that a species was alive that day.', 'free'],
    ['excavate(day, id, …, proof)', 'ANYONE', 'Records a fossil forever; first finder is credited.', '≈ 56k'],
    ['dispute(day, replayedHash, evidence)', 'ANYONE', 'Public objection if your replay disagrees.', 'event'],
    ['beginAge(name)', 'OWNER', 'Marks a new chapter. Nothing resets: the world carries on from the last sealed day.', '–']
  ]);
  $('fnB').innerHTML = FN([
    ['name(day, id, parent, pop, genome, proof, name)', 'ANYONE', 'Proves the species is alive, burns the naming fee, writes the name.', '≈ 118k'],
    ['displayName(id) → string', 'VIEW', 'The name shown in the journal and the world.', 'free'],
    ['veil(id)', 'OWNER', 'Hides an abusive name; the slot stays taken, the burn stays burned.', '–'],
    ['setFee(amount)', 'OWNER', 'Naming price in the project token.', '–']
  ]) + '<div class="proofbox" style="margin-top:12px">Names are 3–32 letters, digits, spaces, hyphens or apostrophes, checked on-chain. Gas can be sponsored through an ERC-4337 paymaster, so namers only need the token.</div>';

  const SEASON_SEED = 7;
  const AGE1 = SEASON.days; // Age I is the scripted opening chapter; the world keeps going after it
  const ageOf = d => d < AGE1 ? 'I' : 'II';
  // World clock (no end date): one simulated day per real day, starting at sunrise (06:00 New York time).
  // Preview start; at launch this is set to the real launch time and published on-chain.
  let SEASON_START = Date.UTC(2026, 11, 1, 11, 0, 0); const MS_PER_TICK = 86400000 / TPD;
  const tickTime = k => SEASON_START + k * MS_PER_TICK;
  /* LIVE: when the page is served next to the sequencer, /world/world.json exists. The page then replays the one
     real world: the launch time as genesis, the token's real trades (the published feed) as the market, and each
     day's on-chain randomness as its seed. It never runs ahead of what is published, so it lands on exactly the
     state the sequencer seals and commits. Without the server it falls back to the simulated preview. */
  const LIVE = { on: false, token: null, final: -1, rand: {}, days: new Map(), checked: {}, rules: {} };
  const firstMissingDay = () => { let d = 0; while (LIVE.rand[d]) d++; return d; };
  const liveTick = () => {
    let t = Math.max(0, Math.floor((Date.now() - SEASON_START) / MS_PER_TICK));
    if (LIVE.on) t = Math.min(t, LIVE.final + 2, firstMissingDay() * TPD - 1); // step t applies reading t-2; a new day needs its randomness
    return Math.max(0, t);
  };
  const liveMarket = k => { const d = Math.floor(k / TPD), a = LIVE.days.get(d), r = a && a[k - d * TPD]; if (!r) throw new Error('reading ' + k + ' not published yet'); return r; };
  const getJSON = async p => { const r = await fetch(p, { cache: 'no-store' }); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
  async function livePoll() {
    const [lt, rd] = await Promise.all([getJSON('/world/feed/latest.json'), getJSON('/world/rand.json').catch(() => null)]);
    if (rd) LIVE.rand = rd;
    if (typeof lt.final !== 'number' || lt.final <= LIVE.final) return;
    const from = Math.max(0, Math.floor(Math.max(0, LIVE.final) / TPD)), to = Math.floor(lt.final / TPD);
    for (let d = from; d <= to; d++) LIVE.days.set(d, await getJSON(`/world/feed/day-${d}.json`));
    LIVE.final = lt.final;
  }
  async function liveInit() {
    let wj; try { wj = await getJSON('/world/world.json'); } catch (e) { return false; }
    if (!wj || !wj.genesisMs || !wj.token) return false;
    LIVE.on = true; LIVE.token = wj.token; LIVE.showToken = !!wj.showToken; LIVE.trade = wj.trade || null; LIVE.rules = wj.rules || {}; LIVE.expeditions = wj.expeditions || null; SEASON_START = wj.genesisMs;
    const ld = $('loading');
    for (;;) { try { await livePoll(); } catch (e) { console.warn('live feed', e); } if (LIVE.rand[0]) break; if (ld) ld.textContent = 'Waiting for the first day\u2019s on-chain randomness…'; await new Promise(r => setTimeout(r, 5000)); }
    setInterval(() => livePoll().catch(e => console.warn('live feed', e)), 10000);
    document.documentElement.classList.add('is-live');
    return true;
  }
  // the page seals each day itself; in live mode it checks its own fingerprint against the one the sequencer published
  async function liveCheck(rec, tries = 0) {
    try { const pub = await getJSON(`/world/days/day-${rec.day}.record.json`); LIVE.checked[rec.day] = pub.stateHash === rec.stateHash; ledgerDirty = true;
      if (!LIVE.checked[rec.day]) console.error(`day ${rec.day}: this page sealed ${rec.stateHash}, the sequencer published ${pub.stateHash}`); }
    catch (e) { if (tries < 30) setTimeout(() => liveCheck(rec, tries + 1), 20000); }
  }
  function start(seed) {
    curSeed = seed;
    w = LIVE.on ? new World({ ticksPerDay: TPD, seed, keepCheckpoints: 30, marketTick: liveMarket, rules: LIVE.rules, vrf: d => { const r = LIVE.rand[d]; if (!r) throw new Error('randomness for day ' + d + ' not published yet'); return PF.unhex(r); } })
      : new World({ ticksPerDay: TPD, seed, keepCheckpoints: 30 });
    w.onDay = onDay; txq.length = 0; verified.clear(); verifying = null; ledgerDirty = true;
    $('sRoot').textContent = 'sealing day 0…';
    for (const [, e] of meshes) { scene.remove(e.mesh); e.mesh.dispose(); e.geo.dispose(); }
    meshes.clear(); portraits.clear(); logItems.length = 0; hist.length = 0; lastSample = -1;
    selSp = null; selC = null; follow = false; terrainSig = '';
    w.onEvent = onEvent;
    w.events.forEach(onEvent);
    buildTimeline(); showSpecimen(); syncWorldShape(w);
    if ($('sSeed')) $('sSeed').textContent = seed;
  }
  function onEvent(e) {
    narrateEvent(e);
    logItems.push(e);
    if (logItems.length > 400) logItems.shift();
    logDirty = true;
    const [head, ...rest] = e.text.split(':');
    if (e.type === 'era' && e.eraId !== 'soup') showAlert('New era', head, rest.join(':').split('First seen')[0], 'acc');
    if (e.type === 'market') showAlert('Market', head, rest.join(':'), /Die-off|Famine/.test(head) ? '' : 'acc');
    if (e.type === 'field' && e.addr) showAlert('Field Season', 'Captured', e.text, 'acc');
    if (e.type === 'discovery') showAlert('Discovery', head.replace(/^Discovery /, ''), rest.join(':'), 'acc');
    if (e.type === 'event' && !/ends\.$/.test(e.text)) {
      showAlert('World event', head, rest.join(':'), 'amb');
      if (e.eventId === 'meteor') { const f = $('flash'); f.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on'))); shake = 1.6; }
      if (e.eventId === 'split') shake = 0.8;
    }
  }
  function showAlert(k, t, b, tone) {
    $('ak').textContent = k; $('ak').className = 'pill ' + (tone === 'acc' ? 'cy' : 'go'); $('at').textContent = t; $('ab').textContent = b.trim();
    const s = $('strip'); s.classList.remove('alerting'); void s.offsetWidth; s.classList.add('alerting');
    alertT = performance.now() + 6500;
  }
  const pct = d => (d / SEASON.days * 100) + '%';
  function buildTimeline() {
    const tl = $('tl'); tl.innerHTML = '<div class="prog" id="prog"></div>';
    SEASON.eras.forEach((e, i) => { const d = document.createElement('div'); d.className = 'win'; d.id = 'win' + i; d.style.left = pct(e.start); d.title = `${e.name}: day ${e.start}–${e.end}`; tl.appendChild(d); });
    SEASON.events.filter(e => e.name).forEach(e => { const d = document.createElement('div'); d.className = 'evt'; d.style.left = pct(e.start); d.title = e.name; tl.appendChild(d); });
    const now = document.createElement('div'); now.className = 'nowm'; now.id = 'nowm'; tl.appendChild(now);
  }
  const TRAITS = [['Size', 'size'], ['Speed', 'speed'], ['Senses', 'sense'], ['Hunger', 'diet'], ['Armour', 'armor'], ['Body', 'cells'], ['Legs', 'legs'], ['Wings', 'wings'], ['Herding', 'herd'], ['Cold', 'cold']];
  const roles = m => { const a = []; if (m.diet > 0.55) a.push(['Hunter', 'co']); if (m.wings > 0.5) a.push(['Flier', 'cy']); else if (m.legs >= 0.3) a.push(['Walker', 'cy']); else a.push(['Swimmer', 'cy']); if (m.armor > 0.4) a.push(['Armoured', '']); if (m.cells > 0.5) a.push(['Large', '']); if (m.herd > 0.4) a.push(['Herd', '']); if (m.sense > 0.55) a.push(['Keen-eyed', '']); if (m.cold > 0.55) a.push(['Furred', '']); if (m.diet < 0.35) a.push(['Grazer', '']); return a.slice(0, 4); };
  const roleText = m => roles(m).map(r => r[0].toLowerCase()).join(' · ');
  const tagHtml = m => roles(m).map(([t, c]) => `<span class="pill ${c}">${t}</span>`).join('');
  const dayOf = t => (t / w.ticksPerDay).toFixed(1);
  const depthOf = sp => { let d = 0, p = sp; while (p.parent) { d++; p = w.species[p.parent - 1]; } return d; };

  function select(id, focus) {
    selSp = id;
    selC = id ? (w.creatures.find(c => c.sp === id) || null) : null;
    follow = !!(focus && selC);
    if (follow) setDirector(false);
    if (follow && dist > 18) setDist(14);
    showSpecimen();
  }
  function showSpecimen() {
    const fol = $('follow'), det = $('detail');
    if (!selSp) { fol.classList.remove('show'); det.classList.remove('show'); return; }
    const sp = w.species[selSp - 1], m = sp.mean || sp.rep, src = portrait(sp), hex = genomeHex(m);
    const parent = sp.parent ? w.species[sp.parent - 1] : null;
    fol.classList.add('show');
    fol.innerHTML = `<img src="${src}" alt=""><div style="min-width:0"><div class="nm">${esc(sp.name)}</div><div class="rl">${sp.died !== null ? 'Extinct' : fmt(sp.pop) + ' alive'} · ${follow ? 'following' : 'selected'}</div></div><button id="folX" aria-label="Stop following">✕</button>`;
    det.classList.add('show');
    if ($('dImg').src !== src) $('dImg').src = src;
    $('dHex').textContent = 'genome ' + hex;
    $('dLab').textContent = `Species #${sp.id} · ${roleText(m)}`;
    $('dName').textContent = sp.name;
    $('dSub').innerHTML = parent ? `Descended from <i class="serif" style="font-size:16px">${esc(parent.name)}</i> · #${parent.id}` : 'A founder of the primordial soup';
    $('dFacts').innerHTML = [['Alive', sp.died !== null ? 'extinct' : fmt(sp.pop)], ['Peak', fmt(sp.peak)], ['Arose', 'day ' + dayOf(sp.born)], ['Lineage depth', depthOf(sp)]].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    renderGuide(sp);
    const ph = proofHtml(sp); if ($('dProof').dataset.h !== ph) { $('dProof').dataset.h = ph; $('dProof').innerHTML = ph; }
    renderField(sp);
    $('dGenes').innerHTML = TRAITS.map(([n, k]) => { const v = m[k]; return `<div class="gene"><span class="mut">${n}</span><span class="tr"><b style="width:${Math.round(v * 100)}%"></b></span><span class="v">${v.toFixed(2)}</span></div>`; }).join('');
  }
  $('follow').addEventListener('click', ev => { if (ev.target.closest('#folX')) select(null); });
  $('dClose').addEventListener('click', () => select(null));
  $('dFollow').addEventListener('click', () => { select(selSp, true); window.scrollTo({ top: 0 }); });
  $('grid').addEventListener('click', ev => { const el = ev.target.closest('.card'); if (el) { select(+el.dataset.id, false); $('detail').scrollIntoView({ block: 'nearest' }); } });
  $('filters').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; logFilter = b.dataset.f; document.querySelectorAll('#filters button').forEach(x => x.classList.toggle('on', x === b)); logDirty = true; updateReport(true); });

  // ---------- sampling ----------
  const DRIFT = [['Hunger', 'diet', '#FF5A1F'], ['Armour', 'armor', '#FF9F43'], ['Legs', 'legs', '#FF2BD6'], ['Wings', 'wings', '#7B61FF'], ['Senses', 'sense', '#FFE14D'], ['Body', 'cells', '#2BD9FF']];
  function sample() {
    const d = w.day(), slot = Math.floor(d * 4);
    if (slot === lastSample) return;
    lastSample = slot;
    const mean = {}; DRIFT.forEach(([, k]) => mean[k] = 0);
    for (const c of w.creatures) for (const [, k] of DRIFT) mean[k] += c.g[k];
    const n = Math.max(1, w.creatures.length); for (const k in mean) mean[k] /= n;
    sampleSpecies();
    hist.push({ d, pop: w.creatures.length, sp: w.livingSpecies().filter(s => s.pop >= 5).length, births: w.counters.births, deaths: w.counters.deaths, mean });
  }
  function rates() {
    if (hist.length < 2) return null;
    const a = hist[Math.max(0, hist.length - 5)], b = hist[hist.length - 1], dd = Math.max(0.01, b.d - a.d);
    return { births: (b.births - a.births) / dd, deaths: (b.deaths - a.deaths) / dd, pop: b.pop - a.pop, sp: b.sp - a.sp };
  }
  function spark(id, key, col) {
    const svg = $(id); if (!svg) return;
    const pts = hist.slice(-40);
    if (pts.length < 2) { svg.innerHTML = ''; return; }
    const vals = pts.map((h, i) => key === 'br' ? (i ? Math.max(0, (h.births - pts[i - 1].births) / Math.max(0.01, h.d - pts[i - 1].d)) : 0) : h[key]);
    const lo = Math.min(...vals), hi = Math.max(...vals), rng = Math.max(1, hi - lo);
    const d = vals.map((v, i) => `${i ? 'L' : 'M'}${(i / (vals.length - 1) * 56).toFixed(1)},${(16 - (v - lo) / rng * 14).toFixed(1)}`).join('');
    svg.innerHTML = `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  function updateTop() {
    const day = w.day();
    $('sDay').textContent = 'Day ' + day.toFixed(1);
    $('ring').setAttribute('stroke-dashoffset', (100.5 * (1 - Math.min(1, day / SEASON.days))).toFixed(1));
    const ix = $('ixLeft'); if (ix) { const a2 = day >= AGE1; ix.textContent = (a2 ? day - AGE1 : AGE1 - day).toFixed(1); $('ixLab1').textContent = a2 ? 'Age II · day' : 'Days until Age II'; }
    { const sa = $('sAge'); if (sa) sa.textContent = 'Age ' + ageOf(day); const to = $('tlOf'); if (to) to.textContent = '· Age ' + ageOf(day); }
    spark('spkPop', 'pop', '#FF2BD6'); spark('spkSp', 'sp', '#7B61FF'); spark('spkBr', 'br', '#FFE14D');
    let cur = 'The Soup', next = null;
    SEASON.eras.forEach((e, i) => { const st = w.eraState[i]; if (st.achieved !== null) cur = e.name; else if (!next) next = e; const el = $('win' + i); if (el) el.classList.toggle('done', st.achieved !== null); });
    $('sEra').textContent = cur;
    $('sPop').textContent = fmt(w.creatures.length);
    $('sSp').textContent = w.livingSpecies().filter(s => s.pop >= 5).length;
    const r = rates();
    $('sBr').textContent = r ? fmt(r.births) : '–'; $('sDr').textContent = r ? fmt(r.deaths) : '–';
    if ($('sTick')) $('sTick').textContent = fmt(w.tick);
    $('sLight').textContent = `${Math.round(w.mkt.sunMul * 100)}% ${w.mkt.flow > 0.08 ? '↑' : w.mkt.flow < -0.08 ? '↓' : ''}`; $('sHold').textContent = fmt(w.mkt.holders);
    $('sTps').textContent = Math.max(0, Math.ceil((tickTime(w.tick + 1) - Date.now()) / 1000)) + ' s';
    { const ms = Math.max(0, Date.now() - SEASON_START), d = Math.floor(ms / 86400000), r = (ms + 6 * 3600000) % 86400000; // world clock: sunrise is 06:00
      $('liveClock').textContent = `day ${d} · ${String(Math.floor(r / 3600000)).padStart(2, '0')}:${String(Math.floor(r / 60000) % 60).padStart(2, '0')}`; }
    $('dayBig').textContent = 'Day ' + day.toFixed(1);
    $('next').innerHTML = next ? `Next: <b>${esc(next.name)}</b> · expected day ${next.start}–${next.end}` : (day >= AGE1 ? 'Age I is complete · the world carries on in Age II' : 'Age II begins on day 90');
    const p = Math.min(100, day / SEASON.days * 100);
    $('nowm').style.left = p + '%'; $('prog').style.width = p + '%';
    if (selSp) showSpecimen();
  }

  // ---------- charts ----------
  const axisTxt = (x, y, t, anchor, col) => `<text x="${x}" y="${y}" text-anchor="${anchor || 'start'}" fill="${col || '#64637A'}" font-size="10" font-family="JetBrains Mono, monospace">${t}</text>`;
  // time axes show the season so far (plus headroom) instead of squeezing a few days into a sliver of 90
  const spanD = () => (Math.max(10, Math.ceil(w.day() * 1.25 / 5) * 5));
  const ticksFor = (span, W) => { const step = span <= 10 ? 2 : span <= 20 ? 5 : span <= 45 ? (W < 520 ? 15 : 5) : 15; const t = []; for (let d = 0; d <= span + 1e-9; d += step) t.push(d); return t; };
  function drawPop() {
    const svg = $('chartPop'), W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return;
    const pl = 46, pr = 40, pt = 14, pb = 26, iw = W - pl - pr, ih = H - pt - pb;
    const maxPop = Math.max(100, ...hist.map(h => h.pop)) * 1.1, maxSp = Math.max(10, ...hist.map(h => h.sp)) * 1.15;
    const span = spanD(), x = d => pl + d / span * iw, yP = v => pt + ih - v / maxPop * ih, yS = v => pt + ih - v / maxSp * ih;
    const line = (k, y) => hist.map((h, i) => `${i ? 'L' : 'M'}${x(h.d).toFixed(1)},${y(h[k]).toFixed(1)}`).join('');
    let g = `<defs><linearGradient id="gp" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#FF2BD6" stop-opacity=".22"/><stop offset="1" stop-color="#FF2BD6" stop-opacity="0"/></linearGradient></defs>`;
    for (let k = 0; k <= 4; k++) { const yy = pt + ih * k / 4; g += `<line x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}" stroke="rgba(255,255,255,0.075)" stroke-dasharray="2 4"/>` + axisTxt(pl - 8, yy + 3, fmt(maxPop * (1 - k / 4)), 'end') + axisTxt(W - pr + 8, yy + 3, Math.round(maxSp * (1 - k / 4))); }
    ticksFor(span, W).forEach(d => { g += axisTxt(x(d), H - 8, 'D' + String(d).padStart(2, '0'), 'middle'); });
    SEASON.events.filter(e => e.name && e.start <= span).forEach(e => { g += `<line x1="${x(e.start)}" x2="${x(e.start)}" y1="${pt}" y2="${pt + ih}" stroke="#FFE14D" stroke-opacity=".55" stroke-dasharray="2 3"/>`; if (W > 560) g += axisTxt(x(e.start) + 4, pt + 10, e.name.toUpperCase(), 'start', '#FFE14D'); });
    if (hist.length > 1) {
      const last = hist[hist.length - 1];
      g += `<path d="${line('pop', yP)}L${x(last.d)},${pt + ih}L${x(hist[0].d)},${pt + ih}Z" fill="url(#gp)"/><path d="${line('pop', yP)}" fill="none" stroke="#FF2BD6" stroke-width="1.6"/><path d="${line('sp', yS)}" fill="none" stroke="#7B61FF" stroke-width="1.4"/>`;
      g += `<circle cx="${x(last.d)}" cy="${yP(last.pop)}" r="3.5" fill="#FF2BD6"/><circle cx="${x(last.d)}" cy="${yS(last.sp)}" r="3" fill="#7B61FF"/>`;
      g += axisTxt(x(last.d) + 7, yP(last.pop) - 6, fmt(last.pop), 'start', '#FF2BD6');
    }
    svg.innerHTML = g;
  }
  function drawDrift() {
    const svg = $('chartDrift'), W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return;
    const pl = 46, pr = 90, pt = 12, pb = 24, iw = W - pl - pr, ih = H - pt - pb;
    const span = spanD(), x = d => pl + d / span * iw, y = v => pt + ih - v * ih;
    let g = '';
    [0, 0.25, 0.5, 0.75, 1].forEach(v => { g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,0.075)" stroke-dasharray="2 4"/>` + axisTxt(pl - 8, y(v) + 3, v.toFixed(2), 'end'); });
    ticksFor(span, W).forEach(d => { g += axisTxt(x(d), H - 6, 'D' + String(d).padStart(2, '0'), 'middle'); });
    if (hist.length > 1) {
      const last = hist[hist.length - 1];
      const ends = DRIFT.map(([n, k, c]) => ({ n, c, y: y(last.mean[k]) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 11) ends[i].y = ends[i - 1].y + 11;
      DRIFT.forEach(([n, k, c]) => { g += `<path d="${hist.map((h, i) => `${i ? 'L' : 'M'}${x(h.d).toFixed(1)},${y(h.mean[k]).toFixed(1)}`).join('')}" fill="none" stroke="${c}" stroke-width="1.4" stroke-opacity=".9"/>`; });
      ends.forEach(e => { g += axisTxt(W - pr + 8, e.y + 3, e.n.toUpperCase(), 'start', e.c); });
    }
    svg.innerHTML = g;
    $('driftLegend').innerHTML = W < 600 ? DRIFT.map(([n, , c]) => `<span><i style="background:${c}"></i>${n}</span>`).join('') : '';
  }
  function drawTree() {
    const svg = $('treeSvg'), W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return;
    const keep = new Set();
    for (const s of w.species) if (s.peak >= 20) { let p = s; while (p && !keep.has(p.id)) { keep.add(p.id); p = p.parent ? w.species[p.parent - 1] : null; } }
    const nodes = [...keep].map(id => w.species[id - 1]);
    const kids = new Map(); nodes.forEach(n => kids.set(n.id, []));
    const roots = [];
    nodes.forEach(n => { if (n.parent && keep.has(n.parent)) kids.get(n.parent).push(n); else roots.push(n); });
    const order = [];
    const visit = n => { order.push(n); kids.get(n.id).sort((a, b) => a.born - b.born).forEach(visit); };
    roots.sort((a, b) => a.born - b.born).forEach(visit);
    const rowsWanted = Math.max(12, order.length) * 15 + 44;
    const box = svg.parentElement, wantH = Math.max(260, Math.min(640, rowsWanted));
    if (Math.abs(box.clientHeight - wantH) > 4) { box.style.height = wantH + 'px'; }
    const Hh = box.clientHeight || H;
    const now = w.tick, pl = 16, pr = 170, pt = 14, pb = 26, iw = W - pl - pr, ih = Hh - pt - pb;
    const rowH = Math.min(15, ih / Math.max(1, order.length));
    const span = spanD(), x = t => pl + (t / w.ticksPerDay) / span * iw;
    const yOf = new Map(); order.forEach((n, i) => yOf.set(n.id, pt + i * rowH + rowH / 2));
    let g = '';
    ticksFor(span, W).forEach(d => { const xx = pl + d / span * iw; g += `<line x1="${xx}" x2="${xx}" y1="${pt}" y2="${Hh - pb}" stroke="rgba(255,255,255,0.075)" stroke-dasharray="2 4"/>` + axisTxt(xx, Hh - 8, 'D' + String(d).padStart(2, '0'), 'middle'); });
    const top = new Set(nodes.slice().sort((a, b) => b.peak - a.peak).slice(0, 12).map(n => n.id));
    order.forEach(n => {
      const y = yOf.get(n.id), x0 = x(n.born), x1 = x(n.died !== null ? n.died : now), alive = n.died === null;
      const col = alive ? `hsl(${Math.round((n.rep.hue % 1) * 360)},70%,68%)` : '#262633';
      if (n.parent && yOf.has(n.parent)) g += `<path d="M${x0},${yOf.get(n.parent)}V${y}" stroke="${alive ? '#B0209A' : '#191923'}" stroke-width="1" fill="none"/>`;
      g += `<g><title>${esc(n.name)} · #${n.id} · day ${dayOf(n.born)}–${alive ? 'now' : dayOf(n.died)} · peak ${n.peak}</title><line x1="${x0}" x2="${Math.max(x0 + 2, x1)}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="${Math.max(1.2, Math.min(rowH * 0.7, 1 + n.peak / 60))}" stroke-linecap="round"/></g>`;
      if (alive) g += `<circle cx="${x1}" cy="${y}" r="2.6" fill="${col}"/>`;
      if (top.has(n.id) && rowH >= 3) g += `<text x="${Math.max(x0 + 2, x1) + 8}" y="${y + 3.5}" fill="${alive ? '#F3F2F7' : '#64637A'}" font-size="12" font-style="italic" font-family="Fraunces, Georgia, serif">${esc(n.name)}</text>`;
    });
    g += `<line x1="${x(now)}" x2="${x(now)}" y1="${pt}" y2="${Hh - pb}" stroke="#FF2BD6" stroke-opacity=".5"/>`;
    svg.innerHTML = g;
    $('treeMeta').innerHTML = `<b>${order.length}</b> lineages shown · <b>${order.filter(n => n.died === null).length}</b> alive · <b>${fmt(w.species.length)}</b> species in total`;
  }

  // ---------- report ----------
  function updateReport(force) {
    if ($('chars')) renderCharacters();
    if ($('ckg') && $('climate').getBoundingClientRect().top < innerHeight * 1.4 && $('climate').getBoundingClientRect().bottom > -200) renderClimate();
    if ($('lkg') && $('lines').getBoundingClientRect().top < innerHeight * 1.4 && $('lines').getBoundingClientRect().bottom > -200) renderLines();
    if ($('mindDrift') && $('minds').getBoundingClientRect().top < innerHeight * 1.4 && $('minds').getBoundingClientRect().bottom > -200) renderMinds();
    const r = $('report').getBoundingClientRect();
    if (!force && r.top > innerHeight * 1.4) return;
    const day = w.day(), L = w.livingSpecies(), est = L.filter(s => s.pop >= 5), C = w.counters, rt = rates();
    const delta = v => rt ? `<small class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${v > 0 ? '+' : ''}${fmt(v)} over the last day</small>` : '<small>gathering…</small>';
    $('kg').innerHTML = [
      ['Day', day.toFixed(2), (day < AGE1 ? `<small>${Math.round(day / AGE1 * 100)}% through Age I</small>` : `<small>Age ${ageOf(day)} · no end date</small>`)],
      ['Alive now', fmt(w.creatures.length), delta(rt ? rt.pop : 0)],
      ['Species alive', est.length, delta(rt ? rt.sp : 0)],
      ['Species ever', fmt(w.species.length), `<small>${fmt(C.speciations)} speciation events</small>`],
      ['Births', fmt(C.births), `<small>${rt ? fmt(rt.births) : '–'} per day</small>`],
      ['Deaths', fmt(C.deaths), `<small>${rt ? fmt(rt.deaths) : '–'} per day</small>`],
      ['Extinctions', `<em style="font-style:normal;color:var(--coral)">${fmt(w.records.extinctions)}</em>`, `<small>${w.species.length ? Math.round(w.records.extinctions / w.species.length * 100) : 0}% of all species</small>`],
      ['Tick', fmt(w.tick), `<small>${TPD.toLocaleString()} ticks per day</small>`]
    ].map(([k, v, s]) => `<div><span>${k}</span><b>${v}</b>${s}</div>`).join('');
    drawPop(); drawDrift();
    const causes = [['Old age', C.oldAge, '#FF2BD6'], ['Eaten', C.eaten, '#FF5A1F'], ['Starved', C.starved, '#FFE14D'], ['Impact', C.impact, '#7B61FF']];
    const tot = Math.max(1, C.deaths);
    $('deathBig').textContent = fmt(C.deaths);
    $('deathStack').innerHTML = causes.map(([, v, c]) => `<i style="width:${v / tot * 100}%;background:${c}"></i>`).join('');
    $('deathRows').innerHTML = causes.map(([n, v, c]) => `<div><i style="background:${c}"></i><span>${n}</span><span class="mut">${fmt(v)}</span><b>${(v / tot * 100).toFixed(1)}%</b></div>`).join('');
    // feeds
    const sps = w.feed.filter(f => f.type === 'species').slice(-40).reverse();
    const sw = s => `hsl(${Math.round((s.rep.hue % 1) * 360)},70%,62%)`;
    $('feedSp').innerHTML = sps.length ? sps.map(f => { const s = w.species[f.a - 1], p = w.species[f.b - 1]; return `<div class="fr"><span class="sw" style="background:${sw(s)};color:${sw(s)}"></span><span><i>${esc(s.name)}</i> <span class="h">#${s.id} from #${p.id}</span><br><span class="h">${shortHex(genomeHex(s.rep))}</span></span><span class="w">day ${f.day.toFixed(1)}</span></div>`; }).join('') : '<div class="empty">Waiting for the first split…</div>';
    const ext = logItems.filter(e => e.type === 'extinct').slice(-25).map(e => ({ day: e.day, ext: e }));
    const kills = w.feed.filter(f => f.type === 'kill').slice(-40).map(f => ({ day: f.day, kill: f }));
    const km = kills.concat(ext).sort((a, b) => b.day - a.day).slice(0, 50);
    $('feedKill').innerHTML = km.length ? km.map(it => {
      if (it.kill) { const a = w.species[it.kill.a - 1], b = w.species[it.kill.b - 1]; return `<div class="fr"><span class="sw" style="background:var(--coral);color:var(--coral)"></span><span><span class="k co">HUNT</span><i>${esc(a.name)}</i> <span class="h">caught</span> <i>${esc(b.name)}</i></span><span class="w">day ${it.day.toFixed(1)}</span></div>`; }
      const s = w.species[it.ext.speciesId - 1]; return `<div class="fr"><span class="sw" style="background:var(--gold);color:var(--gold)"></span><span><span class="k go">EXTINCT</span><i>${esc(s.name)}</i> <span class="h">#${s.id} · peak ${s.peak}</span></span><span class="w">day ${it.day.toFixed(1)}</span></div>`;
    }).join('') : '<div class="empty">No hunters yet. The first predators appear around day 7–12.</div>';
    $('spRate').textContent = `${fmt(C.speciations)} so far`;
    $('killRate').textContent = `${fmt(C.eaten)} eaten`;
    drawTree();
    // species cards
    const shown = L.filter(s => s.pop >= 3).slice(0, 24);
    $('grid').innerHTML = shown.length ? shown.map(s => `<div class="card${s.id === selSp ? ' sel' : ''}" data-id="${s.id}"><div class="im"><img src="${portrait(s)}" alt=""><span class="id">#${s.id} · ${shortHex(genomeHex(s.mean || s.rep))}</span></div><div class="bd"><div class="nm">${esc(s.name)}</div><div class="tg">${tagHtml(s.mean || s.rep)}</div><div class="mt"><div><span>Alive</span>${fmt(s.pop)}</div><div><span>Peak</span>${fmt(s.peak)}</div><div><span>Arose</span>d${dayOf(s.born)}</div></div></div></div>`).join('') : '<div class="empty">Nothing has taken hold yet.</div>';
    // season
    $('seasonChip').textContent = day < AGE1 ? `Day ${Math.floor(day)} · Age I` : `Age I complete · now Age ${ageOf(day)}`;
    let tr = `<div class="base"></div><div class="fill" style="width:${pct(Math.min(90, day))}"></div>`;
    SEASON.eras.forEach((e, i) => { const st = w.eraState[i], done = st.achieved !== null, open = !done && day >= e.start; tr += `<div class="w${done ? ' done' : open ? ' open' : ''}" style="left:${pct(e.start)};width:calc(${pct(e.end - e.start)} - 2px)" title="${esc(e.name)}"></div>`; });
    { let lastX = -99, row = 0; SEASON.events.filter(e => e.name).forEach(e => { const p = e.start / SEASON.days; row = p - lastX < 0.14 ? 1 - row : 0; lastX = p; tr += `<div class="e" style="left:${pct(e.start)}"></div><div class="en${row ? ' alt' : ''}" style="left:${pct(e.start)}">${esc(e.name)}</div>`; }); }
    [0, 15, 30, 45, 60, 75, 90].forEach(d => { tr += `<div class="lab${d % 30 ? ' minor' : ''}" style="left:${pct(d)};${d === 0 ? 'transform:none' : d === 90 ? 'transform:translateX(-100%)' : ''}">day ${d}</div>`; });
    $('track').innerHTML = tr;
    const cards = [];
    SEASON.eras.forEach((e, i) => { const st = w.eraState[i], done = st.achieved !== null, open = !done && day >= e.start;
      cards.push({ d: e.start, h: `<div class="era"><div class="t1"><span>Era ${i + 1} · day ${e.start}–${e.end}</span>${done ? `<span class="pill cy">Arrived day ${st.achieved.toFixed(1)}</span>` : open ? '<span class="pill go">Window open</span>' : '<span class="pill">Upcoming</span>'}</div><h4>${esc(e.name)}</h4><p>${esc(e.blurb)}${e.gates ? ' Unlocks: ' + Object.keys(e.gates).map(k => (TRAITS.find(t => t[1] === k) || [k])[0].toLowerCase()).join(', ') + '.' : ''}</p></div>` }); });
    SEASON.events.filter(e => e.name).forEach(e => { const st = w.eventState[SEASON.events.indexOf(e)];
      cards.push({ d: e.start + 0.01, h: `<div class="era ev"><div class="t1"><span>World event · day ${e.start}${e.end ? '–' + e.end : ''}</span>${st.started ? '<span class="pill go">Struck</span>' : '<span class="pill">Upcoming</span>'}</div><h4>${esc(e.name)}</h4><p>${esc(e.blurb)}</p></div>` }); });
    $('eras').innerHTML = cards.sort((a, b) => a.d - b.d).map(c => c.h).join('');
    // engine
    $('tele').innerHTML = [
      ['Frame rate', `${fmt(perf.fps)} fps`], ['Step interval', '57.6 s (real time)'], ['Sim cost', `${perf.msTick.toFixed(2)} ms/t`], ['Draw calls', fmt(perf.calls || 0)], ['Triangles', fmt(perf.tris || 0)], ['Species meshes', meshes.size],
      ['Creatures drawn', fmt(w.creatures.length)], ['Quality', quality], ['Pixel ratio', renderer.getPixelRatio().toFixed(2)], ['World seed', curSeed], ['Grid', '96 × 60'], ['Renderer', 'WebGL 2']
    ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    updateProof();
    if (logDirty) {
      const tone = { era: ['ERA', 'cy'], event: ['EVENT', 'go'], extinct: ['EXTINCT', 'co'], discovery: ['MIND', 'cy'], market: ['MARKET', 'go'], holder: ['HATCHERY', 'go'], note: ['NOTE', 'dim'] };
      const items = logItems.filter(e => logFilter === 'all' || e.type === logFilter).slice().reverse().slice(0, 200);
      $('loglist').innerHTML = items.length ? items.map(e => { const [t, c] = tone[e.type] || ['NOTE', 'dim']; return `<div class="fr"><span class="w">day ${e.day.toFixed(1)}</span><span class="k ${c}">${t}</span><span>${esc(e.text)}</span></div>`; }).join('') : '<div class="empty">Nothing here yet.</div>';
      logDirty = false;
    }
  }

  // ---------- static: how it works ----------
  const IC = {
    soup: '<circle cx="8" cy="10" r="2.5"/><circle cx="16" cy="7" r="1.8"/><circle cx="15" cy="15" r="3"/><circle cx="7" cy="17" r="1.5"/>',
    mutate: '<path d="M7 3c6 4 4 14 10 18M17 3C11 7 13 17 7 21M8 8h8M8 16h8"/>',
    compete: '<circle cx="8" cy="12" r="4"/><path d="M14 12h7M18 9l3 3-3 3"/>',
    speciate: '<path d="M4 12h6M10 12c3 0 4-6 8-6M10 12c3 0 4 6 8 6"/><circle cx="19" cy="6" r="1.5"/><circle cx="19" cy="18" r="1.5"/>',
    pressure: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><circle cx="12" cy="12" r="4"/>',
    fossil: '<path d="M12 3l7 4v10l-7 4-7-4V7z"/><path d="M12 8v8M8.5 10l3.5 2 3.5-2"/>'
  };
  $('pipe').innerHTML = [
    ['I', 'soup', 'Soup', 'The world starts with 260 random replicators. Most starve within hours; a few lineages hold.'],
    ['II', 'mutate', 'Mutate', 'Every birth copies the parent genome with small random changes across its eleven traits.'],
    ['III', 'compete', 'Think & compete', 'Each creature\'s inherited neural network reads its senses and decides how to move. Food is scarce; the fit reproduce.'],
    ['IV', 'speciate', 'Speciate', 'When a child drifts far enough from its lineage, a new species is born and named.'],
    ['V', 'pressure', 'Pressure', 'Eras unlock new traits while the world shifts beneath them: night, ice, a split, a meteor.'],
    ['VI', 'fossil', 'Fingerprint', 'At the end of each day the whole world is hashed. Living species and new fossils become Merkle leaves.']
  ].map(([n, ic, h, p]) => `<div><span class="n">${n}</span><div class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FF2BD6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${IC[ic]}</svg></div><h4>${h}</h4><p>${p}</p></div>`).join('');
  $('params').querySelector('tbody').innerHTML = [
    ['Genome', '11 traits · 0–1', 'size, speed, senses, hunger, armour, body, legs, wings, herding, cold, hue'],
    ['Mutation', 'p = 0.30 · σ ≈ 0.056', 'chance each trait changes at birth, and how far'],
    ['Brain', '12 → 4 → 3 · 96 weights', 'senses: food, prey, threats, kin, prey distance, energy, daylight · actions: move, sprint'],
    ['Brain mutation', '5% of weights per birth', 'small integer steps, rare jumps; nothing is ever trained'],
    ['Speciation', `distance > ${Primordial.PARAMS.SPLIT}`, 'weighted genome distance from the lineage reference'],
    ['Carrying capacity', '≤ 520 creatures', 'food regrows 0.00032 per tick per cell, scaled by light'],
    ['World', '96 × 60 cells', 'water, land (day 30), trench (day 60), a dividing wall (day 52)'],
    ['Clock', `${TPD.toLocaleString()} ticks / day`, 'real time: one simulated day per real day, one step every 57.6 s'],
    ['Ages', 'Age I: 90 days · 11 eras', 'the world never ends; each age is a new chapter of the same world'],
    ['Selection pressure', 'from 30% of window', 'mutation bias on the era\'s trait rises if life is slow'],
    ['Day seed', 'sha256(prev ‖ vrf)', 'each day\'s random numbers come from the last hash plus outside randomness'],
    ['Day proof', 'SHA-256 + Merkle', 'state hash of the full world, species root and fossil root, every day'],
    ['Headings', '32 fixed directions', 'no sin/cos in the sim, so every JS engine replays identically'],
    ['Day & night', 'sunset at 0.6 of each day', 'food grows by daylight; in the dark only keen senses keep their full range'],
    ['Safety net', 'population < 75', 'grazers drift in from the edge so life never dies out']
  ].map(r => `<tr><td>${r[0]}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('');

  $('overview').addEventListener('click', () => { follow = false; target.set(0, 0, 0); az = 0; setDist(fitDist()); });
  $('more').addEventListener('click', () => $('vitals').scrollIntoView());
  { const links = [...document.querySelectorAll('#index a')], plates = [...document.querySelectorAll('.plate')]; let tick = false;
    const mark = () => { tick = false; let cur = plates[0]; for (const p of plates) if (p.getBoundingClientRect().top < innerHeight * 0.45) cur = p; links.forEach(l => l.classList.toggle('cur', l.getAttribute('href') === '#' + cur.id)); };
    addEventListener('scroll', () => { if (!tick) { tick = true; requestAnimationFrame(mark); } }, { passive: true }); mark(); }
  $('enter').addEventListener('click', () => window.scrollTo({ top: 0 }));
  $('qual').addEventListener('click', () => { quality = quality === 'high' ? 'low' : 'high'; $('qualLbl').textContent = quality === 'high' ? 'High' : 'Low'; applyQuality(); });
  $('qualLbl').textContent = quality === 'high' ? 'High' : 'Low';
  new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(host);
  new ResizeObserver(() => { if (!w) return; drawPop(); drawDrift(); drawTree(); }).observe($('report'));
  renderer.info.autoReset = false;

/*DIRECTOR*/
  // ---------- loop ----------
  let frame = 0, last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    timeU.value += dt;
    // real time: the world is exactly where the season clock says. No pause, no fast forward.
    const live = liveTick();
    if (w.tick < live) {
      const t0 = performance.now(); let n = 0;
      while (w.tick < live && performance.now() - t0 < 24) { if (w.tick === live - 1) snapshotPositions(w); w.step(); n++; if (n % 50 === 0) sample(); }
      perf.ticksAcc += n; perf.simMsAcc += performance.now() - t0;
    }
    stepAlpha = Math.max(0, Math.min(1, (Date.now() - tickTime(w.tick)) / MS_PER_TICK));
    narrateFeed(); narratorFrame(performance.now()); narrateMarket(); tradeFrame();
    roamT = (Date.now() - SEASON_START) / 1000;
    sample();
    if (visible) {
      syncWorldShape(w);
      if (frame % 20 === 0) recolor(w);
      const burning = w.meteorTick !== null && w.day() - w.meteorTick / w.ticksPerDay < 2;
      const tod = updateSky(w, w.coldness || 0, burning);
      if (frame % 10 === 0) { const el = $('sSun'); if (el.textContent !== tod.label) el.textContent = tod.label; narrateTod(tod.label); }
      waterMat.opacity = mood === 'ice' ? 0.82 : 0.58; waterMat.roughness = mood === 'ice' ? 0.35 : 0.12;
      waterMat.normalMap.offset.set(timeU.value * 0.012, timeU.value * 0.007);
      if (selC && selC.dead) { selC = (window.__watchLine && w.creatures.find(c => c.line === window.__watchLine)) || w.creatures.find(c => c.sp === selSp) || null; if (selC) selSp = selC.sp; else follow = false; }
      if (follow && selC) { target.x += (selC.x / 10 - GW / 2 - target.x) * 0.07; target.z += (selC.y / 10 - GH / 2 - target.z) * 0.07; }
      directorFrame(performance.now(), dt);
      soundFrame(performance.now());
      shake *= 0.94; if (shake < 0.01) shake = 0;
      placeCam();
      syncCreatures(w);
      if (camMode !== 'orbit' && frame % 6 === 0) fpFrame();
      if (frame % 60 === 0) $('huntBtn').hidden = !w.field;
      stepParticles(w, dt);
      stepAtmosphere(w, dt);
      renderer.info.reset();
      composer.render();
      perf.calls = renderer.info.render.calls; perf.tris = renderer.info.render.triangles;
    }
    frame++; perf.framesAcc++;
    const el = now - perf.t0;
    if (el > 1000) { perf.fps = perf.framesAcc * 1000 / el; perf.tps = perf.ticksAcc * 1000 / el; if (perf.ticksAcc) perf.msTick = perf.simMsAcc / perf.ticksAcc; perf.framesAcc = perf.ticksAcc = perf.simMsAcc = 0; perf.t0 = now; }
    if (frame % 15 === 0) updateTop();
    if (frame % 60 === 0) updateReport();
    if (alertT && performance.now() > alertT) { $('strip').classList.remove('alerting'); alertT = 0; }
    requestAnimationFrame(loop);
  }
  new ResizeObserver(resize).observe(host);
  applyQuality();
  // There is exactly one world, from one genesis, with no end date. Nobody can start another.
  // On load the page replays from genesis up to the live moment (at launch it starts from the newest
  // published checkpoint instead, so this takes a second or two at any point).
  const ld = $('loading');
  liveInit().then(() => { applyLiveText(); start(SEASON_SEED); catchUp(); });
  function applyLiveText() {
    if (!LIVE.on) return;
    // the token bar: the X link always; the contract address, chart and buy links only once the launch switch is on
    $('tokbar').hidden = false;
    if (LIVE.showToken) {
      const ca = LIVE.token;
      $('tkAddr').innerHTML = `<span class="f">${ca}</span><span class="s">${ca.slice(0, 6)}…${ca.slice(-4)}</span>`; $('tkAddr').title = ca;
      const copy = $('tkCopy'); copy.hidden = false;
      copy.onclick = async () => { try { await navigator.clipboard.writeText(ca); } catch (e) { const t = document.createElement('textarea'); t.value = ca; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (_) {} t.remove(); } copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1600); };
      const chart = $('tkChart'); chart.href = 'https://dexscreener.com/robinhood/' + ca; chart.hidden = false;
      if (LIVE.trade && /^https:\/\//.test(LIVE.trade)) { const b = $('tkBuy'); b.href = LIVE.trade; b.hidden = false; }
    }
    // reserve exactly the bar's height so the world still fits the screen
    const fitBar = () => { document.documentElement.style.setProperty('--tokH', $('tokbar').offsetHeight + 'px'); if (typeof resize === 'function') resize(); };
    fitBar(); new ResizeObserver(fitBar).observe($('tokbar'));
    document.querySelectorAll('.pill').forEach(p => { if (p.textContent === 'VRF simulated') { p.textContent = 'VRF on-chain'; p.className = 'pill cy'; } });
    const f = document.querySelector('.foot > span');
    if (f) f.textContent = `Primordial · live on Robinhood Chain${LIVE.showToken ? ' · token ' + LIVE.token : ''} · one world from genesis, with no end date. Every step replays the token's real trades and every day is seeded by on-chain randomness.`;
  }
  function catchUp() {
    const live = liveTick(), t0 = performance.now();
    while (w.tick < live - 1 && performance.now() - t0 < 40) { w.step(); if (w.tick % 50 === 0) sample(); }
    if (w.tick < live - 1) { ld.textContent = `Syncing with the live world · day ${w.day().toFixed(1)} of ${(live / TPD).toFixed(1)}`; setTimeout(catchUp, 0); return; }
    if (w.tick < live) { snapshotPositions(w); w.step(); }
    sample(); updateTop(); updateReport(true);
    liveReady = true; lastFeedTick = w.tick; lastTod = '';
    { const ms = Date.now() - SEASON_START, r = (ms + 6 * 3600000) % 86400000; narrate(`You're watching Primordial live. Day ${Math.floor(w.day())}, ${String(Math.floor(r / 3600000)).padStart(2, '0')}:${String(Math.floor(r / 60000) % 60).padStart(2, '0')} in the world. ${fmt(w.creatures.length)} creatures, ${w.livingSpecies().length} species.`); }
    ld.style.opacity = '0'; setTimeout(() => ld.remove(), 1100);
    requestAnimationFrame(loop);
  }

  // ---------- Field Season: expeditions from this page (live world only) ----------
  // The page reads the same world as everyone else, quotes the engine's own catch odds and price, and sends the
  // expedition straight to the Expeditions contract from the visitor's wallet. Nothing goes through our server.
  const FS = { pick: 0, busy: false, msg: '', mine: [] };
  try { FS.mine = JSON.parse(localStorage.getItem('prim.expeditions') || '[]'); } catch (e) { }
  const saveMine = () => { try { localStorage.setItem('prim.expeditions', JSON.stringify(FS.mine.slice(-30))); } catch (e) { } };
  const TIER_INFO = [['Scout', '2 h'], ['Tracker', '4 h'], ['Deep expedition', '8 h']];
  const fieldOn = () => LIVE.on && LIVE.rules && LIVE.rules.field != null && LIVE.expeditions;
  const outcomeOf = ref => { // the world's verdict on one of this visitor's expeditions, from the replayed world itself
    if (!w.field) return null;
    if (w.field.exp.some(e => e.ref === ref)) return 'tracking';
    for (const d of [w.field.done, ...w.dayLog.slice(-4).map(r => r.expeditions || [])]) for (const e of d) if (e[0] === ref) return e[2];
    return null;
  };
  function fieldTarget(sp) {
    const live = w.creatures.filter(c => !c.dead && c.sp === sp.id);
    if (!live.length) return null;
    if (selC && !selC.dead && selC.sp === sp.id && !FS.pick) return selC;
    return live[FS.pick % live.length];
  }
  function renderField(sp) {
    const box = $('dField');
    if (!fieldOn()) { box.hidden = true; return; }
    box.hidden = false;
    const openMs = SEASON_START + LIVE.rules.field * 86400000;
    if (!w.field) {
      const s = Math.max(0, openMs - Date.now()), hh = Math.floor(s / 3600000), mm = Math.floor(s / 60000) % 60;
      const html = `<div class="rh"><span>Field Season</span><span>opens in ${hh}h ${String(mm).padStart(2, '0')}m</span></div>At sunrise on day ${LIVE.rules.field} you can send expeditions after any creature here. Catch one and it leaves the world for good and becomes your specimen. What you lock goes to the Wild Reserve, which pays specimen holders. If it escapes, 95% comes back.`;
      if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
      return;
    }
    const c = fieldTarget(sp), price = w.mkt.price;
    let html = `<div class="rh"><span>Field Season · expedition</span><span>${w.field.n.caught} caught so far</span></div>`;
    if (!c) html += 'No living individuals of this species to track.';
    else {
      const ev = Math.round(Primordial.evasion(c.g) * 100);
      html += `<div class="tgt"><span>Target <b>#${c.id}</b> · evasion ${ev}% · age ${Math.floor(c.age / 62.5)} h</span><button class="sm" data-f="next">next individual →</button></div>`;
      if (c.own) html += `<div class="note">This one is a holder's founder and is protected. Pick another individual.</div>`;
      else {
        html += '<div class="tiers">' + TIER_INFO.map(([n, dur], t) => {
          const odds = Math.round(w.catchOdds(c, t) * 100), tok = Math.ceil(w.expeditionPrice(c, t, price) * 1.03);
          return `<div class="tier"><span><b>${n}</b> · ${dur}</span><span class="o">${odds}%</span><span class="p">${isFinite(tok) ? fmt(tok) + ' PRIMORDIAL' : '–'}</span><button class="go" data-f="send" data-t="${t}" data-c="${c.id}" data-a="${tok}" ${FS.busy || !isFinite(tok) ? 'disabled' : ''}>Send</button></div>`;
        }).join('') + '</div>';
        if (sp.pop <= Primordial.FIELD.floor) html += `<div class="note warn">Only ${sp.pop} left. Hunters have stopped chasing this species; a catch could help end it.</div>`;
        html += `<div class="note">Odds are the chance of a catch over the whole expedition, from this creature's genes. Caught: all of it goes to the Wild Reserve, which pays specimen holders, and your catch is recorded on-chain (specimen claims open soon after launch). Escaped: 95% back. Lost (it died or was caught first): 100% back.</div>`;
      }
    }
    if (FS.msg) html += `<div class="note">${FS.msg}</div>`;
    if (FS.mine.length) html += '<div class="mine">' + FS.mine.slice(-6).reverse().map(x => { const o = outcomeOf(x.ref) || (x.ref ? 'on its way' : 'pending'); return `<div><span>#${x.ref || '…'} · ${TIER_INFO[x.tier][0]} → creature #${x.cid}</span><span class="${o === 'caught' ? 'ok' : o === 'escaped' || o === 'lost' ? 'bad' : ''}">${o}</span></div>`; }).join('') + '</div>';
    html += '<div class="board"><div><span class="mut">Hunters</span><span class="mut">caught</span></div>' + w.field.hunters.slice().sort((a, b) => b.caught - a.caught).map(h => `<div><span>${esc(h.name)} <span class="mut">${h.strat}</span></span><span>${h.caught}</span></div>`).join('') + `<div><span>All players</span><span>${w.field.n.byPlayers}</span></div></div>`;
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
  }
  // wallet: plain EIP-1193 calls, no library
  const RH = { id: '0x1237', rpc: 'https://rpc.mainnet.chain.robinhood.com', exp: 'https://robinhoodchain.blockscout.com' };
  const word = v => BigInt(v).toString(16).padStart(64, '0');
  async function ensureWallet() {
    const eth = window.ethereum; if (!eth) throw new Error('No wallet found. Open this page in a wallet browser or install a wallet extension.');
    const [acct] = await eth.request({ method: 'eth_requestAccounts' });
    if ((await eth.request({ method: 'eth_chainId' })).toLowerCase() !== RH.id) {
      try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: RH.id }] }); }
      catch (e) { await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: RH.id, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [RH.rpc], blockExplorerUrls: [RH.exp] }] }); }
    }
    return acct;
  }
  const waitTx = async h => { for (let i = 0; i < 120; i++) { const r = await window.ethereum.request({ method: 'eth_getTransactionReceipt', params: [h] }); if (r) { if (r.status !== '0x1') throw new Error('transaction failed'); return r; } await new Promise(s => setTimeout(s, 2000)); } throw new Error('transaction not confirmed yet'); };
  async function sendExpedition(cid, tier, tokens) {
    const rf = () => { if (selSp) renderField(w.species[selSp - 1]); if (camMode !== 'orbit') fpFrame(true); };
    FS.busy = true; FS.msg = 'Connecting your wallet…'; rf();
    try {
      const acct = await ensureWallet(), amount = BigInt(tokens) * 10n ** 18n, eth = window.ethereum;
      const allowance = BigInt(await eth.request({ method: 'eth_call', params: [{ to: LIVE.token, data: '0xdd62ed3e' + word(acct) + word(LIVE.expeditions) }, 'latest'] }));
      if (allowance < amount) {
        FS.msg = `Approve ${fmt(tokens)} PRIMORDIAL for this expedition in your wallet…`; rf();
        await waitTx(await eth.request({ method: 'eth_sendTransaction', params: [{ from: acct, to: LIVE.token, data: '0x095ea7b3' + word(LIVE.expeditions) + word(amount) }] }));
      }
      FS.msg = 'Confirm the expedition in your wallet…'; rf();
      const h = await eth.request({ method: 'eth_sendTransaction', params: [{ from: acct, to: LIVE.expeditions, data: '0xe43280eb' + word(cid) + word(tier) + word(amount) }] });
      const x = { ref: 0, cid, tier, tx: h, at: Date.now() }; FS.mine.push(x); saveMine();
      if (camMode !== 'orbit') fpAfterSend(x);
      FS.msg = `Expedition sent. <a href="${RH.exp}/tx/${h}" target="_blank" rel="noopener">View transaction</a>. It reaches the world within about two minutes.`;
      const rc = await waitTx(h), lg = rc.logs.find(l => l.address.toLowerCase() === LIVE.expeditions.toLowerCase());
      if (lg) { x.ref = Number(BigInt(lg.topics[1])); saveMine(); }
    } catch (e) { FS.msg = `<span class="warn">${esc(e.message || String(e))}</span>`; }
    FS.busy = false; rf();
  }
  $('dField').addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.f === 'next') { FS.pick++; renderField(w.species[selSp - 1]); }
    if (b.dataset.f === 'send' && !FS.busy) sendExpedition(+b.dataset.c, +b.dataset.t, +b.dataset.a);
  });

  // ---------- first person: field mode, expedition cam, hunter cams (presentation only) ----------
  const FPX = { lock: 0, hunter: 0, watch: null, revealUntil: 0, nextAt: 0, lastLook: 0 };
  const STRAT = { easy: 'easy catches', herd: 'follows the herd', rare: 'rare genomes' };
  const tierRows = c => {
    const open = !!w.field, price = w.mkt.price;
    return TIER_INFO.map(([n, dur], t) => {
      const odds = Math.round(w.catchOdds(c, t) * 100), tok = Math.ceil(w.expeditionPrice(c, t, price) * 1.03);
      return `<div class="fp-t"><span><b>${n}</b> ${dur}</span><span class="o">${odds}%</span><span class="p">${isFinite(tok) ? fmt(tok) + ' PRIMORDIAL' : '–'}</span><button class="go" data-fp="send" data-t="${t}" data-c="${c.id}" data-a="${tok}" ${!open || !fieldOn() || FS.busy || !isFinite(tok) ? 'disabled' : ''}>Send</button></div>`;
    }).join('');
  };
  function reveal(big, small, good) {
    const r = $('fpReveal'); r.innerHTML = `<b class="${good ? '' : 'bad'}">${big}</b><span>${small}</span>`; r.classList.add('show');
    FPX.revealUntil = performance.now() + 4500;
  }
  function onCamMode(m) {
    $('fpx').hidden = m === 'orbit';
    $('fpMode').textContent = m === 'field' ? 'Field mode' : FPX.hunter ? 'Hunter cam' : 'Expedition cam';
    $('fpHint').textContent = m === 'field' ? 'WASD or arrows to move · drag to look · click a creature to target · Esc to exit' : 'drag to circle · Esc to exit';
    if (m === 'orbit') { FPX.hunter = 0; FPX.watch = null; $('fpReveal').classList.remove('show'); }
    $('fieldBtn').classList.toggle('on', m === 'field'); $('huntBtn').classList.toggle('on', m === 'chase' && !!FPX.hunter);
    fpFrame(true);
  }
  function onFieldPick(c) { FPX.lock = c.id; fpFrame(true); }
  function fpAfterSend(x) { watchExpedition(x); }
  function watchExpedition(x) { const c = w.creatures.find(q => q.id === x.cid); if (c) { selC = c; selSp = c.sp; } FPX.hunter = 0; FPX.watch = x; setCamMode('chase', { cid: x.cid }); }
  function watchHunter(id) {
    const h = w.field && w.field.hunters.find(q => q.id === id); if (!h || !h.cid) return false;
    const c = w.creatures.find(q => q.id === h.cid);
    FPX.hunter = id; FPX.watch = null; FPX.cid = h.cid; FPX.spName = c ? w.species[c.sp - 1].name : ''; FPX.nextAt = 0; if (c) { selC = c; selSp = c.sp; } setCamMode('chase', { cid: h.cid }); return true;
  }
  function watchNextHunter() {
    if (!w.field) return;
    const act = w.field.hunters.filter(h => h.cid), cur = act.findIndex(h => h.id === FPX.hunter);
    if (act.length) watchHunter(act[(cur + 1) % act.length].id);
    else { setCamMode('field'); reveal('Quiet', 'All six hunters are resting. One will set out soon.', true); }
  }
  const caughtBy = cid => { const t = w.field && w.field.today.find(x => x.cid === cid); return t ? t.by : null; };
  function fpFrame(force) {
    if (camMode === 'orbit') return;
    const now = performance.now();
    if (FPX.revealUntil && now > FPX.revealUntil) { $('fpReveal').classList.remove('show'); FPX.revealUntil = 0; }
    let card = '', side = '';
    if (camMode === 'field') {
      // what's under the crosshair
      ndc.set(0, 0); ray.setFromCamera(ndc, cam);
      let best = null, bd = 1e9;
      for (const c of w.creatures) {
        const v = vis.get(c.id); if (!v) continue;
        const dd = (v.x - cam.position.x) ** 2 + (v.z - cam.position.z) ** 2; if (dd > 900) continue;
        p3.set(v.x, (v.y || 0) + 0.2, v.z);
        const d = ray.ray.distanceSqToPoint(p3), lim = Math.max(0.6, scaleOf(c) * 1.6);
        if (d < lim * lim && dd < bd) { bd = dd; best = c; }
      }
      $('fpCross').classList.toggle('on', !!best);
      const look = best ? `<b>${esc(w.species[best.sp - 1].name)}</b> #${best.id}<br><span>evasion ${Math.round(Primordial.evasion(best.g) * 100)}% · ${Math.round(Math.sqrt(bd))} m · click to target</span>` : '';
      if ($('fpLook').innerHTML !== look) $('fpLook').innerHTML = look;
      const c = FPX.lock && w.creatures.find(q => q.id === FPX.lock);
      if (c) {
        const sp = w.species[c.sp - 1];
        card = `<h4>${esc(sp.name)}</h4><div class="sub">#${c.id} · evasion ${Math.round(Primordial.evasion(c.g) * 100)}% · speed ${c.g.speed.toFixed(2)} · armor ${c.g.armor.toFixed(2)}${c.own ? ' · <b>protected founder</b>' : ''}</div>`;
        if (!c.own) card += tierRows(c);
        if (!w.field && fieldOn()) { const s = Math.max(0, SEASON_START + LIVE.rules.field * 86400000 - Date.now()); card += `<div class="sub" style="margin:8px 0 0">Field Season opens in ${Math.floor(s / 3600000)}h ${String(Math.floor(s / 60000) % 60).padStart(2, '0')}m. Scout your target now.</div>`; }
        if (FS.msg) card += `<div class="sub" style="margin:8px 0 0">${FS.msg}</div>`;
      } else if (FPX.lock) card = `<h4>Gone</h4><div class="sub">Your target is no longer in the world. Find another.</div>`;
      else card = `<div class="sub" style="margin:0">Walk up to any creature and click it to see its odds and send an expedition.</div>`;
    } else if (FPX.hunter && w.field) {
      const h = w.field.hunters.find(q => q.id === FPX.hunter), c = w.creatures.find(q => q.id === chase.cid);
      if (h && FPX.cid === chase.cid && h.cid !== chase.cid && !FPX.nextAt) {
        const by = caughtBy(chase.cid);
        if (by === 'hunter:' + h.id) reveal('Caught', `${esc(h.name)} took the ${esc(FPX.spName || 'creature')} out of the world.`, true);
        else if (by) reveal('Taken', `Someone else caught it first.`, false);
        else reveal('Escaped', `${h.name} gave up the chase.`, false);
        FPX.nextAt = now + 5000;
      }
      if (FPX.nextAt && now > FPX.nextAt) { watchNextHunter(); return; }
      if (c && h) card = `<h4>${esc(h.name)}</h4><div class="sub">${STRAT[h.strat]} · ${h.caught} caught so far</div><div class="fp-t" style="grid-template-columns:1fr auto"><span>Chasing <b>${esc(w.species[c.sp - 1].name)}</b> #${c.id}</span><span>evasion ${Math.round(Primordial.evasion(c.g) * 100)}%</span></div><div class="fp-t" style="grid-template-columns:1fr auto"><span>${TIER_INFO[h.tier][0]}</span><span>${Math.max(0, Math.round((h.until - w.tick) * 57.6 / 60))} min left</span></div>`;
      side = '<div class="h">Hunters</div>' + w.field.hunters.map(q => `<div class="row"><span class="${q.id === FPX.hunter ? 'on' : ''}">${esc(q.name)} <span class="mut">${STRAT[q.strat]}</span></span>${q.cid ? `<button data-fp="hunter" data-h="${q.id}">${q.id === FPX.hunter ? 'watching' : 'watch'}</button>` : '<span>resting</span>'}</div>`).join('');
    } else if (FPX.watch) {
      const x = FPX.watch, o = x.ref ? outcomeOf(x.ref) : null, c = w.creatures.find(q => q.id === x.cid);
      if (o && o !== 'tracking' && !x.revealed) {
        x.revealed = 1;
        if (o === 'caught') reveal('Caught', `Creature #${x.cid} has left the world for good. Your catch is recorded on-chain and becomes claimable as a specimen when claims open.`, true);
        else if (o === 'escaped') reveal('Escaped', `It got away. 95% of your tokens are on their way back.`, false);
        else reveal('Lost', `Your target was gone before you reached it. Full refund.`, false);
      }
      const status = !x.ref ? 'confirming on-chain…' : o === 'tracking' ? 'tracking · the world rolls every 57.6 s' : o ? o : 'on its way into the world (about 2 min)';
      card = `<h4>${TIER_INFO[x.tier][0]} expedition</h4><div class="sub">Target #${x.cid}${c ? ' · ' + esc(w.species[c.sp - 1].name) + ' · evasion ' + Math.round(Primordial.evasion(c.g) * 100) + '%' : ''}</div><div class="fp-t" style="grid-template-columns:1fr auto"><span>Status</span><b>${status}</b></div>`;
    }
    // the visitor's own expeditions, to jump between
    const mine = FS.mine.filter(x => x.ref && outcomeOf(x.ref) === 'tracking' || !x.ref || !outcomeOf(x.ref)).slice(-4);
    if (!FPX.hunter && mine.length) side = '<div class="h">Your expeditions</div>' + mine.map((x, i) => `<div class="row"><span>${TIER_INFO[x.tier][0]} → #${x.cid}</span><button data-fp="watch" data-i="${FS.mine.indexOf(x)}">watch</button></div>`).join('');
    if (force || $('fpCard').dataset.h !== card) { $('fpCard').dataset.h = card; $('fpCard').innerHTML = card; }
    if (force || $('fpSide').dataset.h !== side) { $('fpSide').dataset.h = side; $('fpSide').innerHTML = side; }
  }
  $('fieldBtn').addEventListener('click', () => setCamMode(camMode === 'field' ? 'orbit' : 'field'));
  $('huntBtn').addEventListener('click', () => { if (camMode === 'chase' && FPX.hunter) setCamMode('orbit'); else watchNextHunter(); });
  $('fpExit').addEventListener('click', () => setCamMode('orbit'));
  $('fpx').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-fp]'); if (!b) return;
    if (b.dataset.fp === 'send' && !FS.busy) { selSp = (w.creatures.find(q => q.id === +b.dataset.c) || {}).sp || selSp; sendExpedition(+b.dataset.c, +b.dataset.t, +b.dataset.a); }
    if (b.dataset.fp === 'hunter') watchHunter(+b.dataset.h);
    if (b.dataset.fp === 'watch') watchExpedition(FS.mine[+b.dataset.i]);
  });
  for (const b of $('fpMove').querySelectorAll('button')) {
    b.addEventListener('pointerdown', () => { fpMove = +b.dataset.m; });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { fpMove = 0; });
  }
  window.__prim = { fp: { mode: () => camMode, set: setCamMode, pos: fp, reveal }, bloom, renderer, get w() { return w; }, get dist() { return dist; }, get az() { return az; }, setDist, target, setAz: a => { az = a; }, setFollow: f => { follow = f; }, step: n => { for (let i = 0; i < n; i++) { w.step(); if (i % 50 === 0) sample(); } }, hud: () => { updateTop(); updateReport(true); } };
}
</script>
</body>
</html>
