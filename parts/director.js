
  // ======================================================================================
  // Director camera, narrator, soundscape, characters and field guide.
  // All of it only reads the world; nothing here feeds back into the simulation.
  // ======================================================================================
  const SYL = ['ka', 're', 'mo', 'tu', 'vi', 'sha', 'lo', 'pe', 'nu', 'zor', 'eth', 'ira', 'ul', 'bri', 'kes', 'ono', 'va', 'dae', 'rin', 'tho'];
  const nick = id => { const h = Math.imul(id ^ 0x9e3779b9, 2654435761) >>> 0; const n = SYL[h % 20] + SYL[(h >>> 5) % 20] + ((h >>> 10) % 3 ? '' : SYL[(h >>> 15) % 20]); return n[0].toUpperCase() + n.slice(1); };
  const spOf = c => w.species[c.sp - 1];
  const ageDays = c => (w.tick - c.born) / TPD;
  const byId = id => w.creatures.find(c => c.id === id) || null;
  const fmtD = d => d < 1 ? `${Math.round(d * 24)} hours` : `${d.toFixed(1)} days`;

  // ---------- characters ----------
  function survived(c) {
    const out = [];
    for (const ev of SEASON.events) if (ev.name && ev.end !== undefined && c.born < ev.start * TPD && w.tick >= ev.end * TPD) out.push(ev.name);
    return out;
  }
  function characters() {
    const L = w.creatures; if (!L.length) return [];
    // each role goes to a different creature, so one individual never fills two cards
    const used = new Set(), best = (score, ok) => { let b = null, bs = -Infinity; for (const c of L) { if (used.has(c.id) || !ok(c)) continue; const s = score(c); if (s > bs) { bs = s; b = c; } } if (b) used.add(b.id); return b; };
    const elder = best(c => -c.born, () => true);
    const apex = best(c => c.kills, c => c.kills > 0);
    const mother = best(c => c.kids, c => c.kids > 0);
    const newest = w.species.filter(s => s.died === null && s.pop > 0).sort((a, b) => b.born - a.born)[0];
    let pioneer = newest ? byId(newest.founder) : null;
    if (newest && (!pioneer || used.has(pioneer.id))) pioneer = L.find(c => c.sp === newest.id && !used.has(c.id)) || null;
    const out = [{ role: 'The elder', c: elder, line: c => `${fmtD(ageDays(c))} old, the oldest creature alive.` }];
    if (apex) out.push({ role: 'Apex hunter', c: apex, line: c => `${c.kills} kill${c.kills > 1 ? 's' : ''}, more than any living creature.` });
    if (mother) out.push({ role: 'Most offspring', c: mother, line: c => `${c.kids} young so far, more than any living creature.` });
    if (pioneer && !out.some(o => o.c === pioneer)) out.push({ role: 'Pioneer', c: pioneer, line: c => `${c.id === newest.founder ? 'First of' : 'One of the first'} the newest species, which arose ${fmtD((w.tick - newest.born) / TPD)} ago.` });
    return out;
  }
  function bio(c) {
    const bits = [`Born day ${(c.born / TPD).toFixed(1)}`];
    if (c.mom) bits.push(`to ${nick(c.mom)}`);
    bits.push(`${c.kills} kill${c.kills === 1 ? '' : 's'}`, `${c.kids} young`);
    const s = survived(c);
    return bits.join(' · ') + (s.length ? `. Survived ${s.join(', ')}.` : '.');
  }
  let charsSig = '';
  function renderCharacters() {
    const cs = characters(), sig = cs.map(o => o.c.id + ':' + o.c.kills + ':' + o.c.kids + ':' + Math.floor(ageDays(o.c) * 10)).join('|');
    if (sig === charsSig) return; charsSig = sig;
    $('chars').innerHTML = cs.map(o => { const sp = spOf(o.c); return `<div class="char">
      <img src="${portrait(sp)}" alt="">
      <div class="cbody"><div class="crole">${o.role}</div><div class="cname">${nick(o.c.id)}</div><div class="csp">the <i>${esc(sp.name)}</i></div>
      <div class="cline">${o.line(o.c)}</div><div class="cbio">${bio(o.c)}</div>
      <button class="vbtn" data-cid="${o.c.id}">Follow ${nick(o.c.id)}</button></div></div>`; }).join('');
  }
  $('chars').addEventListener('click', ev => {
    const b = ev.target.closest('[data-cid]'); if (!b) return;
    const c = byId(+b.dataset.cid); if (!c) return;
    setDirector(false); selSp = c.sp; selC = c; follow = true; if (dist > 18) setDist(12); showSpecimen(); window.scrollTo({ top: 0 });
    narrate(`Following ${nick(c.id)} the ${spOf(c).name}. ${bio(c)}`, true);
  });

  // ---------- field guide ----------
  function fieldGuide(sp) {
    const m = sp.mean || sp.rep, bs = w.bodySize(m);
    const size = bs < 0.6 ? 'a tiny' : bs < 0.9 ? 'a small' : bs < 1.3 ? 'a mid-sized' : bs < 1.7 ? 'a large' : 'a huge';
    const where = m.wings > 0.5 ? 'flier' : (m.legs > 0.4 ? 'walker' : 'swimmer');
    const diet = m.diet < 0.25 ? 'It grazes on algae and never hunts' : m.diet < 0.55 ? 'It grazes, but takes prey when it can' : 'It is a hunter that lives on other creatures';
    const s = [`${sp.name} is ${size} ${where}${sp.deep > 0.3 ? ' of the deep trench' : sp.land > 0.5 ? ' of the land' : ''}. ${diet}.`];
    const t = [];
    if (m.speed > 0.55) t.push('fast'); else if (m.speed < 0.2) t.push('slow-moving');
    if (m.sense > 0.5) t.push('keen-sensed, so it keeps hunting and foraging after dark');
    if (m.armor > 0.4) t.push('heavily plated, which makes it hard to catch');
    if (m.herd > 0.35) t.push('a herd animal: crowds of its kind shield it from hunters');
    if (m.cold > 0.5) t.push('built for the cold');
    if (t.length) s.push('It is ' + t.join('; ') + '.');
    const life = sp.died !== null ? `It lived ${fmtD((sp.died - sp.born) / TPD)} and peaked at ${sp.peak}.` : `It arose ${fmtD((w.tick - sp.born) / TPD)} ago and has peaked at ${sp.peak} so far.`;
    s.push(life);
    return s.join(' ');
  }
  const spHist = new Map();
  function sampleSpecies() {
    const d = w.day();
    for (const s of w.species) {
      if (s.peak < 5) continue;
      if (s.died !== null && spHist.has(s.id) && spHist.get(s.id).closed) continue;
      let h = spHist.get(s.id); if (!h) { h = { pts: [[s.born / TPD, 0]], closed: false }; spHist.set(s.id, h); }
      h.pts.push([d, s.pop]); if (s.died !== null) h.closed = true;
      if (h.pts.length > 400) h.pts.splice(1, 1);
    }
    sampleMinds(); sampleClimate();
  }
  function riseSvg(sp) {
    const h = spHist.get(sp.id); if (!h || h.pts.length < 2) return '<text x="8" y="40" fill="#64637A" font-size="11">Not enough history yet</text>';
    const P = h.pts, d0 = P[0][0], d1 = Math.max(d0 + 0.05, P[P.length - 1][0]), mx = Math.max(1, ...P.map(p => p[1]));
    const X = d => 4 + (d - d0) / (d1 - d0) * 292, Y = v => 64 - v / mx * 56;
    const line = P.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
    return `<path d="${line}L${X(P[P.length - 1][0]).toFixed(1)},64L4,64Z" fill="rgba(255,43,214,0.12)"/><path d="${line}" fill="none" stroke="#FF2BD6" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      <text x="4" y="10" fill="#64637A" font-size="9" font-family="JetBrains Mono">peak ${mx}</text><text x="296" y="10" fill="#64637A" font-size="9" text-anchor="end" font-family="JetBrains Mono">day ${d0.toFixed(1)}–${d1.toFixed(1)}</text>`;
  }
  function familyLine(sp) {
    const up = []; let p = sp.parent ? w.species[sp.parent - 1] : null;
    while (p && up.length < 6) { up.push(p); p = p.parent ? w.species[p.parent - 1] : null; }
    const kids = w.species.filter(s => s.parent === sp.id && s.peak >= 3).slice(-8);
    const tag = s => `<span class="fl ${s.died === null ? 'alive' : ''}" data-sp="${s.id}">${esc(s.name)}</span>`;
    return `<div><span class="fh">Ancestors</span>${up.length ? up.map(tag).join('<i>←</i>') + (p ? '<i>← …</i>' : '') : '<span class="mut">none: a founder of the soup</span>'}</div>
      <div><span class="fh">Gave rise to</span>${kids.length ? kids.map(tag).join(' ') : '<span class="mut">no descendant species yet</span>'}</div>`;
  }
  function renderGuide(sp) {
    $('dGuide').textContent = fieldGuide(sp);
    $('dRise').innerHTML = riseSvg(sp);
    $('dLine').innerHTML = familyLine(sp);
    renderMind(sp);
  }
  $('dLine').addEventListener('click', ev => { const t = ev.target.closest('[data-sp]'); if (t) select(+t.dataset.sp, false); });

  // ---------- narrator ----------
  const narrQ = [];
  let narrUntil = 0, narrLast = 0, lastKillLine = 0, liveReady = false, lastFeedTick = Infinity, lastTod = '';
  function narrate(text, urgent) {
    if (!liveReady) return;
    if (urgent) { narrQ.length = 0; narrUntil = 0; }
    if (narrQ.length < 4) narrQ.push(text);
  }
  function narratorFrame(now) {
    if (now > narrUntil && narrQ.length) {
      const el = $('narrP'); el.classList.remove('in'); void el.offsetWidth;
      el.textContent = narrQ.shift(); el.classList.add('in'); $('narr').classList.add('on');
      narrUntil = now + 9000; narrLast = now;
    } else if (now > narrUntil + 1200 && !narrQ.length) $('narr').classList.remove('on');
    if (liveReady && now - narrLast > 50000 && !narrQ.length) narrate(idleLine());
  }
  function idleLine() {
    const pick = Math.floor(Math.random() * 5), living = w.livingSpecies().sort((a, b) => b.pop - a.pop), d = w.day();
    if (pick === 0 && living[0]) return `${living[0].name} rules the world for now: ${living[0].pop} of them, ${Math.round(living[0].pop / Math.max(1, w.creatures.length) * 100)}% of all life.`;
    if (pick === 1) { const c = characters()[0]; if (c) return `${nick(c.c.id)} the ${spOf(c.c).name} is the oldest creature alive, at ${fmtD(ageDays(c.c))}.`; }
    if (pick === 2) { const ev = SEASON.events.find(e => e.name && e.start > d); if (ev) return `${ev.name} is ${fmtD(ev.start - d)} away.`; }
    if (pick === 3) { const era = SEASON.eras.find((e, i) => !w.eraState[i].achieved && e.start > 0); if (era) return `Next in the story: ${era.name}, expected between day ${era.start} and ${era.end}.`; }
    return `Day ${Math.floor(d)}. ${fmt(w.creatures.length)} creatures in ${living.length} species, all descended from the same soup.`;
  }
  function narrateFeed() {
    if (lastFeedTick === Infinity) { lastFeedTick = w.tick; return; }
    for (const f of w.feed) {
      if (f.tick <= lastFeedTick) continue;
      if (f.type === 'species') { const s = w.species[f.a - 1], p = w.species[f.b - 1]; narrate(`A new species has branched off: ${s.name}, from the line of ${p.name}.`); sfx('species'); }
      else if (f.type === 'kill' && performance.now() - lastKillLine > 30000) {
        lastKillLine = performance.now(); const a = w.species[f.a - 1], b = w.species[f.b - 1];
        narrate(f.ca ? `${nick(f.ca)} the ${a.name} has caught a ${b.name}.` : `A ${a.name} has caught a ${b.name}.`); sfx('kill');
        if (director && f.ca && byId(f.ca)) startShot({ kind: 'hunt', id: f.ca, dist: 11 }, true);
      }
    }
    lastFeedTick = w.tick;
  }
  function narrateEvent(e) {
    if (!liveReady) return;
    const head = e.text.split(':')[0];
    if (e.type === 'extinct') { narrate(`Extinction. ${e.text}`); sfx('extinct'); }
    else if (e.type === 'era') { narrate(`A new era begins: ${head}.`, true); sfx('era'); }
    else if (e.type === 'event') { narrate(e.text, true); sfx('era'); }
    else if (e.type === 'note') narrate(e.text);
    else if (e.type === 'holder') {
      if (e.died) { const pk = +((e.text.match(/peak (\d+)/) || [])[1] || 0); if (pk >= 15) narrate(`A dynasty falls. ${e.text}`); }
      else if (Math.random() < 0.3) narrate(`From the Hatchery: ${e.text}`);
    }
    else if (e.type === 'market') {
      narrate(e.text, true);
      sfx(/^Die-off/.test(e.text) ? 'extinct' : /^Famine/.test(e.text) ? 'kill' : /^Golden/.test(e.text) ? 'era' : 'species');
      if (director) startShot({ kind: 'overview', id: 0, dist: fitDist() * 0.92, w: 1, say: null }, true);
    }
    else if (e.type === 'discovery') {
      narrate(e.text.replace(/^Discovery #(\d+), [^:]+: /, 'A new behaviour has evolved. '), true); sfx('species');
      const c = w.creatures.find(c => c.sp === e.speciesId);
      if (director && c) startShot({ kind: 'discovery', id: c.id, dist: 10 }, true);
    }
  }
  const TOD_LINES = { Dawn: 'Dawn. Light returns to the shallows, and the grazers rise to feed.', Dusk: 'Dusk. The water dims and the glowing ones begin to show.', Night: 'Night. Food grows slowly now, and only keen-sensed creatures hunt well in the dark.', 'Long night': 'The sun has not risen. The Long Night holds the world.' };
  function narrateTod(label) { if (label !== lastTod) { if (lastTod && TOD_LINES[label]) narrate(TOD_LINES[label]); lastTod = label; } }

  // ---------- director camera ----------
  let director = true, shot = null, shotUntil = 0, idleSince = 0, lastKind = '';
  function setDirector(on) {
    director = on; idleSince = performance.now();
    $('dirBtn').classList.toggle('on', on); $('dirLbl').textContent = on ? 'Director' : 'Director off';
    if (on) { follow = false; shot = null; shotUntil = 0; }
  }
  $('dirBtn').addEventListener('click', () => setDirector(!director));
  for (const ev of ['pointerdown', 'wheel']) cv.addEventListener(ev, () => { if (director) setDirector(false); idleSince = performance.now(); }, { passive: true });
  addEventListener('keydown', () => { idleSince = performance.now(); });
  function chooseShot() {
    const opts = [], L = w.creatures;
    const cs = characters();
    if (cs[0]) opts.push({ kind: 'elder', id: cs[0].c.id, dist: 10, w: 2, say: c => `${nick(c.id)} the ${spOf(c).name}, the oldest creature alive: ${fmtD(ageDays(c))} old.` });
    const apex = cs.find(o => o.role === 'Apex hunter'); if (apex) opts.push({ kind: 'apex', id: apex.c.id, dist: 10, w: 2, say: c => `${nick(c.id)} the ${spOf(c).name} has ${c.kills} kills, more than any creature alive.` });
    const herds = w.livingSpecies().filter(s => s.pop >= 8 && (s.mean || s.rep).herd > 0.3);
    if (herds.length) { const s = herds[Math.floor(Math.random() * herds.length)], c = L.find(c => c.sp === s.id); if (c) opts.push({ kind: 'herd', id: c.id, dist: 17, w: 2, say: () => `A herd of ${s.name} moves together. ${s.pop} strong.` }); }
    const newest = w.livingSpecies().sort((a, b) => b.born - a.born)[0];
    if (newest && w.tick - newest.born < TPD * 2) { const c = L.find(c => c.sp === newest.id); if (c) opts.push({ kind: 'new', id: c.id, dist: 11, w: 3, say: () => `${newest.name}: the newest species in the world, ${fmtD((w.tick - newest.born) / TPD)} old.` }); }
    const hunters = L.filter(c => c.g.diet > 0.55); if (hunters.length) { const c = hunters[Math.floor(Math.random() * hunters.length)]; opts.push({ kind: 'hunter', id: c.id, dist: 12, w: 2, say: c => `A ${spOf(c).name} on the prowl.` }); }
    if (L.length) { const c = L[Math.floor(Math.random() * L.length)]; opts.push({ kind: 'wander', id: c.id, dist: 14, w: 1.5, say: null }); }
    opts.push({ kind: 'overview', id: 0, dist: fitDist() * 0.92, w: 1.2, say: () => `The whole world, day ${Math.floor(w.day())}: ${fmt(L.length)} creatures in ${w.livingSpecies().length} species.` });
    const pool = opts.filter(o => o.kind !== lastKind), tot = pool.reduce((a, o) => a + o.w, 0);
    let r = Math.random() * tot; for (const o of pool) { r -= o.w; if (r <= 0) return o; } return pool[0];
  }
  function startShot(s, fromEvent) {
    shot = s; lastKind = s.kind; shotUntil = performance.now() + (s.kind === 'overview' ? 16000 : 14000 + Math.random() * 8000);
    if (s.say && !fromEvent) { const c = s.id ? byId(s.id) : null; const line = s.id ? (c ? s.say(c) : null) : s.say(); if (line) narrate(line); }
  }
  function directorFrame(now, dt) {
    if (camMode !== 'orbit') { idleSince = now; return; } // first-person modes: the visitor is in control
    if (!director) { if (now - idleSince > 60000 && !follow) setDirector(true); return; }
    if (!shot || now > shotUntil || (shot.id && !byId(shot.id))) startShot(chooseShot());
    let tx = 0, tz = 0;
    if (shot.id) { const c = byId(shot.id), v = c && vis.get(c.id); if (v) { tx = v.x; tz = v.z; } }
    target.x += (tx - target.x) * Math.min(1, dt * 0.9); target.z += (tz - target.z) * Math.min(1, dt * 0.9);
    setDist(dist + (shot.dist - dist) * Math.min(1, dt * 0.5));
    az += dt * (shot.kind === 'overview' ? 0.035 : 0.06);
  }

  // ---------- soundscape ----------
  let actx = null, master = null, oceanGain = null, soundOn = false, nextCall = 0;
  function startAudio() {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    master = actx.createGain(); master.gain.value = 0.6; master.connect(actx.destination);
    const len = actx.sampleRate * 6, buf = actx.createBuffer(1, len, actx.sampleRate), d = buf.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.2; }
    const src = actx.createBufferSource(); src.buffer = buf; src.loop = true;
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const lfo = actx.createOscillator(), lg = actx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 260; lfo.connect(lg).connect(lp.frequency);
    oceanGain = actx.createGain(); oceanGain.gain.value = 0.5;
    src.connect(lp).connect(oceanGain).connect(master); src.start(); lfo.start();
  }
  function tone(f0, f1, dur, type, vol, at) {
    if (!actx || !soundOn) return;
    const t = actx.currentTime + (at || 0), o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.04, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function sfx(kind) {
    if (kind === 'kill') { tone(140, 45, 0.5, 'sine', 0.22); tone(900, 300, 0.12, 'triangle', 0.05); }
    else if (kind === 'species') [523, 659, 784].forEach((f, i) => tone(f, f * 1.01, 0.5, 'sine', 0.07, i * 0.14));
    else if (kind === 'extinct') { tone(220, 110, 2.2, 'sine', 0.1); tone(330, 160, 2.2, 'sine', 0.05); }
    else if (kind === 'era') [392, 494, 587, 784].forEach((f, i) => tone(f, f, 2.4, 'sine', 0.05, i * 0.05));
  }
  function soundFrame(now) {
    if (!soundOn || !actx) return;
    const night = lastTod === 'Night' || lastTod === 'Long night';
    oceanGain.gain.value = night ? 0.32 : 0.5;
    if (now < nextCall) return;
    nextCall = now + (night ? 700 : 1800) + Math.random() * (night ? 1400 : 3600);
    if (night && Math.random() < 0.7) { const f = 2600 + Math.random() * 1800; tone(f, f * 0.97, 0.06, 'sine', 0.015); tone(f, f * 0.97, 0.06, 'sine', 0.012, 0.11); return; }
    // a call from a creature near the camera: bigger bodies call lower
    let best = null, bd = 1e9;
    for (const c of w.creatures) { const v = vis.get(c.id); if (!v) continue; const d = (v.x - target.x) ** 2 + (v.z - target.z) ** 2; if (d < bd && Math.random() < 0.3) { bd = d; best = c; } }
    if (!best || bd > 400) return;
    const f = 1100 - Math.min(1, w.bodySize(best.g) / 2) * 850, vol = 0.05 * Math.max(0.2, 1 - Math.sqrt(bd) / 20);
    tone(f, f * (1.2 + best.g.sense * 0.6), 0.18, best.g.diet > 0.5 ? 'sawtooth' : 'triangle', vol * (best.g.diet > 0.5 ? 0.4 : 1));
    if (best.g.herd > 0.3) tone(f * 1.06, f * 1.3, 0.16, 'triangle', vol * 0.7, 0.22);
  }
  $('sndBtn').addEventListener('click', () => {
    soundOn = !soundOn;
    if (soundOn && !actx) startAudio();
    if (actx) { soundOn ? actx.resume() : actx.suspend(); }
    $('sndBtn').classList.toggle('on', soundOn); $('sndLbl').textContent = soundOn ? 'Sound on' : 'Sound off';
  });

  // ---------- minds ----------
  const MIND_SERIES = [['food', 'Foraging drive', '#FF2BD6'], ['flee', 'Fear of hunters', '#FF5A1F'], ['herd', 'Pull to kin', '#2BD9FF'], ['caution', 'Caution', '#FFE14D'], ['nightForage', 'Night feeding', '#7B61FF']];
  const mindHist = [];
  function sampleMinds() {
    const L = w.creatures; if (!L.length) return;
    const step = Math.max(1, Math.floor(L.length / 60)), ps = [];
    for (let i = 0; i < L.length; i += step) ps.push(Primordial.probeBrain(L[i].g.brain || Primordial.instinctBrain(() => 0.5)));
    const med = k => { const a = ps.map(p => p[k]).sort((x, y) => x - y); return a[a.length >> 1]; };
    const row = { d: w.day() }; for (const [k] of MIND_SERIES) row[k] = med(k);
    mindHist.push(row); if (mindHist.length > 400) mindHist.splice(0, 1);
  }
  function renderMinds() {
    const svg = $('mindDrift'); if (!svg) return;
    const Wd = svg.clientWidth || 600, H = 260, pl = 34, pr = 10, pt = 10, pb = 22;
    const d1 = Math.max(1, w.day()), X = d => pl + (d / Math.max(d1, 5)) * (Wd - pl - pr);
    const lo = -1, hi = 3, Y = v => pt + (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (H - pt - pb);
    let g = '';
    for (const v of [-1, 0, 1, 2, 3]) g += `<line x1="${pl}" x2="${Wd - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(255,255,255,${v === 1 ? 0.25 : 0.07})" ${v === 1 ? 'stroke-dasharray="4 4"' : ''}/><text x="${pl - 6}" y="${Y(v) + 4}" fill="#64637A" font-size="10" text-anchor="end" font-family="IBM Plex Mono">${v}</text>`;
    g += `<text x="${Wd - pr}" y="${Y(1) - 5}" fill="#A3A2B3" font-size="10" text-anchor="end" font-family="IBM Plex Mono">instinct</text>`;
    for (const [k, , col] of MIND_SERIES) {
      if (mindHist.length < 2) break;
      g += `<path d="${mindHist.map((r, i) => `${i ? 'L' : 'M'}${X(r.d).toFixed(1)},${Y(r[k]).toFixed(1)}`).join('')}" fill="none" stroke="${col}" stroke-width="1.6"/>`;
    }
    for (const dd of w.discoveries) g += `<circle cx="${X(dd.tick / TPD)}" cy="${H - pb + 6}" r="3" fill="#FFE14D"/>`;
    svg.setAttribute('viewBox', `0 0 ${Wd} ${H}`); svg.innerHTML = g;
    $('mindLegend').innerHTML = MIND_SERIES.map(([, n, c]) => `<span style="font-size:12px;color:var(--muted)"><i style="display:inline-block;width:10px;height:2px;background:${c};vertical-align:middle;margin-right:6px"></i>${n}</span>`).join('') + '<span style="font-size:12px;color:var(--muted)"><i style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#FFE14D;margin-right:6px"></i>discovery</span>';
    const B = Primordial.BEHAVIOURS;
    $('discMeta').textContent = `${w.discoveries.length} of ${B.length} behaviours found`;
    $('discList').innerHTML = w.discoveries.length ? w.discoveries.slice().reverse().map(dd => { const b = B.find(x => x.id === dd.id), s = w.species[dd.sp - 1];
      return `<div class="fr"><span class="sw" style="background:var(--gold);color:var(--gold)"></span><span><span class="k go">#${dd.n} · ${esc(b.name.toUpperCase())}</span><br><i data-sp="${s.id}" style="cursor:pointer">${esc(s.name)}</i> <span class="h">${esc(b.text)}</span></span><span class="w">day ${(dd.tick / TPD).toFixed(1)}</span></div>`; }).join('')
      : '<div class="empty">No new behaviour yet. The first usually appears within the first week.</div>';
  }
  $('discList') && $('discList').addEventListener('click', ev => { const t = ev.target.closest('[data-sp]'); if (t) { select(+t.dataset.sp, false); $('detail').scrollIntoView({ block: 'nearest' }); } });

  function brainSvg(b) {
    const I = Primordial.BRAIN.INPUTS, O = Primordial.BRAIN.OUTPUTS, NI = 12, NH = 4, NO = 3;
    const iy = i => 12 + i * (206 / (NI - 1)), hy = j => 50 + j * 44, oy = k => 70 + k * 45, ix = 92, hx = 220, ox = 330;
    const line = (x1, y1, x2, y2, wv, dash) => { const a = Math.abs(wv); if (a < 6) return ''; const col = wv > 0 ? '#FF2BD6' : '#2BD9FF';
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-opacity="${(0.15 + a / 127 * 0.85).toFixed(2)}" stroke-width="${(0.4 + a / 45).toFixed(2)}"${dash ? ' stroke-dasharray="3 3"' : ''}/>`; };
    let g = '';
    for (let k = 0; k < NO; k++) for (let i = 0; i < NI; i++) g += line(ix, iy(i), ox, oy(k), b[k * NI + i], true);
    for (let j = 0; j < NH; j++) for (let i = 0; i < NI; i++) g += line(ix, iy(i), hx, hy(j), b[36 + j * NI + i]);
    for (let k = 0; k < NO; k++) for (let j = 0; j < NH; j++) g += line(hx, hy(j), ox, oy(k), b[84 + k * NH + j]);
    for (let i = 0; i < NI; i++) g += `<circle cx="${ix}" cy="${iy(i)}" r="3.2" fill="#121219" stroke="#A3A2B3"/><text x="${ix - 8}" y="${iy(i) + 3.5}" text-anchor="end" font-size="10" fill="#A3A2B3" font-family="IBM Plex Sans">${I[i]}</text>`;
    for (let j = 0; j < NH; j++) g += `<circle cx="${hx}" cy="${hy(j)}" r="5" fill="#121219" stroke="#FFE14D"/>`;
    for (let k = 0; k < NO; k++) g += `<circle cx="${ox}" cy="${oy(k)}" r="5" fill="#121219" stroke="#FF2BD6"/><text x="${ox + 10}" y="${oy(k) + 3.5}" font-size="10.5" fill="#F3F2F7" font-family="IBM Plex Sans">${O[k]}</text>`;
    return g;
  }
  let mindKey = '';
  function renderMind(sp) {
    const key = sp.id + ':' + Math.floor(w.tick / 25);
    if (key === mindKey) return; mindKey = key;
    const mem = w.creatures.filter(c => c.sp === sp.id);
    if (!mem.length) { $('dBadges').innerHTML = ''; $('dBrain').innerHTML = ''; $('dTraitsMind').innerHTML = '<p class="mut" style="font-size:13px">No living members, so no minds left to read.</p>'; $('dMindNote').textContent = ''; return; }
    const mind = w.speciesMind(sp.id), m = sp.mean || sp.rep, rep = mem.reduce((a, c) => c.born < a.born ? c : a, mem[0]);
    $('dMindNote').textContent = `wiring of ${nick(rep.id)}, its oldest member · magenta excites, cyan inhibits`;
    const bs = w.behavioursOf(sp, mind);
    $('dBadges').innerHTML = bs.length ? bs.map(b => `<span class="pill go" title="${esc(b.text)}">${esc(b.name)}</span>`).join('') : '<span class="pill">Still close to instinct</span>';
    $('dBrain').innerHTML = brainSvg(rep.g.brain || Primordial.instinctBrain(() => 0.5));
    const hunter = m.diet >= 0.45, rows = [['Foraging drive', mind.food, 1, !hunter], ['Hunting drive', mind.hunt, 1, hunter], ['Fear of hunters', mind.flee, 1, true], ['Pull to kin', mind.herd, 1, m.herd > 0.05], ['Caution near hunters', mind.caution, 0, !hunter], ['Night activity', hunter ? mind.night : mind.nightForage, 0, true], ['Sprint when threatened', mind.panic, 0, true]];
    const X = v => Math.max(0, Math.min(100, (v + 1) / 4 * 100));
    $('dTraitsMind').innerHTML = rows.map(([n, v, base, on]) => `<div class="mbar" style="opacity:${on ? 1 : 0.4}"><span class="mut">${n}</span><span class="tr"><b style="left:${Math.min(X(v), X(base))}%;width:${Math.abs(X(v) - X(base))}%"></b><i style="left:${X(base)}%"></i></span><span class="v">${v >= 0 ? '+' : ''}${v.toFixed(2)}</span></div>`).join('') + '<p class="mut" style="font-size:12px;margin:6px 0 0">Bars grow from the original instinct (the tick). Measured by showing the brain simple situations and recording what it does.</p>';
  }

  // ---------- climate: the token is the sun ----------
  const climHist = [];
  function sampleClimate() { const m = w.mkt; climHist.push({ d: w.day(), mul: m.mul, sun: m.sunMul, pop: w.creatures.length }); if (climHist.length > 1200) climHist.splice(0, 1); }
  const mktNow = () => { const m = w.mkt, h = m.hour; return { famine: h < m.famine, bloom: h < m.bloom, golden: h < m.golden, left: k => m[k] - h }; };
  const pctR = v => `${Math.round(v * 100)}%`;
  function readings() { const R = []; for (const r of w.dayLog) if (r.market) R.push(...r.market); R.push(...w.mkt.today); return R; }
  function weatherLabel() { const n = mktNow(); return n.golden ? `Golden age · ${n.left('golden')} h left` : n.bloom ? `Bloom · ${n.left('bloom')} h left` : n.famine ? `Famine · ${n.left('famine')} h left` : w.mkt.flow > 0.2 ? 'Bright · buyers' : w.mkt.flow < -0.2 ? 'Dim · sellers' : 'Calm'; }
  function renderClimate() {
    const m = w.mkt, R = readings(); if (!R.length || !$('ckg')) return;
    const last = R[R.length - 1], prev = R[Math.max(0, R.length - 25)], ch = last[1] / prev[1] - 1;
    $('ckg').innerHTML = [
      ['Sunlight', pctR(m.sunMul), m.flow >= 0 ? 'from net buying' : 'dimmed by net selling'],
      ['Fertility', pctR(m.fert), `${fmt(m.holders)} holders`],
      ['Food growth', pctR(m.mul), 'floor 50%, ceiling 160%'],
      ['Net flow', `${m.flow >= 0 ? '+' : ''}${Math.round(m.flow * 100)}`, 'last ~6 hours, −100 to +100'],
      ['Token', `${last[1].toFixed(4)}`, `<span style="color:var(--${ch >= 0 ? 'cyan' : 'coral'})">${ch >= 0 ? '+' : ''}${(ch * 100).toFixed(1)}%</span> in 24 h`],
      ['Weather', weatherLabel(), 'what the market is doing to the world']
    ].map(([k, v, s2]) => `<div><span>${k}</span><b>${v}</b><small>${s2}</small></div>`).join('');
    // chart: token (top) and world (bottom), sharing a day axis
    const svg = $('climChart'), Wd = svg.clientWidth || 640, H = 300, pl = 40, pr = 40, mid = 150;
    const d1 = Math.max(1, R.length / 24), X = d => pl + d / d1 * (Wd - pl - pr);
    const lp = R.map(r => Math.log(r[1])), lo = Math.min(...lp), hi = Math.max(...lp) + 1e-6;
    const Yp = v => 12 + (1 - (v - lo) / (hi - lo)) * (mid - 40);
    let g = `<text x="${pl}" y="10" fill="#64637A" font-size="10" font-family="IBM Plex Mono">TOKEN</text><text x="${pl}" y="${mid + 12}" fill="#64637A" font-size="10" font-family="IBM Plex Mono">WORLD</text>`;
    const maxV = Math.max(...R.map(r => Math.abs(r[2] - r[3]))) || 1, base = mid - 14;
    for (let i = 0; i < R.length; i += Math.max(1, Math.floor(R.length / 220))) { const r = R[i], nf = (r[2] - r[3]) / maxV, x = X(i / 24); g += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${base}" y2="${(base - nf * 18).toFixed(1)}" stroke="${nf >= 0 ? '#FFE14D' : '#FF5A1F'}" stroke-opacity="0.7"/>`; }
    g += `<path d="${R.map((r, i) => `${i ? 'L' : 'M'}${X(i / 24).toFixed(1)},${Yp(lp[i]).toFixed(1)}`).join('')}" fill="none" stroke="#FF2BD6" stroke-width="1.6"/>`;
    if (climHist.length > 1) {
      const Ym = v => mid + 22 + (1 - (v - 0.5) / 1.1) * (H - mid - 44), mp = Math.max(...climHist.map(c => c.pop)) || 1, Yq = v => mid + 22 + (1 - v / mp) * (H - mid - 44);
      g += `<line x1="${pl}" x2="${Wd - pr}" y1="${Ym(1)}" y2="${Ym(1)}" stroke="rgba(255,255,255,0.18)" stroke-dasharray="4 4"/><text x="${pl - 6}" y="${Ym(1) + 4}" fill="#64637A" font-size="10" text-anchor="end" font-family="IBM Plex Mono">100%</text>`;
      g += `<path d="${climHist.map((c, i) => `${i ? 'L' : 'M'}${X(c.d).toFixed(1)},${Ym(c.mul).toFixed(1)}`).join('')}" fill="none" stroke="#FFE14D" stroke-width="1.5"/>`;
      g += `<path d="${climHist.map((c, i) => `${i ? 'L' : 'M'}${X(c.d).toFixed(1)},${Yq(c.pop).toFixed(1)}`).join('')}" fill="none" stroke="#2BD9FF" stroke-width="1.4"/><text x="${Wd - pr + 6}" y="${Yq(mp) + 4}" fill="#64637A" font-size="10" font-family="IBM Plex Mono">${mp}</text>`;
    }
    for (const e of w.events) if (e.type === 'market') { const x = X(e.day), col = /Die-off|Famine/.test(e.text) ? '#FF5A1F' : '#FFE14D'; g += `<line x1="${x}" x2="${x}" y1="${mid + 4}" y2="${H - 18}" stroke="${col}" stroke-opacity="0.35"/>`; }
    svg.setAttribute('viewBox', `0 0 ${Wd} ${H}`); svg.innerHTML = g;
    $('climLegend').innerHTML = [['#FF2BD6', 'token price (log)'], ['#FFE14D', 'net buying / food growth'], ['#FF5A1F', 'net selling'], ['#2BD9FF', 'creatures alive']].map(([c, n]) => `<span style="font-size:12px;color:var(--muted)"><i style="display:inline-block;width:10px;height:2px;background:${c};vertical-align:middle;margin-right:6px"></i>${n}</span>`).join('');
    const ev = w.events.filter(e => e.type === 'market').slice(-40).reverse();
    $('mwMeta').textContent = weatherLabel();
    $('mktFeed').innerHTML = ev.length ? ev.map(e => { const [k, ...r] = e.text.split(':'), bad = /Die-off|Famine/.test(k);
      return `<div class="fr"><span class="sw" style="background:var(--${bad ? 'coral' : 'gold'});color:var(--${bad ? 'coral' : 'gold'})"></span><span><span class="k ${bad ? 'co' : 'go'}">${esc(k.toUpperCase())}</span><br><span class="h">${esc(r.join(':').trim())}</span></span><span class="w">day ${e.day.toFixed(1)}</span></div>`; }).join('')
      : '<div class="empty">Calm so far. Big buying brings blooms; heavy selling brings famine.</div>';
  }
  $('climRules').innerHTML = [
    ['Sunlight', 'net buying vs selling, averaged over ~6 hours', '70% to 130%'],
    ['Fertility', 'number of holders: more holders, richer ground', '85% to 120%'],
    ['Bloom', 'strong buying, or the token +30% in a day', 'food bursts, growth +30% for 8 h'],
    ['Famine', 'heavy selling, or the token −30% in a day', 'growth −35% for 12 h'],
    ['Golden age', 'a new all-time high (at most once a week)', 'faster mutation for 24 h'],
    ['Die-off', 'the token −50% in a day', 'up to 20% perish, never below 150 alive'],
    ['Floors', 'whatever the market does', 'food growth never below 50%; life is never wiped out']
  ].map(([a, b, c]) => `<div class="fn"><div><code>${a}</code><br><span>${b}</span></div><div class="g">${c}</div></div>`).join('');
  let flowBand = '', flowSaid = 0;
  function narrateMarket() {
    if (!liveReady) return;
    const f = w.mkt.flow, band = f > 0.25 ? 'up' : f < -0.25 ? 'down' : 'flat', now = performance.now();
    if (band !== flowBand && now - flowSaid > 15 * 60000) {
      if (flowBand) narrate(band === 'up' ? 'Buyers are bringing light. The shallows brighten and food grows faster.' : band === 'down' ? 'Selling is draining the light. The world dims and food grows slowly.' : 'The market calms. The light steadies.');
      flowBand = band; flowSaid = now;
    }
  }

  // ---------- holder lines ----------
  const shortA = a => a.slice(0, 6) + '…' + a.slice(-4);
  let watchLine = null;
  window.__watchLine = null;
  function lineAge(o) { return o.alive ? (w.tick - o.since) / w.ticksPerDay : 0; }
  function followLine(a, quiet) {
    const mem = w.creatures.filter(c => c.line === a).sort((x, y) => x.born - y.born);
    watchLine = a; window.__watchLine = a;
    if (!mem.length) { if (!quiet) narrate(`${shortA(a)} has no living line right now.`, true); return false; }
    const c = mem[0];
    setDirector(false); selSp = c.sp; selC = c; follow = true; if (dist > 18) setDist(12); showSpecimen(); window.scrollTo({ top: 0 });
    narrate(`Following the line of ${shortA(a)}: ${mem.length} alive, the ${spOf(c).name}.`, true);
    return true;
  }
  function lineCard(a) {
    const m = w.mkt, o = (m.own || {})[a];
    if (!o) return `<div class="empty">No line for that wallet yet. A single buy of $100 or more puts it in the Hatchery.</div>`;
    const qi = (m.q || []).indexOf(a), status = !o.hold ? '<span style="color:var(--coral)">sold · starving</span>' : o.alive ? '<span style="color:var(--gold)">holding · alive</span>' : qi >= 0 ? `<span style="color:var(--cyan)">in the Hatchery · #${qi + 1}</span>` : '<span style="color:var(--muted)">line ended · buy again to hatch</span>';
    return `<div style="font:13px 'IBM Plex Mono',monospace;margin-bottom:10px">${esc(shortA(a))} · ${status}</div><div class="linecard">
      <div><span>Alive now</span><b>${o.alive}</b></div><div><span>Peak</span><b>${o.peak}</b></div><div><span>Line age</span><b>${o.alive ? lineAge(o).toFixed(1) + 'd' : '–'}</b></div>
      <div><span>Founders hatched</span><b>${o.n}</b></div><div><span>Descendants</span><b>${fmt(o.kids)}</b></div><div><span>Species founded</span><b>${o.founded}</b></div></div>
      ${o.alive ? `<button class="vbtn" data-line="${a}" style="margin-top:12px">Watch my line</button>` : qi >= 0 ? `<div class="empty" style="padding:10px 0 0">About ${Math.max(1, Math.ceil((qi + 1) / HOLDER_PER_HOUR))} hour(s) until it hatches.</div>` : ''}`;
  }
  function findLine() {
    const qv = ($('lineQ').value || '').trim().toLowerCase().replace(/….*$/, ''); if (qv.length < 4) { $('lineOut').innerHTML = '<div class="empty">Paste your wallet address (or at least its first few characters).</div>'; return; }
    const ks = Object.keys(w.mkt.own || {}).filter(k => k.startsWith(qv)).sort((a, b) => (w.mkt.own[b].alive - w.mkt.own[a].alive));
    $('lineOut').innerHTML = ks.length ? lineCard(ks[0]) : '<div class="empty">No line for that wallet yet. A single buy of $100 or more puts it in the Hatchery.</div>';
    if (ks.length) { watchLine = ks[0]; window.__watchLine = ks[0]; }
  }
  $('lineGo').addEventListener('click', findLine);
  $('lineQ').addEventListener('keydown', ev => { if (ev.key === 'Enter') findLine(); });
  $('lines').addEventListener('click', ev => {
    const b = ev.target.closest('[data-line]'); if (!b) return;
    const a = b.dataset.line;
    if (b.classList.contains('r')) { $('lineQ').value = a; $('lineOut').innerHTML = lineCard(a); watchLine = a; window.__watchLine = a; return; }
    followLine(a);
  });
  function renderLines() {
    if (!$('lkg')) return;
    const m = w.mkt, own = m.own || {}, ks = Object.keys(own), q = m.q || [];
    const live = ks.filter(k => own[k].alive), carry = w.creatures.filter(c => c.line).length;
    const dayAgo = w.tick - w.ticksPerDay, ev = w.events.filter(e => e.type === 'holder');
    const hatchedToday = ev.filter(e => !e.died && e.tick > dayAgo).length, endedToday = ev.filter(e => e.died && e.tick > dayAgo).length;
    const oldest = live.reduce((b, k) => Math.max(b, lineAge(own[k])), 0);
    $('lkg').innerHTML = [
      ['Living lines', fmt(live.length), `${fmt(ks.filter(k => own[k].hold).length)} wallets holding`],
      ['Of all life', w.creatures.length ? Math.round(carry / w.creatures.length * 100) + '%' : '–', `${fmt(carry)} creatures carry a holder's line`],
      ['The Hatchery', fmt(q.length), q.length ? `waiting · about ${Math.ceil(q.length / HOLDER_PER_HOUR)} h to clear` : `empty · ${HOLDER_PER_HOUR} hatch per hour`],
      ['Hatched today', fmt(hatchedToday), `${fmt(endedToday)} lines ended today`],
      ['Oldest living line', oldest ? oldest.toFixed(1) + ' days' : '–', 'since its founder hatched'],
      ['Minimum buy', '$' + HOLDER_MIN_USD, 'one line per wallet']
    ].map(([k, v, s2]) => `<div><span>${k}</span><b>${v}</b><small>${s2}</small></div>`).join('');
    const rows = (list, val, sub) => list.length ? list.slice(0, 8).map((k, i) => `<div class="r" data-line="${k}"><i>${i + 1}</i><span>${esc(shortA(k))}<small>${sub(own[k], k)}</small></span><b>${val(own[k])}</b></div>`).join('') : '<div class="empty">No lines yet.</div>';
    $('lbSize').innerHTML = rows(live.slice().sort((a, b) => own[b].alive - own[a].alive), o => o.alive, o => `peak ${o.peak}${o.hold ? '' : ' · sold, starving'}`);
    $('lbAge').innerHTML = rows(live.slice().sort((a, b) => lineAge(own[b]) - lineAge(own[a])), o => lineAge(o).toFixed(1), o => `${o.alive} alive`);
    $('lbKids').innerHTML = rows(ks.filter(k => own[k].kids > 0).sort((a, b) => own[b].kids - own[a].kids), o => fmt(o.kids), o => `${o.founded} species founded · ${o.alive ? 'alive' : 'ended'}`);
    $('hatchMeta').textContent = q.length ? `${q.length} waiting` : 'no queue';
    const nextUp = q.slice(0, 5).map((a, i) => `<div class="fr"><span class="sw" style="background:var(--cyan);color:var(--cyan)"></span><span><span class="k cy">NEXT #${i + 1}</span><br><span class="h">${esc(shortA(a))} · hatches in about ${Math.max(1, Math.ceil((i + 1) / HOLDER_PER_HOUR))} h</span></span><span class="w"></span></div>`).join('');
    const recent = ev.slice(-30).reverse().map(e => `<div class="fr"><span class="sw" style="background:var(--${e.died ? 'coral' : 'gold'});color:var(--${e.died ? 'coral' : 'gold'})"></span><span><span class="k ${e.died ? 'co' : 'go'}">${e.died ? 'LINE ENDED' : 'HATCHED'}</span><br><span class="h">${esc(e.text)}</span></span><span class="w">day ${e.day.toFixed(1)}</span></div>`).join('');
    $('hatchFeed').innerHTML = (nextUp + recent) || '<div class="empty">The Hatchery opens with the first $100 buy.</div>';
    if (watchLine && $('lineOut').innerHTML && document.activeElement !== $('lineQ')) $('lineOut').innerHTML = lineCard(watchLine);
  }
  $('lineRules').innerHTML = [
    ['Hatch', 'a single buy of $' + HOLDER_MIN_USD + ' or more joins the Hatchery queue', HOLDER_PER_HOUR + ' founders hatch per hour, first come first served'],
    ['Founder', 'a variant of a species alive at that moment, coloured by your wallet', 'always fits the era · no special powers'],
    ['Line', 'every descendant of your founder carries your line', 'one line per wallet'],
    ['Hold', 'your line lives or dies by evolution alone', 'eat, breed, adapt, or die out'],
    ['Sell', 'selling below your qualifying buy starves your whole line', 'a price drop never counts as selling'],
    ['Again', 'when your line dies out, a new $' + HOLDER_MIN_USD + ' buy queues a new founder', 'nothing resets: the world remembers every line'],
    ['Floor', 'starving lines never push the world below 150 alive', 'proven on-chain like everything else']
  ].map(([a, b, c]) => `<div class="fn"><div><code>${a}</code><br><span>${b}</span></div><div class="g">${c}</div></div>`).join('');

  // ---------- live trades on screen ----------
  // Each trade shows the moment it lands (its position inside the 57.6 s step); its effect on the world follows
  // one to two steps later, when the simulation takes it in. Presentation only: nothing here touches the world state.
  let tkK = -1, tkI = 0, tkBig = 0; const tkRows = [];
  function tickerRow(cls, html) {
    const el = document.createElement('div'); el.className = cls; el.innerHTML = html; const box = $('ticker'); if (!box) return;
    box.prepend(el); tkRows.push([el, performance.now()]);
    while (box.children.length > 5) box.lastChild.remove();
  }
  function tradeFx(t) {
    const [side, usd, addr, , flag] = t, P = window.__prim, span = Math.max(8, dist * 0.7);
    const x = target.x + (Math.random() - 0.5) * span * 1.6, z = target.z + (Math.random() - 0.5) * span;
    if (side === 'b') {
      if (usd >= 40) beamAt(x, z, Math.min(1.6, 0.15 + usd / 900)); else addRing('buy', x, WATER_Y + 0.08, z, 0.8, 1.2);
      if (flag === 1 && addr) { tickerRow('b h', `<b>▲ $${fmt(usd)}</b><small>${esc(shortA(addr))} → the Hatchery</small>`); sfx('species'); }
      else if (usd >= 60) tickerRow('b', `<b>▲ $${fmt(usd)}</b><small>buy · sunlight ↑</small>`);
      if (usd >= 1000 && performance.now() - tkBig > 30000) { tkBig = performance.now(); narrate(`A $${fmt(usd)} buy just brightened the sun.`, true); }
    } else {
      addRing('sell', x, WATER_Y + 0.08, z, 1 + Math.min(2, usd / 400), 1.4);
      if (flag === 1 && addr) tickerRow('s', `<b>▼ ${esc(shortA(addr))}</b><small>sold out · line starving</small>`);
      else if (usd >= 60) tickerRow('s', `<b>▼ $${fmt(usd)}</b><small>sell · sunlight ↓</small>`);
    }
  }
  function tradeFrame() {
    if (!liveReady || !visible) { tkK = -1; return; }
    const kt0 = (Date.now() - SEASON_START) / MS_PER_TICK, kt = LIVE.on ? Math.min(kt0, LIVE.final + 0.999) : kt0, k = Math.floor(kt), f = kt - k;
    if (kt < 0) return;
    if (tkK < 0 || k - tkK > 2) { tkK = k; tkI = 0; }               // start fresh: never replay a backlog
    while (tkK <= k) {
      const tr = w.marketTick(tkK).trades, lim = tkK < k ? 1 : f;
      while (tkI < tr.length && tr[tkI][3] <= lim) { try { tradeFx(tr[tkI]); } catch (e) { /* a visual glitch must never stop the world */ } tkI++; }
      if (tkK < k) { tkK++; tkI = 0; } else break;
    }
    const now = performance.now();
    for (let i = tkRows.length - 1; i >= 0; i--) { const [el, t0] = tkRows[i]; if (now - t0 > 9000) { el.classList.add('old'); if (now - t0 > 10500) { el.remove(); tkRows.splice(i, 1); } } }
  }
