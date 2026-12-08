// Fast-forward Age I (90 days; DAYS=n to run further) and report when each era landed.
// Usage: node rehearse.js [ticksPerDay] [seed]
const { World, SEASON } = require('./engine.js');

const tpd = parseInt(process.argv[2] || '3000', 10);
const seed = parseInt(process.argv[3] || '1', 10);
const scenario = process.argv[4];
const w = new World({ ticksPerDay: tpd, seed, marketScenario: scenario });
const mktEvents = {}; let mulMin = 9, mulMax = 0, mulSum = 0, mulN = 0;
const DAYS = parseInt(process.env.DAYS || SEASON.days, 10);
const total = tpd * DAYS;
const t0 = Date.now();
let lastDay = -1, minPop = 1e9;
const daily = [];
while (w.tick < total) {
  w.step();
  if (w.tick % 62 === 0) { const m = w.mkt.mul; mulMin = Math.min(mulMin, m); mulMax = Math.max(mulMax, m); mulSum += m; mulN++; }
  if (w.day() > 1 && w.creatures.length < minPop) minPop = w.creatures.length;
  const d = Math.floor(w.day());
  if (d !== lastDay) {
    lastDay = d;
    const s = w.snapshot();
    daily.push(s);
    if (d % 5 === 0) {
      const top = w.livingSpecies().slice(0, 3).map(sp => `${sp.name}(${sp.pop})`).join(', ');
      console.log(`Day ${String(d).padStart(2)} | pop ${String(s.pop).padStart(4)} | living sp ${String(s.living).padStart(3)} | ever ${String(s.total).padStart(4)} | extinct ${String(s.extinct).padStart(4)} | ${top}`);
    }
  }
}
const secs = (Date.now() - t0) / 1000;
console.log(`\nSimulated ${DAYS} days (${total} ticks) in ${secs.toFixed(1)}s\n`);
console.log('Era            window      landed   status');
let ok = 0;
SEASON.eras.forEach((era, i) => {
  const st = w.eraState[i];
  const landed = st.achieved === null ? '  never' : `day ${st.achieved.toFixed(1).padStart(4)}`;
  let status;
  if (st.achieved === null) status = 'MISSED';
  else if (st.achieved > era.end + 0.5) status = 'LATE';
  else { ok++; status = st.forced ? 'in window (nudged)' : 'in window (natural)'; }
  console.log(`${era.name.padEnd(15)}${(era.start + '-' + era.end).padEnd(12)}${landed}   ${status}`);
});
console.log(`\n${ok}/${SEASON.eras.length} eras landed inside their window.`);
console.log(`Lowest population after day 1: ${minPop}`);
for (const e of w.events) if (e.type === 'market') { const k = e.text.split(':')[0]; mktEvents[k] = (mktEvents[k] || 0) + 1; }
console.log(`Market: food multiplier ${mulMin.toFixed(2)}–${mulMax.toFixed(2)} (avg ${(mulSum / mulN).toFixed(2)}) · events ${JSON.stringify(mktEvents)} · final price ${w.mkt.price} holders ${w.mkt.holders}`);
console.log(`Species ever: ${w.species.length}, notable extinctions logged: ${w.events.filter(e => e.type === 'extinct').length}`);
