/* Independent replay: rebuilds a world from its seed and prints each day's proof record.
   Usage: node verify.js [seed=7] [toDay=5] [ticksPerDay=1500]
   Compare the output with the day ledger in the journal (or, after launch, FossilRecord.getDay). */
const E = require('./engine.js');
const [seed = 7, toDay = 5, tpd = 1500] = process.argv.slice(2).map(Number);
const w = new E.World({ seed, ticksPerDay: tpd });
console.log(`seed ${seed} · ${tpd} ticks/day · genesis ${w.genesisHash}`);
while (w.dayLog.length < toDay) w.step();
for (const r of w.dayLog) console.log(`day ${String(r.day).padStart(2)}  seed ${r.seed.slice(0, 14)}…  state ${r.stateHash}  species ${r.speciesRoot.slice(0, 14)}…  fossils ${r.fossilRoot.slice(0, 14)}…  pop ${r.pop}`);
