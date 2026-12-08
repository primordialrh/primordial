/* Gas guard tests: node sequencer/test-policy.js */
const { decide } = require('./policy.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const base = { currentDay: 10, lastRandomDay: 11, pending: [] };

let r = decide({ ...base, gasGwei: 0.02 });
ok(r.requestRandomness.join() === '12,13', 'cheap gas: buys randomness ahead up to 3 days (12, 13)');

r = decide({ ...base, gasGwei: 5 });
ok(r.requestRandomness.length === 0, 'expensive gas with 1 day buffered: buys nothing');

r = decide({ ...base, lastRandomDay: 10, gasGwei: 5 });
ok(r.requestRandomness.join() === '11', 'expensive gas, empty buffer: buys tomorrow anyway');

r = decide({ ...base, lastRandomDay: 10, gasGwei: 60 });
ok(r.requestRandomness.join() === '11', 'even above the hard cap, tomorrow\'s randomness is bought');

r = decide({ ...base, lastRandomDay: 8, gasGwei: 60 });
ok(r.requestRandomness.join() === '9,10,11', 'today not covered: catches up through tomorrow regardless of gas');

r = decide({ ...base, pending: [9], gasGwei: 0.5 });
ok(r.commit.join() === '9', 'gas within budget: commits right away');

r = decide({ ...base, pending: [8, 9], gasGwei: 5 });
ok(r.commit.length === 0, 'high gas, 2 days waiting: holds them');

r = decide({ ...base, pending: [7, 8, 9], gasGwei: 5 });
ok(r.commit.join() === '7,8,9', 'high gas, 3 days waiting: posts them as one batch');

r = decide({ ...base, pending: [7, 8, 9], gasGwei: 60 });
ok(r.commit.length === 0, 'above the hard cap: keeps holding until 7 days wait');

r = decide({ ...base, pending: [3, 4, 5, 6, 7, 8, 9], gasGwei: 60 });
ok(r.commit.length === 7, '7 days waiting: commits regardless of gas');

r = decide({ ...base, currentDay: 88, lastRandomDay: 88, gasGwei: 0.02 });
ok(r.requestRandomness.join() === '89,90,91', 'keeps buying past day 90: the world has no end');
r = decide({ ...base, currentDay: 88, lastRandomDay: 88, gasGwei: 0.02, lastDay: 89 });
ok(r.requestRandomness.join() === '89', 'an optional lastDay still caps a test run');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
